import { compareValues, v } from "convex/values";

import { internalMutation, mutation } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { requireAppUserId, requireListAccess } from "../shared/auth";
import { appError, notFoundError, requireId } from "../shared/errors";
import { findTodo, getTodoRecord, requireTodo } from "../shared/todoRecord";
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
  requireClientTodoId,
  todoNoteContentValidator,
  todoTitleContentValidator,
} from "../shared/todo";

// The app queues todo changes on the device and sends them later, so the public
// mutations here can be repeated and take a client ID as `todoId`.
export const create = mutation({
  args: {
    listId: v.id("todoLists"),
    title: todoTitleContentValidator,
    // Repeating a create with the same client ID returns the first todo.
    // Versions of the app before offline mode omit it.
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);

    if (args.clientId !== undefined) {
      const existing = await findTodo(ctx, requireClientTodoId(args.clientId));

      if (existing) {
        await requireListAccess(ctx, existing.listId, userId);
        return existing._id;
      }
    }

    const [todoId] = await createTodosForUser(ctx, userId, [args]);

    return todoId;
  },
});

// Adds a recipe ingredient to a regular or sectioned list, linked back to its
// recipe line. `title` is the line at the cook's serving count. When the line
// is already open in that list, returns that todo so a double tap adds it once.
export const createFromRecipe = mutation({
  args: {
    recipeId: v.id("recipes"),
    ingredient: v.string(),
    listId: v.id("todoLists"),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const recipe = await ctx.db.get(args.recipeId);

    if (!recipe) {
      throw notFoundError("recipes");
    }

    // Check the target list before looking for an existing link, so the
    // answer never reveals what is on a list the caller cannot open.
    await requireListAccess(ctx, recipe.listId, userId);
    await requireListAccess(ctx, args.listId, userId);

    if (!recipe.ingredients.includes(args.ingredient)) {
      throw appError("invalid_input", "This line is not in the recipe.");
    }

    const linkedTodos = await ctx.db
      .query("todos")
      .withIndex("by_from_recipe_and_completed", (q) =>
        q.eq("fromRecipe.recipeId", recipe._id).eq("isCompleted", false),
      )
      .collect();
    const existing = linkedTodos.find(
      (todo) =>
        todo.listId === args.listId &&
        todo.fromRecipe?.ingredient === args.ingredient,
    );

    if (existing) {
      return existing._id;
    }

    const [todoId] = await createTodosForUser(ctx, userId, [
      {
        listId: args.listId,
        title: createTodoTitleContent(args.title),
        fromRecipe: { recipeId: recipe._id, ingredient: args.ingredient },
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
    targetSectionId: v.id("todoSections"),
    targetIndex: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const todo = await requireTodo(ctx, args.todoId);

    await moveTodoForUser(
      ctx,
      userId,
      todo._id,
      args.targetSectionId,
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

// Bulk actions below run their first batch here and schedule the rest, so the
// UI updates right away even for lists with a long completed history.
export const clearCompleted = mutation({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    await requireListAccess(ctx, args.listId, userId);

    await processCompletedTodos(ctx, {
      listId: args.listId,
      action: "clear",
      completedBefore: Date.now(),
    });
  },
});

export const uncheckCompleted = mutation({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    await requireListAccess(ctx, args.listId, userId);

    await processCompletedTodos(ctx, {
      listId: args.listId,
      action: "uncheck",
      completedBefore: Date.now(),
    });
  },
});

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
