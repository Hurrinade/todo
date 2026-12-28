import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import {
  getRecipeHost,
  getRecipeLinkLabel,
  recipeContentFields,
  recipeImportErrorValidator,
  type RecipeContent,
} from "../shared/recipe";
import { createTodoTitleContent, getTodoTitleText } from "../shared/todo";

const THUMBNAIL_BATCH_SIZE = 50;
const THUMBNAIL_INTERVAL_MS = 250;

// Reads and writes for system/recipeImport.ts. The recipe or its todo may be
// deleted while the page downloads, so the writes ignore missing documents.

export const getImport = internalQuery({
  args: { recipeId: v.id("recipes") },
  handler: async (ctx, args) => {
    const recipe = await ctx.db.get(args.recipeId);

    return recipe?.status === "importing" && recipe.sourceUrl
      ? { sourceUrl: recipe.sourceUrl }
      : null;
  },
});

export const completeImport = internalMutation({
  args: {
    recipeId: v.id("recipes"),
    name: v.string(),
    imageId: v.optional(v.id("_storage")),
    ...recipeContentFields,
  },
  handler: async (ctx, { recipeId, name, imageId, ...content }) => {
    const recipe = await ctx.db.get(recipeId);
    const todo = recipe && (await ctx.db.get(recipe.todoId));

    if (!recipe || !todo) {
      if (imageId) {
        await ctx.storage.delete(imageId);
      }

      return;
    }

    await saveRecipeCopy(ctx, recipe, { name, imageId, content });
  },
});

/**
 * Marks a recipe ready with content copied from its page, by the importer or
 * an agent. Without a name the todo keeps its title.
 */
export async function saveRecipeCopy(
  ctx: Pick<MutationCtx, "db" | "scheduler" | "storage">,
  recipe: Doc<"recipes">,
  copy: {
    name?: string;
    imageId?: Id<"_storage">;
    content: RecipeContent;
  },
) {
  const now = Date.now();

  if (copy.imageId) {
    await deletePhoto(ctx, recipe);
    await ctx.scheduler.runAfter(
      0,
      internal.system.recipeImages.createThumbnail,
      { recipeId: recipe._id, imageId: copy.imageId },
    );
  }

  await ctx.db.patch(recipe._id, {
    ...copy.content,
    status: "ready",
    errorMessage: undefined,
    pageText: undefined,
    ...(copy.imageId && { imageId: copy.imageId, thumbnailId: undefined }),
    importedAt: now,
    updatedAt: now,
  });

  if (copy.name !== undefined) {
    await ctx.db.patch(recipe.todoId, {
      title: createTodoTitleContent(copy.name),
      updatedAt: now,
    });
  }
}

export const failImport = internalMutation({
  args: {
    recipeId: v.id("recipes"),
    error: recipeImportErrorValidator,
    pageTitle: v.optional(v.string()),
    pageText: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const recipe = await ctx.db.get(args.recipeId);
    const todo = recipe && (await ctx.db.get(recipe.todoId));

    if (!recipe || !todo) {
      return;
    }

    const now = Date.now();

    await ctx.db.patch(recipe._id, {
      status: "failed",
      errorMessage: args.error,
      // A retry that finds the page gone keeps the text saved earlier.
      pageText: args.pageText ?? recipe.pageText,
      updatedAt: now,
    });

    if (!recipe.sourceUrl) {
      return;
    }

    // Only replace the placeholder link, never a name the family chose.
    // Recipes saved before the link placeholder used the host name.
    const linkLabel = getRecipeLinkLabel(recipe.sourceUrl);
    const currentTitle = getTodoTitleText(todo.title);
    const nextTitle = args.pageTitle ?? linkLabel;

    if (
      (currentTitle === linkLabel ||
        currentTitle === getRecipeHost(recipe.sourceUrl)) &&
      currentTitle !== nextTitle
    ) {
      await ctx.db.patch(todo._id, {
        title: createTodoTitleContent(nextTitle),
        updatedAt: now,
      });
    }
  },
});

