import { api } from "@convex/_generated/api";
import { MAX_RECIPE_URL_LENGTH } from "@convex/shared/recipe";
import { createClientTodoId } from "@convex/shared/todo";
import { useConvexAuth, useMutation } from "convex/react";
import { CircleSlash } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";

import { RecipeList } from "@/components/recipe/RecipeList";
import { TodoComposer } from "@/components/todo/TodoComposer";
import { TodoEmptyState } from "@/components/todo/TodoEmptyState";
import { TodoFailedChanges } from "@/components/todo/TodoFailedChanges";
import { TodoListHeader } from "@/components/todo/TodoListHeader";
import { TodoCompletedHeader } from "@/components/todo/TodoCompletedHeader";
import { TodoListSidebar } from "@/components/todo/TodoListSidebar";
import { TodoOfflineCopy } from "@/components/todo/TodoOfflineCopy";
import { TodoSectionedTaskList } from "@/components/todo/TodoSectionedTaskList";
import { TodoSidebarToggle } from "@/components/todo/TodoSidebarToggle";
import { TodoTaskList } from "@/components/todo/TodoTaskList";
import { TodoWorkspaceSplitView } from "@/components/todo/TodoWorkspaceSplitView";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar";
import { useOfflineQuery, useT } from "@/hooks";
import { translateAppError } from "@/i18n";
import { queueChange } from "@/lib/todo-sync";
import { cn } from "@/lib/utils";
import { useNetworkStore, useTodoErrorStore } from "@/stores";
import type {
  TodoListItem,
  TodoListSummary,
  TodoRepositionArgs,
  TodoSection,
  TodoTaskListProps,
  TodoWorkspaceProps,
} from "@/types";
import {
  createTodoTitleContent,
  getTodoKey,
  MAX_TODO_TITLE_LENGTH,
} from "@/utils";

type Draft = { title: string; error?: string };

