import {
  CheckCircle2,
  Circle,
  GripVertical,
  StickyNote,
  Trash2,
} from "lucide-react";
import { useNavigate } from "react-router";

import { SwipeAction } from "@/components/common/SwipeAction";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks";
import { cn } from "@/lib/utils";
import { useNetworkStore } from "@/stores";
import type { TodoListItem } from "@/types";
import { getTodoTitleText, isOptimisticTodo } from "@/utils";

export type TodoTaskItemProps = {
  todo: TodoListItem;
  onToggleTodo: (todoId: TodoListItem["_id"]) => void;
  onDeleteTodo: (todoId: TodoListItem["_id"]) => void;
  /** Keep it stable: a new function makes dnd-kit register the handle again. */
  dragHandleRef?: (element: Element | null) => void;
  isReorderEnabled?: boolean;
};

export function TodoTaskItem({
  todo,
  onToggleTodo,
  onDeleteTodo,
  dragHandleRef,
  isReorderEnabled = false,
}: TodoTaskItemProps) {
  const navigate = useNavigate();
  const isOnline = useNetworkStore((state) => state.isOnline);
  const t = useT();
  // An unconfirmed todo has no server id yet, so it can't be opened or changed.
  const isPending = isOptimisticTodo(todo);

  return (
    <SwipeAction
      actions={
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={!isOnline || isPending}
          onClick={() => {
            onDeleteTodo(todo._id);
          }}
          aria-label={t.todos.delete}
          className="h-full flex-1 rounded-none bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive dark:hover:bg-destructive/25! dark:hover:text-destructive/80!"
        >
          <Trash2 />
        </Button>
      }
      actionWidth={56}
      className="rounded-l-sm rounded-r-sm"
      contentClassName="rounded-l-sm px-1 pointer-fine:px-1.5"
      ariaLabel={t.todos.actions}
    >
      <div className="flex w-full min-w-0 items-center pointer-fine:gap-0.5">
        {isReorderEnabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile-sm"
            disabled={!isOnline || isPending}
            aria-label={t.todos.reorder}
            data-swipe-ignore
            className="shrink-0 cursor-grab touch-none text-muted-foreground/65 hover:text-foreground disabled:cursor-default disabled:opacity-45"
            ref={dragHandleRef}
          >
            <GripVertical className="size-4" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-mobile-sm"
          disabled={!isOnline || isPending}
          onClick={(e) => {
            e.stopPropagation();
            onToggleTodo(todo._id);
          }}
          className="shrink-0 text-muted-foreground hover:text-primary"
          aria-label={todo.isCompleted ? t.todos.markOpen : t.todos.complete}
        >
          {todo.isCompleted ? (
            <CheckCircle2 className="size-5 text-success" />
          ) : (
            <Circle className="size-5" />
          )}
        </Button>

        <button
          type="button"
          disabled={isPending}
          onClick={() => {
            void navigate(`/home/todos/${todo._id}`, {
              state: { selectedListId: todo.listId },
            });
          }}
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 text-left text-[15px] font-[450] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 pointer-fine:min-h-[39px] pointer-fine:pl-1 pointer-fine:text-sm"
        >
          <span className="sr-only">{t.todos.open} </span>
          <span
            className={cn(
              "min-w-0 flex-1 wrap-anywhere whitespace-normal",
              todo.isCompleted && "text-muted-foreground line-through",
            )}
          >
            {getTodoTitleText(todo.title)}
          </span>
          {todo.hasNote && (
            <span
              title={t.todos.note}
              className="shrink-0 text-muted-foreground"
            >
              <StickyNote className="size-4" />
              <span className="sr-only">{t.todos.note}</span>
            </span>
          )}
        </button>
      </div>
    </SwipeAction>
  );
}
