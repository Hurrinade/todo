import { ChevronRight, RotateCcw, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useModal, useT } from "@/hooks";
import { queueCompletedAction } from "@/lib/todo-sync";
import { useTodoErrorStore } from "@/stores";
import type { TodoListItem, TodoListSummary } from "@/types";

type CompletedHeaderProps = {
  list: TodoListSummary;
  /** Sectioned lists show completed tasks inside each section. */
  disclosure?: { expanded: boolean; toggle: () => void };
  /** The loaded completed todos of a regular list. */
  completedTodos?: TodoListItem[];
};

export function TodoCompletedHeader({
  list,
  disclosure,
  completedTodos = [],
}: CompletedHeaderProps) {
  const { openModal } = useModal();
  const t = useT();
  const clearError = useTodoErrorStore((state) => state.clearErrorMessage);
  const count = list.completedTodoCount;

  const confirm = (action: "clear" | "uncheck") => {
    const removing = action === "clear";
    openModal("confirm", {
      title: removing ? t.lists.clearCompleted : t.lists.uncheckCompleted,
      message: removing
        ? t.lists.clearCompletedMessage(count, list.title)
        : t.lists.uncheckCompletedMessage(count, list.title),
      confirmText: removing
        ? t.lists.clearCompletedConfirm
        : t.lists.uncheckCompletedConfirm,
      cancelText: removing
        ? t.lists.clearCompletedCancel
        : t.lists.uncheckCompletedCancel,
      variant: removing ? "danger" : "secondary",
      allowOffline: true,
      onConfirm: () => {
        clearError();
        queueCompletedAction(
          removing ? "clearCompleted" : "uncheckCompleted",
          list._id,
          removing ? [] : completedTodos,
        );
      },
    });
  };

  const label = t.todos.completedCount(count);
  return (
    <div className="flex min-h-11 items-center gap-1 text-[13px] font-medium text-muted-foreground">
      {disclosure ? (
        <Button
          type="button"
          variant="ghost"
          aria-expanded={disclosure.expanded}
          onClick={disclosure.toggle}
          className="group h-11 min-w-0 flex-1 justify-start gap-2 px-2 text-[13px] text-muted-foreground pointer-fine:h-9"
        >
          <ChevronRight className="group-aria-expanded:rotate-90 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-in-out" />
          {label}
        </Button>
      ) : (
        <span className="flex-1 px-2">{label}</span>
      )}
      {(["uncheck", "clear"] as const).map((action) => {
        const removing = action === "clear";
        const title = removing
          ? t.lists.clearCompleted
          : t.lists.uncheckCompleted;
        return (
          <Tooltip key={action}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-mobile"
                type="button"
                aria-label={title}
                disabled={!count}
                onClick={() => {
                  confirm(action);
                }}
                className={
                  removing
                    ? "text-muted-foreground hover:text-destructive"
                    : "text-muted-foreground"
                }
              >
                {removing ? <Trash2 /> : <RotateCcw />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{title}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
