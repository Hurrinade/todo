import { compareValues, v, type ObjectType } from "convex/values";

import { internalMutation, mutation } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  getListMembership,
  requireAppUserId,
  requireListAccess,
} from "../shared/auth";
import { findTodo, resolveSectionId } from "../shared/clientId";
import { appError, notFoundError, requireId } from "../shared/errors";
import {
  findCreatedTodo,
  findRecipe,
  getTodoRecord,
  requireTodo,
} from "../shared/todoRecord";
import { deleteRecipeForTodo } from "../system/recipes";
import { processCompletedTodos } from "../system/todoBatches";
import { updateTodoListStats } from "../shared/todoListStats";
import {
  getFirstOrder,
  getLastOrder,
  getNeighboursAtIndex,
  getNeighboursOfAnchor,
  placeTodo,
} from "../shared/todoOrder";
import {
  createTodoNoteContent,
  createTodoTitleContent,
  MAX_TODOS_PER_BATCH,
  normalizeTodoDescription,
  normalizeTodoTitleContent,
  todoNoteContentValidator,
  todoTitleContentValidator,
} from "../shared/todo";

// The app queues todo changes on the device and sends them later, so the public
// mutations here can be repeated and take client IDs.
export const create = mutation({
  args: {
    listId: v.string(),
    title: todoTitleContentValidator,
    // Repeating a create with the same client ID returns the first todo.
    // Versions of the app before offline mode omit it.
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const saved = await findCreatedTodo(ctx, userId, args.clientId);

    if (saved) {
      return saved._id;
    }

    const { listId } = await requireListAccess(ctx, args.listId, userId);
    const [todoId] = await createTodosForUser(ctx, userId, [
      { ...args, listId },
    ]);

    return todoId;
  },
});

// Adds a recipe ingredient to a regular or sectioned list, linked back to its
// recipe line. `title` is the line at the cook's serving count. When the line
// is already open in that list, returns that todo so a double tap adds it once.
// An item added offline can arrive after its line or recipe is gone. It is
// still needed from the shop, so it is then added without the link.
export const createFromRecipe = mutation({
  args: {
    // Also takes the client ID of the todo of a recipe made offline.
    recipeId: v.string(),
    ingredient: v.string(),
    listId: v.string(),
    title: v.string(),
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const saved = await findCreatedTodo(ctx, userId, args.clientId);

    if (saved) {
      return saved._id;
    }

    // Check the target list before looking for an existing link, so the
    // answer never reveals what is on a list the caller cannot open.
    const { listId } = await requireListAccess(ctx, args.listId, userId);
    const recipe = await findRecipe(ctx, args.recipeId);
    const canLink =
      recipe !== null &&
      recipe.ingredients.includes(args.ingredient) &&
      (await getListMembership(ctx, recipe.listId, userId)) !== null;

    if (canLink) {
      const linkedTodos = await ctx.db
        .query("todos")
        .withIndex("by_from_recipe_and_completed", (q) =>
          q.eq("fromRecipe.recipeId", recipe._id).eq("isCompleted", false),
        )
        .collect();
      const existing = linkedTodos.find(
        (todo) =>
          todo.listId === listId &&
          todo.fromRecipe?.ingredient === args.ingredient,
      );

      if (existing) {
        return existing._id;
      }
    }

    const [todoId] = await createTodosForUser(ctx, userId, [
      {
        listId,
        title: createTodoTitleContent(args.title),
        fromRecipe: canLink
          ? { recipeId: recipe._id, ingredient: args.ingredient }
          : undefined,
        clientId: args.clientId,
      },
    ]);

    return todoId;
  },
});

