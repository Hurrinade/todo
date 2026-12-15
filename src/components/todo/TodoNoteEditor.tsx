import { api } from "@convex/_generated/api";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { useMutation } from "convex/react";
import { compareValues } from "convex/values";
import { useEffect } from "react";
import { useStore } from "zustand";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks";
import { translateAppError } from "@/i18n";
import type { TodoNoteContent, TodoNoteEditorProps } from "@/types";
import { useNetworkStore } from "@/stores";

const EMPTY_TODO_NOTE: TodoNoteContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export function TodoNoteEditor({
  todo: { _id: todoId, description },
  noteDrafts,
}: TodoNoteEditorProps) {
  const isOnline = useNetworkStore((state) => state.isOnline);
  const updateDescription = useMutation(api.mutations.todos.updateDescription);
  const draft = useStore(noteDrafts, (state) => state[todoId]);
  const t = useT();
  const conflict = Boolean(
    draft && !draft.saving && compareValues(draft.base, description) !== 0,
  );

  // Serialize blur saves. A response only acknowledges the exact text sent,
  // even when the editor has since been closed or edited again.
  async function save(overwrite = false) {
    const current = noteDrafts.getState()[todoId];
    if (!current) {
      return;
    }
    if (current.saving) {
      noteDrafts.setState({ [todoId]: { ...current, saveAgain: true } });
      return;
    }
    if (!isOnline) {
      noteDrafts.setState({
        [todoId]: { ...current, error: t.common.offlineAction },
      });
      return;
    }

    const base = overwrite ? description : current.base;
    const value = current.value;
    noteDrafts.setState({ [todoId]: { base, value, saving: true } });
    try {
      await updateDescription({
        todoId,
        description: value,
        expectedDescription: base ?? null,
      });
    } catch (error) {
      const latest = noteDrafts.getState()[todoId];
      if (latest) {
        noteDrafts.setState({
          [todoId]: {
            base,
            value: latest.value,
            error:
              translateAppError(error, t) ?? t.common.somethingWentWrongRetry,
          },
        });
      }
      return;
    }
    const latest = noteDrafts.getState()[todoId];
    if (!latest || compareValues(latest.value, value) === 0) {
      noteDrafts.setState({ [todoId]: undefined });
    } else {
      noteDrafts.setState({ [todoId]: { base: value, value: latest.value } });
      if (latest.saveAgain) {
        await save();
      }
    }
  }

  const editor = useEditor({
    content: (draft ? draft.value : description) ?? EMPTY_TODO_NOTE,
    editable: isOnline,
    extensions: [
      Placeholder.configure({
        placeholder: t.todos.notePlaceholder,
        showOnlyWhenEditable: false,
      }),
      StarterKit.configure({
        link: {
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: {
            rel: "noopener noreferrer",
            target: "_blank",
          },
          linkOnPaste: true,
          openOnClick: true,
        },
      }),
    ],
    editorProps: {
      attributes: {
        "aria-label": t.todos.note,
        class:
          "min-h-40 whitespace-pre-wrap px-4 py-3 text-base leading-7 wrap-anywhere outline-none sm:min-h-48 [&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 [&_.is-editor-empty:first-child::before]:text-muted-foreground [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_a]:cursor-pointer [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-primary/40 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_h1]:mt-5 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:font-semibold [&_hr]:my-5 [&_hr]:border-border [&_li+li]:mt-1 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_p+p]:mt-3 [&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6",
        id: "todo-description",
      },
    },
    onUpdate: ({ editor: currentEditor }) => {
      const previous = noteDrafts.getState()[todoId];
      const value = currentEditor.isEmpty
        ? undefined
        : (currentEditor.getJSON() as TodoNoteContent);
      const base = previous ? previous.base : description;
      noteDrafts.setState({
        [todoId]:
          !previous?.saving && compareValues(value, base) === 0
            ? undefined
            : { base, value, saving: previous?.saving },
      });
    },
    onBlur: () => {
      if (!conflict && !draft?.error) {
        void save();
      }
    },
  });

  // Sync external changes into a clean editor without remounting a local draft.
  useEffect(() => {
    if (!editor || draft || editor.isDestroyed) {
      return;
    }
    const next = description ?? EMPTY_TODO_NOTE;
    if (compareValues(editor.getJSON() as TodoNoteContent, next) !== 0) {
      editor.commands.setContent(next, { emitUpdate: false });
    }
  }, [description, draft, editor]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    if (!isOnline && editor.isFocused) {
      editor.commands.blur();
    }

    editor.setEditable(isOnline, false);
  }, [editor, isOnline]);

  return (
    <div
      aria-disabled={!isOnline}
      className="cursor-text rounded-lg border border-border bg-card/40 transition-colors hover:border-foreground/25 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30 aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:border-border dark:bg-card/30"
    >
      <EditorContent editor={editor} />
      {conflict || draft?.error ? (
        <div
          className="flex flex-wrap items-center gap-2 px-3 pb-2 text-sm"
          role="alert"
        >
          <span className="text-destructive">
            {conflict ? t.errors.noteChanged : draft?.error}
          </span>
          <Button
            type="button"
            size="mobile"
            variant="outline"
            disabled={!isOnline}
            onClick={() => void save(conflict)}
          >
            {conflict ? t.todos.saveMine : t.common.retry}
          </Button>
          {conflict && (
            <Button
              type="button"
              size="mobile"
              variant="ghost"
              onClick={() => {
                noteDrafts.setState({ [todoId]: undefined });
              }}
            >
              {t.todos.useSaved}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
