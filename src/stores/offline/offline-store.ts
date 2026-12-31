import { api } from "@convex/_generated/api";
import type { FunctionReference } from "convex/server";
import { getFunctionName } from "convex/server";
import { clear, createStore, del, entries, set } from "idb-keyval";
import { create } from "zustand";

import type {
  StoredResult,
  StoredResults,
  TodoChange,
  TodoChangeInput,
  TodoListSummary,
} from "@/types";
import { applyChanges, getResultKey } from "@/utils/todo/todo-changes";

type OfflineStoreState = {
  /** The profile the saved data belongs to. */
  ownerId: string | null;
  /** Whether the server has confirmed that the owner is the one signed in. */
  isOwnerConfirmed: boolean;
  /** Whether the results saved on the device have been read. */
  isRestored: boolean;
  /** The last results from the server, without queued changes. */
  results: StoredResults;
  /** Changes the server does not have yet, in the order they were made. */
  changes: TodoChange[];
};

const OWNER_KEY = "ritodo:offline-owner";
const CHANGE_KEY_PREFIX = "ritodo:change:";

// Raise the number when a saved query returns a shape the app can't read
// anymore. The copy then loads again from the server.
const RESULTS_DATABASE = "ritodo-offline-1";
const resultsDatabase =
  typeof indexedDB === "undefined"
    ? undefined
    : createStore(RESULTS_DATABASE, "results");

/**
 * What the app needs to work offline. Results live in IndexedDB, because they
 * can be large. Each change has its own local storage entry, because those are
 * written before the app can close and tabs can't overwrite each other's.
 */
export const useOfflineStore = create<OfflineStoreState>(() => ({
  ownerId: localStorage.getItem(OWNER_KEY),
  isOwnerConfirmed: false,
  isRestored: false,
  results: {},
  changes: readStoredChanges(),
}));

let lastView:
  | (Pick<OfflineStoreState, "results" | "changes"> & { view: StoredResults })
  | undefined;

/** The saved results with queued changes applied. Stable until either changes. */
export function getView({
  results,
  changes,
}: Pick<OfflineStoreState, "results" | "changes">) {
  if (lastView?.results !== results || lastView.changes !== changes) {
    lastView = { results, changes, view: applyChanges(results, changes) };
  }

  return lastView.view;
}

/** Marks who is signed in. Data of anyone else on this device is deleted. */
export function confirmOwner(ownerId: string) {
  const state = useOfflineStore.getState();

  if (state.ownerId !== ownerId) {
    clearOfflineData();
    tryToStore(OWNER_KEY, ownerId);
  }

  if (state.ownerId !== ownerId || !state.isOwnerConfirmed) {
    useOfflineStore.setState({ ownerId, isOwnerConfirmed: true });
  }
}

/** Called when the session ends. Nothing is saved or sent until the next one. */
export function unconfirmOwner() {
  useOfflineStore.setState({ isOwnerConfirmed: false });
}

/** Deletes everything, including changes that were never sent. */
export function clearOfflineData() {
  for (const change of useOfflineStore.getState().changes) {
    localStorage.removeItem(CHANGE_KEY_PREFIX + change.id);
  }

  localStorage.removeItem(OWNER_KEY);
  unstoredChangeIds.clear();
  useOfflineStore.setState({
    ownerId: null,
    isOwnerConfirmed: false,
    results: {},
    changes: [],
  });
  saveInBackground(() => clear(resultsDatabase));
}

export function saveResult(
  query: FunctionReference<"query">,
  args: StoredResult["args"],
  value: unknown,
) {
  const { ownerId, results } = useOfflineStore.getState();
  const key = getResultKey(query, args);

  if (!ownerId || results[key]?.value === value) {
    return;
  }

  const result = { name: getFunctionName(query), args, value };

  useOfflineStore.setState({ results: { ...results, [key]: result } });
  saveInBackground(() => set([ownerId, key], result, resultsDatabase));

  if (key === getResultKey(api.queries.todoLists.list, {})) {
    forgetOtherLists(value as TodoListSummary[]);
  }
}

export function forgetResult(
  query: FunctionReference<"query">,
  args: StoredResult["args"],
) {
  forgetResults([getResultKey(query, args)]);
}

