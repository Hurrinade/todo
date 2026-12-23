import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache";
import { Suspense, useState } from "react";
import { Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { createStore } from "zustand";

import { TodoWorkspace } from "@/components/todo/TodoWorkspace";
import { Spinner } from "@/components/ui/spinner";
import { useT } from "@/hooks";
import { useIsMobile } from "@/hooks/use-mobile";
import type {
  NoteDrafts,
  TodoDetailRouteContext,
  TodoListSummary,
  TodoWorkspaceLocationState,
} from "@/types";

export default function Home() {
  // Keep unsaved notes through detail navigation, scoped to this signed-in workspace.
  const [noteDrafts] = useState(() => createStore<NoteDrafts>(() => ({})));
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const detailMatch = useMatch("/home/todos/:todoId");
  const todoId = detailMatch?.params.todoId;
  const locationState = location.state as TodoWorkspaceLocationState | null;
  const [activeListId, setActiveListId] = useState<
    TodoListSummary["_id"] | null
  >(locationState?.selectedListId ?? null);
  // Cached, so opening the same todo or recipe again shows it right away.
  const detail = useQuery(
    api.queries.todos.get,
    todoId ? { todoId: todoId as Id<"todos"> } : "skip",
  );
  const detailListId = detail?.todo.listId ?? null;
  const workspaceActiveListId = detailListId ?? activeListId;

  const closeDetail = () => {
    const selectedListId = detailListId ?? activeListId;

    setActiveListId(selectedListId);

    if (locationState?.openedFromList) {
      void navigate(-1);
      return;
    }

    void navigate("/home", {
      replace: true,
      state: selectedListId
        ? {
            selectedListId,
            openRecipeShelf: locationState?.openRecipeShelf,
          }
        : undefined,
    });
  };

  const handleActiveListIdChange = (
    nextActiveListId: TodoListSummary["_id"] | null,
  ) => {
    setActiveListId(nextActiveListId);

    // An open recipe category belongs to the list being left.
    if (todoId || locationState?.openRecipeShelf) {
      void navigate("/home", {
        replace: true,
        state: nextActiveListId
          ? { selectedListId: nextActiveListId }
          : undefined,
      });
    }
  };

  const detailRoute = todoId ? (
    <Suspense fallback={<TodoDetailRouteLoading />}>
      <Outlet
        key={todoId}
        context={
          {
            detail,
            noteDrafts,
            onClose: closeDetail,
            presentation: isMobile ? "page" : "panel",
          } satisfies TodoDetailRouteContext
        }
      />
    </Suspense>
  ) : null;

  // On mobile the detail page covers the workspace instead of replacing it,
  // so going back doesn't remount the list or lose its scroll position.
  const detailPage = isMobile ? detailRoute : null;

  return (
    <div className="relative h-full w-full">
      <div className="h-full w-full" inert={Boolean(detailPage)}>
        <TodoWorkspace
          activeListId={workspaceActiveListId}
          detailPanel={isMobile ? null : detailRoute}
          onActiveListIdChange={handleActiveListIdChange}
        />
      </div>

      {detailPage ? (
        <div className="absolute inset-0 z-40 bg-background">{detailPage}</div>
      ) : null}
    </div>
  );
}

function TodoDetailRouteLoading() {
  const t = useT();

  return (
    <div
      className="flex h-full min-h-40 w-full items-center justify-center bg-background"
      role="status"
      aria-label={t.todos.loadingDetails}
    >
      <Spinner />
    </div>
  );
}
