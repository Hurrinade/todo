import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { getOrderBetween, ORDER_STEP } from "@convex/shared/todoOrder";
import type { OptimisticLocalStore } from "convex/browser";
import { getFunctionName } from "convex/server";

import type {
  StoredResults,
  TodoChange,
  TodoDetail,
  TodoListItem,
  TodoNoteContent,
} from "@/types";

// Applies queued changes to the last known query results, so the app shows them
// before the server has them. Each one mirrors the matching mutation in
// convex/mutations/todos.ts and does nothing once the results include it.
// Regular lists load listOpen and listCompleted. Sectioned lists load
// listSectioned, where checked todos keep their place. Ordering uses the same
// sparse helpers as the server.

type UpdateTodos = (todos: TodoListItem[]) => TodoListItem[];

/** The ID a todo keeps for its whole life, also when the server gives it one. */
export function getTodoKey(todo: { _id: string; clientId?: string }) {
  return todo.clientId ?? todo._id;
}

function isTodo(todo: { _id: string; clientId?: string }, todoId: string) {
  return todo._id === todoId || todo.clientId === todoId;
}

type Query = Parameters<OptimisticLocalStore["getAllQueries"]>[0];

export function getResultKey(query: Query, args: object) {
  return `${getFunctionName(query)}:${JSON.stringify(args)}`;
}

/** Convex's view of query results for optimistic updates, on a plain object. */
function createLocalStore(results: StoredResults) {
  return {
    getQuery: (query, ...[args]) =>
      results[getResultKey(query, args ?? {})]?.value,
    getAllQueries: (query) =>
      Object.values(results).filter(
        ({ name }) => name === getFunctionName(query),
      ),
    setQuery: (query, args, value) => {
      results[getResultKey(query, args)] = {
        name: getFunctionName(query),
        args,
        value,
      };
    },
  } as OptimisticLocalStore;
}

/**
 * The results with all changes applied. `completed` holds the loaded completed
 * todos of one regular list; without it only those completed here are known.
 */
export function applyChanges(
  results: StoredResults,
  changes: TodoChange[],
  completed?: { listId: Id<"todoLists">; todos: TodoListItem[] },
) {
  const nextResults = { ...results };
  const localStore = createLocalStore(nextResults);

  for (const { args } of localStore.getAllQueries(api.queries.todos.listOpen)) {
    localStore.setQuery(api.queries.todos.listCompleted, completedArgs(args), {
      page: completed?.listId === args.listId ? completed.todos : [],
      isDone: true,
      continueCursor: "",
    });
  }

  for (const change of changes) {
    applyChange(localStore, change);
  }

  return nextResults;
}

/** The completed todos of a regular list in results from `applyChanges`. */
export function getCompletedTodos(
  results: StoredResults,
  listId: Id<"todoLists">,
) {
  return (
    createLocalStore(results).getQuery(
      api.queries.todos.listCompleted,
      completedArgs({ listId }),
    )?.page ?? []
  );
}

function completedArgs({ listId }: { listId: Id<"todoLists"> }) {
  return { listId, paginationOpts: { numItems: 0, cursor: null } };
}

/**
 * A todo with its note, put together from its list. Undefined when it is not in
 * a loaded list, such as a recipe or an old completed todo.
 */
export function findTodoDetail(
  results: StoredResults,
  todoId: string,
): TodoDetail | undefined {
  const localStore = createLocalStore(results);
  const todo = findLoadedTodo(localStore, todoId);
  const list = localStore
    .getQuery(api.queries.todoLists.list, {})
    ?.find(({ _id }) => _id === todo?.listId);
  const description = todo?.hasNote
    ? localStore
        .getQuery(api.queries.todos.listNotes, { listId: todo.listId })
        ?.find((note) => note.todoId === todo._id)?.description
    : undefined;

  if (!todo || !list || (todo.hasNote && !description)) {
    return undefined;
  }

  return {
    todo: { ...todo, description },
    list: { _id: list._id, title: list.title, emoji: list.emoji },
    recipe: null,
  };
}

