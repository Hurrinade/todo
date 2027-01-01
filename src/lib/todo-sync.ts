import { api } from "@convex/_generated/api";
import { getAppErrorKey, type AppErrorKey } from "@convex/shared/errors";
import { getRecipeContent, type RecipeContent } from "@convex/shared/recipe";
import { makeFunctionReference, type FunctionReference } from "convex/server";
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
  RecipeEdit,
  StoredResult,
  TodoChange,
  TodoChangeInput,
  TodoChangeOf,
  TodoEdit,
  TodoListItem,
  TodoListSummary,
  TodoNoteContent,
} from "@/types";
import {
  findOpenedDetail,
  getNewListResults,
  hasId,
} from "@/utils/todo/todo-changes";
import { getTodoTitleText } from "@/utils/todo/todo-title-utils";

// Changes to todos, recipes, lists and sections go through the queue, online
// too. That way there is one path, and a connection that only looks fine can't
// lose anything.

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

/** Shows a change right away and sends it as soon as possible. */
export function queueChange(change: TodoChangeInput) {
  addChange(change);
  void sendChanges();
}

/** Queues a note. `base` is the note the edit started from. */
export function queueNote(
  todoId: string,
  base: TodoNoteContent | undefined,
  value: TodoNoteContent | undefined,
) {
  queueEdit({ type: "note", todoId, base, value });
}

/** Queues the content of a recipe. `base` is what the edit started from. */
export function queueRecipe(
  todoId: string,
  base: RecipeContent,
  value: RecipeEdit,
) {
  const queued = findEdit(useOfflineStore.getState().changes, "recipe", todoId);

  queueEdit({
    type: "recipe",
    todoId,
    base,
    // Categories picked in an earlier edit still have to be sent.
    value: {
      ...value,
      categories: value.categories ?? queued?.value.categories,
    },
  });
}

/**
 * Queues an edit. An unsent edit of the same text is replaced and keeps the
 * text it started from, so an edit by someone else is still noticed.
 */
function queueEdit(edit: TodoEdit) {
  const queued = findEdit(
    useOfflineStore.getState().changes,
    edit.type,
    edit.todoId,
  );

  if (!queued) {
    queueChange(edit);
    return;
  }

  replaceChange({
    ...queued,
    value: edit.value,
    // A new text can fix any error, but not a conflict.
    error: isConflict(queued) ? queued.error : undefined,
    // `edit` and `queued` have the same type, which TypeScript can't see.
  } as TodoChange);
  void sendChanges();
}

export function findEdit<Type extends TodoEdit["type"]>(
  changes: TodoChange[],
  type: Type,
  todoId: string,
) {
  return changes.find(
    (change): change is TodoChangeOf<Type> =>
      change.type === type && change.todoId === todoId,
  );
}

/** Whether someone else changed the same text, so the user has to pick one. */
export function isConflict({ error }: TodoChange) {
  return error === "noteChanged" || error === "recipeChanged";
}

/** Settles a note conflict by replacing the note on the server with `value`. */
export function overwriteNote(
  todoId: string,
  value: TodoNoteContent | undefined,
) {
  const { changes, results } = useOfflineStore.getState();
  const queued = findEdit(changes, "note", todoId);

  if (queued) {
    removeChanges([queued.id]);
  }

  const base = findOpenedDetail(results, todoId)?.todo.description;

  queueChange({ type: "note", todoId, base, value });
}

/** Settles a recipe conflict by replacing the recipe on the server. */
export function overwriteRecipe({
  id,
  todoId,
  base,
  value,
}: TodoChangeOf<"recipe">) {
  const saved = findOpenedDetail(
    useOfflineStore.getState().results,
    todoId,
  )?.recipe;

  removeChanges([id]);
  queueChange({
    type: "recipe",
    todoId,
    base: saved ? getRecipeContent(saved) : base,
    value,
  });
}

/**
 * Clears or unchecks the completed todos of a list. `todos` are the completed
 * ones on screen.
 */
export function queueCompletedAction(
  type: "clearCompleted" | "uncheckCompleted",
  list: TodoListSummary,
  todos: TodoListItem[],
) {
  queueChange({
    type,
    listId: list._id,
    requestedAt: Date.now(),
    todoIds: useOfflineStore
      .getState()
      .changes.flatMap((change) =>
        change.type === "setCompleted" &&
        change.completed &&
        hasId(list, change.todo.listId)
          ? [change.todoId]
          : [],
      ),
    todos,
  });
}

