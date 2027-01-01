import type { TodoListKind } from "@/types/todo/todo.types";

export type ConfirmVariant = "danger" | "primary" | "secondary";

export type ConfirmModalPayload = {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmVariant;
  /** For actions that also work without a connection. */
  allowOffline?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
};

export type CreateTodoListModalValues = {
  title: string;
  emoji?: string;
  kind: TodoListKind;
};

export type CreateTodoListModalPayload = {
  /** Returns false when the list can't be created like this. */
  onSubmit: (values: CreateTodoListModalValues) => boolean;
};

export type ModalPayloadMap = {
  confirm: ConfirmModalPayload;
  createTodoList: CreateTodoListModalPayload;
};

export type ModalKey = keyof ModalPayloadMap;

export type ActiveModal = {
  [K in ModalKey]: {
    key: K;
    payload: ModalPayloadMap[K];
  };
}[ModalKey];
