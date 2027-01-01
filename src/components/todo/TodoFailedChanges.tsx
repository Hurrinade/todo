import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks";
import { discardChange, retryChange } from "@/lib/todo-sync";
import { useOfflineStore } from "@/stores";
import { getView } from "@/stores/offline/offline-store";
import type { TodoChange } from "@/types";
import { findOpenedDetail, getTodoTitleText } from "@/utils";

/**
 * New todos, recipes, lists and sections, notes and recipe edits the server
 * refused, such as one for a list that was deleted in the meantime. They stay
 * until the user decides, so no text is lost.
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
  const isEdit = change.type === "note" || change.type === "recipe";
  const editedTitle = useOfflineStore((state) => {
    const title =
      isEdit && findOpenedDetail(getView(state), change.todoId)?.todo.title;

    return title ? getTodoTitleText(title) : null;
  });

  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1">
      <span className="min-w-0 flex-1 basis-48 wrap-anywhere text-destructive">
        {change.type === "create"
          ? `${t.sync.todoNotAdded(getTodoTitleText(change.title))} ${reason}`
          : change.type === "createRecipe" ||
              change.type === "createList" ||
              change.type === "createSection"
            ? `${t.sync.todoNotAdded(change.title)} ${reason}`
            : editedTitle
              ? t.sync.editOf(editedTitle, reason)
              : reason}
      </span>
      {isEdit ? (
        // The open todo or recipe shows both ways to settle it.
        <Button asChild size="mobile" variant="outline">
          <Link to={`/home/todos/${change.todoId}`}>
            {change.type === "note" ? t.sync.openNote : t.sync.openRecipe}
          </Link>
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