export function TodoWorkspace({
  activeListId,
  detailPanel,
  onActiveListIdChange,
}: TodoWorkspaceProps) {
  const { isAuthenticated } = useConvexAuth();
  const listResult = useOfflineQuery(api.queries.todoLists.list, {});
  const lists = listResult ?? [];

  const createSection = useMutation(api.mutations.todoSections.create);
  const renameSection = useMutation(api.mutations.todoSections.rename);
  const reorderSections = useMutation(api.mutations.todoSections.reorder);
  const createRecipe = useMutation(api.mutations.recipes.create);
  const navigate = useNavigate();

  const isOnline = useNetworkStore((state) => state.isOnline);
  const t = useT();
  const [drafts, setDrafts] = useState<Record<string, Draft[]>>({});
  const activeList = getActiveList(lists, activeListId);
  const [current, waiting] = activeList ? (drafts[activeList._id] ?? []) : [];
  const newTodoTitle = current?.title ?? "";
  const createTodoError =
    current?.error ?? (waiting ? `${waiting.error} “${waiting.title}”` : null);

  const errorMessage = useTodoErrorStore((state) => state.errorMessage);
  const clearErrorMessage = useTodoErrorStore(
    (state) => state.clearErrorMessage,
  );
  const setErrorMessage = useTodoErrorStore((state) => state.setErrorMessage);
  const setUnknownErrorMessage = useTodoErrorStore(
    (state) => state.setUnknownErrorMessage,
  );

  // Regular lists load open todos up front and page through completed ones.
  // Sectioned lists load every todo, so checked ones keep their place.
  // Recipe lists load their rows in RecipeList.
  const regularTodoResult = useOfflineQuery(
    api.queries.todos.listOpen,
    activeList?.kind === "regular" ? { listId: activeList._id } : "skip",
  );
  const sectionedTodoResult = useOfflineQuery(
    api.queries.todos.listSectioned,
    activeList?.kind === "sectioned" ? { listId: activeList._id } : "skip",
  );
  const todoResult =
    activeList?.kind === "sectioned" ? sectionedTodoResult : regularTodoResult;
  const sectionResult = useOfflineQuery(
    api.queries.todoSections.list,
    activeList?.kind === "sectioned" ? { listId: activeList._id } : "skip",
  );
  const sections = useMemo(() => sectionResult ?? [], [sectionResult]);
  const todos = useMemo(() => todoResult ?? [], [todoResult]);

  // Each list keeps its own draft. Failed recipes wait behind the current text
  // and return to the input as soon as it is submitted. Todos can't fail here:
  // they are queued on the device, and TodoFailedChanges shows refused ones.
  const handleCreateTodo = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const submittedTitle = newTodoTitle.trim();
    const isRecipeList = activeList?.kind === "recipe";
    const maxLength = isRecipeList
      ? MAX_RECIPE_URL_LENGTH
      : MAX_TODO_TITLE_LENGTH;

    if (!activeList || !submittedTitle || submittedTitle.length > maxLength) {
      return false;
    }

    if (isRecipeList && !isOnline) {
      setErrorMessage(t.common.offlineAction);
      return false;
    }

    clearErrorMessage();
    const listId = activeList._id;
    setDrafts((prev) => ({ ...prev, [listId]: prev[listId].slice(1) }));

    if (!isRecipeList) {
      queueChange({
        type: "create",
        todoId: createClientTodoId(),
        listId,
        title: createTodoTitleContent(submittedTitle),
      });
      return true;
    }

    const form = event.currentTarget;
    createRecipe({ listId, text: submittedTitle })
      .then((result) => {
        // A recipe typed by hand opens so it can be written in.
        if (result.kind === "manual" && form.isConnected) {
          void navigate(`/home/todos/${result.todoId}`, {
            state: { selectedListId: listId },
          });
        }
      })
      .catch((error: unknown) => {
        const failed = {
          title: submittedTitle,
          error: translateAppError(error, t) ?? t.recipe.saveFailed,
        };
        setDrafts((prev) => ({
          ...prev,
          [listId]: [...prev[listId], failed],
        }));
      });

    return true;
  };

  const handleNewTodoTitleChange = (title: string) => {
    if (!activeList) {
      return;
    }
    const listId = activeList._id;
    setDrafts((prev) => {
      const queued = prev[listId]?.slice(1) ?? [];
      return { ...prev, [listId]: title ? [{ title }, ...queued] : queued };
    });
    clearErrorMessage();
  };

  const handleToggleTodo = (todo: TodoListItem) => {
    clearErrorMessage();
    queueChange({
      type: "setCompleted",
      todoId: getTodoKey(todo),
      todo,
      completed: !todo.isCompleted,
    });
  };

  const handleDeleteTodo = (todo: TodoListItem) => {
    clearErrorMessage();
    queueChange({ type: "remove", todoId: getTodoKey(todo), todo });
  };

  const handleCreateSection = async (title: string) => {
    if (!activeList || activeList.kind !== "sectioned") {
      return;
    }

    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      return;
    }

    clearErrorMessage();

    try {
      await createSection({ listId: activeList._id, title });
    } catch (error) {
      setUnknownErrorMessage(error);
      throw error;
    }
  };

  const handleRenameSection = async (
    sectionId: TodoSection["_id"],
    title: string,
  ) => {
    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      return;
    }

    clearErrorMessage();

    try {
      await renameSection({ sectionId, title });
    } catch (error) {
      setUnknownErrorMessage(error);
      throw error;
    }
  };

  const handleReorderSections = async (sectionIds: TodoSection["_id"][]) => {
    if (!activeList || activeList.kind !== "sectioned") {
      return;
    }

    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      return;
    }

    clearErrorMessage();

    try {
      await reorderSections({ listId: activeList._id, sectionIds });
    } catch (error) {
      setUnknownErrorMessage(error);
      throw error;
    }
  };

  const handleMoveTodo = (
    todo: TodoListItem,
    targetSectionId: TodoSection["_id"],
    targetIndex: number,
  ) => {
    clearErrorMessage();
    queueChange({
      type: "move",
      todoId: getTodoKey(todo),
      targetSectionId,
      targetIndex,
    });
  };

  const handleRepositionTodo = (
    todo: TodoListItem,
    anchorTodo: TodoListItem,
    placement: TodoRepositionArgs["placement"],
  ) => {
    clearErrorMessage();
    queueChange({
      type: "reposition",
      todoId: getTodoKey(todo),
      anchorTodoId: getTodoKey(anchorTodo),
      placement,
    });
  };

  // Mounted early so the queries above travel with the session. Until the
  // server answers, this shows the copy on the device, if there is one.
  if (!listResult) {
    return null;
  }

  return (
    <main className="h-full w-full overflow-hidden bg-background text-foreground">
      {isAuthenticated ? <TodoOfflineCopy lists={lists} /> : null}
      {/* Fills its parent, not the screen, so the offline banner fits above. */}
      <SidebarProvider className="relative h-full min-h-0 bg-background supports-[height:100dvh]:min-h-0">
        <TodoListSidebar
          lists={lists}
          activeListId={activeList?._id ?? null}
          setActiveListId={onActiveListIdChange}
        />

        <SidebarInset className="min-h-0 overflow-hidden">
          <TodoWorkspaceContent
            lists={lists}
            activeList={activeList}
            onListDeleted={() => {
              onActiveListIdChange(null);
            }}
            todoResult={todoResult}
            detailPanel={detailPanel}
            errorMessage={errorMessage}
            createTodoError={createTodoError}
            canCreate={isOnline || activeList?.kind !== "recipe"}
            newTodoTitle={newTodoTitle}
            onCreateSection={handleCreateSection}
            onCreateTodo={handleCreateTodo}
            onDeleteTodo={handleDeleteTodo}
            onMoveTodo={handleMoveTodo}
            onRenameSection={handleRenameSection}
            onReorderSections={handleReorderSections}
            onRepositionTodo={handleRepositionTodo}
            onTodoTitleChange={handleNewTodoTitleChange}
            onToggleTodo={handleToggleTodo}
            todos={todos}
            sectionResult={sectionResult}
            sections={sections}
          />
        </SidebarInset>
      </SidebarProvider>
    </main>
  );
}

