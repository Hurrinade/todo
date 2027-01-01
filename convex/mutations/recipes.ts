import { compareValues, v } from "convex/values";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "../_generated/server";
import { requireAppUserId, requireListAccess } from "../shared/auth";
import { appError, notFoundError, requireId } from "../shared/errors";
import {
  cleanRecipeContent,
  getRecipeContent,
  getRecipeLinkLabel,
  parseRecipeInput,
  recipeCategoryValidator,
  recipeContentFields,
  recipeContentValidator,
} from "../shared/recipe";
import { createTodoTitleContent } from "../shared/todo";
import { updateTodoListStats } from "../shared/todoListStats";
import { getFirstOrder } from "../shared/todoOrder";
import { findCreatedTodo, requireTodo } from "../shared/todoRecord";
import { saveRecipeCopy } from "../system/recipes";

/**
 * Adds a recipe from the composer or the share page. A link is saved right
 * away and its page copied in the background; the todo shows the link until
 * it loads. A name starts an empty recipe typed by hand.
 */
export const create = mutation({
  args: {
    // Also takes the client ID of a list made offline.
    listId: v.string(),
    text: v.string(),
    // The app makes this ID for the recipe's todo, so repeating a create
    // returns the first recipe. Older versions of the app omit it.
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const input = parseRecipeInput(args.text);

    const saved = await findCreatedTodo(ctx, userId, args.clientId);

    if (saved) {
      return { todoId: saved._id, kind: input.kind };
    }

    const { listId } = await requireListAccess(ctx, args.listId, userId);
    const list = await ctx.db.get(listId);

    if (!list) {
      throw notFoundError("todoLists");
    }

    if (list.kind !== "recipe") {
      throw appError(
        "invalid_input",
        "Recipes can only be saved to recipe lists.",
        "recipeWrongList",
      );
    }

    const sourceUrl = input.kind === "link" ? input.sourceUrl : undefined;
    const title =
      input.kind === "link" ? getRecipeLinkLabel(input.sourceUrl) : input.name;

    if (sourceUrl) {
      const existing = await ctx.db
        .query("recipes")
        .withIndex("by_list_id_and_source_url", (q) =>
          q.eq("listId", listId).eq("sourceUrl", sourceUrl),
        )
        .first();

      if (existing) {
        throw appError(
          "conflict",
          "This recipe is already in this list.",
          "recipeExists",
        );
      }
    }

    const now = Date.now();
    const todoId = await ctx.db.insert("todos", {
      listId,
      title: createTodoTitleContent(title),
      clientId: args.clientId,
      isCompleted: false,
      order: await getFirstOrder(ctx, {
        listId,
        sectionId: undefined,
        isCompleted: false,
      }),
      updatedAt: now,
    });
    const recipeId = await ctx.db.insert("recipes", {
      listId,
      todoId,
      sourceUrl,
      status: sourceUrl ? "importing" : "ready",
      ingredients: [],
      steps: [],
      updatedAt: now,
    });

    await updateTodoListStats(ctx, listId, {
      openTodoDelta: 1,
      updatedAt: now,
    });

    if (sourceUrl) {
      await ctx.scheduler.runAfter(0, internal.system.recipeImport.run, {
        recipeId,
      });
    }

    return { todoId, kind: input.kind };
  },
});

