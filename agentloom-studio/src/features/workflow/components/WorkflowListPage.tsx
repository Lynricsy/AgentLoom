import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  FolderSync,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import { ResourceSourceCategoryTabs } from "@/shared/components";
import { Collapse } from "@/shared/components/collapse/Collapse";
import { EntityIcon } from "@/shared/components/entity-icon";
import { EmptyState } from "@/shared/components/empty-state/EmptyState";
import { PageContainer } from "@/shared/components/page-container";
import { PageHeader } from "@/shared/components/page-header/PageHeader";
import { PermanentDeleteDialog } from "@/shared/components/permanent-delete-dialog";
import { convertResourceSourceToManual } from "@/shared/api/resourceSourceApi";
import {
  getResourceSourceLabel,
  type ResourceSourceKind,
} from "@/shared/lib/resourceSource";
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
import { useToast } from "@/shared/ui/toast";
import { formatRelativeTime } from "@/features/canvas";
import { usePermanentlyDeleteWorkflow } from "../api/versionMutations";
import { useExportWorkflow } from "../api/workflowMutations";
import { useWorkflowList } from "../api/workflowQueries";
import { downloadWorkflowExport } from "../lib/workflowExportImport";
import { WORKFLOW_STATUS_META } from "../lib/status";
import { useWorkflowStore } from "../stores/workflowStore";
import { CreateWorkflowDialog } from "./CreateWorkflowDialog";
import { ArchiveDialog } from "./ArchiveDialog";
import type { WorkflowDefinitionSummary } from "../types";
import type { WorkflowListSearch } from "../lib/workflowListSearch";

type ViewMode = "grid" | "list";

/** Radix Select 不接受空串 value，用哨兵值表示「不过滤」 */
const ANY_STATUS = "__any__";

const STATUS_OPTIONS = [
  { value: ANY_STATUS, label: "全部状态" },
  { value: "draft", label: "草稿" },
  { value: "published", label: "已发布" },
  { value: "archived", label: "已归档" },
] as const;

/** 工作流列表统一使用编排类别色，与画布 routing 节点同源 */
const WORKFLOW_TONE = "var(--color-node-routing)";

const WORKFLOW_PURGE_CONSEQUENCES = [
  "全部版本",
  "执行记录",
  "触发器",
  "分享链接",
] as const;

/** 已发布工作流展示发布版本号；未发布只有草稿快照 */
function getWorkflowReleaseLabel(workflow: WorkflowDefinitionSummary): string {
  if (workflow.status !== "published") {
    return "快照";
  }

  return `v${String(workflow.publishedReleaseNumber ?? 1)}`;
}

interface WorkflowRowActionsProps {
  workflow: WorkflowDefinitionSummary;
  onEdit: (workflow: WorkflowDefinitionSummary) => void;
  onExport: (workflow: WorkflowDefinitionSummary) => void;
  onArchive: (workflow: WorkflowDefinitionSummary) => void;
  onPermanentDelete: (workflow: WorkflowDefinitionSummary) => void;
  onConvertSource: (workflow: WorkflowDefinitionSummary) => void;
}

