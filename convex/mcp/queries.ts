import { getDocumentSize, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { requireListAccess } from "../shared/auth";
import { appError, notFoundError, requireId } from "../shared/errors";
import { getAccessibleLists } from "../shared/todoLists";
import { getTodoTitleText } from "../shared/todo";
import { getTodoRecord, type TodoRecord } from "../shared/todoRecord";

export const listTodoLists = internalQuery({
  args: {
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    const lists = await getAccessibleLists(ctx, args.userId);

    return Promise.all(
      lists.map(async (list) => {
        const sections = await ctx.db
          .query("todoSections")
          .withIndex("by_list_id", (q) => q.eq("listId", list._id))
          .collect();

        return { list, sections: sections.sort(compareSections) };
      }),
    );
  },
});

// Pages through one list at a time. The cursor is "<listId>:<list cursor>", so an
// unscoped call walks every accessible list that has matching todos.
export const listTodos = internalQuery({
  args: {
    userId: v.string(),
    listId: v.optional(v.string()),
    sectionId: v.optional(v.string()),
    completed: v.boolean(),
    limit: v.number(),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const sectionId =
      args.sectionId === undefined
        ? undefined
        : requireId(ctx, "todoSections", args.sectionId);
    const lists = await resolveTodoLists(ctx, {
      userId: args.userId,
      listId:
        args.listId === undefined
          ? undefined
          : requireId(ctx, "todoLists", args.listId),
      sectionId,
    });
    // Skip lists without matching todos so pages are rarely empty.
    const hasMatchingTodos = (list: Doc<"todoLists">) =>
      (args.completed ? list.completedTodoCount : list.openTodoCount) > 0;
    const position = args.cursor
      ? parseListTodosCursor(lists, args.cursor)
      : { listIndex: lists.findIndex(hasMatchingTodos), cursor: null };
    const list = lists[position.listIndex];

    if (!list) {
      return { records: [], nextCursor: null };
    }

    const todos = ctx.db.query("todos");
    const [page, sections] = await Promise.all([
      (sectionId === undefined
        ? todos.withIndex("by_list_id_completed_and_order", (q) =>
            q.eq("listId", list._id).eq("isCompleted", args.completed),
          )
        : todos.withIndex("by_section_id_completed_and_order", (q) =>
            q.eq("sectionId", sectionId).eq("isCompleted", args.completed),
          )
      ).paginate({ numItems: args.limit, cursor: position.cursor }),
      ctx.db
        .query("todoSections")
        .withIndex("by_list_id", (q) => q.eq("listId", list._id))
        .collect(),
    ]);
    const sectionsById = new Map(
      sections.map((section) => [section._id, section]),
    );
    const nextList = lists.slice(position.listIndex + 1).find(hasMatchingTodos);

    return {
      records: page.page.map((todo) => ({
        todo,
        list,
        section: todo.sectionId
          ? (sectionsById.get(todo.sectionId) ?? null)
          : null,
      })),
      nextCursor: !page.isDone
        ? `${list._id}:${page.continueCursor}`
        : nextList
          ? `${nextList._id}:`
          : null,
    };
  },
});

// Bounds one findTodos call well inside Convex's per-query read limits. Bytes
// matter because a scan reads whole todos, notes included.
const MAX_TODOS_SCANNED = 4000;
const MAX_BYTES_SCANNED = 8 * 1024 * 1024;

// Finds todos by title, with the same access, filters and order as listTodos,
// but walks on through the lists until it has `limit` matches. When a call runs
// out of scan budget first, it can return few or no records and a cursor.
export const findTodos = internalQuery({
  args: {
    userId: v.string(),
    query: v.string(),
    listId: v.optional(v.string()),
    sectionId: v.optional(v.string()),
    completed: v.boolean(),
    limit: v.number(),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const query = toSearchText(args.query).trim();

    if (!query) {
      throw appError("invalid_input", "The query must contain some text.");
    }

    const sectionId =
      args.sectionId === undefined
        ? undefined
        : requireId(ctx, "todoSections", args.sectionId);
    const lists = await resolveTodoLists(ctx, {
      userId: args.userId,
      listId:
        args.listId === undefined
          ? undefined
          : requireId(ctx, "todoLists", args.listId),
      sectionId,
    });
    const start = args.cursor
      ? parseListTodosCursor(lists, args.cursor)
      : { listIndex: 0, cursor: null };
    let after = start.cursor === null ? null : parseTodoPosition(start.cursor);
    const matches: { todo: Doc<"todos">; list: Doc<"todoLists"> }[] = [];
    let nextCursor: string | null = null;
    let todosScanned = 0;
    let bytesScanned = 0;

    scan: for (const list of lists.slice(start.listIndex)) {
      const todoCount = args.completed
        ? list.completedTodoCount
        : list.openTodoCount;

      if (todoCount > 0) {
        const fromOrder = after?.order ?? -Infinity;
        const todos = ctx.db.query("todos");
        const bucket =
          sectionId === undefined
            ? todos.withIndex("by_list_id_completed_and_order", (q) =>
                q
                  .eq("listId", list._id)
                  .eq("isCompleted", args.completed)
                  .gte("order", fromOrder),
              )
            : todos.withIndex("by_section_id_completed_and_order", (q) =>
                q
                  .eq("sectionId", sectionId)
                  .eq("isCompleted", args.completed)
                  .gte("order", fromOrder),
              );

        for await (const todo of bucket) {
          if (after && !isAfterPosition(todo, after)) {
            continue;
          }

          todosScanned += 1;
          bytesScanned += getDocumentSize(todo);

          if (toSearchText(getTodoTitleText(todo.title)).includes(query)) {
            matches.push({ todo, list });
          }

          if (
            matches.length >= args.limit ||
            todosScanned >= MAX_TODOS_SCANNED ||
            bytesScanned >= MAX_BYTES_SCANNED
          ) {
            nextCursor = `${list._id}:${formatTodoPosition(todo)}`;
            break scan;
          }
        }
      }

      after = null;
    }

    const records: TodoRecord[] = await Promise.all(
      matches.map(async ({ todo, list }) => ({
        todo,
        list,
        section: todo.sectionId ? await ctx.db.get(todo.sectionId) : null,
      })),
    );

    return { records, nextCursor };
  },
});

export const getTodo = internalQuery({
  args: {
    userId: v.string(),
    todoId: v.string(),
  },
  handler: async (ctx, args) => {
    const record = await getTodoRecord(
      ctx,
      requireId(ctx, "todos", args.todoId),
    );

    await requireListAccess(ctx, record.todo.listId, args.userId);

    return record;
  },
});

// Recipes an agent has work on: failed imports, and saved recipes without a
// category. Recipe lists are family sized, so this reads them whole.
export const listRecipesToFix = internalQuery({
  args: {
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    const lists = await getAccessibleLists(ctx, args.userId);
    const recipes = await Promise.all(
      lists
        .filter((list) => list.kind === "recipe")
        .map((list) =>
          ctx.db
            .query("recipes")
            .withIndex("by_list_id", (q) => q.eq("listId", list._id))
            .collect(),
        ),
    );
    const records = await Promise.all(
      recipes
        .flat()
        .filter(
          (recipe) =>
            recipe.status === "failed" ||
            (recipe.status === "ready" && !recipe.categories?.length),
        )
        .map(async (recipe) => {
          const todo = await ctx.db.get(recipe.todoId);

          return todo && { recipe, title: getTodoTitleText(todo.title) };
        }),
    );

    return records.filter((record) => record !== null);
  },
});

export const getRecipe = internalQuery({
  args: {
    userId: v.string(),
    todoId: v.string(),
  },
  handler: async (ctx, args) => {
    const { todo } = await getTodoRecord(
      ctx,
      requireId(ctx, "todos", args.todoId),
    );

    await requireListAccess(ctx, todo.listId, args.userId);

    const recipe = await ctx.db
      .query("recipes")
      .withIndex("by_todo_id", (q) => q.eq("todoId", todo._id))
      .unique();

    if (!recipe) {
      throw notFoundError("recipes");
    }

    return { recipe, title: getTodoTitleText(todo.title) };
  },
});

async function resolveTodoLists(
  ctx: QueryCtx,
  args: {
    userId: string;
    listId?: Id<"todoLists">;
    sectionId?: Id<"todoSections">;
  },
) {
  if (args.sectionId) {
    const section = await ctx.db.get(args.sectionId);

    if (!section || (args.listId && section.listId !== args.listId)) {
      throw notFoundError("todoSections");
    }

    return [await getAccessibleList(ctx, section.listId, args.userId)];
  }

  if (args.listId) {
    return [await getAccessibleList(ctx, args.listId, args.userId)];
  }

  return getAccessibleLists(ctx, args.userId);
}

async function getAccessibleList(
  ctx: QueryCtx,
  listId: Id<"todoLists">,
  userId: string,
) {
  await requireListAccess(ctx, listId, userId);
  const list = await ctx.db.get(listId);

  if (!list) {
    throw notFoundError("todoLists");
  }

  return list;
}

function parseListTodosCursor(lists: Doc<"todoLists">[], cursor: string) {
  const separatorIndex = cursor.indexOf(":");
  const listIndex = lists.findIndex(
    (list) => list._id === cursor.slice(0, separatorIndex),
  );

  if (separatorIndex === -1 || listIndex === -1) {
    throw appError("invalid_input", "The cursor is invalid or expired.");
  }

  return { listIndex, cursor: cursor.slice(separatorIndex + 1) || null };
}

// Todos in a list can share an order across sections, so a position also needs
// the fields Convex breaks index ties with.
type TodoPosition = Pick<Doc<"todos">, "order" | "_creationTime"> & {
  _id: string;
};

function formatTodoPosition(todo: TodoPosition) {
  return `${todo.order}:${todo._creationTime}:${todo._id}`;
}

function parseTodoPosition(position: string): TodoPosition {
  const match = /^(-?\d[^:]*):(\d[^:]*):(\w+)$/.exec(position);
  const order = Number(match?.[1]);
  const creationTime = Number(match?.[2]);

  if (!match || !Number.isFinite(order) || !Number.isFinite(creationTime)) {
    throw appError("invalid_input", "The cursor is invalid or expired.");
  }

  return { order, _creationTime: creationTime, _id: match[3] };
}

function isAfterPosition(todo: TodoPosition, position: TodoPosition) {
  if (todo.order !== position.order) {
    return todo.order > position.order;
  }

  return todo._creationTime === position._creationTime
    ? todo._id > position._id
    : todo._creationTime > position._creationTime;
}

// Ignores case, accents and spacing, so "cesnjak" finds "Češnjak". Unlike the
// other Croatian letters, đ has no accent to split off.
function toSearchText(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("đ", "d")
    .replace(/\s+/g, " ");
}

function compareSections(
  first: Doc<"todoSections">,
  second: Doc<"todoSections">,
) {
  if (first.order !== undefined && second.order !== undefined) {
    return first.order - second.order;
  }

  if (first.order !== undefined) {
    return -1;
  }

  if (second.order !== undefined) {
    return 1;
  }

  return first._creationTime - second._creationTime;
}
