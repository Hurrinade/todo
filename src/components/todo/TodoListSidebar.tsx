import { api } from "@convex/_generated/api";
import {
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import { useMutation } from "convex/react";
import { ListChecks, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import AccountMenu from "@/components/common/AccountMenu";
import { SortableTodoListSidebarItem } from "@/components/todo/SortableTodoListSidebarItem";
import { TodoSidebarToggle } from "@/components/todo/TodoSidebarToggle";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  useSidebar,
} from "@/components/ui/sidebar";
import { useT } from "@/hooks";
import { useModal } from "@/hooks/modals/use-modal";
import { useNetworkStore, useTodoErrorStore } from "@/stores";
import type { CreateTodoListModalValues, TodoListSummary } from "@/types";

// The entire button doubles as a drag handle. Click or Enter opens a list,
// while a pointer move, touch hold or Space starts reordering.
const listSensors = [
  PointerSensor.configure({
    activationConstraints: (event) =>
      event.pointerType === "touch"
        ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
        : [new PointerActivationConstraints.Distance({ value: 5 })],
  }),
  KeyboardSensor.configure({
    keyboardCodes: {
      ...KeyboardSensor.defaults.keyboardCodes,
      start: ["Space"],
    },
  }),
];

type TodoListSidebarProps = {
  lists: TodoListSummary[];
  activeListId: TodoListSummary["_id"] | null;
  setActiveListId: (listId: TodoListSummary["_id"] | null) => void;
};

export function TodoListSidebar({
  lists,
  activeListId,
  setActiveListId,
}: TodoListSidebarProps) {
  const { openModal } = useModal();
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnline = useNetworkStore((state) => state.isOnline);
  const t = useT();

  const createList = useMutation(api.mutations.todoLists.create);
  const reorderLists = useMutation(api.mutations.todoLists.reorder);
  const clearErrorMessage = useTodoErrorStore(
    (state) => state.clearErrorMessage,
  );
  const setErrorMessage = useTodoErrorStore((state) => state.setErrorMessage);
  const setUnknownErrorMessage = useTodoErrorStore(
    (state) => state.setUnknownErrorMessage,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [orderedLists, setOrderedLists] = useState(lists);
  const [isLoading, setIsLoading] = useState(false);
  const isDraggingRef = useRef(false);
  const visibleLists = useMemo(() => {
    const normalizedSearchQuery = searchQuery.trim().toLowerCase();

    if (!normalizedSearchQuery) {
      return lists;
    }

    return lists.filter((list) =>
      list.title.toLowerCase().includes(normalizedSearchQuery),
    );
  }, [lists, searchQuery]);
  const isReorderEnabled = isOnline && searchQuery.trim().length === 0;

  useEffect(() => {
    if (!isDraggingRef.current) {
      setOrderedLists(visibleLists);
    }
  }, [visibleLists]);

  const handleCreateList = async ({
    title,
    emoji,
    kind,
  }: CreateTodoListModalValues) => {
    const normalizedTitle = title.trim();

    if (!normalizedTitle || isLoading) {
      return false;
    }

    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      return false;
    }

    setIsLoading(true);
    clearErrorMessage();

    try {
      const listId = await createList({
        title: normalizedTitle,
        emoji,
        kind,
      });
      setActiveListId(listId);

      if (isMobile) {
        setOpenMobile(false);
      }

      return true;
    } catch (error) {
      setUnknownErrorMessage(error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const handleReorderLists = async (listIds: TodoListSummary["_id"][]) => {
    if (!isOnline) {
      setErrorMessage(t.common.offlineAction);
      return;
    }

    clearErrorMessage();

    try {
      await reorderLists({ listIds });
    } catch (error) {
      setUnknownErrorMessage(error);
      throw error;
    }
  };

  return (
    <Sidebar className="absolute h-full border-sidebar-border supports-[height:100dvh]:h-full">
      <SidebarHeader className="gap-0 px-3 pt-[env(safe-area-inset-top)] pb-3">
        <div className="flex h-13 items-center justify-between gap-2">
          <h2 className="truncate pl-0.5 text-[15px] font-semibold tracking-tight">
            {t.lists.title}
          </h2>
          <div className="flex items-center">
            <Button
              type="button"
              variant="ghost"
              size="icon-mobile"
              aria-label={t.lists.createTitle}
              disabled={!isOnline || isLoading}
              onClick={() => {
                openModal("createTodoList", {
                  onSubmit: handleCreateList,
                });
              }}
            >
              <Plus className="size-4" />
            </Button>
            <TodoSidebarToggle placement="sidebar" />
          </div>
        </div>

        {lists.length > 0 && (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <SidebarInput
              aria-label={t.lists.searchLabel}
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
              }}
              placeholder={t.lists.search}
              className="h-11 rounded-sm border-sidebar-border bg-transparent pl-8 text-base pointer-fine:h-8 pointer-fine:text-xs"
            />
          </div>
        )}
      </SidebarHeader>

      <SidebarContent className="overflow-hidden">
        <SidebarGroup className="min-h-0 flex-1 p-0">
          {lists.length === 0 ? (
            <div className="flex items-center gap-3 rounded-lg border border-dashed border-sidebar-border bg-background/35 p-3 text-sm text-muted-foreground">
              <ListChecks className="size-4 text-sidebar-primary" />
              {t.lists.empty}
            </div>
          ) : visibleLists.length === 0 ? (
            <div className="rounded-lg border border-dashed border-sidebar-border bg-background/35 p-3 text-sm text-muted-foreground">
              {t.lists.noMatch}
            </div>
          ) : (
            <ScrollArea className="min-h-0 flex-1">
              <DragDropProvider
                sensors={listSensors}
                onDragStart={() => {
                  isDraggingRef.current = true;
                }}
                onDragEnd={(event) => {
                  isDraggingRef.current = false;

                  if (event.canceled) {
                    setOrderedLists(visibleLists);
                    return;
                  }

                  const { source } = event.operation;

                  if (!isReorderEnabled || !isSortable(source)) {
                    setOrderedLists(visibleLists);
                    return;
                  }

                  const { initialIndex, index } = source;

                  if (initialIndex === index) {
                    setOrderedLists(visibleLists);
                    return;
                  }

                  const nextLists = [...orderedLists];
                  const [movedList] = nextLists.splice(initialIndex, 1);

                  if (!movedList) {
                    setOrderedLists(visibleLists);
                    return;
                  }

                  nextLists.splice(index, 0, movedList);
                  setOrderedLists(nextLists);

                  void handleReorderLists(
                    nextLists.map((list) => list._id),
                  ).catch(() => {
                    setOrderedLists(visibleLists);
                  });
                }}
              >
                <SidebarMenu className="@container">
                  {orderedLists.map((list, index) => (
                    <SortableTodoListSidebarItem
                      key={list._id}
                      index={index}
                      activeListId={activeListId}
                      setActiveListId={setActiveListId}
                      onSelect={() => {
                        if (isMobile) {
                          setOpenMobile(false);
                        }
                      }}
                      isReorderEnabled={isReorderEnabled}
                      list={list}
                    />
                  ))}
                </SidebarMenu>
              </DragDropProvider>
            </ScrollArea>
          )}
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        <AccountMenu />
      </SidebarFooter>
    </Sidebar>
  );
}
