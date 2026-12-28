import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import sharp from "sharp";

import { internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";
import {
  createTodoTitleContent,
  getTodoTitleText,
} from "../convex/shared/todo";
import { modulesIn } from "./convex-modules";

const userId = "user_test";

// Seeds a recipe list with one recipe that is still importing.
async function setup() {
  const t = convexTest(schema, modulesIn("convex"));
  const ids = await t.run(async (ctx) => {
    const listId = await ctx.db.insert("todoLists", {
      title: "Recipes",
      kind: "recipe",
      userId,
      openTodoCount: 1,
      completedTodoCount: 0,
      memberCount: 1,
      updatedAt: 0,
    });
    await ctx.db.insert("todoListUsers", { listId, userId });
    const todoId = await ctx.db.insert("todos", {
      listId,
      title: createTodoTitleContent("example.com"),
      isCompleted: false,
      order: 0,
      updatedAt: 0,
    });
    const recipeId = await ctx.db.insert("recipes", {
      listId,
      todoId,
      sourceUrl: "https://www.example.com/risotto",
      status: "importing",
      ingredients: [],
      steps: [],
      updatedAt: 0,
    });

    return { listId, todoId, recipeId };
  });

  return { t, ...ids };
}

test("a finished import names the todo and deleting it removes the copy", async () => {
  const { t, todoId, recipeId } = await setup();
  const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["img"])));

  await t.mutation(internal.system.recipes.completeImport, {
    recipeId,
    name: "Risotto",
    imageId,
    ingredients: ["rice"],
    steps: ["Stir."],
  });

  const saved = await t.run(async (ctx) => ({
    todo: await ctx.db.get(todoId),
    recipe: await ctx.db.get(recipeId),
  }));
  expect(saved.todo && getTodoTitleText(saved.todo.title)).toBe("Risotto");
  expect(saved.recipe).toMatchObject({ status: "ready", imageId });

  await t.mutation(internal.mutations.todos.removeForUser, { userId, todoId });

  const removed = await t.run(async (ctx) => ({
    recipe: await ctx.db.get(recipeId),
    image: await ctx.storage.getUrl(imageId),
  }));
  expect(removed).toEqual({ recipe: null, image: null });
});

test("converting saved photos swaps in a small WebP and keeps unreadable ones", async () => {
  const { t, listId, todoId, recipeId } = await setup();
  const jpeg = await sharp({
    create: { width: 3200, height: 1600, channels: 3, background: "#a33" },
  })
    .jpeg()
    .toBuffer();
  const ids = await t.run(async (ctx) => {
    const bigId = await ctx.storage.store(new Blob([new Uint8Array(jpeg)]));
    const brokenId = await ctx.storage.store(new Blob(["img"]));
    await ctx.db.patch(recipeId, { imageId: bigId });
    const brokenRecipeId = await ctx.db.insert("recipes", {
      listId,
      todoId,
      status: "ready",
      imageId: brokenId,
      ingredients: [],
      steps: [],
      updatedAt: 0,
    });

    return { bigId, brokenId, brokenRecipeId };
  });

  await t.action(internal.system.recipeImages.convertSavedPhotos, {});

  const saved = await t.run(async (ctx) => {
    const imageId = (await ctx.db.get(recipeId))?.imageId;
    const photo = imageId && (await ctx.storage.get(imageId));

    return {
      photo: photo ? await photo.arrayBuffer() : null,
      original: await ctx.storage.getUrl(ids.bigId),
      brokenId: (await ctx.db.get(ids.brokenRecipeId))?.imageId,
      broken: await ctx.storage.getUrl(ids.brokenId),
    };
  });
  expect(saved.photo && (await sharp(saved.photo).metadata())).toMatchObject({
    format: "webp",
    width: 1600,
    height: 800,
  });
  expect(saved.original).toBeNull();
  expect(saved.brokenId).toBe(ids.brokenId);
  expect(saved.broken).not.toBeNull();
});

