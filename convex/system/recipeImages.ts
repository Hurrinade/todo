"use node";

import { v } from "convex/values";
import sharp from "sharp";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, type ActionCtx } from "../_generated/server";

// Sharp enough for the photo across the top of a recipe.
const MAX_PHOTO_SIDE_PX = 1600;
const WEBP_QUALITY = 80;
const CONVERT_BATCH_SIZE = 10;

/**
 * Stores a smaller WebP copy of a stored photo. Returns null when the photo is
 * already small or can't be read. The caller switches to the copy and deletes
 * the original.
 */
export const createWebpCopy = internalAction({
  args: { imageId: v.id("_storage") },
  handler: (ctx, args) => storeWebpCopy(ctx, args.imageId),
});

/**
 * Converts the photos saved before imports did. Run it once per deployment:
 * `bunx convex run system/recipeImages:convertSavedPhotos`. Running it again
 * skips converted photos. Delete it with listPhotos and replacePhoto in
 * system/recipes.ts once production is converted.
 */
export const convertSavedPhotos = internalAction({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.runQuery(
      internal.system.recipes.listPhotos,
      {
        paginationOpts: {
          numItems: CONVERT_BATCH_SIZE,
          cursor: args.cursor ?? null,
        },
      },
    );

    for (const { recipeId, imageId } of page) {
      const webpId = await storeWebpCopy(ctx, imageId);

      if (webpId) {
        await ctx.runMutation(internal.system.recipes.replacePhoto, {
          recipeId,
          fromImageId: imageId,
          toImageId: webpId,
        });
      }
    }

    if (!isDone) {
      await ctx.scheduler.runAfter(
        0,
        internal.system.recipeImages.convertSavedPhotos,
        { cursor: continueCursor },
      );
    }
  },
});

async function storeWebpCopy(
  ctx: Pick<ActionCtx, "storage">,
  imageId: Id<"_storage">,
): Promise<Id<"_storage"> | null> {
  const original = await ctx.storage.get(imageId);

  if (!original) {
    return null;
  }

  try {
    const image = sharp(await original.arrayBuffer());
    const { format, width, height } = await image.metadata();

    if (format === "webp" && Math.max(width, height) <= MAX_PHOTO_SIDE_PX) {
      return null;
    }

    const webp = await image
      // Phone photos keep their rotation in metadata, which WebP output drops.
      .autoOrient()
      .resize({
        width: MAX_PHOTO_SIDE_PX,
        height: MAX_PHOTO_SIDE_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();

    return webp.length < original.size
      ? await ctx.storage.store(
          new Blob([new Uint8Array(webp)], { type: "image/webp" }),
        )
      : null;
  } catch (error) {
    console.error("Recipe photo could not be converted", imageId, error);
    return null;
  }
}
