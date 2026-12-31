import { v, type Infer } from "convex/values";

import { appError } from "./errors";

export const MAX_TITLE_LENGTH = 240;
const MAX_TITLE_CONTENT_LENGTH = 10000;
export const MAX_DESCRIPTION_LENGTH = 10000;
const MAX_LIST_EMOJI_LENGTH = 16;
export const MAX_TODOS_PER_BATCH = 50;
export const DEFAULT_TODO_SECTION_TITLE = "Other";

// "-" never appears in a Convex ID, so the two kinds can't be mixed up.
const CLIENT_TODO_ID_PATTERN = /^new-[0-9a-f-]{36}$/;

/** An ID for a todo that is not on the server yet. */
export function createClientTodoId() {
  return `new-${crypto.randomUUID()}`;
}

export function requireClientTodoId(clientId: string) {
  if (!CLIENT_TODO_ID_PATTERN.test(clientId)) {
    throw appError("invalid_input", "Invalid client ID.");
  }

  return clientId;
}

// Recipe lists hold saved recipes: their todos are never completed, and each
// one has a row in the recipes table with the copied page content.
export const todoListKindValidator = v.union(
  v.literal("regular"),
  v.literal("sectioned"),
  v.literal("recipe"),
);

export type TodoListKind = Infer<typeof todoListKindValidator>;

const todoTitleLinkAttributesValidator = v.object({
  href: v.string(),
  target: v.optional(v.union(v.literal("_blank"), v.null())),
  rel: v.optional(v.union(v.literal("noopener noreferrer"), v.null())),
  class: v.optional(v.null()),
  title: v.optional(v.union(v.string(), v.null())),
});

const todoTitleLinkMarkValidator = v.object({
  type: v.literal("link"),
  attrs: todoTitleLinkAttributesValidator,
});

const todoTitleTextNodeValidator = v.object({
  type: v.literal("text"),
  marks: v.optional(v.array(todoTitleLinkMarkValidator)),
  text: v.string(),
});

const todoTitleParagraphNodeValidator = v.object({
  type: v.literal("paragraph"),
  content: v.optional(v.array(todoTitleTextNodeValidator)),
});

export const todoTitleContentValidator = v.object({
  type: v.literal("doc"),
  content: v.array(todoTitleParagraphNodeValidator),
});

export const todoNoteContentValidator = v.object({
  type: v.literal("doc"),
  content: v.array(v.any()),
});

export function normalizeTodoTitle(title: string) {
  return normalizeTitle(title, "Title");
}

export function createTodoTitleContent(
  title: string,
): Infer<typeof todoTitleContentValidator> {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: normalizeTodoTitle(title),
          },
        ],
      },
    ],
  };
}

export function getTodoTitleText(
  title: Infer<typeof todoTitleContentValidator>,
) {
  return title.content[0]?.content?.map((node) => node.text).join("") ?? "";
}

export function createTodoNoteContent(
  description: string,
): Infer<typeof todoNoteContentValidator> | undefined {
  if (!description.trim()) {
    return undefined;
  }

  return normalizeTodoDescription({
    type: "doc",
    content: description.split(/\r?\n/).map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : undefined,
    })),
  });
}

export function getTodoNoteText(
  description: Infer<typeof todoNoteContentValidator> | undefined,
) {
  if (!description) {
    return undefined;
  }

  return getNodePlainText(description).trimEnd();
}

export function normalizeTodoTitleContent(
  title: Infer<typeof todoTitleContentValidator>,
) {
  if (JSON.stringify(title).length > MAX_TITLE_CONTENT_LENGTH) {
    throw appError(
      "invalid_input",
      `Title content must be ${MAX_TITLE_CONTENT_LENGTH} characters or less.`,
    );
  }

  if (title.content.length !== 1) {
    throw appError(
      "invalid_input",
      "Title must contain exactly one paragraph.",
    );
  }

  const paragraph = title.content[0];
  const textNodes = paragraph.content ?? [];
  let titleText = "";

  for (const node of textNodes) {
    if (/[\r\n]/.test(node.text)) {
      throw appError("invalid_input", "Title must be a single line.");
    }

    titleText += node.text;

    if ((node.marks?.length ?? 0) > 1) {
      throw appError(
        "invalid_input",
        "Title text can contain only one link mark.",
      );
    }

    for (const mark of node.marks ?? []) {
      validateTodoTitleLink(mark.attrs.href);
    }
  }

  if (!titleText.trim()) {
    throw appError("invalid_input", "Title is required.", "titleRequired");
  }

  if (titleText.length > MAX_TITLE_LENGTH) {
    throw appError(
      "invalid_input",
      `Title must be ${MAX_TITLE_LENGTH} characters or less.`,
      "titleTooLong",
    );
  }

  return title;
}

