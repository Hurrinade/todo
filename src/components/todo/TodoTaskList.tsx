import { prefersReducedMotion } from "@dnd-kit/dom/utilities";
import { DragDropProvider, DragOverlay } from "@dnd-kit/react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ClipboardList } from "lucide-react";
import { motion } from "motion/react";
import { useMemo, useState } from "react";

import { SortableTodoTaskItem } from "@/components/todo/SortableTodoTaskItem";
import { TodoCompletedHeader } from "@/components/todo/TodoCompletedHeader";
import { TodoEmptyState } from "@/components/todo/TodoEmptyState";
import { TodoPaginationErrorBoundary } from "@/components/todo/TodoPaginationErrorBoundary";
import { TodoTaskItem } from "@/components/todo/TodoTaskItem";
import { useCompletedTodos, useT } from "@/hooks";
import { cn } from "@/lib/utils";
import type { TodoListItem, TodoTaskListProps, TodoVirtualRow } from "@/types";
import { todoDragSensors } from "@/utils";

const LOAD_MORE_THRESHOLD = 8;

type FinishingRow = {
  todo: TodoListItem;
  top: number;
  firstCompletion: boolean;
};

export function TodoTaskList(props: TodoTaskListProps) {
  const [isCompletedExpanded, setIsCompletedExpanded] = useState(false);
  const t = useT();

  if (props.openTodos.length === 0 && props.list.completedTodoCount === 0) {
    return (
      <TodoEmptyState
        icon={ClipboardList}
        title={t.todos.empty}
        description={t.todos.emptyDescription}
      />
    );
  }

  return (
    <TodoPaginationErrorBoundary>
      <TodoVirtualTaskRows
        {...props}
        isCompletedExpanded={isCompletedExpanded}
        onCompletedExpandedChange={setIsCompletedExpanded}
      />
    </TodoPaginationErrorBoundary>
  );
}

