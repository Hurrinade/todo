import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { query } from "../_generated/server";
import {
  getAppUserId,
  getListMembership,
  requireListAccess,
} from "../shared/auth";
import { getRecipeView } from "../shared/recipe";
import { findTodo } from "../shared/todoRecord";

// Null when the todo is gone or the viewer is not on its list. Anyone can open
// a copied todo URL, so this is an expected state and must not fail the page.
export const get = query({
  args: {
    // A client ID also works, so a link to a todo made offline stays valid.
    todoId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return null;
    const todo = await findTodo(ctx, args.todoId);

    if (!todo) {
      return null;
    }

    if (!(await getListMembership(ctx, todo.listId, userId))) {
      return null;
    }

    const list = await ctx.db.get(todo.listId);

    if (!list) {
      return null;
    }

    const recipe =
      list.kind === "recipe"
        ? await ctx.db
            .query("recipes")
            .withIndex("by_todo_id", (q) => q.eq("todoId", todo._id))
            .unique()
        : null;

    return {
      todo,
      list: {
        _id: list._id,
        title: list.title,
        emoji: list.emoji,
      },
      recipe: recipe ? await getRecipeView(ctx, recipe) : null,
    };
  },
});

// Open todos of a regular list, ascending by order.
export const listOpen = query({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return [];
    await requireListAccess(ctx, args.listId, userId);

    const todos = await ctx.db
      .query("todos")
      .withIndex("by_list_id_completed_and_order", (q) =>
        q.eq("listId", args.listId).eq("isCompleted", false),
      )
      .collect();

    return todos.map(toTodoListItem);
  },
});

// Every todo of a sectioned list, open and checked, ascending by order. The
// client groups them by sectionId. Checked todos stay in place until the
// two-week retention deletes them, which keeps this list bounded.
export const listSectioned = query({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return [];
    await requireListAccess(ctx, args.listId, userId);

    const todos = await ctx.db
      .query("todos")
      .withIndex("by_list_id_completed_and_order", (q) =>
        q.eq("listId", args.listId),
      )
      .collect();

    return todos
      .toSorted((first, second) => first.order - second.order)
      .map(toTodoListItem);
  },
});

// The notes of the todos in listOpen or listSectioned, so they can be read and
// edited offline. Separate from those lists, and sorted by ID, so checking or
// moving a todo does not send every note again.
export const listNotes = query({
  args: {
    listId: v.id("todoLists"),
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return [];
    await requireListAccess(ctx, args.listId, userId);
    const list = await ctx.db.get(args.listId);

    const todos = await ctx.db
      .query("todos")
      .withIndex("by_list_id_completed_and_order", (q) => {
        const inList = q.eq("listId", args.listId);
        return list?.kind === "regular"
          ? inList.eq("isCompleted", false)
          : inList;
      })
      .collect();

    return todos
      .flatMap(({ _id, description }) =>
        description ? [{ todoId: _id, description }] : [],
      )
      .toSorted((first, second) => (first.todoId < second.todoId ? -1 : 1));
  },
});

// Completed todos of a regular list, newest first, in cursor pages.
export const listCompleted = query({
  args: {
    listId: v.id("todoLists"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const userId = await getAppUserId(ctx);
    if (!userId) return { page: [], isDone: true, continueCursor: "" };
    await requireListAccess(ctx, args.listId, userId);

    const result = await ctx.db
      .query("todos")
      .withIndex("by_list_id_completed_and_completed_at", (q) =>
        q.eq("listId", args.listId).eq("isCompleted", true),
      )
      .order("desc")
      .paginate(args.paginationOpts);

    return {
      ...result,
      page: result.page.map(toTodoListItem),
    };
  },
});

function toTodoListItem(todo: Doc<"todos">) {
  return {
    _id: todo._id,
    clientId: todo.clientId,
    _creationTime: todo._creationTime,
    listId: todo.listId,
    sectionId: todo.sectionId,
    title: todo.title,
    hasNote: todo.description !== undefined,
    isCompleted: todo.isCompleted,
    completedAt: todo.completedAt,
    order: todo.order,
    updatedAt: todo.updatedAt,
  };
}
