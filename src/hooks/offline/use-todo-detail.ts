import { api } from "@convex/_generated/api";
import { useMemo } from "react";

import { useOfflineQuery } from "@/hooks/offline/use-offline-query";
import { getView, useOfflineStore } from "@/stores/offline/offline-store";
import { findTodoDetail } from "@/utils/todo/todo-changes";

/**
 * One todo with its note. Todos in a saved list open from that copy, without
 * waiting for the server. Recipes and old completed todos need the query.
 * Null when the todo does not exist for this user.
 */
export function useTodoDetail(todoId: string | undefined) {
  const view = useOfflineStore(getView);
  const saved = useMemo(
    () => (todoId ? findTodoDetail(view, todoId) : undefined),
    [view, todoId],
  );
  const loaded = useOfflineQuery(
    api.queries.todos.get,
    todoId && !saved ? { todoId } : "skip",
  );

  return saved ?? loaded;
}
