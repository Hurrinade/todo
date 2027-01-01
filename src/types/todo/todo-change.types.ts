import type { AppErrorKey } from "@convex/shared/errors";
import type { RecipeCategory, RecipeContent } from "@convex/shared/recipe";
import type { FunctionArgs, FunctionReference } from "convex/server";

import type {
  TodoListItem,
  TodoListKind,
  TodoListSummary,
  TodoNoteContent,
  TodoRepositionArgs,
  TodoSection,
  TodoTitleContent,
} from "@/types/todo/todo.types";

/**
 * A change kept on the device until the server has it. IDs are server IDs or
 * client IDs of what was made on this device.
 */
export type TodoChangeInput =
  | ({ todoId: string } & (
      | {
          type: "create";
          listId: TodoListSummary["_id"];
          title: TodoTitleContent;
          /** Set when it was added from a recipe line. */
          fromRecipe?: { recipeId: string; ingredient: string };
        }
      // Without a link, the recipe is typed by hand.
      | {
          type: "createRecipe";
          listId: TodoListSummary["_id"];
          title: string;
          sourceUrl?: string;
        }
      // `todo` is the row as it was, because completed todos are not kept
      // offline.
      | { type: "setCompleted"; todo: TodoListItem; completed: boolean }
      | { type: "remove"; todo?: TodoListItem }
      | { type: "rename"; title: TodoTitleContent }
      // `base` is what the edit started from, to notice edits by someone else.
      | {
          type: "note";
          base: TodoNoteContent | undefined;
          value: TodoNoteContent | undefined;
        }
      | { type: "recipe"; base: RecipeContent; value: RecipeEdit }
      | {
          type: "reposition";
          anchorTodoId: string;
          placement: TodoRepositionArgs["placement"];
        }
      | {
          type: "move";
          targetSectionId: TodoSection["_id"];
          targetIndex: number;
        }
    ))
  | {
      type: "createList";
      listId: TodoListSummary["_id"];
      title: string;
      emoji?: string;
      kind: TodoListKind;
    }
  | { type: "renameList"; listId: TodoListSummary["_id"]; title: string }
  | { type: "setListEmoji"; listId: TodoListSummary["_id"]; emoji: string }
  | { type: "reorderLists"; listIds: TodoListSummary["_id"][] }
  | {
      type: "createSection";
      listId: TodoListSummary["_id"];
      sectionId: TodoSection["_id"];
      title: string;
    }
  | {
      type: "renameSection";
      listId: TodoListSummary["_id"];
      sectionId: TodoSection["_id"];
      title: string;
    }
  | {
      type: "reorderSections";
      listId: TodoListSummary["_id"];
      sectionIds: TodoSection["_id"][];
    }
  | (({ type: "clearCompleted" } | { type: "uncheckCompleted" }) & {
      listId: TodoListSummary["_id"];
      requestedAt: number;
      /** Todos checked on this device that the server did not know about yet. */
      todoIds: string[];
      /** The completed todos on screen, because they are not kept offline. */
      todos: TodoListItem[];
    });

/** Edits that can conflict with one by someone else. */
export type TodoEdit = Extract<TodoChangeInput, { type: "note" | "recipe" }>;

/** Categories are only set when they were changed. */
export type RecipeEdit = RecipeContent & { categories?: RecipeCategory[] };

export type TodoChange = TodoChangeInput & {
  id: string;
  /** Changes are sent one by one in this order. */
  sequence: number;
  /** Why the server refused it. It then waits for the user to decide. */
  error?: AppErrorKey | "unexpected";
};

export type TodoChangeOf<Type extends TodoChange["type"]> = Extract<
  TodoChange,
  { type: Type }
>;

export type StoredResult = {
  name: string;
  args: FunctionArgs<FunctionReference<"query">>;
  value: unknown;
};

/** Query results by function name and arguments. */
export type StoredResults = Record<string, StoredResult>;