/** hover 快捷操作：编辑 / 导出常驻按钮 + 低频项收进菜单 */
const WorkflowRowActions = memo(function WorkflowRowActions({
  workflow,
  onEdit,
  onExport,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: WorkflowRowActionsProps) {
  const sourceKind = workflow.resourceSourceKind;

  return (
    <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`编辑 ${workflow.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onEdit(workflow);
        }}
      >
        <Edit3 />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`导出 ${workflow.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onExport(workflow);
        }}
      >
        <Download />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`更多操作 ${workflow.name}`}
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
                  onConvertSource(workflow);
                }}
              >
                <FolderSync className="h-4 w-4" />
                转为自己创建
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          ) : null}
          {workflow.status === "archived" ? (
            <DropdownMenuItem
              destructive
              onClick={(event) => {
                event.stopPropagation();
                onPermanentDelete(workflow);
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
                onArchive(workflow);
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

interface WorkflowCardProps {
  workflow: WorkflowDefinitionSummary;
  selected: boolean;
  batchMode: boolean;
  onSelect: (id: string) => void;
  onClick: (workflow: WorkflowDefinitionSummary) => void;
  onEdit: (workflow: WorkflowDefinitionSummary) => void;
  onExport: (workflow: WorkflowDefinitionSummary) => void;
  onArchive: (workflow: WorkflowDefinitionSummary) => void;
  onPermanentDelete: (workflow: WorkflowDefinitionSummary) => void;
  onConvertSource: (workflow: WorkflowDefinitionSummary) => void;
}

const WorkflowCard = memo(function WorkflowCard({
  workflow,
  selected,
  batchMode,
  onSelect,
  onClick,
  onEdit,
  onExport,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: WorkflowCardProps) {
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
            backgroundColor: `color-mix(in srgb, ${WORKFLOW_TONE} 14%, transparent)`,
            color: WORKFLOW_TONE,
          }}
        >
          <EntityIcon icon={workflow.icon} fallback={Workflow} size={20} />
        </span>

        <div className="flex items-center gap-2">
          <StatusBadge tone={WORKFLOW_STATUS_META[workflow.status].tone} dot>
            {WORKFLOW_STATUS_META[workflow.status].label}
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
              onCheckedChange={() => onSelect(workflow.id)}
              aria-label={`选择 ${workflow.name}`}
              onClick={(event) => event.stopPropagation()}
            />
          </span>
        </div>
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="truncate text-sm font-semibold text-foreground">
          {/* 标题按钮拉伸覆盖整张卡片，保证唯一可访问名同时整卡可点 */}
          <Button
            variant="ghost"
            className="block h-auto max-w-full truncate rounded-sm p-0 font-semibold hover:bg-transparent active:scale-100 after:absolute after:inset-0 after:rounded-lg"
            onClick={() => onClick(workflow)}
          >
            {workflow.name}
          </Button>
        </h3>
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {workflow.description || "暂无描述"}
        </p>
      </div>

      <div className="flex h-8 items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 truncate text-xs text-muted-foreground">
            <Clock className="size-3 shrink-0" />
            {formatRelativeTime(new Date(workflow.updatedAt))}
          </span>
          <Badge variant="outline" size="sm">
            {getWorkflowReleaseLabel(workflow)}
          </Badge>
        </span>

        <span className="relative z-10 shrink-0">
          <WorkflowRowActions
            workflow={workflow}
            onEdit={onEdit}
            onExport={onExport}
            onArchive={onArchive}
            onPermanentDelete={onPermanentDelete}
            onConvertSource={onConvertSource}
          />
        </span>
      </div>
    </Card>
  );
});

type WorkflowListItemProps = WorkflowCardProps;

const WorkflowListItem = memo(function WorkflowListItem({
  workflow,
  selected,
  batchMode,
  onSelect,
  onClick,
  onEdit,
  onExport,
  onArchive,
  onPermanentDelete,
  onConvertSource,
}: WorkflowListItemProps) {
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
          onCheckedChange={() => onSelect(workflow.id)}
          aria-label={`选择 ${workflow.name}`}
          onClick={(event) => event.stopPropagation()}
        />
      </span>

      <span
        aria-hidden
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
        style={{
          backgroundColor: `color-mix(in srgb, ${WORKFLOW_TONE} 14%, transparent)`,
          color: WORKFLOW_TONE,
        }}
      >
        <EntityIcon icon={workflow.icon} fallback={Workflow} size={16} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 truncate text-sm font-semibold text-foreground">
            <Button
              variant="ghost"
              className="block h-auto max-w-full truncate rounded-sm p-0 font-semibold hover:bg-transparent active:scale-100 after:absolute after:inset-0 after:rounded-lg"
              onClick={() => onClick(workflow)}
            >
              {workflow.name}
            </Button>
          </h3>
          <Badge variant="outline" size="sm">
            {getWorkflowReleaseLabel(workflow)}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {workflow.description || "暂无描述"}
        </p>
      </div>

      <div className="hidden shrink-0 items-center gap-3 sm:flex">
        <StatusBadge tone={WORKFLOW_STATUS_META[workflow.status].tone} dot>
          {WORKFLOW_STATUS_META[workflow.status].label}
        </StatusBadge>
        <span className="hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
          <Clock className="size-3" />
          {formatRelativeTime(new Date(workflow.updatedAt))}
        </span>
      </div>

      <div className="relative z-10 shrink-0">
        <WorkflowRowActions
          workflow={workflow}
          onEdit={onEdit}
          onExport={onExport}
          onArchive={onArchive}
          onPermanentDelete={onPermanentDelete}
          onConvertSource={onConvertSource}
        />
      </div>
    </Card>
  );
});

function WorkflowCardSkeleton() {
  return (
    <Card className="flex h-full flex-col gap-3 p-4">
      <div className="flex items-start justify-between">
        <Skeleton className="size-10 rounded-lg" />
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

function WorkflowListItemSkeleton() {
  return (
    <Card className="flex items-center gap-3 px-4 py-3">
      <Skeleton className="size-9 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-5 w-2/5 rounded" />
        <Skeleton className="mt-0.5 h-4 w-3/5 rounded" />
      </div>
      <Skeleton className="hidden h-5 w-14 rounded-full sm:block" />
    </Card>
  );
}

interface WorkflowListPageProps {
  filters: WorkflowListSearch;
  onFiltersChange: (filters: Partial<WorkflowListSearch>) => void;
  onPageChange: (page: number) => void;
}

export function WorkflowListPage({
  filters,
  onFiltersChange,
  onPageChange,
}: WorkflowListPageProps) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const selectedWorkflowIds = useWorkflowStore((s) => s.selectedWorkflowIds);
  const toggleSelection = useWorkflowStore((s) => s.toggleSelection);
  const selectAll = useWorkflowStore((s) => s.selectAll);
  const clearSelection = useWorkflowStore((s) => s.clearSelection);

  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [searchInput, setSearchInput] = useState(filters.search);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<WorkflowDefinitionSummary | null>(
    null,
  );
  /** 归档弹窗退场期间 archiveTarget 已置空，用最近一次目标继续渲染 */
  const lastArchiveTargetRef = useRef<WorkflowDefinitionSummary | null>(null);
  if (archiveTarget) lastArchiveTargetRef.current = archiveTarget;
  const [purgeTarget, setPurgeTarget] =
    useState<WorkflowDefinitionSummary | null>(null);
  /** 彻底删除弹窗退场期间 purgeTarget 已置空，用最近一次目标继续渲染 */
  const lastPurgeTargetRef = useRef<WorkflowDefinitionSummary | null>(null);
  if (purgeTarget) lastPurgeTargetRef.current = purgeTarget;
  const permanentlyDeleteWorkflow = usePermanentlyDeleteWorkflow(
    lastPurgeTargetRef.current?.id ?? "",
  );

  const exportWorkflow = useExportWorkflow();
  useEffect(() => {
    setSearchInput(filters.search);
  }, [filters.search]);

  const { data, isLoading, isError, refetch } = useWorkflowList({
    page: filters.page,
    pageSize: filters.pageSize,
    status: filters.status || undefined,
    search: filters.search || undefined,
    sourceKind: filters.sourceKind,
  });

  const workflows = useMemo(() => data?.data ?? [], [data?.data]);
  const meta = data?.meta;

  const batchMode = selectedWorkflowIds.size > 0;

  useEffect(() => {
    if (!isError) return;
    notify({
      title: "加载失败",
      description: "工作流列表拉取失败，请稍后重试",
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

  const handleWorkflowClick = useCallback(
    (workflow: WorkflowDefinitionSummary) => {
      navigate({
        to: "/workflows/$workflowId",
        params: { workflowId: workflow.id },
      });
    },
    [navigate],
  );

  const handleEdit = useCallback(
    (workflow: WorkflowDefinitionSummary) => {
      navigate({
        to: "/workflows/$workflowId",
        params: { workflowId: workflow.id },
      });
    },
    [navigate],
  );

  const handleExport = useCallback(
    async (workflow: WorkflowDefinitionSummary) => {
      try {
        const data = await exportWorkflow.mutateAsync(workflow.id);
        downloadWorkflowExport(data, workflow.slug);
        notify({ description: "工作流导出成功", variant: "success" });
      } catch {
        notify({
          title: "导出失败",
          description: "请稍后重试",
          variant: "error",
        });
      }
    },
    [exportWorkflow, notify],
  );

  const handleArchive = useCallback((workflow: WorkflowDefinitionSummary) => {
    setArchiveTarget(workflow);
  }, []);

  const handlePermanentDelete = useCallback(
    (workflow: WorkflowDefinitionSummary) => {
      setPurgeTarget(workflow);
    },
    [],
  );

  /** 失败时抛给弹窗，由弹窗在内展示阻塞原因 */
  const handleConfirmPermanentDelete = useCallback(async () => {
    if (!purgeTarget) return;
    await permanentlyDeleteWorkflow.mutateAsync();
    notify({
      title: "彻底删除成功",
      description: `工作流「${purgeTarget.name}」已彻底删除`,
      variant: "success",
    });
    setPurgeTarget(null);
  }, [purgeTarget, permanentlyDeleteWorkflow, notify]);

  const handleConvertSource = useCallback(
    async (workflow: WorkflowDefinitionSummary) => {
      try {
        await convertResourceSourceToManual("workflow_definition", workflow.id);
        await refetch();
        notify({ description: "已转为自己创建", variant: "success" });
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

  const handleSelectAll = useCallback(() => {
    if (selectedWorkflowIds.size === workflows.length) {
      clearSelection();
    } else {
      selectAll(workflows.map((w) => w.id));
    }
  }, [clearSelection, selectAll, selectedWorkflowIds.size, workflows]);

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
          title="工作流"
          description="管理和配置你的工作流"
          icon={Workflow}
          tone={WORKFLOW_TONE}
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
              placeholder="搜索工作流…"
              value={searchInput}
              onChange={(e) => handleSearch(e.target.value)}
              className="pl-9"
              aria-label="搜索工作流"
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
                  selectedWorkflowIds.size === workflows.length
                    ? true
                    : selectedWorkflowIds.size > 0
                      ? "indeterminate"
                      : false
                }
                onCheckedChange={handleSelectAll}
                aria-label="全选"
              />
              <span className="text-sm text-foreground">
                已选择 {selectedWorkflowIds.size} 项
              </span>
              <div className="flex-1" />
              <Button variant="ghost" size="sm" onClick={clearSelection}>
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
              <WorkflowCardSkeleton key={`skeleton-${String(i)}`} />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <WorkflowListItemSkeleton key={`skeleton-${String(i)}`} />
            ))}
          </div>
        )
      ) : workflows.length === 0 ? (
        <EmptyState
          icon={isFiltered ? Search : Workflow}
          tone={WORKFLOW_TONE}
          title={
            isFiltered
              ? "没有找到匹配的工作流"
              : `还没有${getResourceSourceLabel(filters.sourceKind)}的工作流`
          }
          description={
            isFiltered
              ? "换个关键词或状态筛选试试"
              : "工作流把触发器、模型与工具编排成一条可执行链路"
          }
          action={
            !isFiltered && filters.sourceKind === "manual" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCreateDialogOpen(true)}
              >
                <Plus />
                创建第一个工作流
              </Button>
            ) : null
          }
        />
      ) : viewMode === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {workflows.map((workflow, i) => (
            <motion.div key={workflow.id} {...staggerList(i)}>
              <WorkflowCard
                workflow={workflow}
                selected={selectedWorkflowIds.has(workflow.id)}
                batchMode={batchMode}
                onSelect={toggleSelection}
                onClick={handleWorkflowClick}
                onEdit={handleEdit}
                onExport={handleExport}
                onArchive={handleArchive}
                onPermanentDelete={handlePermanentDelete}
                onConvertSource={handleConvertSource}
              />
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {workflows.map((workflow, i) => (
            <motion.div key={workflow.id} {...staggerList(i)}>
              <WorkflowListItem
                workflow={workflow}
                selected={selectedWorkflowIds.has(workflow.id)}
                batchMode={batchMode}
                onSelect={toggleSelection}
                onClick={handleWorkflowClick}
                onEdit={handleEdit}
                onExport={handleExport}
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

      <CreateWorkflowDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
      />

      <ArchiveDialog
        open={archiveTarget !== null}
        workflowId={lastArchiveTargetRef.current?.id ?? ""}
        onOpenChange={(open) => {
          if (!open) setArchiveTarget(null);
        }}
      />

      <PermanentDeleteDialog
        open={purgeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPurgeTarget(null);
        }}
        name={lastPurgeTargetRef.current?.name ?? ""}
        consequences={WORKFLOW_PURGE_CONSEQUENCES}
        isPending={permanentlyDeleteWorkflow.isPending}
        onConfirm={handleConfirmPermanentDelete}
      />
    </PageContainer>
  );
}
