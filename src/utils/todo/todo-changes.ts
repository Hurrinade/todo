import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { isClientId } from "@convex/shared/clientId";
import {
  createTodoTitleContent,
  DEFAULT_TODO_SECTION_TITLE,
} from "@convex/shared/todo";
import { getOrderBetween, ORDER_STEP } from "@convex/shared/todoOrder";
import type { OptimisticLocalStore } from "convex/browser";
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
} from "convex/server";

import type {
  RecipeListItem,
  StoredResults,
  TodoChange,
  TodoChangeOf,
  TodoDetail,
  TodoListItem,
  TodoListSummary,
  TodoNoteContent,
} from "@/types";

// Applies queued changes to the last known query results, so the app shows them
// before the server has them. Each one mirrors the matching mutation in
// convex/mutations and does nothing once the results include it.
// Regular lists load listOpen and listCompleted. Sectioned lists load
// listSectioned, where checked todos keep their place. Ordering uses the same
// sparse helpers as the server.

type UpdateTodos = (todos: TodoListItem[]) => TodoListItem[];

/** A todo, recipe, list or section, which can be made on the device. */
type Item<ItemId extends string = string> = { _id: ItemId; clientId?: string };

/** The ID an item keeps for its whole life, also when the server gives it one. */
export function getStableId(item: Item) {
  return item.clientId ?? item._id;
}

