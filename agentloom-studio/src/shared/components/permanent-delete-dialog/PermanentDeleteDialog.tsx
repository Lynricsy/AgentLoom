import { useId, useState, type MouseEvent } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { resolveProblemDetail } from "@/shared/api/problemDetail";
import { Alert } from "@/shared/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Input } from "@/shared/ui/input";

export interface PermanentDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 被删除对象的名称；用户须原样输入后才能确认 */
  name: string;
  /** 随之一并删除的数据，逐项列给用户 */
  consequences: readonly string[];
  isPending: boolean;
  /** 执行删除；reject 时弹窗保持打开并在内展示 problem detail（如阻塞清单） */
  onConfirm: () => Promise<void>;
}

/** 彻底删除不可恢复：要求输入名称确认，失败原因留在弹窗内供用户阅读 */
export function PermanentDeleteDialog({
  open,
  onOpenChange,
  name,
  consequences,
  isPending,
  onConfirm,
}: PermanentDeleteDialogProps) {
  const inputId = useId();
  const [confirmName, setConfirmName] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);

  // 每次重新打开都从空输入开始；关闭时保留内容，避免退场动画中途闪变
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setConfirmName("");
      setErrorMessage(null);
    }
  }

  const nameMatches = confirmName === name;

  const handleConfirm = async (event: MouseEvent<HTMLButtonElement>) => {
    // 阻止 Action 默认关闭，由 onConfirm 成功后的调用方决定关闭
    event.preventDefault();
    setErrorMessage(null);
    try {
      await onConfirm();
    } catch (error) {
      setErrorMessage(resolveProblemDetail(error, "彻底删除失败"));
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>彻底删除「{name}」？</AlertDialogTitle>
        <AlertDialogDescription>
          此操作不可撤销，以下数据将一并永久删除：
        </AlertDialogDescription>
        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
          {consequences.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>

        <div className="mt-4 flex flex-col gap-1.5">
          <label
            htmlFor={inputId}
            className="text-xs font-medium text-foreground"
          >
            请输入「{name}」以确认
          </label>
          <Input
            id={inputId}
            value={confirmName}
            onChange={(event) => setConfirmName(event.target.value)}
            placeholder={name}
            autoComplete="off"
            disabled={isPending}
          />
        </div>

        {errorMessage ? (
          <Alert variant="error" role="alert" className="mt-4">
            {errorMessage}
          </Alert>
        ) : null}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>取消</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={(event) => void handleConfirm(event)}
            disabled={!nameMatches || isPending}
          >
            {isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
            彻底删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
