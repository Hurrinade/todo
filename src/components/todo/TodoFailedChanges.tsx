import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks";
import { discardChange, retryChange } from "@/lib/todo-sync";
import { useOfflineStore } from "@/stores";
import { getView } from "@/stores/offline/offline-store";
import type { TodoChange } from "@/types";
import { findTodoDetail, getTodoTitleText } from "@/utils";

/**
 * New todos and notes the server refused, such as one for a list that was
 * deleted in the meantime. They stay until the user decides, so no text is lost.
 */
export function TodoFailedChanges() {
  const changes = useOfflineStore((state) => state.changes);

  return changes.some(({ error }) => error) ? (
    <ul
      role="alert"
      className="max-h-40 shrink-0 overflow-y-auto border-b border-destructive/40 bg-destructive/10 px-4 py-1 text-sm"
    >
      {changes.map((change) =>
        change.error ? (
          <FailedChange key={change.id} change={change} error={change.error} />
        ) : null,
      )}
    </ul>
  ) : null;
}

function FailedChange({
  change,
  error,
}: {
  change: TodoChange;
  error: NonNullable<TodoChange["error"]>;
}) {
  const t = useT();
  const reason =
    error === "unexpected" ? t.common.somethingWentWrong : t.errors[error];
  const noteTitle = useOfflineStore((state) => {
    const title =
      change.type === "note" &&
      findTodoDetail(getView(state), change.todoId)?.todo.title;

    return title ? getTodoTitleText(title) : null;
  });

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere text-destructive">
        {change.type === "create"
          ? `${t.sync.todoNotAdded(getTodoTitleText(change.title))} ${reason}`
          : noteTitle
            ? t.sync.noteOf(noteTitle, reason)
            : reason}
      </span>
      {change.type === "note" ? (
        // The note editor shows both ways to settle it.
        <Button asChild size="mobile" variant="outline">
          <Link to={`/home/todos/${change.todoId}`}>{t.sync.openNote}</Link>
        </Button>
      ) : (
        <>
          <Button
            type="button"
            size="mobile"
            variant="outline"
            onClick={() => {
              retryChange(change);
            }}
          >
            {t.common.retry}
          </Button>
          <Button
            type="button"
            size="mobile"
            variant="ghost"
            onClick={() => {
              discardChange(change);
            }}
          >
            {t.sync.discard}
          </Button>
        </>
      )}
    </li>
  );
}