// Tries a failed import again, e.g. after the site was down.
export const retryImport = mutation({
  args: {
    todoId: v.id("todos"),
  },
  handler: async (ctx, args) => {
    const recipe = await requireRecipeForTodo(ctx, args.todoId);

    if (recipe.status === "importing" || !recipe.sourceUrl) {
      return;
    }

    await ctx.db.patch(recipe._id, {
      status: "importing",
      errorMessage: undefined,
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.system.recipeImport.run, {
      recipeId: recipe._id,
    });
  },
});

/**
 * Saves ingredients, steps, time and servings typed in the app, fixing an
 * imported copy or filling in a recipe typed by hand. A failed import that
 * gets typed in counts as saved. Categories stay as they are when omitted.
 * `expected` is the content the edit started from. When someone else changed
 * it since, the edit is refused so the person can pick a version.
 */
export const updateContent = mutation({
  args: {
    // Also takes the client ID of a recipe made offline.
    todoId: v.string(),
    categories: v.optional(v.array(recipeCategoryValidator)),
    // Older versions of the app omit it and replace whatever is saved.
    expected: v.optional(recipeContentValidator),
    ...recipeContentFields,
  },
  handler: async (ctx, { todoId, categories, expected, ...typed }) => {
    const { _id } = await requireTodo(ctx, todoId);
    const recipe = await requireRecipeForTodo(ctx, _id);

    if (recipe.status === "importing") {
      throw appError(
        "conflict",
        "Wait until the copy is saved, then edit it.",
        "recipeImporting",
      );
    }

    const content = cleanRecipeContent(typed);
    const saved = getRecipeContent(recipe);

    // A repeated save whose first answer got lost is not a conflict.
    if (
      expected &&
      compareValues(saved, getRecipeContent(expected)) !== 0 &&
      compareValues(saved, content) !== 0
    ) {
      throw appError("conflict", "This recipe has changed.", "recipeChanged");
    }

    await ctx.db.patch(recipe._id, {
      ...content,
      ...(categories && { categories: [...new Set(categories)] }),
      status: "ready",
      errorMessage: undefined,
      pageText: undefined,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Saves the copy an agent made of a page the importer could not read. Only
 * failed recipes take one, so an agent never replaces a saved recipe or the
 * family's own edits.
 */
export const saveFailedCopyForUser = internalMutation({
  args: {
    userId: v.string(),
    todoId: v.string(),
    name: v.optional(v.string()),
    imageId: v.optional(v.id("_storage")),
    categories: v.array(recipeCategoryValidator),
    ...recipeContentFields,
  },
  handler: async (
    ctx,
    { userId, todoId, name, imageId, categories, ...fields },
  ) => {
    const recipe = await requireRecipeForTodo(
      ctx,
      requireId(ctx, "todos", todoId),
      userId,
    );

    if (recipe.status !== "failed") {
      throw appError("conflict", "Only failed recipes can be filled in.");
    }

    const content = cleanRecipeContent(fields);

    if (content.ingredients.length === 0 && content.steps.length === 0) {
      throw appError("invalid_input", "Add the ingredients or the steps.");
    }

    await saveRecipeCopy(ctx, recipe, { name, imageId, content });
    await ctx.db.patch(recipe._id, { categories: [...new Set(categories)] });
  },
});

// Sets the categories of several recipes at once, all or none.
export const setCategoriesForUser = internalMutation({
  args: {
    userId: v.string(),
    recipes: v.array(
      v.object({
        todoId: v.string(),
        categories: v.array(recipeCategoryValidator),
      }),
    ),
  },
  handler: async (ctx, args) => {
    for (const { todoId, categories } of args.recipes) {
      const recipe = await requireRecipeForTodo(
        ctx,
        requireId(ctx, "todos", todoId),
        args.userId,
      );

      // `updatedAt` stays, since the recipe itself did not change.
      await ctx.db.patch(recipe._id, {
        categories: [...new Set(categories)],
      });
    }
  },
});

// Pass `mcpUserId` for MCP calls, which have no signed-in session.
async function requireRecipeForTodo(
  ctx: MutationCtx,
  todoId: Id<"todos">,
  mcpUserId?: string,
) {
  const userId = mcpUserId ?? (await requireAppUserId(ctx));
  const todo = await ctx.db.get(todoId);

  if (!todo) {
    throw notFoundError("todos");
  }

  await requireListAccess(ctx, todo.listId, userId);
  const recipe = await ctx.db
    .query("recipes")
    .withIndex("by_todo_id", (q) => q.eq("todoId", todo._id))
    .unique();

  if (!recipe) {
    throw notFoundError("recipes");
  }

  return recipe;
}