test("a thumbnail follows its photo and never outlives it", async () => {
  const { t, todoId, recipeId } = await setup();
  const storeFile = (text: string) =>
    t.run((ctx) => ctx.storage.store(new Blob([text])));
  const importPhoto = async () => {
    const imageId = await storeFile("photo");
    await t.mutation(internal.system.recipes.completeImport, {
      recipeId,
      name: "Risotto",
      imageId,
      ingredients: ["rice"],
      steps: ["Stir."],
    });
    return imageId;
  };
  const saveThumbnail = async (imageId: Id<"_storage">) => {
    const thumbnailId = await storeFile("thumbnail");
    await t.mutation(internal.system.recipes.saveThumbnail, {
      recipeId,
      imageId,
      thumbnailId,
    });
    return thumbnailId;
  };
  const storedFiles = () =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_storage").collect()).map(({ _id }) => _id),
    );

  const firstId = await importPhoto();
  const thumbnailId = await saveThumbnail(firstId);
  // Two jobs can make a thumbnail of the same photo. The first one stays.
  await saveThumbnail(firstId);
  expect(await storedFiles()).toEqual([firstId, thumbnailId]);

  // A retry replaces the photo, and the old photo's thumbnail arrives late.
  const secondId = await importPhoto();
  await saveThumbnail(firstId);
  expect(await storedFiles()).toEqual([secondId]);

  await saveThumbnail(secondId);
  await t.mutation(internal.mutations.todos.removeForUser, { userId, todoId });
  await saveThumbnail(secondId);
  expect(await storedFiles()).toEqual([]);
});

test("recipe todos cannot be completed or created as plain todos", async () => {
  const { t, listId, todoId } = await setup();

  await expect(
    t.mutation(internal.mutations.todos.setCompletedForUser, {
      userId,
      todoId,
      completed: true,
    }),
  ).rejects.toThrow("Recipes cannot be completed.");
  await expect(
    t.mutation(internal.mutations.todos.createManyForUser, {
      userId,
      todos: [{ listId, title: "Soup" }],
    }),
  ).rejects.toThrow("Recipe lists only take recipe links");
});

test("an agent fills in a failed recipe but never replaces a saved one", async () => {
  const { t, todoId, recipeId } = await setup();
  const copy = {
    todoId,
    name: "Sarma",
    ingredients: ["1 cabbage"],
    steps: ["Roll."],
    categories: ["beef" as const, "pork" as const],
  };

  await t.mutation(internal.system.recipes.failImport, {
    recipeId,
    error: "noRecipe",
    pageText: "Sarma: 1 cabbage. Roll.",
  });
  // A later retry can find the page gone. The saved text must survive it.
  await t.mutation(internal.system.recipes.failImport, {
    recipeId,
    error: "pageUnavailable",
  });

  const [pending] = await t.query(internal.mcp.queries.listRecipesToFix, {
    userId,
  });
  expect(pending.recipe.pageText).toBe("Sarma: 1 cabbage. Roll.");

  await expect(
    t.mutation(internal.mutations.recipes.saveFailedCopyForUser, {
      ...copy,
      userId: "user_someone_else",
    }),
  ).rejects.toThrow("Todo list was not found.");

  await t.mutation(internal.mutations.recipes.saveFailedCopyForUser, {
    ...copy,
    userId,
  });

  const saved = await t.query(internal.mcp.queries.getRecipe, {
    userId,
    todoId,
  });
  expect(saved.title).toBe("Sarma");
  expect(saved.recipe).toMatchObject({
    status: "ready",
    ingredients: ["1 cabbage"],
    categories: ["beef", "pork"],
  });
  expect(saved.recipe.pageText).toBeUndefined();
  expect(
    await t.query(internal.mcp.queries.listRecipesToFix, { userId }),
  ).toEqual([]);

  await expect(
    t.mutation(internal.mutations.recipes.saveFailedCopyForUser, {
      ...copy,
      userId,
      ingredients: ["something else"],
    }),
  ).rejects.toThrow("Only failed recipes can be filled in.");
});