/** The note of a todo in the given results, wherever it is loaded. */
export function findNote(results: StoredResults, todoId: string) {
  const detail =
    findTodoDetail(results, todoId) ??
    createLocalStore(results)
      .getAllQueries(api.queries.todos.get)
      .find(({ value }) => value && isTodo(value.todo, todoId))?.value;

  return detail?.todo.description;
}

function applyChange(localStore: OptimisticLocalStore, change: TodoChange) {
  switch (change.type) {
    case "create":
      createTodo(localStore, change);
      break;
    case "setCompleted":
      setCompleted(localStore, change);
      break;
    case "remove":
      removeTodo(localStore, change);
      break;
    case "rename":
      renameTodo(localStore, change);
      break;
    case "note":
      setNote(localStore, change);
      break;
    case "reposition":
      repositionTodo(localStore, change);
      break;
    case "move":
      moveTodo(localStore, change);
      break;
  }
}

type ChangeOf<Type extends TodoChange["type"]> = Extract<
  TodoChange,
  { type: Type }
>;

function createTodo(
  localStore: OptimisticLocalStore,
  { todoId, listId, title }: ChangeOf<"create">,
) {
  if (findLoadedTodo(localStore, todoId)) {
    return;
  }

  // Sectioned lists add to the top of their default section.
  const sectionId = localStore
    .getQuery(api.queries.todoSections.list, { listId })
    ?.find((section) => section.isDefault)?._id;

  updateOrderedTodos(localStore, listId, (todos) => {
    const firstTodo = todos.find((current) => current.sectionId === sectionId);
    const now = Date.now();
    const todo: TodoListItem = {
      _id: todoId as Id<"todos">,
      clientId: todoId,
      _creationTime: now,
      listId,
      sectionId,
      title,
      hasNote: false,
      isCompleted: false,
      completedAt: undefined,
      order: firstTodo ? firstTodo.order - ORDER_STEP : 0,
      updatedAt: now,
    };

    return [...todos, todo];
  });
  updateListStats(localStore, listId, { open: 1 });
}

function setCompleted(
  localStore: OptimisticLocalStore,
  { todoId, todo: savedTodo, completed }: ChangeOf<"setCompleted">,
) {
  const loadedTodo = findLoadedTodo(localStore, todoId);
  const todo = loadedTodo ?? savedTodo;

  // Only an unchecked todo of a regular list can come from a page that is not
  // loaded here. Any other missing todo is already completed or gone.
  if (
    loadedTodo ? todo.isCompleted === completed : completed || todo.sectionId
  ) {
    return;
  }

  const completedAt = completed ? Date.now() : undefined;
  const nextTodo = { ...todo, isCompleted: completed, completedAt };

  // Section todos stay in place. In regular lists completing moves the todo
  // to the top of the newest-first completed page, and unchecking puts it
  // last among the open todos.
  if (todo.sectionId) {
    updateSectionedTodos(localStore, todo.listId, (todos) =>
      todos.map((current) => (current._id === todo._id ? nextTodo : current)),
    );
  } else if (completed) {
    updateOpenTodos(localStore, todo.listId, (todos) =>
      todos.filter(({ _id }) => _id !== todo._id),
    );
    updateCompletedTodos(localStore, todo.listId, (todos) => [
      nextTodo,
      ...todos,
    ]);
  } else {
    updateCompletedTodos(localStore, todo.listId, (todos) =>
      todos.filter(({ _id }) => _id !== todo._id),
    );
    updateOpenTodos(localStore, todo.listId, (todos) => {
      const lastTodo = todos.at(-1);

      return [
        ...todos,
        { ...nextTodo, order: lastTodo ? lastTodo.order + ORDER_STEP : 0 },
      ];
    });
  }

  updateTodoDetail(localStore, todoId, (detail) => ({
    ...detail,
    isCompleted: completed,
    completedAt,
  }));
  updateListStats(
    localStore,
    todo.listId,
    completed ? { open: -1, completed: 1 } : { open: 1, completed: -1 },
  );
}

