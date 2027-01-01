import { CollisionPriority } from "@dnd-kit/abstract";
import { useDroppable } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { GripVertical } from "lucide-react";
import { useState } from "react";

import { SortableTodoTaskItem } from "@/components/todo/SortableTodoTaskItem";
import {
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks";
import { cn } from "@/lib/utils";
import type { TodoListItem, TodoSection } from "@/types";
import { getStableId } from "@/utils";

type SortableTodoSectionProps = {
  section: TodoSection;
  index: number;
  /** Open and checked todos in section order. */
  todos: TodoListItem[];
  onToggleTodo: (todo: TodoListItem) => void;
  onDeleteTodo: (todo: TodoListItem) => void;
  onRenameSection: (section: TodoSection, title: string) => void;
};

export function SortableTodoSection({
  section,
  index,
  todos,
  onToggleTodo,
  onDeleteTodo,
  onRenameSection,
}: SortableTodoSectionProps) {
  const t = useT();
  const [draftTitle, setDraftTitle] = useState<string | null>(null);
  const {
    ref: sectionRef,
    handleRef: sectionHandleRef,
    isDragging,
  } = useSortable({
    id: getStableId(section),
    index,
    group: "sections",
    type: "section",
    // Sections wrap their todos, so todo targets must win collisions.
    collisionPriority: CollisionPriority.Low,
    data: {
      type: "section",
      sectionId: section._id,
    },
  });
  const { ref: dropRef } = useDroppable({
    id: `section-drop-${getStableId(section)}`,
    type: "section-drop",
    accept: "todo",
    collisionPriority: CollisionPriority.Low,
    data: {
      type: "section-drop",
      sectionId: section._id,
    },
  });

  const saveTitle = () => {
    const title = draftTitle?.trim();

    setDraftTitle(null);

    if (title && title !== section.title && !section.isDefault) {
      onRenameSection(section, title);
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
      <AccordionItem value={getStableId(section)} className="border-none">
        <div className="flex items-center gap-1 px-1 pointer-fine:px-1.5 pointer-fine:py-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile-sm"
            aria-label={t.todos.reorderSection}
            className="shrink-0 cursor-grab touch-none text-muted-foreground hover:text-foreground"
            ref={sectionHandleRef}
          >
            <GripVertical className="size-4" />
          </Button>

          <Input
            aria-label={t.todos.sectionTitle}
            // The default section is named by the app, in its language.
            value={
              section.isDefault
                ? t.todos.otherSection
                : (draftTitle ?? section.title)
            }
            readOnly={section.isDefault}
            onChange={(event) => {
              setDraftTitle(event.target.value);
            }}
            onBlur={saveTitle}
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
            {todos.length === 0 ? (
              <div className="px-2 py-3 text-center text-sm text-muted-foreground">
                {t.todos.sectionEmpty}
              </div>
            ) : (
              <div role="list" className="flex flex-col gap-1">
                {todos.map((todo, todoIndex) => (
                  <SortableTodoTaskItem
                    key={getStableId(todo)}
                    index={todoIndex}
                    group={getStableId(section)}
                    isReorderEnabled
                    animateIdleReorder
                    todo={todo}
                    onToggleTodo={onToggleTodo}
                    onDeleteTodo={onDeleteTodo}
                  />
                ))}
              </div>
            )}
          </div>
        </AccordionContent>
      </AccordionItem>
    </li>
  );
}
