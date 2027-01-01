import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { requireListAccess } from "./auth";
import { notFoundError } from "./errors";
import { requireClientTodoId } from "./todo";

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

/**
 * The todo an earlier attempt of the same create made, if there was one.
 * Throws when the user has no access to its list.
 */
export async function findCreatedTodo(
  ctx: QueryCtx,
  userId: string,
  clientId: string | undefined,
) {
  const todo =
    clientId === undefined
      ? null
      : await findTodo(ctx, requireClientTodoId(clientId));

  if (todo) {
    await requireListAccess(ctx, todo.listId, userId);
  }

  return todo;
}

/**
 * Finds a recipe by its ID or by the client ID of its todo, which is all the
 * app knows about a recipe made offline. Callers check list access themselves.
 */
export async function findRecipe(ctx: Pick<QueryCtx, "db">, id: string) {
  const recipeId = ctx.db.normalizeId("recipes", id);

  if (recipeId) {
    return ctx.db.get(recipeId);
  }

  const todo = await findTodo(ctx, id);

  return todo
    ? ctx.db
        .query("recipes")
        .withIndex("by_todo_id", (q) => q.eq("todoId", todo._id))
        .unique()
    : null;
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
