import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { HTTPError } from "ky";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentDefinitionSummary } from "../types";
import { AgentListPage } from "./AgentListPage";

const { deleteMock, notifyMock, agentListState } = vi.hoisted(() => ({
  deleteMock: vi.fn(),
  notifyMock: vi.fn(),
  agentListState: { agents: [] as unknown[] },
}));

vi.mock("@/shared/api/client", () => ({
  apiClient: {
    delete: (...args: unknown[]) => deleteMock(...args),
  },
  toSnakeBody: (value: unknown) => value,
}));

vi.mock("../api/agentQueries", () => ({
  useAgentList: () => ({
    data: {
      data: agentListState.agents,
      meta: { page: 1, pageSize: 20, total: agentListState.agents.length, totalPages: 1 },
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/shared/ui/toast", () => ({
  useToast: () => ({ notify: notifyMock }),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("@/features/canvas", () => ({
  formatRelativeTime: () => "刚刚",
}));

vi.mock("./CreateOrchestrationDialog", () => ({
  CreateOrchestrationDialog: () => null,
}));

function makeAgent(
  overrides: Partial<AgentDefinitionSummary>,
): AgentDefinitionSummary {
  return {
    id: "agent-1",
    name: "客服助手",
    description: "",
    status: "draft",
    version: 1,
    updatedAt: "2026-01-01T00:00:00Z",
    resourceSourceKind: "manual",
    ...overrides,
  } as AgentDefinitionSummary;
}

function createProblemError(status: number, problem: Record<string, unknown>) {
  const error = new HTTPError(
    new Response(null, { status }),
    new Request("http://localhost/api/v1/agent-definitions/agent-1/permanent", {
      method: "DELETE",
    }),
    {} as never,
  );
  // ky 在真实请求中把错误响应体预解析到 error.data
  error.data = problem;
  return error;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AgentListPage
        filters={{
          page: 1,
          pageSize: 20,
          search: "",
          status: "",
          sourceKind: "manual",
        }}
        onFiltersChange={vi.fn()}
        onPageChange={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

async function openPermanentDeleteDialog(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "更多操作 客服助手" }));
  await user.click(await screen.findByRole("menuitem", { name: "彻底删除" }));
  return screen.findByRole("alertdialog");
}

describe("AgentListPage 彻底删除", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    agentListState.agents = [makeAgent({ status: "archived" })];
  });

  it("已归档 Agent 的菜单只提供彻底删除，不再提供归档", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "更多操作 客服助手" }));

    expect(await screen.findByRole("menuitem", { name: "彻底删除" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "归档" })).not.toBeInTheDocument();
  });

  it("未归档 Agent 的菜单仍是归档", async () => {
    agentListState.agents = [makeAgent({ status: "published" })];
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "更多操作 客服助手" }));

    expect(await screen.findByRole("menuitem", { name: "归档" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "彻底删除" })).not.toBeInTheDocument();
  });

  it("输入完全一致的名称后才能确认，成功后调用 permanent 端点并关闭弹窗", async () => {
    deleteMock.mockResolvedValue(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    renderPage();

    const dialog = await openPermanentDeleteDialog(user);
    const confirm = within(dialog).getByRole("button", { name: "彻底删除" });
    const input = within(dialog).getByLabelText("请输入「客服助手」以确认");

    expect(confirm).toBeDisabled();
    await user.type(input, "客服助");
    expect(confirm).toBeDisabled();
    await user.type(input, "手");
    expect(confirm).toBeEnabled();

    await user.click(confirm);

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith("agent-definitions/agent-1/permanent");
    });
    await waitFor(() => {
      expect(notifyMock).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "success" }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("409 被阻塞时在弹窗内展示 problem detail 且保持打开", async () => {
    const detail = "仍被以下对象使用，请先处理：工作流「每日早报」；运行中的沙箱 1 个";
    deleteMock.mockRejectedValue(
      createProblemError(409, {
        type: "https://agentloom.dev/errors/agent-purge-blocked",
        detail,
        blockers: [{ kind: "workflow", id: "wf-1", name: "每日早报" }],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    const dialog = await openPermanentDeleteDialog(user);
    await user.type(within(dialog).getByLabelText("请输入「客服助手」以确认"), "客服助手");
    await user.click(within(dialog).getByRole("button", { name: "彻底删除" }));

    expect(await within(dialog).findByText(detail)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(notifyMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success" }),
    );
  });
});