function removeTodo(
  localStore: OptimisticLocalStore,
  { todoId, todo: savedTodo }: ChangeOf<"remove">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  // A completed todo may only be in a page that is not loaded here.
  if (!todo && !savedTodo.isCompleted) {
    return;
  }

  const { listId, isCompleted } = todo ?? savedTodo;

  updateListTodos(localStore, listId, (todos) =>
    todos.filter((current) => !isTodo(current, todoId)),
  );
  updateListStats(
    localStore,
    listId,
    isCompleted ? { completed: -1 } : { open: -1 },
  );
}

function renameTodo(
  localStore: OptimisticLocalStore,
  { todoId, title }: ChangeOf<"rename">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (todo) {
    updateListTodos(localStore, todo.listId, (todos) =>
      todos.map((current) =>
        current._id === todo._id ? { ...current, title } : current,
      ),
    );
  }

  for (const { args, value } of localStore.getAllQueries(
    api.queries.recipes.list,
  )) {
    if (value?.some(({ _id }) => _id === todoId)) {
      localStore.setQuery(
        api.queries.recipes.list,
        args,
        value.map((recipe) =>
          recipe._id === todoId ? { ...recipe, title } : recipe,
        ),
      );
    }
  }

  updateTodoDetail(localStore, todoId, (detail) => ({ ...detail, title }));
}

function setNote(
  localStore: OptimisticLocalStore,
  { todoId, value: description }: ChangeOf<"note">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (todo) {
    updateListTodos(localStore, todo.listId, (todos) =>
      todos.map((current) =>
        current._id === todo._id
          ? { ...current, hasNote: description !== undefined }
          : current,
      ),
    );
    updateNotes(localStore, todo, description);
  }

  updateTodoDetail(localStore, todoId, (detail) => ({
    ...detail,
    description,
  }));
}

function repositionTodo(
  localStore: OptimisticLocalStore,
  { todoId, anchorTodoId, placement }: ChangeOf<"reposition">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (!todo) {
    return;
  }

  updateOpenTodos(localStore, todo.listId, (todos) => {
    const nextTodos = todos.filter(({ _id }) => _id !== todo._id);
    const anchorIndex = nextTodos.findIndex((current) =>
      isTodo(current, anchorTodoId),
    );

    if (anchorIndex === -1) {
      return todos;
    }

    const insertIndex = placement === "before" ? anchorIndex : anchorIndex + 1;

    nextTodos.splice(insertIndex, 0, {
      ...todo,
      order: getSlotOrder(nextTodos, insertIndex),
    });

    return nextTodos;
  });
}

function moveTodo(
  localStore: OptimisticLocalStore,
  { todoId, targetSectionId, targetIndex }: ChangeOf<"move">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (!todo) {
    return;
  }

  updateSectionedTodos(localStore, todo.listId, (todos) => {
    const targetTodos = todos.filter(
      ({ _id, sectionId }) => sectionId === targetSectionId && _id !== todo._id,
    );
    const slot = Math.max(0, Math.min(targetIndex, targetTodos.length));
    const movedTodo = {
      ...todo,
      sectionId: targetSectionId,
      order: getSlotOrder(targetTodos, slot),
    };

    return todos.map((current) =>
      current._id === todo._id ? movedTodo : current,
    );
  });
}

/**
 * Order for a todo inserted at `slot` of an ordered bucket. When the gap has
 * run out the server rebalances; the lower order keeps the local sort right.
 */
function getSlotOrder(todos: TodoListItem[], slot: number) {
  const lowerOrder = todos[slot - 1]?.order;

  return getOrderBetween(lowerOrder, todos[slot]?.order) ?? lowerOrder ?? 0;
}

