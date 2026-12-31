import { useSortable } from "@dnd-kit/react/sortable";

import {
  TodoTaskItem,
  type TodoTaskItemProps,
} from "@/components/todo/TodoTaskItem";

type SortableTodoTaskItemProps = TodoTaskItemProps & {
  index: number;
  group?: string;
  isReorderEnabled: boolean;
  /** Also slide the row when its index changes outside a drag (toggle, add, delete). */
  animateIdleReorder?: boolean;
};

// dnd-kit checks reduced motion on each reorder and animates translate
// independently of the virtualizer's transform.
const todoReorderTransition = { duration: 200, easing: "ease-out" };

export function SortableTodoTaskItem({
  index,
  group,
  isReorderEnabled,
  animateIdleReorder = false,
  todo,
  onToggleTodo,
  onDeleteTodo,
}: SortableTodoTaskItemProps) {
  const { ref, handleRef } = useSortable({
    id: todo._id,
    index,
    group,
    type: "todo",
    accept: "todo",
    transition: { ...todoReorderTransition, idle: animateIdleReorder },
    data: {
      type: "todo",
      todoId: todo._id,
      sectionId: todo.sectionId,
    },
    disabled: !isReorderEnabled,
  });

  return (
    <div
      ref={ref}
      role="listitem"
      tabIndex={isReorderEnabled ? 0 : undefined}
      className="relative z-50 rounded-lg"
    >
      <TodoTaskItem
        todo={todo}
        onToggleTodo={onToggleTodo}
        onDeleteTodo={onDeleteTodo}
        dragHandleRef={handleRef}
        isReorderEnabled={isReorderEnabled}
      />
    </div>
  );
}
