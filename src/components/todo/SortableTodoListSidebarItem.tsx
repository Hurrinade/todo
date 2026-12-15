import { useSortable } from "@dnd-kit/react/sortable";

import { cn } from "@/lib/utils";
import { useNetworkStore, useTodoErrorStore } from "@/stores";
import type { TodoListSummary } from "@/types";

type SortableTodoListSidebarItemProps = {
  index: number;
  isReorderEnabled: boolean;
  list: TodoListSummary;
  activeListId: TodoListSummary["_id"] | null;
  setActiveListId: (listId: TodoListSummary["_id"] | null) => void;
  onSelect: () => void;
};

export function SortableTodoListSidebarItem({
  index,
  isReorderEnabled,
  list,
  activeListId,
  setActiveListId,
  onSelect,
}: SortableTodoListSidebarItemProps) {
  const isOnline = useNetworkStore((state) => state.isOnline);
  const clearErrorMessage = useTodoErrorStore(
    (state) => state.clearErrorMessage,
  );
  const { ref, handleRef, isDragging } = useSortable({
    id: list._id,
    index,
    disabled: !isOnline || !isReorderEnabled,
  });
  const isActive = list._id === activeListId;

  return (
    <li
      ref={ref}
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn(
        "relative border-l-2",
        isActive
          ? "border-sidebar-primary bg-sidebar-primary/15"
          : "border-transparent hover:bg-sidebar-accent/60",
        isDragging && "z-20 bg-sidebar shadow-lg",
      )}
    >
      <button
        ref={handleRef}
        type="button"
        aria-current={isActive ? "true" : undefined}
        onClick={() => {
          setActiveListId(list._id);
          clearErrorMessage();
          onSelect();
        }}
        className="flex h-11 w-full min-w-0 cursor-pointer items-center gap-2 pr-3.5 pl-3 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring pointer-fine:h-9 pointer-fine:text-[13px]"
      >
        {list.emoji && (
          <span aria-hidden="true" className="shrink-0 text-base leading-none">
            {list.emoji}
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{list.title}</span>
        <span
          className={cn(
            "text-xs tabular-nums",
            isActive ? "text-sidebar-primary" : "text-muted-foreground",
          )}
        >
          {list.openTodoCount}
        </span>
      </button>
    </li>
  );
}