type TodoWorkspaceContentProps = {
  onListDeleted: () => void;
  lists: TodoListSummary[];
  activeList: TodoListSummary | null;
  todoResult: TodoListItem[] | undefined;
  detailPanel?: ReactNode;
  errorMessage: string | null;
  createTodoError: string | null;
  canCreate: boolean;
  newTodoTitle: string;
  onCreateSection: (title: string) => Promise<void>;
  onCreateTodo: (event: React.SubmitEvent<HTMLFormElement>) => boolean;
  onDeleteTodo: (todo: TodoListItem) => void;
  onMoveTodo: (
    todo: TodoListItem,
    targetSectionId: TodoSection["_id"],
    targetIndex: number,
  ) => void;
  onRenameSection: (
    sectionId: TodoSection["_id"],
    title: string,
  ) => Promise<void>;
  onReorderSections: (sectionIds: TodoSection["_id"][]) => Promise<void>;
  onRepositionTodo: TodoTaskListProps["onRepositionTodo"];
  onTodoTitleChange: (title: string) => void;
  onToggleTodo: (todo: TodoListItem) => void;
  todos: TodoListItem[];
  sectionResult: TodoSection[] | undefined;
  sections: TodoSection[];
};

function TodoWorkspaceContent({
  onListDeleted,
  lists,
  activeList,
  todoResult,
  detailPanel,
  errorMessage,
  createTodoError,
  canCreate,
  newTodoTitle,
  onCreateSection,
  onCreateTodo,
  onDeleteTodo,
  onMoveTodo,
  onRenameSection,
  onReorderSections,
  onRepositionTodo,
  onTodoTitleChange,
  onToggleTodo,
  todos,
  sectionResult,
  sections,
}: TodoWorkspaceContentProps) {
  const { isMobile, open, openMobile } = useSidebar();
  // A cached list can mount before Radix attaches the viewport. Notify the
  // virtualizer as soon as the scroll element is available.
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const isSidebarOpen = isMobile ? openMobile : open;
  const t = useT();

  return (
    <>
      {errorMessage && (
        <div className="border-b border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {errorMessage}
        </div>
      )}

      <TodoFailedChanges />

      <TodoWorkspaceSplitView detailPanel={detailPanel}>
        {activeList ? (
          <div className={cn("flex h-full min-h-0 flex-col")}>
            <TodoListHeader
              key={activeList._id}
              list={activeList}
              onDeleted={onListDeleted}
            />

            <ScrollArea viewportRef={setViewport} className="min-h-0 flex-1">
              <div className="flex flex-col gap-1 px-2 py-2.5">
                {/* Recipe lists stay mounted so their photos load once. */}
                {lists
                  .filter((list) => list.kind === "recipe")
                  .map((list) => (
                    <RecipeList
                      key={list._id}
                      listId={list._id}
                      isActive={list._id === activeList._id}
                    />
                  ))}
                {activeList.kind === "recipe" ? null : todoResult ===
                  undefined ? (
                  <div className="flex min-h-40 items-center justify-center rounded-lg border border-border bg-card/55 text-sm text-muted-foreground">
                    {t.todos.loading}
                  </div>
                ) : activeList.kind === "sectioned" &&
                  sectionResult === undefined ? (
                  <div className="flex min-h-40 items-center justify-center rounded-lg border border-border bg-card/55 text-sm text-muted-foreground">
                    {t.todos.loadingSections}
                  </div>
                ) : activeList.kind === "sectioned" ? (
                  <>
                    <TodoSectionedTaskList
                      key={activeList._id}
                      sections={sections}
                      todos={todos}
                      onCreateSection={onCreateSection}
                      onRenameSection={onRenameSection}
                      onReorderSections={onReorderSections}
                      onToggleTodo={onToggleTodo}
                      onMoveTodo={onMoveTodo}
                      onDeleteTodo={onDeleteTodo}
                    />
                    {activeList.completedTodoCount > 0 && (
                      <TodoCompletedHeader list={activeList} />
                    )}
                  </>
                ) : (
                  <TodoTaskList
                    key={activeList._id}
                    list={activeList}
                    openTodos={todos}
                    scrollElement={viewport}
                    onToggleTodo={onToggleTodo}
                    onDeleteTodo={onDeleteTodo}
                    onRepositionTodo={onRepositionTodo}
                  />
                )}
              </div>
            </ScrollArea>

            <div className="sticky bottom-0 left-0 right-0 z-20 min-w-0 px-1 pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] pointer-fine:px-2 pointer-fine:pb-2">
              <TodoComposer
                key={activeList._id}
                title={newTodoTitle}
                createError={createTodoError}
                canSubmit={canCreate}
                variant={activeList.kind === "recipe" ? "recipe" : "todo"}
                onTitleChange={onTodoTitleChange}
                onCreateTodo={onCreateTodo}
                onSubmitted={() => {
                  viewport?.scrollTo({ top: 0 });
                }}
              />
            </div>
          </div>
        ) : (
          <div className="p-10 items-start justify-center flex flex-col w-full h-full">
            <TodoSidebarToggle placement="floating" />
            <div
              className={cn(
                "flex h-full w-full min-h-0 items-center justify-center p-4",
                !isSidebarOpen && "pt-16",
              )}
            >
              <TodoEmptyState
                icon={CircleSlash}
                title={t.todos.noList}
                description={t.todos.noListDescription}
              />
            </div>
          </div>
        )}
      </TodoWorkspaceSplitView>
    </>
  );
}

function getActiveList(
  lists: TodoListSummary[] | undefined,
  activeListId: TodoListSummary["_id"] | null,
) {
  if (!lists) {
    return null;
  }

  if (!activeListId) {
    return lists[0] ?? null;
  }

  return lists.find((list) => list._id === activeListId) ?? lists[0] ?? null;
}
