import { api } from "@convex/_generated/api";
import { createClientId } from "@convex/shared/clientId";
import { normalizeSectionTitle } from "@convex/shared/todo";
import { useConvexAuth } from "convex/react";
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
import { useTodoErrorStore } from "@/stores";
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
  getStableId,
  hasId,
  MAX_TODO_TITLE_LENGTH,
  parseNewRecipe,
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

  const navigate = useNavigate();
  const t = useT();
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const activeList = getActiveList(lists, activeListId);
  // Stays the same when the server gives a new list its ID.
  const activeListKey = activeList && getStableId(activeList);
  const draft = activeListKey ? drafts[activeListKey] : undefined;

  const errorMessage = useTodoErrorStore((state) => state.errorMessage);
  const clearErrorMessage = useTodoErrorStore(
    (state) => state.clearErrorMessage,
  );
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

  // Each list keeps its own draft. Only text that can't be a recipe is refused
  // here. Anything else is queued, and TodoFailedChanges shows what the server
  // refused.
  const handleCreateTodo = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const title = draft?.title.trim();

    if (!activeList || !activeListKey || !title) {
      return false;
    }

    clearErrorMessage();
    const listId = activeList._id;
    const todoId = createClientId<"todos">();

    if (activeList.kind === "recipe") {
      try {
        const recipe = parseNewRecipe(title);
        queueChange({ type: "createRecipe", todoId, listId, ...recipe });

        // A recipe typed by hand opens so it can be written in.
        if (!recipe.sourceUrl) {
          void navigate(`/home/todos/${todoId}`, {
            state: { selectedListId: listId },
          });
        }
      } catch (error) {
        setDrafts((prev) => ({
          ...prev,
          [activeListKey]: {
            title,
            error: translateAppError(error, t) ?? t.recipe.saveFailed,
          },
        }));
        return false;
      }
    } else if (title.length <= MAX_TODO_TITLE_LENGTH) {
      queueChange({
        type: "create",
        todoId,
        listId,
        title: createTodoTitleContent(title),
      });
    } else {
      return false;
    }

    setDrafts((prev) => ({ ...prev, [activeListKey]: undefined }));
    return true;
  };

  const handleNewTodoTitleChange = (title: string) => {
    if (!activeListKey) {
      return;
    }

    setDrafts((prev) => ({ ...prev, [activeListKey]: { title } }));
    clearErrorMessage();
  };

  const handleToggleTodo = (todo: TodoListItem) => {
    clearErrorMessage();
    queueChange({
      type: "setCompleted",
      todoId: getStableId(todo),
      todo,
      completed: !todo.isCompleted,
    });
  };

  const handleDeleteTodo = (todo: TodoListItem) => {
    clearErrorMessage();
    queueChange({ type: "remove", todoId: getStableId(todo), todo });
  };

  const handleCreateSection = (title: string) => {
    if (!activeList) {
      return false;
    }

    clearErrorMessage();

    try {
      queueChange({
        type: "createSection",
        listId: activeList._id,
        sectionId: createClientId<"todoSections">(),
        title: normalizeSectionTitle(title),
      });
      return true;
    } catch (error) {
      setUnknownErrorMessage(error);
      return false;
    }
  };

  const handleRenameSection = ({ _id, listId }: TodoSection, title: string) => {
    clearErrorMessage();

    try {
      queueChange({
        type: "renameSection",
        listId,
        sectionId: _id,
        title: normalizeSectionTitle(title),
      });
    } catch (error) {
      setUnknownErrorMessage(error);
    }
  };

  const handleReorderSections = (sectionIds: TodoSection["_id"][]) => {
    if (activeList) {
      clearErrorMessage();
      queueChange({
        type: "reorderSections",
        listId: activeList._id,
        sectionIds,
      });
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
      todoId: getStableId(todo),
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
      todoId: getStableId(todo),
      anchorTodoId: getStableId(anchorTodo),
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
          activeListKey={activeListKey}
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
            createTodoError={draft?.error ?? null}
            newTodoTitle={draft?.title ?? ""}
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
  newTodoTitle: string;
  onCreateSection: (title: string) => boolean;
  onCreateTodo: (event: React.SubmitEvent<HTMLFormElement>) => boolean;
  onDeleteTodo: (todo: TodoListItem) => void;
  onMoveTodo: (
    todo: TodoListItem,
    targetSectionId: TodoSection["_id"],
    targetIndex: number,
  ) => void;
  onRenameSection: (section: TodoSection, title: string) => void;
  onReorderSections: (sectionIds: TodoSection["_id"][]) => void;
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
              key={getStableId(activeList)}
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
                      key={getStableId(list)}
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
                      key={getStableId(activeList)}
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
                    key={getStableId(activeList)}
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
                key={getStableId(activeList)}
                title={newTodoTitle}
                createError={createTodoError}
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

  return lists.find((list) => hasId(list, activeListId)) ?? lists[0] ?? null;
}