function TodoVirtualTaskRows({
  list,
  openTodos,
  scrollElement,
  onDeleteTodo,
  onRepositionTodo,
  onToggleTodo,
  isCompletedExpanded,
  onCompletedExpandedChange,
}: TodoTaskListProps & {
  isCompletedExpanded: boolean;
  onCompletedExpandedChange: (isExpanded: boolean) => void;
}) {
  const { completedTodoCount, _id: listId } = list;
  const shouldLoadCompleted = isCompletedExpanded && completedTodoCount > 0;
  const { results, status, loadMore } = useCompletedTodos(
    listId,
    shouldLoadCompleted,
  );
  // Local order while a drag is in progress; server order the rest of the time.
  // The reposition optimistic update takes over as soon as the drag ends.
  const [dragOrder, setDragOrder] = useState<TodoListItem[] | null>(null);
  const t = useT();
  const [draggedTodo, setDraggedTodo] = useState<TodoListItem | null>(null);
  const orderedOpenTodos = dragOrder ?? openTodos;
  // The optimistic write removes a row immediately. Each checkmark finishes
  // independently, even when several tasks are checked in quick succession.
  const [finishing, setFinishing] = useState<FinishingRow[]>([]);

  const rows = useMemo<TodoVirtualRow[]>(() => {
    const nextRows: TodoVirtualRow[] = orderedOpenTodos.map((todo) => ({
      key: `open-${todo._id}`,
      type: "open",
      todo,
    }));

    if (completedTodoCount === 0) {
      return nextRows;
    }

    nextRows.push({ key: "completed-header", type: "completed-header" });

    if (shouldLoadCompleted) {
      nextRows.push(
        ...results.map((todo) => ({
          key: `completed-${todo._id}`,
          type: "completed" as const,
          todo,
        })),
      );

      if (status === "LoadingFirstPage" || status === "LoadingMore") {
        nextRows.push({ key: "completed-loading", type: "loading" });
      }
    }

    return nextRows;
  }, [
    completedTodoCount,
    orderedOpenTodos,
    results,
    shouldLoadCompleted,
    status,
  ]);

  // TanStack Virtual intentionally exposes mutable measurement functions.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    // Loads the next completed page when its end scrolls into view. Fires on
    // scroll and whenever the visible range changes, e.g. after a page lands.
    onChange: (instance) => {
      const lastVisibleIndex = instance.getVirtualItems().at(-1)?.index ?? -1;

      if (
        shouldLoadCompleted &&
        status === "CanLoadMore" &&
        lastVisibleIndex >=
          orderedOpenTodos.length + results.length - LOAD_MORE_THRESHOLD
      ) {
        loadMore();
      }
    },
    getScrollElement: () => scrollElement,
    estimateSize: () => 48,
    getItemKey: (index) => rows[index]?.key ?? index,
    measureElement: (element) => element.getBoundingClientRect().height,
    overscan: 8,
  });
  const virtualRows = virtualizer.getVirtualItems();

  function complete(todo: TodoListItem, key: string, start: number) {
    if (!prefersReducedMotion(window)) {
      // A previous completion may still be sliding this row into place.
      const element = virtualizer.elementsCache.get(key);
      const top = element?.parentElement
        ? element.getBoundingClientRect().top -
          element.parentElement.getBoundingClientRect().top
        : start;
      const snapshot = {
        todo: { ...todo, isCompleted: true },
        top,
        firstCompletion: completedTodoCount === 0,
      };
      setFinishing((current) => [
        ...current.filter((item) => item.todo._id !== todo._id),
        snapshot,
      ]);
    }
    onToggleTodo(todo._id);
  }

  return (
    <DragDropProvider
      sensors={todoDragSensors}
      onDragStart={(event) => {
        const sourceId = event.operation.source?.id;

        setFinishing([]);
        setDragOrder(openTodos);
        setDraggedTodo(
          orderedOpenTodos.find((todo) => todo._id === sourceId) ?? null,
        );
      }}
      onDragOver={(event) => {
        // Rows are absolutely positioned by the virtualizer, so dnd-kit's
        // optimistic DOM sorting can't reorder them. React state does it.
        event.preventDefault();

        const { source, target } = event.operation;

        if (!source || !target || source.id === target.id) {
          return;
        }

        setDragOrder((todos) => {
          if (!todos) {
            return todos;
          }

          const fromIndex = todos.findIndex((todo) => todo._id === source.id);
          const toIndex = todos.findIndex((todo) => todo._id === target.id);

          if (fromIndex < 0 || toIndex < 0) {
            return todos;
          }

          const nextTodos = [...todos];
          const [movedTodo] = nextTodos.splice(fromIndex, 1);

          if (movedTodo) {
            nextTodos.splice(toIndex, 0, movedTodo);
          }

          return nextTodos;
        });
      }}
      onDragEnd={(event) => {
        setDragOrder(null);
        setDraggedTodo(null);

        const sourceId = event.operation.source?.id;
        const index = orderedOpenTodos.findIndex(
          (todo) => todo._id === sourceId,
        );
        const movedTodo = orderedOpenTodos[index];
        const anchorTodo =
          index > 0 ? orderedOpenTodos[index - 1] : orderedOpenTodos[1];
        const initialIndex = openTodos.findIndex(
          (todo) => todo._id === sourceId,
        );

        if (
          event.canceled ||
          !movedTodo ||
          !anchorTodo ||
          index === initialIndex
        ) {
          return;
        }

        // A failed reposition rolls back its optimistic update and shows the
        // error through the workspace, so nothing is left to restore here.
        void onRepositionTodo(
          movedTodo._id,
          anchorTodo._id,
          index > 0 ? "after" : "before",
        ).catch(() => undefined);
      }}
    >
      <div
        role="list"
        className="relative w-full"
        style={{ height: virtualizer.getTotalSize() }}
      >
        {finishing.map((item) => (
          <motion.div
            key={item.todo._id}
            inert
            className="pointer-events-none absolute left-0 z-10 w-full"
            style={{ top: item.top }}
            animate={{ opacity: [1, 1, 0, 0] }}
            transition={{
              duration: 0.3,
              times: [0, 0.33, 0.6, 1],
              ease: "linear",
            }}
            onAnimationComplete={() => {
              setFinishing((current) =>
                current.filter((entry) => entry !== item),
              );
            }}
          >
            <TodoTaskItem
              todo={item.todo}
              onToggleTodo={onToggleTodo}
              onDeleteTodo={onDeleteTodo}
              isReorderEnabled
            />
          </motion.div>
        ))}
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];

          if (!row) {
            return null;
          }

          // Newly mounted rows have no previous position to slide from.
          // Reserve their space until the outgoing rows have cleared it.
          const waiting = finishing.some((item) =>
            row.type === "completed-header"
              ? item.firstCompletion
              : row.type === "completed" && row.todo._id === item.todo._id,
          );

          return (
            <div
              key={row.key}
              ref={virtualizer.measureElement}
              data-index={virtualRow.index}
              className={cn(
                "absolute top-0 left-0 w-full pb-1",
                waiting && "invisible",
                row.type === "open" &&
                  row.todo._id === draggedTodo?._id &&
                  "opacity-0",
                finishing.length > 0 &&
                  "motion-safe:transition-transform motion-safe:delay-150 motion-safe:duration-150 motion-safe:ease-out",
              )}
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {row.type === "open" ? (
                <SortableTodoTaskItem
                  index={virtualRow.index}
                  group="regular-list"
                  isReorderEnabled
                  todo={row.todo}
                  onToggleTodo={() => {
                    complete(row.todo, row.key, virtualRow.start);
                  }}
                  onDeleteTodo={onDeleteTodo}
                />
              ) : row.type === "completed" ? (
                <div role="listitem" className="relative rounded-lg">
                  <TodoTaskItem
                    todo={row.todo}
                    onToggleTodo={onToggleTodo}
                    onDeleteTodo={onDeleteTodo}
                  />
                </div>
              ) : row.type === "completed-header" ? (
                <TodoCompletedHeader
                  list={list}
                  disclosure={{
                    expanded: shouldLoadCompleted,
                    toggle: () => {
                      onCompletedExpandedChange(!isCompletedExpanded);
                    },
                  }}
                />
              ) : (
                <div className="flex min-h-16 items-center justify-center px-4 text-sm text-muted-foreground">
                  {t.todos.loadingCompleted}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <DragOverlay dropAnimation={null}>
        {draggedTodo ? (
          <div className="pointer-events-none w-full rounded-sm bg-card shadow-lg">
            <TodoTaskItem
              todo={draggedTodo}
              onToggleTodo={onToggleTodo}
              onDeleteTodo={onDeleteTodo}
              isReorderEnabled
            />
          </div>
        ) : null}
      </DragOverlay>
    </DragDropProvider>
  );
}
