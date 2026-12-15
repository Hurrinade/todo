import type { ReactNode } from "react";
import type { StoreApi } from "zustand";

import type {
  TodoDetail,
  TodoItem,
  TodoListSummary,
  TodoNoteContent,
  TodoRecipe,
  TodoTitleContent,
} from "@/types/todo/todo.types";

export type TodoDetailPresentation = "page" | "panel";

export type NoteDraft = {
  base: TodoNoteContent | undefined;
  value: TodoNoteContent | undefined;
  saving?: boolean;
  saveAgain?: boolean;
  error?: string;
};

export type NoteDrafts = Record<string, NoteDraft | undefined>;

export type TodoDetailRouteContext = {
  noteDrafts: StoreApi<NoteDrafts>;
  detail: TodoDetail | null | undefined;
  onClose: () => void;
  presentation: TodoDetailPresentation;
};

export type TodoDetailTitleProps = {
  todo: TodoItem;
  onRenameTodo: (title: TodoTitleContent) => Promise<void>;
  /** Overrides the title color and size, e.g. white on a recipe photo. */
  className?: string;
};

export type TodoDetailViewProps = {
  detail: TodoDetail;
  errorMessage: string | null;
  onClose: () => void;
  onRenameTodo: (title: TodoTitleContent) => Promise<void>;
  noteDrafts: StoreApi<NoteDrafts>;
  presentation: TodoDetailPresentation;
};

export type RecipeDetailViewProps = TodoDetailViewProps & {
  recipe: TodoRecipe;
};

export type TodoNoteEditorProps = {
  todo: TodoItem;
  noteDrafts: StoreApi<NoteDrafts>;
};

export type TodoDetailUnavailableProps = {
  message: string;
  onClose: () => void;
  presentation: TodoDetailPresentation;
};

export type TodoWorkspaceProps = {
  activeListId: TodoListSummary["_id"] | null;
  detailPanel?: ReactNode;
  onActiveListIdChange: (listId: TodoListSummary["_id"] | null) => void;
};

export type TodoWorkspaceSplitViewProps = {
  children: ReactNode;
  detailPanel?: ReactNode;
};