/**
 * Saves the thumbnail made from a photo. Drops it when the recipe was deleted,
 * got another photo or already has a thumbnail.
 */
export const saveThumbnail = internalMutation({
  args: {
    recipeId: v.id("recipes"),
    imageId: v.id("_storage"),
    thumbnailId: v.id("_storage"),
  },
  handler: async (ctx, { recipeId, imageId, thumbnailId }) => {
    const recipe = await ctx.db.get(recipeId);

    if (recipe?.imageId !== imageId || recipe.thumbnailId) {
      await ctx.storage.delete(thumbnailId);
      return;
    }

    await ctx.db.patch(recipeId, { thumbnailId });
  },
});

/**
 * Makes thumbnails for recipes saved before thumbnails. Nothing calls it. Run
 * it once per deployment:
 * `bunx convex run system/recipes:addMissingThumbnails` (`--prod` for
 * production). Each photo gets its own job, a few per second, so one bad photo
 * stops nothing. Running it again only retries recipes without a thumbnail. Let
 * convertSavedPhotos finish first: it swaps photos, which drops thumbnails
 * still being made.
 */
export const addMissingThumbnails = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("recipes")
      .paginate({
        numItems: THUMBNAIL_BATCH_SIZE,
        cursor: args.cursor ?? null,
      });

    for (const [index, { _id, imageId, thumbnailId }] of page.entries()) {
      if (imageId && !thumbnailId) {
        await ctx.scheduler.runAfter(
          index * THUMBNAIL_INTERVAL_MS,
          internal.system.recipeImages.createThumbnail,
          { recipeId: _id, imageId },
        );
      }
    }

    if (!isDone) {
      await ctx.scheduler.runAfter(
        page.length * THUMBNAIL_INTERVAL_MS,
        internal.system.recipes.addMissingThumbnails,
        { cursor: continueCursor },
      );
    }
  },
});

// The next two serve recipeImages.convertSavedPhotos and go away with it.

export const listPhotos = internalQuery({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const result = await ctx.db.query("recipes").paginate(args.paginationOpts);

    return {
      ...result,
      page: result.page.flatMap(({ _id, imageId }) =>
        imageId ? [{ recipeId: _id, imageId }] : [],
      ),
    };
  },
});

/**
 * Switches a recipe to a converted photo and deletes the old one. When the
 * recipe was deleted or got another photo meanwhile, drops the converted one.
 * A thumbnail stays, since the picture is the same.
 */
export const replacePhoto = internalMutation({
  args: {
    recipeId: v.id("recipes"),
    fromImageId: v.id("_storage"),
    toImageId: v.id("_storage"),
  },
  handler: async (ctx, { recipeId, fromImageId, toImageId }) => {
    const recipe = await ctx.db.get(recipeId);

    if (recipe?.imageId !== fromImageId) {
      await ctx.storage.delete(toImageId);
      return;
    }

    await ctx.db.patch(recipeId, { imageId: toImageId });
    await ctx.storage.delete(fromImageId);
  },
});

/** Deletes a todo's recipe and its stored image, if it has one. */
export async function deleteRecipeForTodo(
  ctx: Pick<MutationCtx, "db" | "storage">,
  todoId: Id<"todos">,
) {
  const recipe = await ctx.db
    .query("recipes")
    .withIndex("by_todo_id", (q) => q.eq("todoId", todoId))
    .unique();

  if (recipe) {
    await deleteRecipe(ctx, recipe);
  }
}

export async function deleteRecipe(
  ctx: Pick<MutationCtx, "db" | "storage">,
  recipe: Doc<"recipes">,
) {
  await ctx.db.delete(recipe._id);
  await deletePhoto(ctx, recipe);
}

// A photo and its thumbnail always go together.
async function deletePhoto(
  ctx: Pick<MutationCtx, "storage">,
  { imageId, thumbnailId }: Doc<"recipes">,
) {
  for (const id of [imageId, thumbnailId]) {
    if (id) {
      await ctx.storage.delete(id);
    }
  }
}