export function normalizeTodoDescription(
  description: Infer<typeof todoNoteContentValidator> | undefined,
) {
  if (description === undefined) {
    return undefined;
  }

  const descriptionLength = getTodoNoteTextLength(description);

  if (descriptionLength > MAX_DESCRIPTION_LENGTH) {
    throw appError(
      "invalid_input",
      `Description must be ${MAX_DESCRIPTION_LENGTH} characters or less.`,
      "descriptionTooLong",
    );
  }

  return description;
}

export function normalizeTodoListEmoji(emoji: string) {
  const normalizedEmoji = emoji.trim();

  if (normalizedEmoji.length > MAX_LIST_EMOJI_LENGTH) {
    throw appError(
      "invalid_input",
      `List emoji must be ${MAX_LIST_EMOJI_LENGTH} characters or less.`,
    );
  }

  return normalizedEmoji;
}

export function normalizeSectionTitle(title: string) {
  return normalizeTitle(title, "Section title");
}

function normalizeTitle(title: string, label: string) {
  const normalizedTitle = title.trim();

  if (!normalizedTitle) {
    throw appError("invalid_input", `${label} is required.`, "titleRequired");
  }

  if (normalizedTitle.length > MAX_TITLE_LENGTH) {
    throw appError(
      "invalid_input",
      `${label} must be ${MAX_TITLE_LENGTH} characters or less.`,
      "titleTooLong",
    );
  }

  return normalizedTitle;
}

function validateTodoTitleLink(href: string) {
  let url: URL;

  try {
    url = new URL(href);
  } catch {
    throw appError("invalid_input", "Title contains an invalid link.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw appError("invalid_input", "Title links must use HTTP or HTTPS.");
  }
}

function getTodoNoteTextLength(node: unknown): number {
  if (!isRecord(node) || typeof node.type !== "string") {
    throw appError("invalid_input", "Description contains an invalid node.");
  }

  const attrs = node.attrs;
  const content = node.content;
  const marks = node.marks;
  const text = node.text;

  if (attrs !== undefined && !isRecord(attrs)) {
    throw appError(
      "invalid_input",
      "Description contains invalid node attributes.",
    );
  }

  if (text !== undefined && typeof text !== "string") {
    throw appError("invalid_input", "Description contains invalid text.");
  }

  if (content !== undefined && !Array.isArray(content)) {
    throw appError(
      "invalid_input",
      "Description contains invalid nested content.",
    );
  }

  if (marks !== undefined && !Array.isArray(marks)) {
    throw appError("invalid_input", "Description contains invalid text marks.");
  }

  if (text !== undefined && content !== undefined) {
    throw appError(
      "invalid_input",
      "Description nodes cannot contain text and nested content.",
    );
  }

  const textValue = typeof text === "string" ? text : "";
  const contentValue = Array.isArray(content) ? content : [];
  const marksValue = Array.isArray(marks) ? marks : [];
  let textLength = textValue.length;

  for (const child of contentValue) {
    textLength += getTodoNoteTextLength(child);
  }

  for (const mark of marksValue) {
    validateTodoNoteMark(mark);
  }

  return textLength;
}

function getNodePlainText(node: unknown): string {
  if (!isRecord(node)) {
    return "";
  }

  if (typeof node.text === "string") {
    return node.text;
  }

  if (!Array.isArray(node.content)) {
    return "";
  }

  const separator = separatesChildBlocks(node.type) ? "\n" : "";

  return node.content.map(getNodePlainText).join(separator);
}

function separatesChildBlocks(type: unknown) {
  return (
    type === "doc" ||
    type === "blockquote" ||
    type === "bulletList" ||
    type === "orderedList"
  );
}

function validateTodoNoteMark(mark: unknown) {
  if (!isRecord(mark) || typeof mark.type !== "string") {
    throw appError(
      "invalid_input",
      "Description contains an invalid text mark.",
    );
  }

  if (mark.attrs !== undefined && !isRecord(mark.attrs)) {
    throw appError(
      "invalid_input",
      "Description contains invalid text mark attributes.",
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
