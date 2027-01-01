import { v } from "convex/values";

import type { MutationCtx } from "../_generated/server";
import {
  requireAppUserId,
  requireListAccess,
  requireOwnerListAccess,
  resolveLegacyOwner,
} from "../shared/auth";
import { requireClientId, resolveListId } from "../shared/clientId";
import { appError, requireId } from "../shared/errors";
import {
  DEFAULT_TODO_SECTION_TITLE,
  normalizeTodoListEmoji,
  normalizeSectionTitle,
  normalizeTodoTitle,
  todoListKindValidator,
  type TodoListKind,
} from "../shared/todo";
import { internalMutation, mutation } from "../triggers/todolistFunctions";

export const create = mutation({
  args: {
    title: v.string(),
    emoji: v.optional(v.string()),
    kind: todoListKindValidator,
    // Repeating a create with the same client ID returns the first list. Older
    // versions of the app omit it.
    clientId: v.optional(v.string()),
  },
  returns: v.id("todoLists"),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);

    if (args.clientId !== undefined) {
      const saved = await resolveListId(ctx, requireClientId(args.clientId));

      if (saved) {
        await requireListAccess(ctx, saved, userId);
        return saved;
      }
    }

    return createTodoList(ctx, userId, args);
  },
});

export const createForUser = internalMutation({
  args: {
    userId: v.string(),
    title: v.string(),
    emoji: v.optional(v.string()),
    kind: todoListKindValidator,
  },
  returns: v.id("todoLists"),
  handler: (ctx, args) => createTodoList(ctx, args.userId, args),
});

export const remove = mutation({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    await requireOwnerListAccess(ctx, args.listId, userId);

    await ctx.db.delete(args.listId);
  },
});

// The app queues these changes too, so they also take client IDs.
export const rename = mutation({
  args: {
    listId: v.string(),
    title: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);

    await renameTodoList(ctx, userId, args.listId, args.title);
  },
});

// Returns the stored title so MCP replies show what was saved.
export const renameForUser = internalMutation({
  args: {
    userId: v.string(),
    listId: v.string(),
    title: v.string(),
  },
  handler: (ctx, args) =>
    renameTodoList(
      ctx,
      args.userId,
      requireId(ctx, "todoLists", args.listId),
      args.title,
    ),
});

export const updateEmoji = mutation({
  args: {
    listId: v.string(),
    emoji: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const { listId } = await requireListAccess(ctx, args.listId, userId);

    const emoji = normalizeTodoListEmoji(args.emoji);

    await ctx.db.patch(listId, {
      emoji: emoji || undefined,
      updatedAt: Date.now(),
    });
  },
});

export const reorder = mutation({
  args: {
    listIds: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const listIds = await Promise.all(
      args.listIds.map((id) => resolveListId(ctx, id)),
    );
    const memberships = await ctx.db
      .query("todoListUsers")
      .withIndex("by_user_id", (q) => q.eq("userId", userId))
      .take(listIds.length + 1);
    const positions = new Map(listIds.map((id, index) => [id, index]));

    if (
      memberships.length !== listIds.length ||
      positions.size !== listIds.length ||
      // A list that is gone, or was never here.
      positions.has(null)
    ) {
      throw appError(
        "conflict",
        "Todo list order is out of date.",
        "listOrderStale",
      );
    }

    await Promise.all(
      memberships.map(async (membership) => {
        const order = positions.get(membership.listId);
        if (order === undefined) {
          throw appError(
            "invalid_input",
            "Todo list order contains an invalid item.",
          );
        }
        if (membership.order !== order) {
          await ctx.db.patch(membership._id, { order });
        }
      }),
    );
    return null;
  },
});

async function createTodoList(
  ctx: MutationCtx,
  userId: string,
  args: {
    title: string;
    emoji?: string;
    kind: TodoListKind;
    clientId?: string;
  },
) {
  // An MCP request may authenticate before an approved identity link commits.
  // Read the mapping in this transaction so that request cannot create hidden data.
  if (
    userId.startsWith("better-auth:") &&
    (await resolveLegacyOwner(ctx, userId.slice("better-auth:".length))) !==
      userId
  ) {
    throw appError(
      "conflict",
      "Your account identity changed. Retry this request.",
    );
  }
  const now = Date.now();
  const emoji = normalizeTodoListEmoji(args.emoji ?? "");

  const listId = await ctx.db.insert("todoLists", {
    title: normalizeTodoTitle(args.title),
    emoji: emoji || undefined,
    kind: args.kind,
    userId,
    openTodoCount: 0,
    completedTodoCount: 0,
    memberCount: 1,
    updatedAt: now,
    clientId: args.clientId,
  });

  if (args.kind === "sectioned") {
    await ctx.db.insert("todoSections", {
      listId,
      title: normalizeSectionTitle(DEFAULT_TODO_SECTION_TITLE),
      order: 0,
      isDefault: true,
      updatedAt: now,
      clientId: args.clientId,
    });
  }

  return listId;
}

async function renameTodoList(
  ctx: MutationCtx,
  userId: string,
  id: string,
  title: string,
) {
  const { listId } = await requireListAccess(ctx, id, userId);
  const normalizedTitle = normalizeTodoTitle(title);

  await ctx.db.patch(listId, {
    title: normalizedTitle,
    updatedAt: Date.now(),
  });

  return normalizedTitle;
}
