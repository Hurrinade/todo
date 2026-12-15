import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { useState } from "react";

import { SortableTodoTaskItem } from "@/components/todo/SortableTodoTaskItem";
import { TodoTaskItem } from "@/components/todo/TodoTaskItem";
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks";
import { cn } from "@/lib/utils";
import { useNetworkStore } from "@/stores";
import type { TodoListItem, TodoSection } from "@/types";

type SortableTodoSectionProps = {
  section: TodoSection;
  index: number;
  /** Open todos; only these can be dragged. */
  todos: TodoListItem[];
  completedTodos: TodoListItem[];
  onToggleTodo: (todoId: TodoListItem["_id"]) => void;
  onDeleteTodo: (todoId: TodoListItem["_id"]) => void;
  onRenameSection: (
    sectionId: TodoSection["_id"],
    title: string,
  ) => Promise<void>;
};

export function SortableTodoSection({
  section,
  index,
  todos,
  completedTodos,
  onToggleTodo,
  onDeleteTodo,
  onRenameSection,
}: SortableTodoSectionProps) {
  const isOnline = useNetworkStore((state) => state.isOnline);
  const t = useT();
  const [draftTitle, setDraftTitle] = useState(section.title);
  const {
    ref: sectionRef,
    handleRef: sectionHandleRef,
    isDragging,
  } = useSortable({
    id: section._id,
    index,
    group: "sections",
    type: "section",
    // Sections wrap their todos, so todo targets must win collisions.
    collisionPriority: CollisionPriority.Low,
    disabled: !isOnline,
    data: {
      type: "section",
      sectionId: section._id,
    },
  });
  const { ref: dropRef } = useDroppable({
    id: `section-drop-${section._id}`,
    type: "section-drop",
    accept: "todo",
    collisionPriority: CollisionPriority.Low,
    data: {
      type: "section-drop",
      sectionId: section._id,
    },
  });

  const handleSubmit = async (event: React.SyntheticEvent) => {
    event.preventDefault();

    if (
      section.isDefault ||
      !draftTitle.trim() ||
      draftTitle.trim() === section.title
    ) {
      return;
    }

    try {
      await onRenameSection(section._id, draftTitle);
    } catch {
      // Do nothing
    }
  };

  return (
    <li
      ref={sectionRef}
      className={cn(
        index === 0 ? "border-none" : "border-t border-border/80",
        isDragging && "relative z-20 shadow-lg shadow-background/25",
      )}
    >
      <AccordionItem value={section._id} className="border-none">
        <div className="flex items-center gap-1 px-1 pointer-fine:px-1.5 pointer-fine:py-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile-sm"
            disabled={!isOnline}
            aria-label={t.todos.reorderSection}
            className="shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground"
            ref={(element) => {
              sectionHandleRef(element);
            }}
          >
            <GripVertical className="size-4" />
          </Button>

          <Input
            aria-label={t.todos.sectionTitle}
            // The default section is named by the app, in its language.
            value={section.isDefault ? t.todos.otherSection : draftTitle}
            readOnly={section.isDefault}
            disabled={!isOnline}
            onChange={(event) => {
              setDraftTitle(event.target.value);
            }}
            onBlur={handleSubmit}
            className="h-11 min-w-0 flex-1 border-none bg-transparent! p-0! text-base! pointer-fine:text-sm! font-semibold outline-none pointer-fine:h-8 focus-visible:ring-0"
          />
          <AccordionTrigger
            aria-label={
              section.isDefault ? t.todos.otherSection : section.title
            }
            className="size-11 p-3 pointer-fine:size-8 pointer-fine:p-1.5"
          />
        </div>

        <AccordionContent className="pb-0">
          <div ref={dropRef} className="rounded-sm">
            {todos.length === 0 && completedTodos.length === 0 ? (
              <div className="px-2 py-3 text-center text-sm text-muted-foreground">
                {t.todos.sectionEmpty}
              </div>
            ) : (
              <div role="list" className="flex flex-col gap-1">
                {todos.map((todo, todoIndex) => (
                  <SortableTodoTaskItem
                    key={todo._id}
                    index={todoIndex}
                    group={section._id}
                    isReorderEnabled
                    animateIdleReorder
                    todo={todo}
                    onToggleTodo={onToggleTodo}
                    onDeleteTodo={onDeleteTodo}
                  />
                ))}
                {completedTodos.map((todo) => (
                  <div key={todo._id} role="listitem" className="rounded-lg">
                    <TodoTaskItem
                      todo={todo}
                      onToggleTodo={onToggleTodo}
                      onDeleteTodo={onDeleteTodo}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </AccordionContent>
      </AccordionItem>
    </li>
  );
}
