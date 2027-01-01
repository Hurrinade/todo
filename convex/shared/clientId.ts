import type { Id, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { appError } from "./errors";

// The app makes IDs for new todos, recipes, lists and sections, so they can be
// used before the server has them. The server keeps them, and the functions
// here find a document by either kind. Callers check list access themselves.

// "-" never appears in a Convex ID, so the two kinds can't be mixed up.
const CLIENT_ID_PATTERN = /^new-[0-9a-f-]{36}$/;

type DbCtx = Pick<QueryCtx, "db">;

/** An ID for something that is not on the server yet. */
export function createClientId<TableName extends TableNames>() {
  return `new-${crypto.randomUUID()}` as Id<TableName>;
}

export function isClientId(id: string) {
  return CLIENT_ID_PATTERN.test(id);
}

export function requireClientId(id: string) {
  if (!isClientId(id)) {
    throw appError("invalid_input", "Invalid client ID.");
  }

  return id;
}

export async function findTodo(ctx: DbCtx, id: string) {
  const todoId = ctx.db.normalizeId("todos", id);

  return todoId
    ? ctx.db.get(todoId)
    : ctx.db
        .query("todos")
        .withIndex("by_client_id", (q) => q.eq("clientId", id))
        .first();
}

/** The server ID of a list. Null for a client ID the server does not know. */
export async function resolveListId(ctx: DbCtx, id: string) {
  const listId = ctx.db.normalizeId("todoLists", id);

  if (listId) {
    return listId;
  }

  const list = await ctx.db
    .query("todoLists")
    .withIndex("by_client_id", (q) => q.eq("clientId", id))
    .first();

  return list?._id ?? null;
}

/**
 * The server ID of a section. Null for a client ID the server does not know.
 * The default section of a list has the same client ID as the list.
 */
export async function resolveSectionId(ctx: DbCtx, id: string) {
  const sectionId = ctx.db.normalizeId("todoSections", id);

  if (sectionId) {
    return sectionId;
  }

  const section = await ctx.db
    .query("todoSections")
    .withIndex("by_client_id", (q) => q.eq("clientId", id))
    .first();

  return section?._id ?? null;
}
