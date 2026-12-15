import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import {
  Archive,
  Bot,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  FolderSync,
  LayoutGrid,
  List,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { ResourceSourceCategoryTabs } from "@/shared/components";
import { Collapse } from "@/shared/components/collapse/Collapse";
import { EntityIcon } from "@/shared/components/entity-icon";
import { EmptyState } from "@/shared/components/empty-state/EmptyState";
import { PageContainer } from "@/shared/components/page-container";
import { PageHeader } from "@/shared/components/page-header/PageHeader";
import { PermanentDeleteDialog } from "@/shared/components/permanent-delete-dialog";
import { formatNumber } from "@/shared/lib/format";
import { staggerList } from "@/shared/lib/motion";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Checkbox } from "@/shared/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Skeleton } from "@/shared/ui/skeleton";
import { StatusBadge } from "@/shared/ui/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogFooter,
} from "@/shared/ui/alert-dialog";
import { convertResourceSourceToManual } from "@/shared/api/resourceSourceApi";
import {
  getResourceSourceLabel,
  type ResourceSourceKind,
} from "@/shared/lib/resourceSource";
import { useToast } from "@/shared/ui/toast";
import { formatRelativeTime } from "@/features/canvas";
import { useAgentList } from "../api/agentQueries";
import {
  useDeleteAgent,
  usePermanentlyDeleteAgent,
} from "../api/agentMutations";
import { useAgentStore } from "../stores/agentStore";
import { CreateOrchestrationDialog } from "./CreateOrchestrationDialog";
import { AGENT_STATUS_META } from "../lib/status";
import type { AgentDefinitionSummary } from "../types";
import type { AgentListSearch } from "../lib/agentListSearch";

type ViewMode = "grid" | "list";

/** Radix Select 不接受空串 value，用哨兵值表示「不过滤」 */
const ANY_STATUS = "__any__";

const STATUS_OPTIONS = [
  { value: ANY_STATUS, label: "全部状态" },
  { value: "draft", label: "草稿" },
  { value: "published", label: "已发布" },
  { value: "archived", label: "已归档" },
] as const;

/** Agent 列表统一使用 agent 类别色，与画布 agent 节点同源 */
const AGENT_TONE = "var(--color-node-agent)";

const AGENT_PURGE_CONSEQUENCES = [
  "全部版本",
  "对话记录",
  "API Key",
  "分享链接",
] as const;

/** 已发布 Agent 展示发布版本号；未发布只有草稿快照 */
function getAgentReleaseLabel(agent: AgentDefinitionSummary): string {
  if (agent.status !== "published") {
    return "快照";
  }

  return `v${String(agent.version)}`;
}

interface AgentRowActionsProps {
  agent: AgentDefinitionSummary;
  onEdit: (agent: AgentDefinitionSummary) => void;
  onArchive: (agent: AgentDefinitionSummary) => void;
  onPermanentDelete: (agent: AgentDefinitionSummary) => void;
  onConvertSource: (agent: AgentDefinitionSummary) => void;
}

