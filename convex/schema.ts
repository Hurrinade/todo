import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
  recipeCategoryValidator,
  recipeContentFields,
  recipeStatusValidator,
} from "./shared/recipe";
import {
  todoListKindValidator,
  todoNoteContentValidator,
  todoTitleContentValidator,
} from "./shared/todo";

export default defineSchema({
  users: defineTable({
    // Legacy ownership IDs stay unchanged. Linking requires a verified backfill.
    clerkId: v.optional(v.string()),
    betterAuthId: v.optional(v.string()),
    // Optional field from the staged Google rollout.
    nativeGoogleLinked: v.optional(v.boolean()),
    email: v.string(),
    imageUrl: v.optional(v.string()),
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_better_auth_id", ["betterAuthId"]),
  authIdentities: defineTable({
    // Email signup assigns the profile in its verified onSignIn callback.
    profileId: v.optional(v.id("users")),
  }).index("by_profile_id", ["profileId"]),
  verifiedLoginEmails: defineTable({
    email: v.string(),
    profileId: v.id("users"),
  }).index("by_email", ["email"]),
  emailSignInCodes: defineTable({
    email: v.string(),
    expiresAt: v.number(),
    state: v.union(
      v.object({
        kind: v.literal("pending"),
        code: v.string(),
        nativeCode: v.optional(v.string()),
      }),
      v.object({
        kind: v.literal("ready"),
        codeHash: v.string(),
        browserSecretHash: v.string(),
        nativeCode: v.string(),
        attemptsLeft: v.number(),
      }),
    ),
  }).index("by_email_and_kind", ["email", "state.kind"]),
  identityLinks: defineTable({
    clerkId: v.string(),
    betterAuthId: v.string(),
    legacyUserId: v.id("users"),
    mergedProfileId: v.optional(v.string()),
    reviewedBy: v.string(),
    evidenceReference: v.string(),
    linkedAt: v.number(),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_better_auth_id", ["betterAuthId"]),
  todoLists: defineTable({
    title: v.string(),
    emoji: v.optional(v.string()),
    kind: todoListKindValidator,
    userId: v.string(),
    order: v.optional(v.number()),
    openTodoCount: v.number(),
    completedTodoCount: v.number(),
    memberCount: v.number(),
    updatedAt: v.number(),
    // The ID the app gave the list before it reached the server.
    clientId: v.optional(v.string()),
  })
    .index("by_user_id", ["userId"])
    .index("by_client_id", ["clientId"]),
  todoSections: defineTable({
    listId: v.id("todoLists"),
    title: v.string(),
    order: v.optional(v.number()),
    isDefault: v.boolean(),
    updatedAt: v.number(),
    // The ID the app gave the section before it reached the server. Default
    // sections have the one of their list.
    clientId: v.optional(v.string()),
  })
    .index("by_list_id", ["listId"])
    .index("by_client_id", ["clientId"])
    .index("by_list_id_and_default", ["listId", "isDefault"]),
  todoListUsers: defineTable({
    listId: v.id("todoLists"),
    userId: v.string(),
    order: v.optional(v.number()),
  })
    .index("by_user_id", ["userId"])
    .index("by_user_id_and_order", ["userId", "order"])
    .index("by_list_id", ["listId"])
    .index("by_list_id_and_user_id", ["listId", "userId"]),
  todoListInvites: defineTable({
    listId: v.id("todoLists"),
    token: v.string(),
    createdByUserId: v.string(),
    expiresAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_created_by_user_id", ["createdByUserId"])
    .index("by_list_id", ["listId"]),
  todos: defineTable({
    listId: v.id("todoLists"),
    sectionId: v.optional(v.id("todoSections")),
    title: todoTitleContentValidator,
    description: v.optional(todoNoteContentValidator),
    isCompleted: v.boolean(),
    completedAt: v.optional(v.number()),
    order: v.number(),
    updatedAt: v.number(),
    // The ID the app gave the todo before it reached the server. A repeated
    // create finds the first one, and changes made offline can refer to it.
    clientId: v.optional(v.string()),
    // Set when the todo was added from a recipe ingredient, so the recipe can
    // show which lines are still on a shopping list. `ingredient` is the
    // recipe's own line, so the link survives reordering but not rewording.
    fromRecipe: v.optional(
      v.object({ recipeId: v.id("recipes"), ingredient: v.string() }),
    ),
  })
    // The order indexes also serve listId and sectionId prefix lookups.
    .index("by_list_id_completed_and_order", ["listId", "isCompleted", "order"])
    .index("by_list_id_completed_and_completed_at", [
      "listId",
      "isCompleted",
      "completedAt",
    ])
    // A section's todos share one order, so a checked todo stays in place.
    .index("by_section_id_and_order", ["sectionId", "order"])
    .index("by_section_id_completed_and_order", [
      "sectionId",
      "isCompleted",
      "order",
    ])
    .index("by_client_id", ["clientId"])
    // Finds expired completed todos across all lists for the retention cron.
    .index("by_completed_and_completed_at", ["isCompleted", "completedAt"])
    .index("by_from_recipe_and_completed", [
      "fromRecipe.recipeId",
      "isCompleted",
    ]),
  // The saved copy of a recipe list todo. The todo title is the recipe name
  // and its description holds the family's own notes.
  recipes: defineTable({
    listId: v.id("todoLists"),
    todoId: v.id("todos"),
    // Missing for recipes typed by hand.
    sourceUrl: v.optional(v.string()),
    status: recipeStatusValidator,
    // A RecipeImportError. Rows saved before these keys hold English text,
    // which getRecipeView reports as "unexpected".
    errorMessage: v.optional(v.string()),
    imageId: v.optional(v.id("_storage")),
    // A small copy of the photo for the list cards. Without one, the cards show
    // the photo itself.
    thumbnailId: v.optional(v.id("_storage")),
    // The text of a page the import could not read, for an agent to copy the
    // recipe from. Only failed recipes have it.
    pageText: v.optional(v.string()),
    // Set by an agent over MCP or in the editor. Missing or empty until the
    // recipe is categorized.
    categories: v.optional(v.array(recipeCategoryValidator)),
    ...recipeContentFields,
    importedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_todo_id", ["todoId"])
    .index("by_list_id", ["listId"])
    .index("by_list_id_and_source_url", ["listId", "sourceUrl"]),
});
