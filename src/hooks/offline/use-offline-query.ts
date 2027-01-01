import { isClientId } from "@convex/shared/clientId";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import { useMemo, useSyncExternalStore } from "react";

import { watchResult } from "@/lib/todo-sync";
import { getView, useOfflineStore } from "@/stores/offline/offline-store";
import { getResultKey } from "@/utils/todo/todo-changes";

const watchNothing = () => () => {};
const getNothing = () => null;

/**
 * Like Convex's `useQuery`, but also works offline: it returns the copy on this
 * device until the server answers, with changes that are still waiting to sync.
 */
export function useOfflineQuery<Query extends FunctionReference<"query">>(
  query: Query,
  args: FunctionArgs<Query> | "skip",
): FunctionReturnType<Query> | undefined {
  const key = args === "skip" ? undefined : getResultKey(query, args);
  const watch = useMemo(
    () =>
      // The server knows nothing yet about the content of a list made offline.
      args === "skip" || ("listId" in args && isClientId(String(args.listId)))
        ? watchNothing
        : () => watchResult(query, args),
    // The key stands for the query and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  // Only keeps the subscription open. The result comes from the store.
  useSyncExternalStore(watch, getNothing);

  return useOfflineStore((state) =>
    key === undefined ? undefined : getView(state)[key]?.value,
  ) as FunctionReturnType<Query> | undefined;
}