export function retryChange(change: TodoChange) {
  replaceChange({ ...change, error: undefined });
  void sendChanges();
}

/**
 * Gives up on a refused change. Something new takes the changes that need it
 * along, such as the todos of a new list.
 */
export function discardChange(change: TodoChange) {
  removeChanges([
    ...withDependents(useOfflineStore.getState().changes, [change.id]),
  ]);
}

/** The given changes, and all later ones that need what those create. */
function withDependents(changes: TodoChange[], changeIds: string[]) {
  const included = new Set(changeIds);
  const createdIds = new Set<string>();

  for (const change of changes) {
    if (getRequiredIds(change).some((id) => createdIds.has(id))) {
      included.add(change.id);
    }

    const createdId = getCreatedId(change);

    if (createdId && included.has(change.id)) {
      createdIds.add(createdId);
    }
  }

  return included;
}

/** The client ID of what a change creates. */
function getCreatedId(change: TodoChange) {
  switch (change.type) {
    case "create":
    case "createRecipe":
      return change.todoId;
    case "createList":
      return change.listId;
    case "createSection":
      return change.sectionId;
    default:
      return undefined;
  }
}

/** What has to be on the server before a change can be sent. */
function getRequiredIds(change: TodoChange): string[] {
  switch (change.type) {
    case "createList":
      return [];
    case "create":
    case "createRecipe":
    case "createSection":
    case "renameList":
    case "setListEmoji":
    case "clearCompleted":
    case "uncheckCompleted":
      return [change.listId];
    case "reorderLists":
      return change.listIds;
    case "renameSection":
      return [change.sectionId];
    case "reorderSections":
      return [change.listId, ...change.sectionIds];
    case "move":
      return [change.todoId, change.targetSectionId];
    case "reposition":
      return [change.todoId, change.anchorTodoId];
    default:
      return [change.todoId];
  }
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

  // Nothing can be done yet with something the server refused to create.
  const waiting = withDependents(
    changes,
    changes.flatMap(({ id, error }) => (error ? [id] : [])),
  );

  return changes.find(({ id }) => !waiting.has(id));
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

  const { changes, results } = useOfflineStore.getState();
  const latest = changes.find(({ id }) => id === change.id);

  if (change.type === "createList") {
    for (const { name, args, value } of getNewListResults(results, change)) {
      saveResult(makeFunctionReference<"query">(name), args, value);
    }
  }

  // Edited again while it was being sent. The next edit builds on this one.
  if (
    change.type === "note" &&
    latest?.type === "note" &&
    !isSameJson(latest.value, change.value)
  ) {
    replaceChange({ ...latest, base: change.value });
  } else if (
    change.type === "recipe" &&
    latest?.type === "recipe" &&
    !isSameJson(latest.value, change.value)
  ) {
    replaceChange({ ...latest, base: getRecipeContent(change.value) });
  } else {
    removeChanges([change.id]);
  }

  return true;
}

// Queued values are stored as JSON, so this is how they compare.
function isSameJson(first: unknown, second: unknown) {
  return JSON.stringify(first) === JSON.stringify(second);
}

