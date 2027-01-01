import { beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName, type FunctionReference } from "convex/server";

import type { Id } from "../convex/_generated/dataModel";
import { appError } from "../convex/shared/errors";
import { createTodoTitleContent } from "../convex/shared/todo";
import type { TodoChangeInput, TodoListSummary } from "../src/types";

type Call = { name: string; args: Record<string, unknown> };

const calls: Call[] = [];
let answer: (call: Call) => void | Promise<void> = () => {};

const memoryStorage = {
  getItem(key: string) {
    return Object.hasOwn(this, key) ? Reflect.get(this, key) : null;
  },
  setItem(key: string, value: string) {
    Reflect.set(this, key, value);
  },
  removeItem(key: string) {
    Reflect.deleteProperty(this, key);
  },
};

Object.assign(globalThis, {
  window: globalThis,
  localStorage: memoryStorage,
});
Object.defineProperty(navigator, "languages", { value: ["en"] });

await mock.module("../src/lib/convex-client", () => ({
  convex: {
    connectionState: () => ({ isWebSocketConnected: true }),
    subscribeToConnectionState: () => () => {},
    mutation: async (
      mutation: FunctionReference<"mutation">,
      args: Call["args"],
    ) => {
      const call = { name: getFunctionName(mutation).split(":")[1], args };
      calls.push(call);
      await answer(call);
    },
  },
}));

const { clearOfflineData, confirmOwner, unconfirmOwner, useOfflineStore } =
  await import("../src/stores/offline/offline-store");
const {
  discardChange,
  queueChange,
  queueCompletedAction,
  queueNote,
  queueRecipe,
  retryChange,
} = await import("../src/lib/todo-sync");

const listId = "list" as Id<"todoLists">;
const list: TodoListSummary = {
  _id: listId,
  _creationTime: 0,
  title: "List",
  kind: "regular",
  userId: "marko",
  order: 0,
  isOwner: true,
  openTodoCount: 0,
  completedTodoCount: 0,
  memberCount: 1,
  updatedAt: 0,
};
const getQueue = () => useOfflineStore.getState().changes;
const settle = () => Bun.sleep(5);

