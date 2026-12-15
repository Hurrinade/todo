import { internal } from "../_generated/api";
import { mutation, internalMutation } from "../_generated/server";
import { v } from "convex/values";

import { requireAppUserId, requireOwnerListAccess } from "../shared/auth";
import { appError, notFoundError } from "../shared/errors";
import { addListMember } from "../shared/todoLists";
import { updateTodoListStats } from "../shared/todoListStats";

const INVITE_EXPIRATION_MS = 30 * 60 * 1000;

export const create = mutation({
  args: {
    listId: v.id("todoLists"),
  },
  returns: v.object({
    inviteId: v.id("todoListInvites"),
    token: v.string(),
    expiresAt: v.number(),
    listId: v.id("todoLists"),
  }),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    await requireOwnerListAccess(ctx, args.listId, userId);

    // Copying again (including after a clipboard failure) must not revoke
    // a link that someone is already using or extend its original lifetime.
    const existing = await ctx.db
      .query("todoListInvites")
      .withIndex("by_list_id", (q) => q.eq("listId", args.listId))
      .order("desc")
      .first();

    if (
      existing &&
      existing.expiresAt > Date.now() &&
      existing.createdByUserId === userId
    ) {
      return {
        inviteId: existing._id,
        token: existing.token,
        expiresAt: existing.expiresAt,
        listId: existing.listId,
      };
    }
    if (existing) await ctx.db.delete(existing._id);

    const token = crypto.randomUUID();
    const expiresAt = Date.now() + INVITE_EXPIRATION_MS;
    const inviteId = await ctx.db.insert("todoListInvites", {
      listId: args.listId,
      token,
      createdByUserId: userId,
      expiresAt,
    });

    await ctx.scheduler.runAfter(
      INVITE_EXPIRATION_MS,
      internal.mutations.todoInvites.expire,
      {
        inviteId,
        token,
      },
    );

    return {
      inviteId,
      token,
      expiresAt,
      listId: args.listId,
    };
  },
});

export const accept = mutation({
  args: {
    token: v.string(),
  },
  returns: v.object({ listId: v.id("todoLists") }),
  handler: async (ctx, args) => {
    const userId = await requireAppUserId(ctx);
    const invite = await ctx.db
      .query("todoListInvites")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();

    if (!invite) {
      throw appError("not_found", "Invite link is not valid.", "inviteInvalid");
    }

    if (invite.expiresAt <= Date.now()) {
      await ctx.db.delete(invite._id);
      throw appError(
        "invalid_input",
        "Invite link has expired.",
        "inviteExpired",
      );
    }

    const list = await ctx.db.get(invite.listId);

    if (!list) {
      await ctx.db.delete(invite._id);
      throw notFoundError("todoLists");
    }

    const existingMembership = await ctx.db
      .query("todoListUsers")
      .withIndex("by_list_id_and_user_id", (q) =>
        q.eq("listId", list._id).eq("userId", userId),
      )
      .unique();

    if (!existingMembership) {
      await addListMember(ctx, list._id, userId);
      await updateTodoListStats(ctx, list._id, { memberDelta: 1 });
    }

    return {
      listId: list._id,
    };
  },
});

export const expire = internalMutation({
  args: {
    inviteId: v.id("todoListInvites"),
    token: v.string(),
  },
  handler: async (ctx, args) => {
    const invite = await ctx.db.get(args.inviteId);

    if (!invite || invite.token !== args.token) {
      return;
    }

    if (invite.expiresAt > Date.now()) {
      return;
    }

    await ctx.db.delete(invite._id);
  },
});
