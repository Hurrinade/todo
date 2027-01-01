import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "../_generated/server";
import { requireAppUserId, requireListAccess } from "../shared/auth";
import { requireClientId, resolveSectionId } from "../shared/clientId";
import { appError, notFoundError, requireId } from "../shared/errors";
import { normalizeSectionTitle } from "../shared/todo";

// The app queues section changes on the device and sends them later, so the
// public mutations here can be repeated and take client IDs.
export const create = mutation({
  args: {
    listId: v.string(),
    title: v.string(),
    // Repeating a create with the same client ID returns the first section.
    // Older versions of the app omit it.
    clientId: v.optional(v.string()),
  },
  handler: async (ctx, { clientId, ...args }) => {
    const userId = await requireAppUserId(ctx);
    const { listId } = await requireListAccess(ctx, args.listId, userId);

    if (clientId !== undefined) {
      const savedId = await resolveSectionId(ctx, requireClientId(clientId));
      const saved = savedId && (await ctx.db.get(savedId));

      if (saved) {
        await requireListAccess(ctx, saved.listId, userId);
        return saved._id;
      }
    }

    return createTodoSection(ctx, userId, listId, args.title, clientId);
  },
});

export const createForUser = internalMutation({
  args: {
    userId: v.string(),
    listId: v.string(),
    title: v.string(),
  },
  handler: (ctx, args) =>
    createTodoSection(
      ctx,
      args.userId,
      requireId(ctx, "todoLists", args.listId),
      args.title,
    ),
});

export const rename = mutation({
  args: {
    sectionId: v.string(),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const sectionId = await resolveSectionId(ctx, args.sectionId);

    if (!sectionId) {
      throw notFoundError("todoSections");
    }

    await renameTodoSection(ctx, userId, sectionId, args.title);
  },
});

// Returns the stored title so MCP replies show what was saved.
export const renameForUser = internalMutation({
  args: {
    userId: v.string(),
    sectionId: v.string(),
    title: v.string(),
  },
  handler: (ctx, args) =>
    renameTodoSection(
      ctx,
      args.userId,
      requireId(ctx, "todoSections", args.sectionId),
      args.title,
    ),
});

export const reorder = mutation({
  args: {
    listId: v.string(),
    sectionIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const { listId } = await requireListAccess(ctx, args.listId, userId);
    const orderedIds = await Promise.all(
      args.sectionIds.map((id) => resolveSectionId(ctx, id)),
    );

    const sections = await ctx.db
      .query("todoSections")
      .withIndex("by_list_id", (q) => q.eq("listId", listId))
      .collect();

    const sectionIds = orderedIds.filter((id) => id !== null);

    if (
      sections.length !== orderedIds.length ||
      sectionIds.length !== orderedIds.length
    ) {
      throw appError(
        "conflict",
        "Section order is out of date.",
        "sectionOrderStale",
      );
    }

    const knownIds = new Set(sections.map((section) => section._id));

    for (const sectionId of sectionIds) {
      if (!knownIds.has(sectionId)) {
        throw appError(
          "invalid_input",
          "Section order contains an invalid item.",
        );
      }
    }

    const now = Date.now();

    await Promise.all(
      sectionIds.map((sectionId, index) =>
        ctx.db.patch(sectionId, {
          order: index,
          updatedAt: now,
        }),
      ),
    );
    await ctx.db.patch(listId, {
      updatedAt: now,
    });
  },
});

async function createTodoSection(
  ctx: MutationCtx,
  userId: string,
  listId: Id<"todoLists">,
  title: string,
  clientId?: string,
) {
  await requireListAccess(ctx, listId, userId);

  const list = await ctx.db.get(listId);

  if (!list || list.kind !== "sectioned") {
    throw appError(
      "invalid_input",
      "Sections are only available in sectioned lists.",
    );
  }

  const sections = await ctx.db
    .query("todoSections")
    .withIndex("by_list_id", (q) => q.eq("listId", listId))
    .collect();

  const nextOrder =
    sections.length > 0
      ? Math.max(...sections.map((section) => section.order ?? 0)) + 1
      : 0;
  const now = Date.now();

  const sectionId = await ctx.db.insert("todoSections", {
    listId,
    title: normalizeSectionTitle(title),
    order: nextOrder,
    isDefault: false,
    updatedAt: now,
    clientId,
  });

  await ctx.db.patch(listId, { updatedAt: now });

  return sectionId;
}

async function renameTodoSection(
  ctx: MutationCtx,
  userId: string,
  sectionId: Id<"todoSections">,
  title: string,
) {
  const section = await ctx.db.get(sectionId);

  if (!section) {
    throw notFoundError("todoSections");
  }

  await requireListAccess(ctx, section.listId, userId);

  if (section.isDefault) {
    throw appError(
      "invalid_input",
      "The default Other section cannot be renamed.",
    );
  }

  const now = Date.now();
  const normalizedTitle = normalizeSectionTitle(title);

  await ctx.db.patch(sectionId, {
    title: normalizedTitle,
    updatedAt: now,
  });
  await ctx.db.patch(section.listId, { updatedAt: now });

  return normalizedTitle;
}
