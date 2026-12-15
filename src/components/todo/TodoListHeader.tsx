import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { TodoListEmojiPicker } from "@/components/todo/TodoListEmojiPicker";
import { TodoListInviteActions } from "@/components/todo/TodoListInviteActions";
import { TodoListMembersPopover } from "@/components/todo/TodoListMembersPopover";
import { TodoSidebarToggle } from "@/components/todo/TodoSidebarToggle";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { useT, useModal } from "@/hooks";
import { useNetworkStore, useTodoErrorStore } from "@/stores";
import type { TodoListSummary } from "@/types";

type TodoListHeaderProps = {
  list: TodoListSummary;
  onDeleted: () => void;
};

export function TodoListHeader({ list, onDeleted }: TodoListHeaderProps) {
  const { openModal } = useModal();
  const [menuOpen, setMenuOpen] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const deleteList = useMutation(api.mutations.todoLists.remove);
  const isOnline = useNetworkStore((state) => state.isOnline);
  const t = useT();
  const [listTitleDraft, setListTitleDraft] = useState<string | null>(null);
  const [listEmojiDraft, setListEmojiDraft] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const renameList = useMutation(api.mutations.todoLists.rename);
  const updateListEmoji = useMutation(api.mutations.todoLists.updateEmoji);

  const clearErrorMessage = useTodoErrorStore(
    (state) => state.clearErrorMessage,
  );
  const setErrorMessage = useTodoErrorStore((state) => state.setErrorMessage);
  const setUnknownErrorMessage = useTodoErrorStore(
    (state) => state.setUnknownErrorMessage,
  );

  const handleRenameList = async () => {
    if (isLoading) {
      return;
    }

    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      setListTitleDraft(null);
      return;
    }

    if (!normalizedDraftTitle) {
      setListTitleDraft(null);
      return;
    }

    if (normalizedDraftTitle === normalizedActiveListTitle) {
      setListTitleDraft(null);
      return;
    }

    setIsLoading(true);
    clearErrorMessage();

    try {
      await renameList({ listId: list._id, title: normalizedDraftTitle });
      setListTitleDraft(null);
    } catch (error) {
      setUnknownErrorMessage(error);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUpdateListEmoji = async (emoji: string) => {
    if (isLoading) {
      return;
    }

    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      setListEmojiDraft(null);
      return;
    }

    const normalizedEmoji = emoji.trim();

    setListEmojiDraft(normalizedEmoji);

    if (normalizedEmoji === normalizedActiveListEmoji) {
      setListEmojiDraft(null);
      return;
    }

    setIsLoading(true);
    clearErrorMessage();

    try {
      await updateListEmoji({ listId: list._id, emoji: normalizedEmoji });
      setListEmojiDraft(null);
    } catch (error) {
      setListEmojiDraft(null);
      setUnknownErrorMessage(error);
    } finally {
      setIsLoading(false);
    }
  };

  const confirmDelete = () => {
    setMenuOpen(false);
    openModal("confirm", {
      title: t.lists.deleteTitle,
      message: t.lists.deleteMessage(list.title),
      confirmText: t.lists.deleteConfirm,
      cancelText: t.lists.deleteCancel,
      variant: "danger",
      onConfirm: async () => {
        clearErrorMessage();
        try {
          await deleteList({ listId: list._id });
          onDeleted();
        } catch (error) {
          setUnknownErrorMessage(error);
          throw error;
        }
      },
    });
  };

  const visibleListTitle = listTitleDraft ?? list.title;
  const visibleListEmoji = listEmojiDraft ?? list.emoji ?? "";
  const normalizedDraftTitle = visibleListTitle.trim();
  const normalizedActiveListTitle = list.title.trim();
  const normalizedActiveListEmoji = list.emoji?.trim() ?? "";

  return (
    <header className="@container/header flex h-13 shrink-0 items-center border-b bg-card/55 px-1.5 pointer-fine:px-2">
      <TodoSidebarToggle placement="floating" />

      <TodoListEmojiPicker
        value={visibleListEmoji}
        ariaLabel={t.lists.emoji}
        onEmojiChange={(emoji) => {
          void handleUpdateListEmoji(emoji);
        }}
        disabled={!isOnline || isLoading}
        className="border-none bg-transparent shadow-none dark:bg-transparent pointer-fine:size-8"
      />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          titleRef.current?.blur();
        }}
        className="flex min-w-0 flex-1 items-center gap-2 pointer-fine:pl-1"
      >
        <Input
          ref={titleRef}
          aria-label={t.lists.name}
          value={visibleListTitle}
          disabled={!isOnline || isLoading}
          onBlur={handleRenameList}
          onChange={(event) => {
            const title = event.target.value;
            setListTitleDraft(title);
          }}
          className="h-11 min-w-8 field-sizing-content w-auto truncate rounded-sm border-none bg-transparent! px-0 text-[17px]! font-semibold tracking-tight pointer-fine:h-8 focus-visible:ring-2"
        />
        {list.kind !== "recipe" && (
          <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @md/header:inline">
            {t.lists.openCount(list.openTodoCount)}
          </span>
        )}
      </form>
      <div className="hidden @md/header:block">
        <TodoListMembersPopover
          listId={list._id}
          memberCount={list.memberCount}
        />
      </div>
      {list.isOwner && <TodoListInviteActions list={list} />}
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile"
            aria-label={t.lists.actions}
          >
            <Ellipsis className="size-5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="w-56 gap-0 p-1.5"
          onCloseAutoFocus={(event) => {
            if (document.activeElement === titleRef.current) {
              event.preventDefault();
            }
          }}
        >
          <Button
            type="button"
            variant="ghost"
            size="mobile"
            disabled={!isOnline || isLoading}
            className="justify-start"
            onClick={() => {
              setMenuOpen(false);
              titleRef.current?.focus();
              titleRef.current?.select();
            }}
          >
            <Pencil /> {t.lists.rename}
          </Button>
          <TodoListMembersPopover
            listId={list._id}
            memberCount={list.memberCount}
            showLabel
          />
          {list.isOwner && (
            <Button
              type="button"
              variant="ghost"
              size="mobile"
              disabled={!isOnline}
              onClick={confirmDelete}
              className="justify-start text-destructive hover:text-destructive"
            >
              <Trash2 /> {t.lists.deleteConfirm}
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </header>
  );
}
