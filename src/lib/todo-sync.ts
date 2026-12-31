import { api } from "@convex/_generated/api";
import { getAppErrorKey } from "@convex/shared/errors";
import { compareValues } from "convex/values";
import type { FunctionReference } from "convex/server";
import { toast } from "sonner";

import { convex } from "@/lib/convex-client";
import { getT } from "@/stores/language/language-store";
import {
  addChange,
  forgetResult,
  getView,
  reloadChanges,
  removeChanges,
  replaceChange,
  saveResult,
  useOfflineStore,
} from "@/stores/offline/offline-store";
import { useTodoErrorStore } from "@/stores/todo/todo-error-store";
import type {
  NoteChange,
  StoredResult,
  TodoChange,
  TodoChangeInput,
  TodoNoteContent,
} from "@/types";
import { findNote, findTodoDetail } from "@/utils/todo/todo-changes";
import { getTodoTitleText } from "@/utils/todo/todo-title-utils";

// Every todo change goes through the queue, online too. That way there is one
// path, and a connection that only looks fine can't lose anything.

const SYNC_LOCK = "ritodo:sync";

// --- Results from the server -----------------------------------------------

const pullResults = new Set<() => void>();

/** Subscribes to a query and keeps its latest result on the device. */
export function watchResult(
  query: FunctionReference<"query">,
  args: StoredResult["args"],
) {
  const watch = convex.watchQuery(query, args);
  const pull = () => {
    // Before this, a result can belong to nobody or to the previous user.
    if (!useOfflineStore.getState().isOwnerConfirmed) {
      return;
    }

    try {
      const value: unknown = watch.localQueryResult();

      if (value !== undefined) {
        saveResult(query, args, value);
      }
    } catch (error) {
      // The list or recipe is gone. Keep the copy after any other failure.
      if (getAppErrorKey(error)) {
        forgetResult(query, args);
      } else {
        console.error(error);
      }
    }
  };
  const unsubscribe = watch.onUpdate(pull);

  pullResults.add(pull);
  pull();

  return () => {
    pullResults.delete(pull);
    unsubscribe();
  };
}

// --- Changes from this device ----------------------------------------------

/** Shows a todo change right away and sends it as soon as possible. */
export function queueChange(change: TodoChangeInput) {
  addChange(change);
  void sendChanges();
}

/**
 * Queues a note. An unsent edit of the same note is replaced and keeps the note
 * it started from, so an edit by someone else is still noticed.
 */
export function queueNote(
  todoId: string,
  base: TodoNoteContent | undefined,
  value: TodoNoteContent | undefined,
) {
  const queued = findNoteChange(useOfflineStore.getState().changes, todoId);

  if (queued) {
    replaceChange({
      ...queued,
      value,
      // A new text can fix any error, but not a conflict.
      error: queued.error === "noteChanged" ? queued.error : undefined,
    });
    void sendChanges();
  } else {
    queueChange({ type: "note", todoId, base, value });
  }
}

export function findNoteChange(changes: TodoChange[], todoId: string) {
  return changes.find(
    (change): change is NoteChange =>
      change.type === "note" && change.todoId === todoId,
  );
}

/** Settles a note conflict by replacing the note on the server with `value`. */
export function overwriteNote(
  todoId: string,
  value: TodoNoteContent | undefined,
) {
  const { changes, results } = useOfflineStore.getState();
  const queued = findNoteChange(changes, todoId);

  if (queued) {
    removeChanges([queued.id]);
  }

  queueChange({ type: "note", todoId, base: findNote(results, todoId), value });
}

export function retryChange(change: TodoChange) {
  replaceChange({ ...change, error: undefined });
  void sendChanges();
}

/** Gives up on a refused change. A new todo takes its later changes with it. */
export function discardChange({ id, todoId, type }: TodoChange) {
  removeChanges(
    type === "create"
      ? useOfflineStore
          .getState()
          .changes.filter((change) => change.todoId === todoId)
          .map((change) => change.id)
      : [id],
  );
}

let isSending = false;

/** Sends the queue in order, one change at a time and from one tab only. */
async function sendChanges() {
  if (isSending || !getNextChange()) {
    return;
  }

  isSending = true;
  let isSignedIn = true;

  try {
    await withSyncLock(async () => {
      reloadChanges();

      for (
        let change = getNextChange();
        change && isSignedIn;
        change = getNextChange()
      ) {
        isSignedIn = await sendChange(change);
      }
    });
  } finally {
    isSending = false;
  }

  // For a change queued while the lock was being released.
  if (isSignedIn) {
    void sendChanges();
  }
}

