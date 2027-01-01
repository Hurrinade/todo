/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as crons from "../crons.js";
import type * as emailSignInCodes from "../emailSignInCodes.js";
import type * as http from "../http.js";
import type * as mcp_auth from "../mcp/auth.js";
import type * as mcp_format from "../mcp/format.js";
import type * as mcp_http from "../mcp/http.js";
import type * as mcp_queries from "../mcp/queries.js";
import type * as mcp_server from "../mcp/server.js";
import type * as mutations_recipes from "../mutations/recipes.js";
import type * as mutations_todoInvites from "../mutations/todoInvites.js";
import type * as mutations_todoLists from "../mutations/todoLists.js";
import type * as mutations_todoSections from "../mutations/todoSections.js";
import type * as mutations_todos from "../mutations/todos.js";
import type * as nativeAccount from "../nativeAccount.js";
import type * as nativeAuth from "../nativeAuth.js";
import type * as queries_recipes from "../queries/recipes.js";
import type * as queries_todoInvites from "../queries/todoInvites.js";
import type * as queries_todoLists from "../queries/todoLists.js";
import type * as queries_todoSections from "../queries/todoSections.js";
import type * as queries_todos from "../queries/todos.js";
import type * as shared_auth from "../shared/auth.js";
import type * as shared_clientId from "../shared/clientId.js";
import type * as shared_emailSignIn from "../shared/emailSignIn.js";
import type * as shared_errors from "../shared/errors.js";
import type * as shared_googleSignIn from "../shared/googleSignIn.js";
import type * as shared_mcpKeys from "../shared/mcpKeys.js";
import type * as shared_recipe from "../shared/recipe.js";
import type * as shared_todo from "../shared/todo.js";
import type * as shared_todoListStats from "../shared/todoListStats.js";
import type * as shared_todoLists from "../shared/todoLists.js";
import type * as shared_todoOrder from "../shared/todoOrder.js";
import type * as shared_todoRecord from "../shared/todoRecord.js";
import type * as system_identityLinks from "../system/identityLinks.js";
import type * as system_recipeImages from "../system/recipeImages.js";
import type * as system_recipeImport from "../system/recipeImport.js";
import type * as system_recipes from "../system/recipes.js";
import type * as system_todoBatches from "../system/todoBatches.js";
import type * as system_users from "../system/users.js";
import type * as triggers_todolistFunctions from "../triggers/todolistFunctions.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  crons: typeof crons;
  emailSignInCodes: typeof emailSignInCodes;
  http: typeof http;
  "mcp/auth": typeof mcp_auth;
  "mcp/format": typeof mcp_format;
  "mcp/http": typeof mcp_http;
  "mcp/queries": typeof mcp_queries;
  "mcp/server": typeof mcp_server;
  "mutations/recipes": typeof mutations_recipes;
  "mutations/todoInvites": typeof mutations_todoInvites;
  "mutations/todoLists": typeof mutations_todoLists;
  "mutations/todoSections": typeof mutations_todoSections;
  "mutations/todos": typeof mutations_todos;
  nativeAccount: typeof nativeAccount;
  nativeAuth: typeof nativeAuth;
  "queries/recipes": typeof queries_recipes;
  "queries/todoInvites": typeof queries_todoInvites;
  "queries/todoLists": typeof queries_todoLists;
  "queries/todoSections": typeof queries_todoSections;
  "queries/todos": typeof queries_todos;
  "shared/auth": typeof shared_auth;
  "shared/clientId": typeof shared_clientId;
  "shared/emailSignIn": typeof shared_emailSignIn;
  "shared/errors": typeof shared_errors;
  "shared/googleSignIn": typeof shared_googleSignIn;
  "shared/mcpKeys": typeof shared_mcpKeys;
  "shared/recipe": typeof shared_recipe;
  "shared/todo": typeof shared_todo;
  "shared/todoListStats": typeof shared_todoListStats;
  "shared/todoLists": typeof shared_todoLists;
  "shared/todoOrder": typeof shared_todoOrder;
  "shared/todoRecord": typeof shared_todoRecord;
  "system/identityLinks": typeof system_identityLinks;
  "system/recipeImages": typeof system_recipeImages;
  "system/recipeImport": typeof system_recipeImport;
  "system/recipes": typeof system_recipes;
  "system/todoBatches": typeof system_todoBatches;
  "system/users": typeof system_users;
  "triggers/todolistFunctions": typeof triggers_todolistFunctions;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("../betterAuth/_generated/component.js").ComponentApi<"betterAuth">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authEmail: import("@convex-dev/auth/components/email/_generated/component.js").ComponentApi<"authEmail">;
  authGoogle: import("@convex-dev/auth/components/google/_generated/component.js").ComponentApi<"authGoogle">;
};