function findLoadedTodo(localStore: OptimisticLocalStore, todoId: string) {
  const loadedTodoLists = [
    ...localStore
      .getAllQueries(api.queries.todos.listOpen)
      .map(({ value }) => value),
    ...localStore
      .getAllQueries(api.queries.todos.listSectioned)
      .map(({ value }) => value),
    ...localStore
      .getAllQueries(api.queries.todos.listCompleted)
      .map(({ value }) => value?.page),
  ];

  for (const todos of loadedTodoLists) {
    const todo = todos?.find((current) => isTodo(current, todoId));

    if (todo) {
      return todo;
    }
  }

  return null;
}

/** Applies the same update to every loaded todo query of a list. */
function updateListTodos(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  updateOrderedTodos(localStore, listId, update);
  updateCompletedTodos(localStore, listId, update);
}

/** Updates whichever of listOpen and listSectioned is loaded for the list. */
function updateOrderedTodos(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  updateOpenTodos(localStore, listId, update);
  updateSectionedTodos(localStore, listId, update);
}

function updateOpenTodos(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  updateSortedQuery(localStore, api.queries.todos.listOpen, listId, update);
}

function updateSectionedTodos(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  updateSortedQuery(
    localStore,
    api.queries.todos.listSectioned,
    listId,
    update,
  );
}

/** Keeps the server sort: ascending by order. */
function updateSortedQuery(
  localStore: OptimisticLocalStore,
  query:
    | typeof api.queries.todos.listOpen
    | typeof api.queries.todos.listSectioned,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  const todos = localStore.getQuery(query, { listId });

  if (todos) {
    localStore.setQuery(
      query,
      { listId },
      update(todos).toSorted(
        (firstTodo, secondTodo) => firstTodo.order - secondTodo.order,
      ),
    );
  }
}

function updateCompletedTodos(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  update: UpdateTodos,
) {
  const args = completedArgs({ listId });
  const completed = localStore.getQuery(api.queries.todos.listCompleted, args);

  if (completed) {
    localStore.setQuery(api.queries.todos.listCompleted, args, {
      ...completed,
      page: update(completed.page),
    });
  }
}

function updateNotes(
  localStore: OptimisticLocalStore,
  { _id: todoId, listId }: TodoListItem,
  description: TodoNoteContent | undefined,
) {
  const notes = localStore.getQuery(api.queries.todos.listNotes, { listId });
  const otherNotes = notes?.filter((note) => note.todoId !== todoId) ?? [];

  localStore.setQuery(
    api.queries.todos.listNotes,
    { listId },
    description ? [...otherNotes, { todoId, description }] : otherNotes,
  );
}

function updateTodoDetail(
  localStore: OptimisticLocalStore,
  todoId: string,
  update: (todo: TodoDetail["todo"]) => TodoDetail["todo"],
) {
  for (const { args, value } of localStore.getAllQueries(
    api.queries.todos.get,
  )) {
    if (value && isTodo(value.todo, todoId)) {
      localStore.setQuery(api.queries.todos.get, args, {
        ...value,
        todo: update(value.todo),
      });
    }
  }
}

function updateListStats(
  localStore: OptimisticLocalStore,
  listId: TodoListItem["listId"],
  delta: { open?: number; completed?: number },
) {
  const lists = localStore.getQuery(api.queries.todoLists.list, {});

  if (!lists) {
    return;
  }

  localStore.setQuery(
    api.queries.todoLists.list,
    {},
    lists.map((list) =>
      list._id === listId
        ? {
            ...list,
            openTodoCount: Math.max(0, list.openTodoCount + (delta.open ?? 0)),
            completedTodoCount: Math.max(
              0,
              list.completedTodoCount + (delta.completed ?? 0),
            ),
          }
        : list,
    ),
  );
}