/** Drops the results of lists that were deleted or that the user has left. */
function forgetOtherLists(lists: TodoListSummary[]) {
  const listIds = new Set<unknown>(lists.map(({ _id }) => _id));

  forgetResults(
    Object.entries(useOfflineStore.getState().results).flatMap(
      ([key, { args }]) =>
        "listId" in args && !listIds.has(args.listId) ? [key] : [],
    ),
  );
}

function forgetResults(keys: string[]) {
  const { ownerId, results } = useOfflineStore.getState();
  const known = keys.filter((key) => key in results);

  if (!ownerId || known.length === 0) {
    return;
  }

  useOfflineStore.setState({
    results: Object.fromEntries(
      Object.entries(results).filter(([key]) => !known.includes(key)),
    ),
  });

  for (const key of known) {
    saveInBackground(() => del([ownerId, key], resultsDatabase));
  }
}

async function restoreResults() {
  const { ownerId } = useOfflineStore.getState();

  try {
    const saved = resultsDatabase
      ? await entries<[string, string], StoredResult>(resultsDatabase)
      : [];

    // Results that arrived in the meantime are newer.
    if (useOfflineStore.getState().ownerId === ownerId) {
      useOfflineStore.setState(({ results }) => ({
        results: {
          ...Object.fromEntries(
            saved.flatMap(([[savedOwnerId, key], result]) =>
              savedOwnerId === ownerId ? [[key, result]] : [],
            ),
          ),
          ...results,
        },
      }));
    }
  } catch (error) {
    console.warn("Could not read the offline copy.", error);
  }

  useOfflineStore.setState({ isRestored: true });
}

/** A failed write only means that this part is missing or old while offline. */
function saveInBackground(write: () => Promise<void>) {
  if (resultsDatabase) {
    write().catch((error: unknown) => {
      console.warn("Could not update the offline copy.", error);
    });
  }
}

// --- Queued changes --------------------------------------------------------

// Changes that did not fit in local storage. They are only lost if the app
// closes before they are sent.
const unstoredChangeIds = new Set<string>();

export function addChange(input: TodoChangeInput) {
  const { changes } = useOfflineStore.getState();
  const change: TodoChange = {
    ...input,
    id: crypto.randomUUID(),
    sequence: (changes.at(-1)?.sequence ?? 0) + 1,
  };

  storeChange(change);
  useOfflineStore.setState({ changes: [...changes, change] });
}

export function replaceChange(change: TodoChange) {
  storeChange(change);
  useOfflineStore.setState(({ changes }) => ({
    changes: changes.map((current) =>
      current.id === change.id ? change : current,
    ),
  }));
}

export function removeChanges(ids: string[]) {
  for (const id of ids) {
    localStorage.removeItem(CHANGE_KEY_PREFIX + id);
    unstoredChangeIds.delete(id);
  }

  useOfflineStore.setState(({ changes }) => ({
    changes: changes.filter(({ id }) => !ids.includes(id)),
  }));
}

/** Reads the queue again, because another tab can add and send changes too. */
export function reloadChanges() {
  useOfflineStore.setState(({ changes }) => ({
    changes: [
      ...readStoredChanges(),
      ...changes.filter(({ id }) => unstoredChangeIds.has(id)),
    ].toSorted(compareChanges),
  }));
}

function storeChange(change: TodoChange) {
  if (tryToStore(CHANGE_KEY_PREFIX + change.id, JSON.stringify(change))) {
    unstoredChangeIds.delete(change.id);
  } else {
    unstoredChangeIds.add(change.id);
  }
}

function tryToStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn("Could not save on this device.", error);
    return false;
  }
}

function readStoredChanges() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(CHANGE_KEY_PREFIX))
    .flatMap((key) => {
      const value = localStorage.getItem(key);
      return value ? [JSON.parse(value) as TodoChange] : [];
    })
    .toSorted(compareChanges);
}

function compareChanges(first: TodoChange, second: TodoChange) {
  return first.sequence - second.sequence || first.id.localeCompare(second.id);
}

window.addEventListener("storage", ({ key }) => {
  // The key is null when all of local storage was cleared.
  if (key == null || key.startsWith(CHANGE_KEY_PREFIX)) {
    reloadChanges();
  }
});

void restoreResults();