const create = (todoId: string, inList = listId): TodoChangeInput => ({
  type: "create",
  todoId,
  listId: inList,
  title: createTodoTitleContent(todoId),
});
const rename = (todoId: string): TodoChangeInput => ({
  type: "rename",
  todoId,
  title: createTodoTitleContent("Renamed"),
});
const note = (text: string) => ({
  type: "doc" as const,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

beforeEach(() => {
  clearOfflineData();
  calls.length = 0;
  answer = () => {};
});

// Losing or reordering the queue would lose todos typed while offline.
test("the queue waits for its owner, survives an ended session and keeps order", async () => {
  confirmOwner("marko");
  unconfirmOwner();
  queueChange(create("milk"));
  queueChange(rename("milk"));
  await settle();
  expect(calls).toEqual([]);

  answer = () => {
    throw appError("unauthenticated", "You must be signed in.", "signedOut");
  };
  confirmOwner("marko");
  await settle();
  expect(getQueue()).toHaveLength(2);

  unconfirmOwner();
  calls.length = 0;
  answer = () => {};
  confirmOwner("marko");
  await settle();
  expect(calls.map(({ name }) => name)).toEqual(["create", "rename"]);
  expect(getQueue()).toEqual([]);

  // Someone else signing in on this device must never send them.
  unconfirmOwner();
  queueChange(create("private"));
  calls.length = 0;
  confirmOwner("ana");
  await settle();
  expect(calls).toEqual([]);
  expect(getQueue()).toEqual([]);
});

test("a refused todo is kept with its later changes and does not block others", async () => {
  confirmOwner("marko");
  answer = ({ args }) => {
    if (args.clientId === "refused") {
      throw appError("not_found", "Todo list was not found.", "listNotFound");
    }
  };
  queueChange(create("refused"));
  queueChange(rename("refused"));
  queueChange(create("fine"));
  await settle();

  expect(calls.map(({ name }) => name)).toEqual(["create", "create"]);
  expect(getQueue()).toMatchObject([
    { type: "create", todoId: "refused", error: "listNotFound" },
    { type: "rename", todoId: "refused" },
  ]);

  answer = () => {};
  retryChange(getQueue()[0]);
  await settle();
  expect(getQueue()).toEqual([]);
});

test("a refused list keeps its todos waiting, and discarding takes them along", async () => {
  const newListId = "new-list" as Id<"todoLists">;
  confirmOwner("marko");
  answer = ({ args }) => {
    if (args.clientId === newListId) {
      throw new Error("Server error");
    }
  };
  queueChange({
    type: "createList",
    listId: newListId,
    title: "Trip",
    kind: "regular",
  });
  queueChange(create("passport", newListId));
  queueChange(rename("passport"));
  queueChange(create("milk"));
  await settle();

  expect(calls.map(({ args }) => args.clientId)).toEqual([newListId, "milk"]);
  expect(getQueue()).toMatchObject([
    { type: "createList", error: "unexpected" },
    { type: "create", todoId: "passport" },
    { type: "rename", todoId: "passport" },
  ]);

  discardChange(getQueue()[0]);
  expect(getQueue()).toEqual([]);
});

test("a note edited while it is sent is sent again, and a conflict keeps the text", async () => {
  confirmOwner("marko");
  const reply = Promise.withResolvers<void>();
  answer = () => reply.promise;
  queueNote("milk", undefined, note("one"));
  await settle();
  queueNote("milk", note("one"), note("two"));
  reply.resolve();
  await settle();

  expect(calls.map(({ args }) => args)).toEqual([
    { todoId: "milk", description: note("one"), expectedDescription: null },
    {
      todoId: "milk",
      description: note("two"),
      expectedDescription: note("one"),
    },
  ]);
  expect(getQueue()).toEqual([]);

  answer = () => {
    throw appError("conflict", "This note has changed.", "noteChanged");
  };
  queueNote("milk", note("two"), note("mine"));
  await settle();
  expect(getQueue()).toMatchObject([
    { type: "note", value: note("mine"), error: "noteChanged" },
  ]);
});

test("a clear names the todos checked before it that are still waiting", async () => {
  const check = (todoId: string): TodoChangeInput => ({
    type: "setCompleted",
    todoId,
    completed: true,
    todo: {
      _id: todoId as Id<"todos">,
      clientId: todoId,
      _creationTime: 0,
      listId,
      sectionId: undefined,
      title: createTodoTitleContent(todoId),
      hasNote: false,
      isCompleted: false,
      completedAt: undefined,
      order: 0,
      updatedAt: 0,
    },
  });
  confirmOwner("marko");
  unconfirmOwner();
  queueChange(check("milk"));
  queueCompletedAction("clearCompleted", list, []);
  queueChange(check("eggs"));
  confirmOwner("marko");
  await settle();

  expect(calls.map(({ name }) => name)).toEqual([
    "setCompleted",
    "clearCompleted",
    "setCompleted",
  ]);
  expect(calls[1].args).toMatchObject({ todoIds: ["milk"] });
});

test("a second recipe edit keeps the categories and base of the unsent one", async () => {
  const base = { ingredients: ["rice"], steps: [] };
  confirmOwner("marko");
  unconfirmOwner();
  queueRecipe("risotto", base, { ...base, categories: ["fish"] });
  queueRecipe(
    "risotto",
    { ingredients: [], steps: [] },
    {
      ingredients: ["rice", "peas"],
      steps: [],
    },
  );
  confirmOwner("marko");
  await settle();

  expect(calls.map(({ args }) => args)).toMatchObject([
    { expected: base, ingredients: ["rice", "peas"], categories: ["fish"] },
  ]);
  expect(getQueue()).toEqual([]);
});
