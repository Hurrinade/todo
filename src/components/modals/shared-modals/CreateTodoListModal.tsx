import { useState } from "react";

import { TodoListEmojiPicker } from "@/components/todo/TodoListEmojiPicker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CreateTodoListModalPayload, TodoListKind } from "@/types";
import { useT } from "@/hooks";

type CreateTodoListModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payload: CreateTodoListModalPayload;
};

export default function CreateTodoListModal({
  open,
  onOpenChange,
  payload,
}: CreateTodoListModalProps) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [emoji, setEmoji] = useState("📝");
  const [kind, setKind] = useState<TodoListKind>("regular");

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const normalizedTitle = title.trim();

    if (
      normalizedTitle &&
      payload.onSubmit({
        title: normalizedTitle,
        emoji: emoji.trim() || undefined,
        kind,
      })
    ) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md gap-0 overflow-y-auto p-0">
        <form onSubmit={handleSubmit}>
          <div className="px-5 pt-6 pb-5 sm:px-6">
            <DialogHeader className="text-left">
              <DialogTitle>{t.lists.createTitle}</DialogTitle>
              <DialogDescription>{t.lists.createDescription}</DialogDescription>
            </DialogHeader>

            <div className="mt-5 flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <label
                  htmlFor="create-todo-list-emoji"
                  className="text-sm font-medium text-foreground"
                >
                  {t.lists.emoji}
                </label>
                <TodoListEmojiPicker
                  id="create-todo-list-emoji"
                  value={emoji}
                  ariaLabel={t.lists.emoji}
                  onEmojiChange={setEmoji}
                  className="pointer-fine:size-10"
                />
              </div>

              <div className="flex flex-col gap-2">
                <label
                  htmlFor="create-todo-list-kind"
                  className="text-sm font-medium text-foreground"
                >
                  {t.lists.kind}
                </label>
                <Select
                  value={kind}
                  onValueChange={(value) => {
                    setKind(value as TodoListKind);
                  }}
                >
                  <SelectTrigger
                    id="create-todo-list-kind"
                    aria-label={t.lists.kind}
                    className="h-10 w-full"
                  >
                    <SelectValue placeholder={t.lists.kind} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="regular">
                      {t.lists.kinds.regular}
                    </SelectItem>
                    <SelectItem value="sectioned">
                      {t.lists.kinds.sectioned}
                    </SelectItem>
                    <SelectItem value="recipe">
                      {t.lists.kinds.recipe}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <label
                  htmlFor="create-todo-list-title"
                  className="text-sm font-medium text-foreground"
                >
                  {t.lists.name}
                </label>
                <Input
                  id="create-todo-list-title"
                  aria-label={t.lists.name}
                  value={title}
                  autoFocus
                  onChange={(event) => {
                    setTitle(event.target.value);
                  }}
                  placeholder={t.lists.kindPlaceholders[kind]}
                  className="h-10"
                />
              </div>
            </div>
          </div>

          <div className="bg-card px-5 py-4 sm:px-6">
            <DialogFooter className="gap-2 border-t-0 pt-0 sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onOpenChange(false);
                }}
                className="w-full sm:min-w-24 sm:w-auto"
                size="mobile"
              >
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                disabled={!title.trim()}
                className="w-full sm:min-w-28 sm:w-auto"
                size="mobile"
              >
                {t.lists.create}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
