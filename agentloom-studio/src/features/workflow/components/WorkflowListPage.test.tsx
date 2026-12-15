import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { HTTPError } from "ky";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkflowDefinitionSummary } from "../types";
import { WorkflowListPage } from "./WorkflowListPage";

const { deleteMock, notifyMock, workflowListState } = vi.hoisted(() => ({
  deleteMock: vi.fn(),
  notifyMock: vi.fn(),
  workflowListState: { workflows: [] as unknown[] },
}));

vi.mock("@/shared/api/client", () => ({
  apiClient: {
    delete: (...args: unknown[]) => deleteMock(...args),
  },
  toSnakeBody: (value: unknown) => value,
}));

vi.mock("../api/workflowQueries", () => ({
  useWorkflowList: () => ({
    data: {
      data: workflowListState.workflows,
      meta: {
        page: 1,
        pageSize: 20,
        total: workflowListState.workflows.length,
        totalPages: 1,
      },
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

vi.mock("./CreateWorkflowDialog", () => ({
  CreateWorkflowDialog: () => null,
}));

function makeWorkflow(
  overrides: Partial<WorkflowDefinitionSummary>,
): WorkflowDefinitionSummary {
  return {
    id: "wf-1",
    name: "每日早报",
    description: "",
    status: "draft",
    publishedReleaseNumber: null,
    updatedAt: "2026-01-01T00:00:00Z",
    resourceSourceKind: "manual",
    ...overrides,
  } as WorkflowDefinitionSummary;
}

function createProblemError(status: number, problem: Record<string, unknown>) {
  const error = new HTTPError(
    new Response(null, { status }),
    new Request("http://localhost/api/v1/workflow-definitions/wf-1/permanent", {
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
      <WorkflowListPage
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
  await user.click(screen.getByRole("button", { name: "更多操作 每日早报" }));
  await user.click(await screen.findByRole("menuitem", { name: "彻底删除" }));
  return screen.findByRole("alertdialog");
}

describe("WorkflowListPage 彻底删除", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workflowListState.workflows = [makeWorkflow({ status: "archived" })];
  });

  it("已归档工作流的菜单只提供彻底删除，不再提供归档", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "更多操作 每日早报" }));

    expect(await screen.findByRole("menuitem", { name: "彻底删除" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "归档" })).not.toBeInTheDocument();
  });

  it("未归档工作流的菜单仍是归档", async () => {
    workflowListState.workflows = [makeWorkflow({ status: "published" })];
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("button", { name: "更多操作 每日早报" }));

    expect(await screen.findByRole("menuitem", { name: "归档" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "彻底删除" })).not.toBeInTheDocument();
  });

  it("输入完全一致的名称后才能确认，成功后调用 permanent 端点并关闭弹窗", async () => {
    deleteMock.mockResolvedValue(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    renderPage();

    const dialog = await openPermanentDeleteDialog(user);
    const confirm = within(dialog).getByRole("button", { name: "彻底删除" });
    const input = within(dialog).getByLabelText("请输入「每日早报」以确认");

    expect(confirm).toBeDisabled();
    await user.type(input, "每日早");
    expect(confirm).toBeDisabled();
    await user.type(input, "报");
    expect(confirm).toBeEnabled();

    await user.click(confirm);

    await waitFor(() => {
      expect(deleteMock).toHaveBeenCalledWith("workflow-definitions/wf-1/permanent");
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
    const detail = "仍被以下对象使用，请先处理：Agent「客服助手」的触发器 1 个";
    deleteMock.mockRejectedValue(
      createProblemError(409, {
        type: "https://agentloom.dev/errors/workflow-purge-blocked",
        detail,
        blockers: [{ kind: "agent", id: "agent-1", name: "客服助手" }],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    const dialog = await openPermanentDeleteDialog(user);
    await user.type(within(dialog).getByLabelText("请输入「每日早报」以确认"), "每日早报");
    await user.click(within(dialog).getByRole("button", { name: "彻底删除" }));

    expect(await within(dialog).findByText(detail)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(notifyMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success" }),
    );
  });
});