function callMutation(change: TodoChange) {
  switch (change.type) {
    case "create":
      return change.fromRecipe
        ? convex.mutation(api.mutations.todos.createFromRecipe, {
            ...change.fromRecipe,
            listId: change.listId,
            title: getTodoTitleText(change.title),
            clientId: change.todoId,
          })
        : convex.mutation(api.mutations.todos.create, {
            listId: change.listId,
            title: change.title,
            clientId: change.todoId,
          });
    case "createRecipe":
      return convex.mutation(api.mutations.recipes.create, {
        listId: change.listId,
        text: change.sourceUrl ?? change.title,
        clientId: change.todoId,
      });
    case "setCompleted":
      return convex.mutation(api.mutations.todos.setCompleted, {
        todoId: change.todoId,
        completed: change.completed,
      });
    case "remove":
      return convex.mutation(api.mutations.todos.remove, {
        todoId: change.todoId,
      });
    case "rename":
      return convex.mutation(api.mutations.todos.rename, {
        todoId: change.todoId,
        title: change.title,
      });
    case "note":
      return convex.mutation(api.mutations.todos.updateDescription, {
        todoId: change.todoId,
        description: change.value,
        expectedDescription: change.base ?? null,
      });
    case "reposition":
      return convex.mutation(api.mutations.todos.reposition, {
        todoId: change.todoId,
        anchorTodoId: change.anchorTodoId,
        placement: change.placement,
      });
    case "move":
      return convex.mutation(api.mutations.todos.move, {
        todoId: change.todoId,
        targetSectionId: change.targetSectionId,
        targetIndex: change.targetIndex,
      });
    case "recipe":
      return convex.mutation(api.mutations.recipes.updateContent, {
        todoId: change.todoId,
        ...change.value,
        expected: change.base,
      });
    case "clearCompleted":
    case "uncheckCompleted":
      return convex.mutation(api.mutations.todos[change.type], {
        listId: change.listId,
        requestedAt: change.requestedAt,
        todoIds: change.todoIds,
      });
    case "createList":
      return convex.mutation(api.mutations.todoLists.create, {
        title: change.title,
        emoji: change.emoji,
        kind: change.kind,
        clientId: change.listId,
      });
    case "renameList":
      return convex.mutation(api.mutations.todoLists.rename, {
        listId: change.listId,
        title: change.title,
      });
    case "setListEmoji":
      return convex.mutation(api.mutations.todoLists.updateEmoji, {
        listId: change.listId,
        emoji: change.emoji,
      });
    case "reorderLists":
      return convex.mutation(api.mutations.todoLists.reorder, {
        listIds: change.listIds,
      });
    case "createSection":
      return convex.mutation(api.mutations.todoSections.create, {
        listId: change.listId,
        title: change.title,
        clientId: change.sectionId,
      });
    case "renameSection":
      return convex.mutation(api.mutations.todoSections.rename, {
        sectionId: change.sectionId,
        title: change.title,
      });
    case "reorderSections":
      return convex.mutation(api.mutations.todoSections.reorder, {
        listId: change.listId,
        sectionIds: change.sectionIds,
      });
  }
}

/** Typed text is kept for the user to decide on. Other changes are undone. */
function handleRefusal(change: TodoChange, error: unknown) {
  const key = getAppErrorKey(error);
  const isGone = key != null && GONE_ERRORS.has(key);

  if (
    getCreatedId(change) ||
    ((change.type === "note" || change.type === "recipe") && !isGone)
  ) {
    const latest = useOfflineStore
      .getState()
      .changes.find(({ id }) => id === change.id);

    if (latest) {
      replaceChange({ ...latest, error: key ?? "unexpected" });
    }
    return;
  }

  switch (change.type) {
    case "note":
    case "recipe":
    case "rename":
    case "renameList":
    case "renameSection":
      if (isGone) {
        toast.error(getT().sync.todoGone(getChangedTitle(change)));
      } else {
        useTodoErrorStore.getState().setUnknownErrorMessage(error);
      }
      break;
    case "reposition":
    case "move":
      // The list shows where the todo is now.
      break;
    case "reorderLists":
    case "reorderSections":
      useTodoErrorStore.getState().setUnknownErrorMessage(error);
      break;
    default:
      // With a key, someone else changed it first and the list shows it.
      if (!key) {
        useTodoErrorStore.getState().setUnknownErrorMessage(error);
      }
  }

  removeChanges([change.id]);
}

const GONE_ERRORS = new Set<AppErrorKey>([
  "todoNotFound",
  "listNotFound",
  "sectionNotFound",
  "recipeNotFound",
]);

/** The name of what an edit was for, as far as this device knows it. */
function getChangedTitle(
  change: TodoChangeOf<
    "note" | "recipe" | "rename" | "renameList" | "renameSection"
  >,
) {
  if (change.type === "renameList" || change.type === "renameSection") {
    return change.title;
  }

  const title =
    change.type === "rename"
      ? change.title
      : findOpenedDetail(getView(useOfflineStore.getState()), change.todoId)
          ?.todo.title;

  return title && getTodoTitleText(title);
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
