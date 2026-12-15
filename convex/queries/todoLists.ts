import { doc } from "convex-helpers/validators";
import { v } from "convex/values";

import schema from "../schema";
import { getAccessibleLists } from "../shared/todoLists";
import { query } from "../_generated/server";
import {
  getProfileByOwnerId,
  getAppUserId,
  requireListAccess,
} from "../shared/auth";

export const list = query({
  args: {},
  returns: v.array(doc(schema, "todoLists")),
  handler: async (ctx) => {
    const userId = await getAppUserId(ctx);
    return userId ? getAccessibleLists(ctx, userId) : [];
  },
});

export const members = query({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return [];
    await requireListAccess(ctx, args.listId, userId);

    const memberships = await ctx.db
      .query("todoListUsers")
      .withIndex("by_list_id", (q) => q.eq("listId", args.listId))
      .collect();
    const memberUsers = await Promise.all(
      memberships.map((membership) =>
        getProfileByOwnerId(ctx, membership.userId),
      ),
    );

    return memberships
      .map((membership, index) => ({
        userId: membership.userId,
        firstName: memberUsers[index]?.firstName,
        lastName: memberUsers[index]?.lastName,
      }))
      .sort(compareMembers);
  },
});

function compareMembers(
  firstMember: {
    userId: string;
    firstName?: string;
    lastName?: string;
  },
  secondMember: {
    userId: string;
    firstName?: string;
    lastName?: string;
  },
) {
  const firstName = getMemberSortValue(firstMember);
  const secondName = getMemberSortValue(secondMember);

  if (firstName !== secondName) {
    return firstName.localeCompare(secondName);
  }

  return firstMember.userId.localeCompare(secondMember.userId);
}

function getMemberSortValue(member: { firstName?: string; lastName?: string }) {
  return `${member.firstName ?? ""} ${member.lastName ?? ""}`
    .trim()
    .toLowerCase();
}
