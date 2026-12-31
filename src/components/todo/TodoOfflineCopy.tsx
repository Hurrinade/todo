import { api } from "@convex/_generated/api";

import { useOfflineQuery } from "@/hooks";
import type { TodoListSummary } from "@/types";

/**
 * Keeps the todos and notes of every list on the device, also of lists that are
 * not open, so they are there when the connection drops. Draws nothing.
 * RecipeList does the same for recipes.
 */
export function TodoOfflineCopy({ lists }: { lists: TodoListSummary[] }) {
  return lists.map((list) =>
    list.kind === "recipe" ? null : (
      <ListOfflineCopy key={list._id} list={list} />
    ),
  );
}

function ListOfflineCopy({ list }: { list: TodoListSummary }) {
  const args = { listId: list._id };
  const isSectioned = list.kind === "sectioned";

  useOfflineQuery(api.queries.todos.listOpen, isSectioned ? "skip" : args);
  useOfflineQuery(api.queries.todos.listSectioned, isSectioned ? args : "skip");
  useOfflineQuery(api.queries.todoSections.list, isSectioned ? args : "skip");
  useOfflineQuery(api.queries.todos.listNotes, args);

  return null;
}
