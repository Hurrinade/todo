import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { notFoundError } from "./errors";

/**
 * Finds a todo by its ID or by the client ID it was created with. Null when it
 * is gone. Callers check list access themselves.
 */
export async function findTodo(ctx: Pick<QueryCtx, "db">, id: string) {
  const todoId = ctx.db.normalizeId("todos", id);

  return todoId
    ? ctx.db.get(todoId)
    : ctx.db
        .query("todos")
        .withIndex("by_client_id", (q) => q.eq("clientId", id))
        .first();
}

/** Like findTodo, but throws when the todo is gone. */
export async function requireTodo(ctx: Pick<QueryCtx, "db">, id: string) {
  const todo = await findTodo(ctx, id);

  if (!todo) {
    throw notFoundError("todos");
  }

  return todo;
}

// Loads a todo with its list and section, the shape MCP tools format.
// Callers check list access themselves.
export async function getTodoRecord(
  ctx: Pick<QueryCtx, "db">,
  todoId: Id<"todos">,
) {
  const todo = await ctx.db.get(todoId);

  if (!todo) {
    throw notFoundError("todos");
  }

  const [list, section] = await Promise.all([
    ctx.db.get(todo.listId),
    todo.sectionId ? ctx.db.get(todo.sectionId) : null,
  ]);

  if (!list) {
    throw notFoundError("todoLists");
  }

  return { todo, list, section };
}

export type TodoRecord = Awaited<ReturnType<typeof getTodoRecord>>;
