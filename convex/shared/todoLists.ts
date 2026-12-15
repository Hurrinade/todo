import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// Both new and newly shared lists go after the user's last position. Gaps
// left by deleted lists make the membership count an unreliable next slot.
export async function addListMember(
  ctx: Pick<MutationCtx, "db">,
  listId: Id<"todoLists">,
  userId: string,
) {
  const last = await ctx.db
    .query("todoListUsers")
    .withIndex("by_user_id_and_order", (q) => q.eq("userId", userId))
    .order("desc")
    .first();

  await ctx.db.insert("todoListUsers", {
    listId,
    userId,
    order: (last?.order ?? -1) + 1,
  });
}

/** The sidebar and MCP walk the same personal order. */
export async function getAccessibleLists(ctx: QueryCtx, userId: string) {
  const memberships = ctx.db
    .query("todoListUsers")
    .withIndex("by_user_id_and_order", (q) => q.eq("userId", userId));
  const legacy: Promise<Doc<"todoLists"> | null>[] = [];
  const ordered: Promise<Doc<"todoLists"> | null>[] = [];

  // Memberships without a position predate personal ordering. Preserve their
  // old order ahead of new additions until the user next sorts the sidebar.
  for await (const membership of memberships) {
    const group = membership.order === undefined ? legacy : ordered;
    group.push(ctx.db.get(membership.listId));
  }
  const [previous, personal] = await Promise.all([
    Promise.all(legacy),
    Promise.all(ordered),
  ]);
  const sorted = previous
    .filter((list) => list !== null)
    .sort((a, b) => {
      if (a.order === undefined && b.order === undefined) {
        return b.updatedAt - a.updatedAt || b._creationTime - a._creationTime;
      }
      return (a.order ?? Infinity) - (b.order ?? Infinity);
    });

  return [...sorted, ...personal]
    .filter((list) => list !== null)
    .map((list, order) => ({ ...list, order }));
}