// Creates plain-text todos for MCP in one transaction and returns them in input order.
export const createManyForUser = internalMutation({
  args: {
    userId: v.string(),
    todos: v.array(
      v.object({
        listId: v.string(),
        sectionId: v.optional(v.string()),
        title: v.string(),
        description: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    if (args.todos.length === 0 || args.todos.length > MAX_TODOS_PER_BATCH) {
      throw appError(
        "invalid_input",
        `Provide between 1 and ${MAX_TODOS_PER_BATCH} todos.`,
      );
    }

    const todoIds = await createTodosForUser(
      ctx,
      args.userId,
      args.todos.map((todo) => ({
        listId: requireId(ctx, "todoLists", todo.listId),
        sectionId:
          todo.sectionId === undefined
            ? undefined
            : requireId(ctx, "todoSections", todo.sectionId),
        title: createTodoTitleContent(todo.title),
        description:
          todo.description === undefined
            ? undefined
            : createTodoNoteContent(todo.description),
      })),
    );

    return Promise.all(todoIds.map((todoId) => getTodoRecord(ctx, todoId)));
  },
});

export const setCompleted = mutation({
  args: {
    todoId: v.string(),
    completed: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await requireTodo(ctx, args.todoId);

    await setTodoCompletedForUser(ctx, userId, todo, args.completed);
    return null;
  },
});

// Only for apps opened before setCompleted existed. Remove once those are gone.
export const toggle = mutation({
  args: {
    todoId: v.id("todos"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await ctx.db.get(args.todoId);

    if (!todo) {
      throw notFoundError("todos");
    }

    await setTodoCompletedForUser(ctx, userId, todo, !todo.isCompleted);
  },
});

export const setCompletedForUser = internalMutation({
  args: {
    userId: v.string(),
    todoId: v.string(),
    completed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const todo = await ctx.db.get(requireId(ctx, "todos", args.todoId));

    if (!todo) {
      throw notFoundError("todos");
    }

    await setTodoCompletedForUser(ctx, args.userId, todo, args.completed);

    return getTodoRecord(ctx, todo._id);
  },
});

export const rename = mutation({
  args: {
    todoId: v.string(),
    title: todoTitleContentValidator,
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await requireTodo(ctx, args.todoId);

    await requireListAccess(ctx, todo.listId, userId);

    await ctx.db.patch(todo._id, {
      title: normalizeTodoTitleContent(args.title),
      updatedAt: Date.now(),
    });
  },
});

export const updateDescription = mutation({
  args: {
    todoId: v.string(),
    description: v.optional(todoNoteContentValidator),
    // Older clients omit the precondition. Null means the note was empty.
    expectedDescription: v.optional(
      v.union(todoNoteContentValidator, v.null()),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await requireTodo(ctx, args.todoId);

    await requireListAccess(ctx, todo.listId, userId);

    // A repeated save whose first answer got lost is not a conflict.
    if (
      compareValues(todo.description ?? null, args.description ?? null) === 0
    ) {
      return null;
    }

    if (
      args.expectedDescription !== undefined &&
      compareValues(todo.description ?? null, args.expectedDescription) !== 0
    ) {
      throw appError("conflict", "This note has changed.", "noteChanged");
    }

    await ctx.db.patch(todo._id, {
      description: normalizeTodoDescription(args.description),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const updateForUser = internalMutation({
  args: {
    userId: v.string(),
    todoId: v.string(),
    title: v.optional(v.string()),
    description: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const todo = await ctx.db.get(requireId(ctx, "todos", args.todoId));

    if (!todo) {
      throw notFoundError("todos");
    }

    await requireListAccess(ctx, todo.listId, args.userId);

    if (args.title === undefined && args.description === undefined) {
      throw appError(
        "invalid_input",
        "Provide a title or description to update.",
      );
    }

    const title =
      args.title === undefined
        ? todo.title
        : createTodoTitleContent(args.title);
    const description =
      args.description === undefined
        ? todo.description
        : args.description === null
          ? undefined
          : createTodoNoteContent(args.description);

    await ctx.db.patch(todo._id, {
      title,
      description,
      updatedAt: Date.now(),
    });

    return getTodoRecord(ctx, todo._id);
  },
});

export const remove = mutation({
  args: {
    todoId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await requireTodo(ctx, args.todoId);

    await removeTodoForUser(ctx, userId, todo._id);
  },
});

export const removeForUser = internalMutation({
  args: {
    userId: v.string(),
    todoId: v.string(),
  },
  handler: (ctx, args) =>
    removeTodoForUser(ctx, args.userId, requireId(ctx, "todos", args.todoId)),
});

export const reposition = mutation({
  args: {
    todoId: v.string(),
    anchorTodoId: v.string(),
    placement: v.union(v.literal("before"), v.literal("after")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const [todo, anchorTodo] = await Promise.all([
      requireTodo(ctx, args.todoId),
      requireTodo(ctx, args.anchorTodoId),
    ]);

    await requireListAccess(ctx, todo.listId, userId);

    if (todo._id === anchorTodo._id) {
      throw appError(
        "invalid_input",
        "A todo cannot be positioned relative to itself.",
      );
    }

    if (todo.listId !== anchorTodo.listId) {
      throw appError("invalid_input", "Todos must belong to the same list.");
    }

    const list = await ctx.db.get(todo.listId);

    if (!list || list.kind !== "regular") {
      throw appError(
        "invalid_input",
        "Repositioning is only available in regular lists.",
      );
    }

    if (todo.isCompleted || anchorTodo.isCompleted) {
      throw appError("invalid_input", "Only open todos can be repositioned.");
    }

    const neighbours = await getNeighboursOfAnchor(
      ctx,
      anchorTodo,
      todo._id,
      args.placement,
    );

    await placeTodo(ctx, todo, anchorTodo, neighbours, Date.now());
  },
});

export const move = mutation({
  args: {
    todoId: v.string(),
    targetSectionId: v.string(),
    targetIndex: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const [todo, targetSectionId] = await Promise.all([
      requireTodo(ctx, args.todoId),
      resolveSectionId(ctx, args.targetSectionId),
    ]);

    if (!targetSectionId) {
      throw notFoundError("todoSections");
    }

    await moveTodoForUser(
      ctx,
      userId,
      todo._id,
      targetSectionId,
      args.targetIndex,
    );
  },
});

export const moveToSectionEndForUser = internalMutation({
  args: {
    userId: v.string(),
    todoId: v.string(),
    targetSectionId: v.string(),
  },
  handler: async (ctx, args) => {
    const todoId = await moveTodoForUser(
      ctx,
      args.userId,
      requireId(ctx, "todos", args.todoId),
      requireId(ctx, "todoSections", args.targetSectionId),
    );

    return getTodoRecord(ctx, todoId);
  },
});

const completedTodosArgs = {
  listId: v.string(),
  // When the person asked for it, by their clock. Offline that can be hours
  // before it arrives. Older versions of the app omit it, which means now.
  requestedAt: v.optional(v.number()),
  // Todos checked on that device whose change was still waiting to sync then.
  todoIds: v.optional(v.array(v.string())),
};

export const clearCompleted = mutation({
  args: completedTodosArgs,
  handler: (ctx, args) => finishCompletedTodos(ctx, "clear", args),
});

export const uncheckCompleted = mutation({
  args: completedTodosArgs,
  handler: (ctx, args) => finishCompletedTodos(ctx, "uncheck", args),
});

// How far a device clock may be behind before todos checked just before a bulk
// action are left out of it.
const CLOCK_TOLERANCE_MS = 60_000;

/**
 * Clears or unchecks the todos that were completed when the person asked for
 * it. Todos someone else checked after that stay as they are. Runs the first
 * batch here and schedules the rest, so the app updates right away even for
 * lists with a long completed history.
 */
async function finishCompletedTodos(
  ctx: MutationCtx,
  action: "clear" | "uncheck",
  {
    requestedAt = Infinity,
    todoIds = [],
    ...args
  }: ObjectType<typeof completedTodosArgs>,
) {
  const { listId } = await requireListAccess(ctx, args.listId);
  const completedBefore = Math.min(
    Date.now(),
    requestedAt + CLOCK_TOLERANCE_MS,
  );

  // The server dates a completion when it arrives, so these look too recent.
  for (const todoId of todoIds) {
    const todo = await findTodo(ctx, todoId);

    if (
      todo?.listId === listId &&
      todo.completedAt !== undefined &&
      todo.completedAt > completedBefore
    ) {
      await ctx.db.patch(todo._id, { completedAt: completedBefore });
    }
  }

  await processCompletedTodos(ctx, { listId, action, completedBefore });
}

type CreateTodoInput = {
  listId: Id<"todoLists">;
  sectionId?: Id<"todoSections">;
  title: Doc<"todos">["title"];
  description?: Doc<"todos">["description"];
  fromRecipe?: Doc<"todos">["fromRecipe"];
  clientId?: string;
};

// Creates todos in one transaction, updating each list's stats once.
// Returns the new IDs in input order.
async function createTodosForUser(
  ctx: MutationCtx,
  userId: string,
  inputs: CreateTodoInput[],
) {
  const now = Date.now();
  const todoIds: Id<"todos">[] = [];
  const createdCounts = new Map<Id<"todoLists">, number>();

  // New todos go to the top of their section, so inserting in reverse keeps
  // the batch in input order.
  for (const input of inputs.toReversed()) {
    todoIds.unshift(await insertTodoForUser(ctx, userId, input, now));
    createdCounts.set(input.listId, (createdCounts.get(input.listId) ?? 0) + 1);
  }

  for (const [listId, count] of createdCounts) {
    await updateTodoListStats(ctx, listId, {
      openTodoDelta: count,
      updatedAt: now,
    });
  }

  return todoIds;
}

async function insertTodoForUser(
  ctx: MutationCtx,
  userId: string,
  args: CreateTodoInput,
  now: number,
) {
  await requireListAccess(ctx, args.listId, userId);
  const list = await ctx.db.get(args.listId);

  if (!list) {
    throw notFoundError("todoLists");
  }

  if (list.kind === "recipe") {
    throw appError(
      "invalid_input",
      "Recipe lists only take recipe links, added from the app.",
    );
  }

  let sectionId = args.sectionId;

  if (list.kind === "regular") {
    if (sectionId) {
      throw appError("invalid_input", "Regular lists cannot contain sections.");
    }
  } else if (sectionId) {
    const section = await ctx.db.get(sectionId);

    if (!section || section.listId !== args.listId) {
      throw notFoundError("todoSections");
    }
  } else {
    sectionId = await getDefaultSectionId(ctx, args.listId);
  }

  return ctx.db.insert("todos", {
    listId: args.listId,
    sectionId,
    title: normalizeTodoTitleContent(args.title),
    description: normalizeTodoDescription(args.description),
    fromRecipe: args.fromRecipe,
    clientId: args.clientId,
    isCompleted: false,
    order: await getFirstOrder(ctx, {
      listId: args.listId,
      sectionId,
      isCompleted: false,
    }),
    updatedAt: now,
  });
}

async function setTodoCompletedForUser(
  ctx: MutationCtx,
  userId: string,
  todo: Doc<"todos">,
  completed: boolean,
) {
  await requireListAccess(ctx, todo.listId, userId);

  if (todo.isCompleted === completed) {
    return;
  }

  // Completed todos are deleted after two weeks, so saved recipes never are.
  if ((await ctx.db.get(todo.listId))?.kind === "recipe") {
    throw appError("invalid_input", "Recipes cannot be completed.");
  }

  const now = Date.now();

  // Section todos keep their place. Regular list todos move to the end of
  // the other bucket.
  await ctx.db.patch(todo._id, {
    isCompleted: completed,
    completedAt: completed ? now : undefined,
    order: todo.sectionId
      ? todo.order
      : await getLastOrder(ctx, { ...todo, isCompleted: completed }),
    updatedAt: now,
  });
  await updateTodoListStats(ctx, todo.listId, {
    openTodoDelta: completed ? -1 : 1,
    completedTodoDelta: completed ? 1 : -1,
    updatedAt: now,
  });
}

async function removeTodoForUser(
  ctx: MutationCtx,
  userId: string,
  todoId: Id<"todos">,
) {
  const todo = await ctx.db.get(todoId);

  if (!todo) {
    throw notFoundError("todos");
  }

  await requireListAccess(ctx, todo.listId, userId);

  await ctx.db.delete(todoId);
  await deleteRecipeForTodo(ctx, todoId);
  await updateTodoListStats(ctx, todo.listId, {
    openTodoDelta: todo.isCompleted ? 0 : -1,
    completedTodoDelta: todo.isCompleted ? -1 : 0,
    updatedAt: Date.now(),
  });

  return todoId;
}

/** Moves a todo to slot `targetIndex` of the target section, or to its end. */
async function moveTodoForUser(
  ctx: MutationCtx,
  userId: string,
  todoId: Id<"todos">,
  targetSectionId: Id<"todoSections">,
  targetIndex?: number,
) {
  const todo = await ctx.db.get(todoId);

  if (!todo) {
    throw notFoundError("todos");
  }

  await requireListAccess(ctx, todo.listId, userId);

  const [list, targetSection] = await Promise.all([
    ctx.db.get(todo.listId),
    ctx.db.get(targetSectionId),
  ]);

  if (!list) {
    throw notFoundError("todoLists");
  }

  if (list.kind !== "sectioned") {
    throw appError(
      "invalid_input",
      "Todo moves are only available in sectioned lists.",
    );
  }

  if (!todo.sectionId) {
    throw appError("not_found", "Todo is missing its section.");
  }

  if (!targetSection || targetSection.listId !== todo.listId) {
    throw notFoundError("todoSections");
  }

  const bucket = { ...todo, sectionId: targetSectionId };
  const neighbours = await getNeighboursAtIndex(
    ctx,
    bucket,
    todo._id,
    targetIndex,
  );

  await placeTodo(ctx, todo, bucket, neighbours, Date.now());

  return todoId;
}

async function getDefaultSectionId(ctx: MutationCtx, listId: Id<"todoLists">) {
  const defaultSection = await ctx.db
    .query("todoSections")
    .withIndex("by_list_id_and_default", (q) =>
      q.eq("listId", listId).eq("isDefault", true),
    )
    .unique();

  if (!defaultSection) {
    throw appError("not_found", "Default section was not found.");
  }

  return defaultSection._id;
}
