import type { AppErrorKey } from "@convex/shared/errors";
import type { FunctionArgs, FunctionReference } from "convex/server";

import type {
  TodoListItem,
  TodoListSummary,
  TodoNoteContent,
  TodoRepositionArgs,
  TodoSection,
  TodoTitleContent,
} from "@/types/todo/todo.types";

/**
 * A change to a todo, kept on the device until the server has it. `todoId` is
 * a server ID or the client ID of a todo made on this device.
 */
export type TodoChangeInput = { todoId: string } & (
  | { type: "create"; listId: TodoListSummary["_id"]; title: TodoTitleContent }
  // `todo` is the row as it was, because completed todos are not kept offline.
  | { type: "setCompleted"; todo: TodoListItem; completed: boolean }
  | { type: "remove"; todo: TodoListItem }
  | { type: "rename"; title: TodoTitleContent }
  | {
      type: "note";
      /** The note this edit started from, to notice edits by someone else. */
      base: TodoNoteContent | undefined;
      value: TodoNoteContent | undefined;
    }
  | {
      type: "reposition";
      anchorTodoId: string;
      placement: TodoRepositionArgs["placement"];
    }
  | { type: "move"; targetSectionId: TodoSection["_id"]; targetIndex: number }
);

export type TodoChange = TodoChangeInput & {
  id: string;
  /** Changes are sent one by one in this order. */
  sequence: number;
  /** Why the server refused it. It then waits for the user to decide. */
  error?: AppErrorKey | "unexpected";
};

export type NoteChange = Extract<TodoChange, { type: "note" }>;

export type StoredResult = {
  name: string;
  args: FunctionArgs<FunctionReference<"query">>;
  value: unknown;
};

/** Query results by function name and arguments. */
export type StoredResults = Record<string, StoredResult>;
