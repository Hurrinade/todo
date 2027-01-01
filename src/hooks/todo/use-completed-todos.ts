import { api } from "@convex/_generated/api";
import { isClientId } from "@convex/shared/clientId";
import { usePaginatedQuery } from "convex/react";
import { useCallback, useMemo } from "react";

import { useOfflineStore } from "@/stores/offline/offline-store";
import type { TodoListItem } from "@/types";
import { applyChanges, getCompletedTodos } from "@/utils/todo/todo-changes";

const COMPLETED_TODO_PAGE_SIZE = 40;

/**
 * Completed todos of a regular list, newest first, in pages of 40. They are not
 * kept on the device, so offline only the ones completed there show. Sectioned
 * lists show checked todos in place from listSectioned instead.
 */
export function useCompletedTodos(
  listId: TodoListItem["listId"],
  enabled = true,
) {
  // The server has nothing for a list it does not know yet.
  const isNewList = isClientId(listId);
  const {
    results: loadedTodos,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.queries.todos.listCompleted,
    enabled && !isNewList ? { listId } : "skip",
    { initialNumItems: COMPLETED_TODO_PAGE_SIZE },
  );
  const savedResults = useOfflineStore((state) => state.results);
  const changes = useOfflineStore((state) => state.changes);
  const results = useMemo(
    () =>
      getCompletedTodos(
        applyChanges(savedResults, changes, { listId, todos: loadedTodos }),
        listId,
      ),
    [savedResults, changes, listId, loadedTodos],
  );
  const loadMoreCompleted = useCallback(() => {
    loadMore(COMPLETED_TODO_PAGE_SIZE);
  }, [loadMore]);

  return {
    results,
    status: isNewList ? ("Exhausted" as const) : status,
    loadMore: loadMoreCompleted,
  };
}