/** hover 快捷操作：编排编辑常驻按钮 + 低频项收进菜单 */
const AgentRowActions = memo(function AgentRowActions({
  agent,
  onEdit,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: AgentRowActionsProps) {
  const sourceKind = agent.resourceSourceKind ?? "manual";

  return (
    <div className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`编辑 ${agent.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onEdit(agent);
        }}
      >
        <Edit3 />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`更多操作 ${agent.name}`}
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {sourceKind === "share_imported" ? (
            <>
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation();
                  onConvertSource(agent);
                }}
              >
                <FolderSync className="h-4 w-4" />
                转为自己创建
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {agent.status === "archived" ? (
            <DropdownMenuItem
              destructive
              onClick={(event) => {
                event.stopPropagation();
                onPermanentDelete(agent);
              }}
            >
              <Trash2 className="h-4 w-4" />
              彻底删除
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              destructive
              onClick={(event) => {
                event.stopPropagation();
                onArchive(agent);
              }}
            >
              <Archive className="h-4 w-4" />
              归档
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
});

interface AgentCardProps {
  agent: AgentDefinitionSummary;
  selected: boolean;
  batchMode: boolean;
  onSelect: (id: string) => void;
  onClick: (agent: AgentDefinitionSummary) => void;
  onEdit: (agent: AgentDefinitionSummary) => void;
  onArchive: (agent: AgentDefinitionSummary) => void;
  onPermanentDelete: (agent: AgentDefinitionSummary) => void;
  onConvertSource: (agent: AgentDefinitionSummary) => void;
}

const AgentCard = memo(function AgentCard({
  agent,
  selected,
  batchMode,
  onSelect,
  onClick,
  onEdit,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: AgentCardProps) {
  return (
    <Card
      interactive
      className={cn(
        "group relative flex h-full flex-col gap-3 p-4",
        selected && "border-primary shadow-md",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          aria-hidden
          className="grid h-10 w-10 shrink-0 place-items-center rounded-lg"
          style={{
            backgroundColor: `color-mix(in srgb, ${AGENT_TONE} 14%, transparent)`,
            color: AGENT_TONE,
          }}
        >
          <EntityIcon icon={agent.icon} fallback={Bot} size={20} />
        </span>

        <div className="flex items-center gap-2">
          <StatusBadge tone={AGENT_STATUS_META[agent.status].tone} dot>
            {AGENT_STATUS_META[agent.status].label}
          </StatusBadge>
          <span
            className={cn(
              "z-10 transition-opacity",
              batchMode
                ? "opacity-100"
                : "opacity-0 focus-within:opacity-100 group-hover:opacity-100",
            )}
          >
            <Checkbox
              checked={selected}
              onCheckedChange={() => onSelect(agent.id)}
              aria-label={`选择 ${agent.name}`}
              onClick={(event) => event.stopPropagation()}
            />
          </span>
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="min-w-0 text-sm font-semibold text-foreground">
          {/* 标题按钮拉伸覆盖整张卡片，保证唯一可访问名同时整卡可点 */}
          <Button
            variant="link"
            className="h-auto min-w-0 max-w-full p-0 text-sm font-semibold text-foreground after:absolute after:inset-0 after:rounded-lg hover:no-underline"
            onClick={() => onClick(agent)}
          >
            <span className="truncate">{agent.name}</span>
          </Button>
        </h3>
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {agent.description || "暂无描述"}
        </p>
      </div>

      <div className="flex h-8 items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 truncate text-xs text-muted-foreground">
            <Clock className="h-3 w-3 shrink-0" />
            {formatRelativeTime(new Date(agent.updatedAt))}
          </span>
          <Badge variant="outline" size="sm">
            {getAgentReleaseLabel(agent)}
          </Badge>
        </span>

        <span className="relative z-10 shrink-0">
          <AgentRowActions
            agent={agent}
            onEdit={onEdit}
            onArchive={onArchive}
            onPermanentDelete={onPermanentDelete}
            onConvertSource={onConvertSource}
          />
        </span>
      </div>
    </Card>
  );
});

type AgentListItemProps = AgentCardProps;

const AgentListItem = memo(function AgentListItem({
  agent,
  selected,
  batchMode,
  onSelect,
  onClick,
  onEdit,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: AgentListItemProps) {
  return (
    <Card
      interactive
      className={cn(
        "group relative flex items-center gap-3 px-4 py-3",
        selected && "border-primary shadow-md",
      )}
    >
      <span
        className={cn(
          "z-10 shrink-0 transition-opacity",
          batchMode
            ? "opacity-100"
            : "opacity-0 focus-within:opacity-100 group-hover:opacity-100",
        )}
      >
        <Checkbox
          checked={selected}
          onCheckedChange={() => onSelect(agent.id)}
          aria-label={`选择 ${agent.name}`}
          onClick={(event) => event.stopPropagation()}
        />
      </span>

      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
        style={{
          backgroundColor: `color-mix(in srgb, ${AGENT_TONE} 14%, transparent)`,
          color: AGENT_TONE,
        }}
      >
        <EntityIcon icon={agent.icon} fallback={Bot} size={16} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 text-sm font-semibold text-foreground">
            <Button
              variant="link"
              className="h-auto min-w-0 max-w-full p-0 text-sm font-semibold text-foreground after:absolute after:inset-0 after:rounded-lg hover:no-underline"
              onClick={() => onClick(agent)}
            >
              <span className="truncate">{agent.name}</span>
            </Button>
          </h3>
          <Badge variant="outline" size="sm">
            {getAgentReleaseLabel(agent)}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {agent.description || "暂无描述"}
        </p>
      </div>

      <div className="hidden shrink-0 items-center gap-3 sm:flex">
        <StatusBadge tone={AGENT_STATUS_META[agent.status].tone} dot>
          {AGENT_STATUS_META[agent.status].label}
        </StatusBadge>
        <span className="hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
          <Clock className="h-3 w-3" />
          {formatRelativeTime(new Date(agent.updatedAt))}
        </span>
      </div>

      <div className="relative z-10 shrink-0">
        <AgentRowActions
          agent={agent}
          onEdit={onEdit}
          onArchive={onArchive}
          onPermanentDelete={onPermanentDelete}
          onConvertSource={onConvertSource}
        />
      </div>
    </Card>
  );
});

/** 骨架与 AgentCard 同结构同高：图标行 + 标题 + 两行描述 + h-8 底栏 */
function AgentCardSkeleton() {
  return (
    <Card className="flex h-full flex-col gap-3 p-4">
      <div className="flex items-start justify-between">
        <Skeleton className="h-10 w-10 rounded-lg" />
        <Skeleton className="h-5 w-14 rounded-full" />
      </div>
      <div className="flex-1 space-y-1">
        <Skeleton className="h-5 w-3/5 rounded" />
        <div className="flex flex-col gap-1 py-0.5">
          <Skeleton className="h-3 w-full rounded" />
          <Skeleton className="h-3 w-4/5 rounded" />
        </div>
      </div>
      <div className="flex h-8 items-center justify-between">
        <Skeleton className="h-3 w-20 rounded" />
        <Skeleton className="h-3 w-10 rounded" />
      </div>
    </Card>
  );
}

/** 列表模式骨架，与 AgentListItem 同高 */
function AgentListItemSkeleton() {
  return (
    <Card className="flex items-center gap-3 px-4 py-3">
      <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-5 w-2/5 rounded" />
        <Skeleton className="mt-0.5 h-4 w-3/5 rounded" />
      </div>
      <Skeleton className="hidden h-5 w-14 rounded-full sm:block" />
    </Card>
  );
}

interface AgentListPageProps {
  filters: AgentListSearch;
  onFiltersChange: (filters: Partial<AgentListSearch>) => void;
  onPageChange: (page: number) => void;
}

export function AgentListPage({
  filters,
  onFiltersChange,
  onPageChange,
}: AgentListPageProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const selectedAgentIds = useAgentStore((s) => s.selectedAgentIds);
  const toggleAgentSelection = useAgentStore((s) => s.toggleAgentSelection);
  const selectAllAgents = useAgentStore((s) => s.selectAllAgents);
  const clearAgentSelection = useAgentStore((s) => s.clearAgentSelection);

  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [searchInput, setSearchInput] = useState(filters.search);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<AgentDefinitionSummary | null>(
    null,
  );
  /** 关闭时 archiveTarget 先置空，退场动画期间仍展示最后一次目标的名称 */
  const lastArchiveTargetRef = useRef<AgentDefinitionSummary | null>(null);
  if (archiveTarget) lastArchiveTargetRef.current = archiveTarget;
  const [purgeTarget, setPurgeTarget] =
    useState<AgentDefinitionSummary | null>(null);
  /** 彻底删除弹窗退场期间 purgeTarget 已置空，用最近一次目标继续渲染 */
  const lastPurgeTargetRef = useRef<AgentDefinitionSummary | null>(null);
  if (purgeTarget) lastPurgeTargetRef.current = purgeTarget;

  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  const archiveAgent = useDeleteAgent();
  const permanentlyDeleteAgent = usePermanentlyDeleteAgent();

  const { data, isLoading, isError, refetch } = useAgentList({
    page: filters.page,
    pageSize: filters.pageSize,
    status: filters.status || undefined,
    search: filters.search || undefined,
    sourceKind: filters.sourceKind,
  });

  const agents = useMemo(() => data?.data ?? [], [data?.data]);
  const meta = data?.meta;

  const batchMode = selectedAgentIds.size > 0;

  useEffect(() => {
    if (!isError) return;
    notify({
      title: "加载失败",
      description: "Agent 列表拉取失败，请稍后重试",
      variant: "error",
    });
  }, [isError, notify]);

  const handleSearch = useCallback(
    (value: string) => {
      setSearchInput(value);
      onFiltersChange({ search: value });
    },
    [onFiltersChange],
  );

  const handleStatusFilter = useCallback(
    (value: string) => {
      onFiltersChange({ status: value === ANY_STATUS ? "" : value });
    },
    [onFiltersChange],
  );

  const handleSourceKindChange = useCallback(
    (value: ResourceSourceKind) => {
      onFiltersChange({ sourceKind: value });
    },
    [onFiltersChange],
  );

  const handleAgentClick = useCallback(
    (agent: AgentDefinitionSummary) => {
      navigate({
        to: "/agents/$agentId/conversations/new",
        params: { agentId: agent.id },
      });
    },
    [navigate],
  );

  const handleEdit = useCallback(
    (agent: AgentDefinitionSummary) => {
      navigate({ to: "/agents/$agentId", params: { agentId: agent.id } });
    },
    [navigate],
  );

  const handleArchive = useCallback((agent: AgentDefinitionSummary) => {
    setArchiveTarget(agent);
  }, []);

  const handlePermanentDelete = useCallback(
    (agent: AgentDefinitionSummary) => {
      setPurgeTarget(agent);
    },
    [],
  );

  const handleConvertSource = useCallback(
    async (agent: AgentDefinitionSummary) => {
      try {
        await convertResourceSourceToManual("agent_definition", agent.id);
        notify({ description: "已转为自己创建", variant: "success" });
        await refetch();
      } catch {
        notify({
          title: "转换失败",
          description: "请稍后重试",
          variant: "error",
        });
      }
    },
    [notify, refetch],
  );

  const handleConfirmArchive = useCallback(async () => {
    if (!archiveTarget) return;
    try {
      await archiveAgent.mutateAsync(archiveTarget.id);
      notify({ description: "Agent 已归档", variant: "success" });
      setArchiveTarget(null);
    } catch {
      notify({
        title: "归档失败",
        description: "请稍后重试",
        variant: "error",
      });
    }
  }, [archiveTarget, archiveAgent, notify]);

  /** 失败时抛给弹窗，由弹窗在内展示阻塞原因 */
  const handleConfirmPermanentDelete = useCallback(async () => {
    if (!purgeTarget) return;
    await permanentlyDeleteAgent.mutateAsync(purgeTarget.id);
    notify({
      description: `Agent「${purgeTarget.name}」已彻底删除`,
      variant: "success",
    });
    setPurgeTarget(null);
  }, [purgeTarget, permanentlyDeleteAgent, notify]);

  const handleSelectAll = useCallback(() => {
    if (selectedAgentIds.size === agents.length) {
      clearAgentSelection();
    } else {
      selectAllAgents(agents.map((a) => a.id));
    }
  }, [clearAgentSelection, selectAllAgents, selectedAgentIds.size, agents]);

  const handlePrevPage = useCallback(() => {
    if (filters.page > 1) {
      onPageChange(filters.page - 1);
    }
  }, [filters.page, onPageChange]);

  const handleNextPage = useCallback(() => {
    if (meta && filters.page < meta.totalPages) {
      onPageChange(filters.page + 1);
    }
  }, [filters.page, meta, onPageChange]);

  const isFiltered = Boolean(filters.search || filters.status);

  return (
    <PageContainer>
      <div className="flex flex-col gap-4">
        <PageHeader
          title="Agent"
          description="管理和配置你的智能体"
          icon={Bot}
          tone={AGENT_TONE}
          actions={
            <Button onClick={() => setCreateDialogOpen(true)}>
              <Plus />
              新建
            </Button>
          }
        />

        <ResourceSourceCategoryTabs
          value={filters.sourceKind}
          onChange={handleSourceKindChange}
        />

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="relative min-w-0 flex-1 basis-full sm:basis-0">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground"
            />
            <Input
              placeholder="搜索 Agent…"
              value={searchInput}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-9"
              aria-label="搜索 Agent"
            />
          </div>

          <Select
            value={filters.status || ANY_STATUS}
            onValueChange={handleStatusFilter}
          >
            <SelectTrigger className="w-36" aria-label="状态筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex h-9 items-center gap-0.5 rounded-md border border-border p-0.5">
            <Button
              variant={viewMode === "grid" ? "secondary" : "ghost"}
              size="icon-xs"
              onClick={() => setViewMode("grid")}
              aria-label="网格视图"
              aria-pressed={viewMode === "grid"}
            >
              <LayoutGrid />
            </Button>
            <Button
              variant={viewMode === "list" ? "secondary" : "ghost"}
              size="icon-xs"
              onClick={() => setViewMode("list")}
              aria-label="列表视图"
              aria-pressed={viewMode === "list"}
            >
              <List />
            </Button>
          </div>
        </div>

        {/* -mt-4 抵消父级 gap，由内层 pt-4 随高度一起展开，避免出现瞬间多出 16px */}
        <Collapse open={batchMode} className="-mt-4">
          <div className="pt-4">
            <div className="flex items-center gap-3 rounded-lg bg-primary/5 px-3 py-2">
              <Checkbox
                checked={
                  selectedAgentIds.size === agents.length
                    ? true
                    : selectedAgentIds.size > 0
                      ? "indeterminate"
                      : false
                }
                onCheckedChange={handleSelectAll}
                aria-label="全选"
              />
              <span className="text-sm text-foreground">
                已选择 {selectedAgentIds.size} 项
              </span>
              <div className="flex-1" />
              <Button variant="ghost" size="sm" onClick={clearAgentSelection}>
                <X />
                取消选择
              </Button>
            </div>
          </div>
        </Collapse>
      </div>

      {isLoading ? (
        viewMode === "grid" ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <AgentCardSkeleton key={`skeleton-${String(i)}`} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <AgentListItemSkeleton key={`skeleton-${String(i)}`} />
            ))}
          </div>
        )
      ) : agents.length === 0 ? (
        <EmptyState
          icon={isFiltered ? Search : MessageSquare}
          tone={AGENT_TONE}
          title={
            isFiltered
              ? "没有找到匹配的 Agent"
              : `还没有${getResourceSourceLabel(filters.sourceKind)}的 Agent`
          }
          description={
            isFiltered
              ? "换个关键词或状态筛选试试"
              : "Agent 把模型、工具与记忆编排成可对话的智能体"
          }
          action={
            !isFiltered && filters.sourceKind === "manual" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCreateDialogOpen(true)}
              >
                <Plus />
                创建第一个 Agent
              </Button>
            ) : null
          }
        />
      ) : viewMode === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {agents.map((agent, i) => (
            <motion.div key={agent.id} {...staggerList(i)}>
              <AgentCard
                agent={agent}
                selected={selectedAgentIds.has(agent.id)}
                batchMode={batchMode}
                onSelect={toggleAgentSelection}
                onClick={handleAgentClick}
                onEdit={handleEdit}
                onArchive={handleArchive}
                onPermanentDelete={handlePermanentDelete}
                onConvertSource={handleConvertSource}
              />
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {agents.map((agent, i) => (
            <motion.div key={agent.id} {...staggerList(i)}>
              <AgentListItem
                agent={agent}
                selected={selectedAgentIds.has(agent.id)}
                batchMode={batchMode}
                onSelect={toggleAgentSelection}
                onClick={handleAgentClick}
                onEdit={handleEdit}
                onArchive={handleArchive}
                onPermanentDelete={handlePermanentDelete}
                onConvertSource={handleConvertSource}
              />
            </motion.div>
          ))}
        </div>
      )}

      {meta && meta.totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-border pt-4">
          <span className="text-xs tabular-nums text-muted-foreground">
            共 {formatNumber(meta.total)} 个 · 第 {meta.page}/{meta.totalPages} 页
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handlePrevPage}
              disabled={filters.page <= 1}
              aria-label="上一页"
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={handleNextPage}
              disabled={filters.page >= meta.totalPages}
              aria-label="下一页"
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      )}

      <CreateOrchestrationDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
      />

      <AlertDialog
        open={archiveTarget !== null}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>确认归档</AlertDialogTitle>
          <AlertDialogDescription>
            确定要归档 Agent &ldquo;{lastArchiveTargetRef.current?.name}&rdquo;
            吗？归档后 Agent 将变为只读，无法再编辑或发布，之后可在「已归档」中彻底删除。
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleConfirmArchive}
              disabled={archiveAgent.isPending}
            >
              {archiveAgent.isPending && <Loader2 className="animate-spin" />}
              归档
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PermanentDeleteDialog
        open={purgeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPurgeTarget(null);
        }}
        name={lastPurgeTargetRef.current?.name ?? ""}
        consequences={AGENT_PURGE_CONSEQUENCES}
        isPending={permanentlyDeleteAgent.isPending}
        onConfirm={handleConfirmPermanentDelete}
      />
    </PageContainer>
  );
}