async function withSyncLock(send: () => Promise<void>) {
  // Locks need HTTPS or localhost.
  await ("locks" in navigator
    ? navigator.locks.request(SYNC_LOCK, send)
    : send());
}

/** The next change that can be sent now. */
function getNextChange() {
  const { changes, isOwnerConfirmed } = useOfflineStore.getState();

  if (!isOwnerConfirmed || !convex.connectionState().isWebSocketConnected) {
    return undefined;
  }

  return changes.find(
    ({ error, todoId }) =>
      !error &&
      // Nothing can be done yet with a todo the server refused to create.
      !changes.some(
        (change) =>
          change.type === "create" && change.error && change.todoId === todoId,
      ),
  );
}

/** Returns false when the session has ended, which keeps the queue as it is. */
async function sendChange(change: TodoChange) {
  try {
    // Resolves after the query results on this device include the change.
    await callMutation(change);
  } catch (error) {
    if (getAppErrorKey(error) === "signedOut") {
      return false;
    }

    handleRefusal(change, error);
    return true;
  }

  const latest = useOfflineStore
    .getState()
    .changes.find(({ id }) => id === change.id);

  if (
    change.type === "note" &&
    latest?.type === "note" &&
    compareValues(latest.value, change.value) !== 0
  ) {
    // Edited again while it was being sent.
    replaceChange({ ...latest, base: change.value });
  } else {
    removeChanges([change.id]);
  }

  return true;
}

function callMutation(change: TodoChange) {
  const { todoId } = change;

  switch (change.type) {
    case "create":
      return convex.mutation(api.mutations.todos.create, {
        listId: change.listId,
        title: change.title,
        clientId: todoId,
      });
    case "setCompleted":
      return convex.mutation(api.mutations.todos.setCompleted, {
        todoId,
        completed: change.completed,
      });
    case "remove":
      return convex.mutation(api.mutations.todos.remove, { todoId });
    case "rename":
      return convex.mutation(api.mutations.todos.rename, {
        todoId,
        title: change.title,
      });
    case "note":
      return convex.mutation(api.mutations.todos.updateDescription, {
        todoId,
        description: change.value,
        expectedDescription: change.base ?? null,
      });
    case "reposition":
      return convex.mutation(api.mutations.todos.reposition, {
        todoId,
        anchorTodoId: change.anchorTodoId,
        placement: change.placement,
      });
    case "move":
      return convex.mutation(api.mutations.todos.move, {
        todoId,
        targetSectionId: change.targetSectionId,
        targetIndex: change.targetIndex,
      });
  }
}

/** Typed text is kept for the user to decide on. Other changes are undone. */
function handleRefusal(change: TodoChange, error: unknown) {
  const key = getAppErrorKey(error);
  const isGone = key === "todoNotFound" || key === "listNotFound";

  if (change.type === "create" || (change.type === "note" && !isGone)) {
    const latest = useOfflineStore
      .getState()
      .changes.find(({ id }) => id === change.id);

    if (latest) {
      replaceChange({ ...latest, error: key ?? "unexpected" });
    }
    return;
  }

  if (change.type === "note" || change.type === "rename") {
    if (isGone) {
      const { title } =
        change.type === "rename"
          ? change
          : (findTodoDetail(getView(useOfflineStore.getState()), change.todoId)
              ?.todo ?? {});
      toast.error(getT().sync.todoGone(title && getTodoTitleText(title)));
    } else {
      useTodoErrorStore.getState().setUnknownErrorMessage(error);
    }
  } else if (!key && change.type !== "reposition" && change.type !== "move") {
    // With a key, someone else changed the todo first and the list shows it.
    useTodoErrorStore.getState().setUnknownErrorMessage(error);
  }

  removeChanges([change.id]);
}

// --- When to sync ----------------------------------------------------------

useOfflineStore.subscribe((state, previous) => {
  if (state.isOwnerConfirmed && !previous.isOwnerConfirmed) {
    for (const pull of pullResults) {
      pull();
    }
    void sendChanges();
  }
});

convex.subscribeToConnectionState(() => {
  void sendChanges();
});