/** Whether an ID, from the server or from this device, belongs to the item. */
export function hasId(item: Item, id: string) {
  return item._id === id || item.clientId === id;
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

/**
 * The content of a list the server just created, which is still empty. Saving it
 * keeps the list on screen until the server sends its own results.
 */
export function getNewListResults(
  results: StoredResults,
  change: TodoChangeOf<"createList">,
) {
  const completedQuery = getFunctionName(api.queries.todos.listCompleted);

  return Object.entries(applyChanges(results, [change])).flatMap(
    ([key, result]) =>
      key in results ||
      result.name === completedQuery ||
      !("listId" in result.args) ||
      isClientId(String(result.args.listId))
        ? []
        : [result],
  );
}

/** The completed todos of a regular list in results from `applyChanges`. */
export function getCompletedTodos(
  results: StoredResults,
  listId: Id<"todoLists">,
) {
  return getLoadedCompletedTodos(createLocalStore(results), listId);
}

function getLoadedCompletedTodos(
  localStore: OptimisticLocalStore,
  listId: Id<"todoLists">,
) {
  return (
    localStore.getQuery(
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

/** Like findTodoDetail, but also finds recipes and todos opened before. */
export function findOpenedDetail(results: StoredResults, todoId: string) {
  return (
    findTodoDetail(results, todoId) ??
    createLocalStore(results)
      .getAllQueries(api.queries.todos.get)
      .find(({ value }) => value && hasId(value.todo, todoId))?.value ??
    undefined
  );
}

function applyChange(
  localStore: OptimisticLocalStore,
  queuedChange: TodoChange,
) {
  const change = resolveIds(localStore, queuedChange);

  switch (change.type) {
    case "createList":
      createList(localStore, change);
      break;
    case "createSection":
      createSection(localStore, change);
      break;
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
    case "createRecipe":
      createRecipe(localStore, change);
      break;
    case "recipe":
      editRecipe(localStore, change);
      break;
    case "clearCompleted":
      clearCompleted(localStore, change);
      break;
    case "uncheckCompleted":
      uncheckCompleted(localStore, change);
      break;
    case "renameList":
      updateList(localStore, change.listId, { title: change.title });
      break;
    case "setListEmoji":
      updateList(localStore, change.listId, {
        emoji: change.emoji || undefined,
      });
      break;
    case "reorderLists":
      reorderLists(localStore, change);
      break;
    case "renameSection":
      renameSection(localStore, change);
      break;
    case "reorderSections":
      reorderSections(localStore, change);
      break;
  }
}

/**
 * Replaces the client IDs of lists and sections by their server IDs, once the
 * results have those. Todos are found by either ID.
 */
function resolveIds(
  localStore: OptimisticLocalStore,
  change: TodoChange,
): TodoChange {
  const lists = localStore.getQuery(api.queries.todoLists.list, {}) ?? [];
  const sections = localStore
    .getAllQueries(api.queries.todoSections.list)
    .flatMap(({ value }) => value ?? []);
  const resolveList = (id: Id<"todoLists">) => resolveId(lists, id);
  const resolveSection = (id: Id<"todoSections">) => resolveId(sections, id);
  const resolveTodo = (todo: TodoListItem) => ({
    ...todo,
    listId: resolveList(todo.listId),
  });

  switch (change.type) {
    case "setCompleted":
      return { ...change, todo: resolveTodo(change.todo) };
    case "remove":
      return { ...change, todo: change.todo && resolveTodo(change.todo) };
    case "move":
      return {
        ...change,
        targetSectionId: resolveSection(change.targetSectionId),
      };
    case "reorderLists":
      return { ...change, listIds: change.listIds.map(resolveList) };
    case "createSection":
    case "renameSection":
      return {
        ...change,
        listId: resolveList(change.listId),
        sectionId: resolveSection(change.sectionId),
      };
    case "reorderSections":
      return {
        ...change,
        listId: resolveList(change.listId),
        sectionIds: change.sectionIds.map(resolveSection),
      };
    case "clearCompleted":
    case "uncheckCompleted":
      return {
        ...change,
        listId: resolveList(change.listId),
        todos: change.todos.map(resolveTodo),
      };
    case "create":
    case "createRecipe":
    case "createList":
    case "renameList":
    case "setListEmoji":
      return { ...change, listId: resolveList(change.listId) };
    default:
      return change;
  }
}

function resolveId<ItemId extends string>(items: Item<ItemId>[], id: ItemId) {
  return items.find((item) => hasId(item, id))?._id ?? id;
}

function createList(
  localStore: OptimisticLocalStore,
  { listId, title, emoji, kind }: TodoChangeOf<"createList">,
) {
  const lists = localStore.getQuery(api.queries.todoLists.list, {});

  if (!lists) {
    return;
  }

  const now = Date.now();
  const savedList = findList(localStore, listId);

  if (!savedList) {
    // New lists go last in the sidebar.
    localStore.setQuery(api.queries.todoLists.list, {}, [
      ...lists,
      {
        _id: listId,
        clientId: listId,
        _creationTime: now,
        title,
        emoji,
        kind,
        // Only used on the server.
        userId: "",
        order: lists.length,
        isOwner: true,
        openTodoCount: 0,
        completedTodoCount: 0,
        memberCount: 1,
        updatedAt: now,
      },
    ]);
  }

  // The list can arrive before its content, which is empty until then.
  if (kind === "recipe") {
    setMissingQuery(localStore, api.queries.recipes.list, { listId }, []);
    return;
  }

  setMissingQuery(localStore, api.queries.todos.listNotes, { listId }, []);

  if (kind === "regular") {
    setMissingQuery(localStore, api.queries.todos.listOpen, { listId }, []);
    setMissingQuery(
      localStore,
      api.queries.todos.listCompleted,
      completedArgs({ listId }),
      { page: [], isDone: true, continueCursor: "" },
    );
    return;
  }

  // The server gives the default section the client ID of its list.
  const sectionId = (savedList?.clientId ?? listId) as Id<"todoSections">;

  setMissingQuery(localStore, api.queries.todos.listSectioned, { listId }, []);
  setMissingQuery(localStore, api.queries.todoSections.list, { listId }, [
    {
      _id: sectionId,
      clientId: sectionId,
      _creationTime: now,
      listId,
      title: DEFAULT_TODO_SECTION_TITLE,
      order: 0,
      isDefault: true,
      updatedAt: now,
    },
  ]);
}

function setMissingQuery<Query extends FunctionReference<"query">>(
  localStore: OptimisticLocalStore,
  query: Query,
  args: FunctionArgs<Query>,
  value: FunctionReturnType<Query>,
) {
  if (localStore.getQuery(query, args) === undefined) {
    localStore.setQuery(query, args, value);
  }
}

function createSection(
  localStore: OptimisticLocalStore,
  { listId, sectionId, title }: TodoChangeOf<"createSection">,
) {
  const sections = localStore.getQuery(api.queries.todoSections.list, {
    listId,
  });

  if (sections && !sections.some(({ _id }) => _id === sectionId)) {
    const now = Date.now();

    localStore.setQuery(api.queries.todoSections.list, { listId }, [
      ...sections,
      {
        _id: sectionId,
        clientId: sectionId,
        _creationTime: now,
        listId,
        title,
        order: sections.length,
        isDefault: false,
        updatedAt: now,
      },
    ]);
  }
}

function createTodo(
  localStore: OptimisticLocalStore,
  { todoId, listId, title, fromRecipe }: TodoChangeOf<"create">,
) {
  if (fromRecipe) {
    addShoppingLink(localStore, { todoId, listId, ...fromRecipe });
  }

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
  { todoId, todo: savedTodo, completed }: TodoChangeOf<"setCompleted">,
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
    updateOpenTodos(localStore, todo.listId, (todos) => [
      ...todos,
      { ...nextTodo, order: getEndOrder(todos) },
    ]);
  }

  if (completed) {
    removeShoppingLinks(localStore, todo._id);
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
  { todoId, todo: savedTodo }: TodoChangeOf<"remove">,
) {
  const todo =
    findLoadedTodo(localStore, todoId) ??
    // A completed todo may only be in a page that is not loaded here.
    (savedTodo?.isCompleted ? savedTodo : undefined);
  const removed = todo ?? findRecipe(localStore, todoId);

  if (!removed) {
    return;
  }

  updateListTodos(localStore, removed.listId, (todos) =>
    todos.filter((current) => !hasId(current, todoId)),
  );
  updateRecipes(localStore, removed.listId, (recipes) =>
    recipes.filter((current) => !hasId(current, todoId)),
  );
  removeShoppingLinks(localStore, removed._id);
  updateListStats(
    localStore,
    removed.listId,
    todo?.isCompleted ? { completed: -1 } : { open: -1 },
  );

  for (const { args, value } of localStore.getAllQueries(
    api.queries.todos.get,
  )) {
    if (value && hasId(value.todo, todoId)) {
      localStore.setQuery(api.queries.todos.get, args, null);
    }
  }
}

function renameTodo(
  localStore: OptimisticLocalStore,
  { todoId, title }: TodoChangeOf<"rename">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (todo) {
    updateListTodos(localStore, todo.listId, (todos) =>
      todos.map((current) =>
        current._id === todo._id ? { ...current, title } : current,
      ),
    );
  }

  const recipe = findRecipe(localStore, todoId);

  if (recipe) {
    updateRecipes(localStore, recipe.listId, (recipes) =>
      recipes.map((current) =>
        current._id === recipe._id ? { ...current, title } : current,
      ),
    );
  }

  updateTodoDetail(localStore, todoId, (detail) => ({ ...detail, title }));
}

function setNote(
  localStore: OptimisticLocalStore,
  { todoId, value: description }: TodoChangeOf<"note">,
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
  { todoId, anchorTodoId, placement }: TodoChangeOf<"reposition">,
) {
  const todo = findLoadedTodo(localStore, todoId);

  if (!todo) {
    return;
  }

  updateOpenTodos(localStore, todo.listId, (todos) => {
    const nextTodos = todos.filter(({ _id }) => _id !== todo._id);
    const anchorIndex = nextTodos.findIndex((current) =>
      hasId(current, anchorTodoId),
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
  { todoId, targetSectionId, targetIndex }: TodoChangeOf<"move">,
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

function createRecipe(
  localStore: OptimisticLocalStore,
  { todoId, listId, title, sourceUrl }: TodoChangeOf<"createRecipe">,
) {
  const now = Date.now();
  const recipe = {
    status: sourceUrl ? ("importing" as const) : ("ready" as const),
    sourceUrl,
    totalMinutes: undefined,
    servings: undefined,
    categories: undefined,
    imageUrl: null,
  };
  const todo = {
    _id: todoId as Id<"todos">,
    clientId: todoId,
    listId,
    title: createTodoTitleContent(title),
  };

  if (!findRecipe(localStore, todoId)) {
    // Recipe lists show the newest first.
    updateRecipes(localStore, listId, (recipes) => [
      { ...todo, recipe: { ...recipe, photoUrl: null } },
      ...recipes,
    ]);
    updateListStats(localStore, listId, { open: 1 });
  }

  const list = findList(localStore, listId);

  if (list && !localStore.getQuery(api.queries.todos.get, { todoId })) {
    localStore.setQuery(
      api.queries.todos.get,
      { todoId },
      {
        todo: {
          ...todo,
          _creationTime: now,
          isCompleted: false,
          order: 0,
          updatedAt: now,
        },
        list: { _id: list._id, title: list.title, emoji: list.emoji },
        recipe: {
          ...recipe,
          // The server finds a recipe by the client ID of its todo too.
          _id: todoId as Id<"recipes">,
          importError: undefined,
          importedAt: undefined,
          ingredients: [],
          steps: [],
        },
      },
    );
  }
}

function editRecipe(
  localStore: OptimisticLocalStore,
  { todoId, value: { categories, ...content } }: TodoChangeOf<"recipe">,
) {
  const item = findRecipe(localStore, todoId);

  if (item) {
    const { totalMinutes, servings } = content;

    updateRecipes(localStore, item.listId, (recipes) =>
      recipes.map((current) =>
        current._id === item._id && current.recipe
          ? {
              ...current,
              recipe: {
                ...current.recipe,
                totalMinutes,
                servings,
                categories: categories ?? current.recipe.categories,
                status: "ready",
              },
            }
          : current,
      ),
    );
  }

  for (const { args, value } of localStore.getAllQueries(
    api.queries.todos.get,
  )) {
    if (value?.recipe && hasId(value.todo, todoId)) {
      localStore.setQuery(api.queries.todos.get, args, {
        ...value,
        recipe: {
          ...value.recipe,
          ...content,
          categories: categories ?? value.recipe.categories,
          status: "ready",
          importError: undefined,
        },
      });
    }
  }
}

function clearCompleted(
  localStore: OptimisticLocalStore,
  { listId }: TodoChangeOf<"clearCompleted">,
) {
  updateSectionedTodos(localStore, listId, (todos) =>
    todos.filter((todo) => !todo.isCompleted),
  );
  updateCompletedTodos(localStore, listId, () => []);
  updateList(localStore, listId, { completedTodoCount: 0 });
}

function uncheckCompleted(
  localStore: OptimisticLocalStore,
  { listId, todos: savedTodos }: TodoChangeOf<"uncheckCompleted">,
) {
  const reopen = (todo: TodoListItem): TodoListItem => ({
    ...todo,
    isCompleted: false,
    completedAt: undefined,
  });
  const completedTodos = [
    ...getLoadedCompletedTodos(localStore, listId),
    ...savedTodos,
  ].toSorted(
    (first, second) => (first.completedAt ?? 0) - (second.completedAt ?? 0),
  );
  const list = findList(localStore, listId);

  updateSectionedTodos(localStore, listId, (todos) => todos.map(reopen));
  // Regular lists put them last, in the order they were completed.
  updateOpenTodos(localStore, listId, (todos) => {
    const nextTodos = [...todos];

    for (const todo of completedTodos) {
      if (!nextTodos.some((current) => hasId(current, getStableId(todo)))) {
        nextTodos.push({ ...reopen(todo), order: getEndOrder(nextTodos) });
      }
    }

    return nextTodos;
  });
  updateCompletedTodos(localStore, listId, () => []);

  if (list) {
    updateList(localStore, listId, {
      openTodoCount: list.openTodoCount + list.completedTodoCount,
      completedTodoCount: 0,
    });
  }
}

function reorderLists(
  localStore: OptimisticLocalStore,
  { listIds }: TodoChangeOf<"reorderLists">,
) {
  const lists = localStore.getQuery(api.queries.todoLists.list, {});

  if (lists) {
    localStore.setQuery(
      api.queries.todoLists.list,
      {},
      sortByIds(lists, listIds),
    );
  }
}

function renameSection(
  localStore: OptimisticLocalStore,
  { listId, sectionId, title }: TodoChangeOf<"renameSection">,
) {
  const sections = localStore.getQuery(api.queries.todoSections.list, {
    listId,
  });

  if (sections) {
    localStore.setQuery(
      api.queries.todoSections.list,
      { listId },
      sections.map((section) =>
        section._id === sectionId ? { ...section, title } : section,
      ),
    );
  }
}

function reorderSections(
  localStore: OptimisticLocalStore,
  { listId, sectionIds }: TodoChangeOf<"reorderSections">,
) {
  const sections = localStore.getQuery(api.queries.todoSections.list, {
    listId,
  });

  if (sections) {
    localStore.setQuery(
      api.queries.todoSections.list,
      { listId },
      sortByIds(sections, sectionIds),
    );
  }
}

/** Sorts by the given IDs. Items made after the reorder stay last. */
function sortByIds<Item extends { _id: string }>(items: Item[], ids: string[]) {
  const positions = new Map(ids.map((id, index) => [id, index]));
  const getPosition = ({ _id }: Item) => positions.get(_id) ?? ids.length;

  return items.toSorted(
    (first, second) => getPosition(first) - getPosition(second),
  );
}

/** The order that puts a todo last in an ordered bucket. */
function getEndOrder(todos: TodoListItem[]) {
  const lastTodo = todos.at(-1);

  return lastTodo ? lastTodo.order + ORDER_STEP : 0;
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
    const todo = todos?.find((current) => hasId(current, todoId));

    if (todo) {
      return todo;
    }
  }

  return null;
}

function findRecipe(localStore: OptimisticLocalStore, todoId: string) {
  return localStore
    .getAllQueries(api.queries.recipes.list)
    .flatMap(({ value }) => value ?? [])
    .find((recipe) => hasId(recipe, todoId));
}

function findList(
  localStore: OptimisticLocalStore,
  listId: TodoListSummary["_id"],
) {
  return localStore
    .getQuery(api.queries.todoLists.list, {})
    ?.find(({ _id }) => _id === listId);
}

function updateRecipes(
  localStore: OptimisticLocalStore,
  listId: TodoListSummary["_id"],
  update: (recipes: RecipeListItem[]) => RecipeListItem[],
) {
  const recipes = localStore.getQuery(api.queries.recipes.list, { listId });

  if (recipes) {
    localStore.setQuery(api.queries.recipes.list, { listId }, update(recipes));
  }
}

/** Marks a recipe line as being on a shopping list. */
function addShoppingLink(
  localStore: OptimisticLocalStore,
  {
    todoId,
    listId,
    recipeId,
    ingredient,
  }: {
    todoId: string;
    listId: TodoListSummary["_id"];
    recipeId: string;
    ingredient: string;
  },
) {
  const list = findList(localStore, listId);
  const links =
    localStore.getQuery(api.queries.recipes.shoppingLinks, { recipeId }) ?? [];

  if (
    list &&
    !links.some(
      (link) => link.ingredient === ingredient && link.list._id === listId,
    )
  ) {
    localStore.setQuery(api.queries.recipes.shoppingLinks, { recipeId }, [
      ...links,
      {
        todoId: todoId as Id<"todos">,
        ingredient,
        list: { _id: list._id, title: list.title, emoji: list.emoji },
      },
    ]);
  }
}

/** Frees the recipe line of a todo that was checked or deleted. */
function removeShoppingLinks(
  localStore: OptimisticLocalStore,
  todoId: Id<"todos">,
) {
  for (const { args, value } of localStore.getAllQueries(
    api.queries.recipes.shoppingLinks,
  )) {
    if (value?.some((link) => link.todoId === todoId)) {
      localStore.setQuery(
        api.queries.recipes.shoppingLinks,
        args,
        value.filter((link) => link.todoId !== todoId),
      );
    }
  }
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
    if (value && hasId(value.todo, todoId)) {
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
  const list = findList(localStore, listId);

  if (list) {
    updateList(localStore, listId, {
      openTodoCount: Math.max(0, list.openTodoCount + (delta.open ?? 0)),
      completedTodoCount: Math.max(
        0,
        list.completedTodoCount + (delta.completed ?? 0),
      ),
    });
  }
}

function updateList(
  localStore: OptimisticLocalStore,
  listId: TodoListSummary["_id"],
  update: Partial<TodoListSummary>,
) {
  const lists = localStore.getQuery(api.queries.todoLists.list, {});

  if (lists) {
    localStore.setQuery(
      api.queries.todoLists.list,
      {},
      lists.map((list) =>
        list._id === listId ? { ...list, ...update } : list,
      ),
    );
  }
}
