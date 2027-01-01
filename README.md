# Todo Workspace

This project is an authenticated todo list workspace built with React, Vite,
Convex Auth, TanStack Virtual, Tailwind CSS 4, and shadcn UI.

## What is included

- React 19 + Vite 8 + TypeScript 6
- Convex Auth with Google and six-digit email codes
- Convex client wiring and todo schema/functions
- TanStack Virtual for bounded regular-list DOM rendering
- Vite-native PWA baseline via `vite-plugin-pwa`
- Global modal host with a confirmation modal example
- Warm light and dark semantic theme tokens in `src/index.css`
- Route, hook, type, and component structure for the todo workspace

## Setup

1. Install dependencies:

```bash
bun install
```

2. Create your local environment file from `.env.example`.

Required frontend env keys:

- `VITE_CONVEX_URL`: Convex client URL for the current deployment
- `VITE_CONVEX_SITE_URL`: Convex HTTP actions URL, used to display the MCP endpoint

Backend setup is covered in the [Convex Auth cutover notes](docs/convex-auth-v2-migration.md).

Optional local workflow key:

- `CONVEX_DEPLOYMENT`: helpful for Convex local tooling such as `npx convex dev`

3. Verify the project:

```bash
bun run check
```

4. Build the production bundle when needed:

```bash
bun run build
```

## PWA Baseline

- The template ships with a generated `manifest.webmanifest` and service worker
  through `vite-plugin-pwa`.
- RiTodo uses a blue list-to-check mark on a permanent black tile for its
  favicon, Apple touch icon, and install icons. Regenerate the raster assets
  from `public/ritodo-icon.svg` with
  `bun run generate:pwa-assets`.
- There is no custom install or update prompt.
- Production deployments should serve the app over HTTPS and serve
  `manifest.webmanifest` with the correct MIME type.

## Offline mode

Todos and recipes can be read, added, edited and deleted without a connection,
also when the app starts offline. So can moving and checking todos, clearing and
unchecking completed ones, creating, renaming and sorting lists and sections, and
adding recipe lines to a shopping list. Deleting lists, retrying a recipe import,
invites and account settings still need one.

- `useOfflineQuery` replaces Convex's `useQuery` where data should work offline.
  It keeps the last result in IndexedDB (`src/stores/offline/offline-store.ts`)
  and returns it until the server answers. `TodoOfflineCopy` does this for the
  todos and notes of every list. Completed todos of regular lists and recipes
  that were never opened are not saved. Raise the number in `RESULTS_DATABASE`
  when a saved query changes shape.
- These changes all go through one queue in local storage, online too
  (`src/lib/todo-sync.ts`). It is sent in order, by one tab at a time.
  `src/utils/todo/todo-changes.ts` applies waiting changes to the saved results.
- A new todo, recipe, list or section gets a client ID on the device
  (`convex/shared/clientId.ts`). The mutations accept it in place of the server
  ID, and repeating a create returns the first one, so changes can be sent again
  when an answer got lost. Queries for a list start once it has a server ID.
- The last title to sync wins. A note or recipe that changed elsewhere asks which
  version to keep. Anything new the server refuses stays visible until it is
  retried or discarded, and changes that need it wait with it. A new order of
  lists or sections is dropped when one was added or removed in the meantime.
- Clearing or unchecking completed todos sends when it was asked for, so todos
  someone else checked after that are left alone.
- A recipe link added offline is copied by the server after it syncs.
- Changes sync while the app is open. Closed apps do not sync in the background.
- The copy belongs to one profile. Signing out deletes it, after a warning if
  changes are still waiting.

## Quality Commands

```bash
bun run lint
bun run lint:fix
bun run typecheck
bun run format
bun run check
bun test
```

`bun run check` is non-mutating. It runs linting and typechecking.

## Convex list counters

Todo lists keep denormalized open-todo, completed-todo, and member counts so
the browser and MCP list endpoints do not collect every related todo. New
lists initialize these counters automatically, and shared mutation helpers
maintain them for web and MCP writes.

## List scaling

Regular and sectioned lists subscribe to all open todos in ordered form so drag-and-drop
has the complete order. Completed todos load newest-first in cursor pages of 40. Regular lists load them once the Completed section is opened and virtualize
the combined list, with eight rows of overscan. Sectioned lists show the first
page under each todo's section and load more on request.

Todos are ordered inside a bucket: the open or completed todos of one regular
list or one section. Regular drag-and-drop sends an anchor todo and a
before/after placement; sectioned drag-and-drop sends a target section and
index. Convex normally updates only the moved todo by assigning a sparse
numeric rank between its neighbours. If adjacent ranks run out of
floating-point space, the bucket is rebalanced to multiples of 1024 in the same
transaction, changing only `order` on the other todos.

## Recipe lists

Recipe lists save a copy of a recipe page, so it stays readable if the site
changes or goes away. Pasting a link creates a todo right away and schedules
`convex/system/recipeImport.ts`, which downloads the page, reads the
schema.org `Recipe` JSON-LD most recipe sites embed, and copies the main image
into Convex file storage as a WebP of at most 1600 px
(`convex/system/recipeImages.ts`). A second job then makes a 640 px thumbnail
for the list cards; a recipe without one shows the full photo there. Recipes
saved before thumbnails get theirs from one manual run of
`bunx convex run system/recipes:addMissingThumbnails` (add `--prod` for
production). The content lives in the `recipes` table, linked to
its todo; the todo title is the recipe name and its note holds family notes.
Pages without that data, or sites that block server requests, keep the link
and can be retried. The text of a page without recipe data is kept too, so a
scheduled agent can fill the recipe in over MCP even if the page goes away. The
same agent sets recipe categories, which the recipe editor can correct. Lists
of seven or more recipes show one shelf per category; see [Recipe agent](docs/recipe-agent.md). Recipe todos cannot be completed, so the two-week cleanup
of completed todos never touches them.

Typing a name instead of a link starts a recipe without a source, written in
the app's editor; the editor also fixes imported copies. A link already in the
list is rejected. On Android the installed app appears in the share menu
(`share_target` in `vite.config.ts`), which opens `/share` to pick a recipe
list. The recipe page can keep the screen on (Wake Lock API), scale ingredient
amounts to a different number of servings, and mark the current step.

## Languages

The web app speaks English and Croatian. Text lives in `src/i18n/en.ts`, and
`src/i18n/hr.ts` is typed against it, so a missing translation fails the
typecheck. Components read it with `const t = useT()`. The language follows
the device until someone picks one in the account menu; the choice is kept
per device in local storage, like the theme.

Server errors a person can hit carry a key (`appError(code, message, key)` in
`convex/shared/errors.ts`), which the app translates with `translateAppError`.
MCP and errors without a key keep the English `message`. Recipe import
failures are stored as keys for the same reason.

## RiTodo MCP Server

The Convex deployment exposes a stateless Streamable HTTP MCP server at
`/mcp`. It applies the same list membership rules as the web app. Existing Clerk
user keys continue to work when the deployment has `CLERK_SECRET_KEY` configured.

### Codex setup

In RiTodo, open **Settings**, choose **MCP keys**, and create a key. Copy the
`ritodo_...` key and the endpoint from that tab. The key is shown once.

On macOS, store that user API key in the GUI launch environment used by the
Codex app without putting the secret in shell history:

```bash
read -s "RITODO_KEY?RiTodo MCP key: "
echo
launchctl setenv RITODO_API_KEY "$RITODO_KEY"
unset RITODO_KEY
```

`RITODO_API_KEY` holds the RiTodo key or an existing user-scoped Clerk key.

Add the following to the global `~/.codex/config.toml`. Do not place the key
itself in TOML or commit it to the repository.

```toml
[mcp_servers.ritodo]
url = "https://expert-guineapig-443.eu-west-1.convex.site/mcp"
bearer_token_env_var = "RITODO_API_KEY"
enabled = true
default_tools_approval_mode = "writes"
tool_timeout_sec = 30
```

Quit the Codex app completely with `Cmd-Q` after changing its environment or
configuration, reopen it, and create a new task. Run `codex mcp list` to confirm
that `ritodo` is enabled.

### Available MCP tools

- Read: `list_todo_lists`, `list_todos`, `get_todo`
- Lists and sections: `create_todo_list`, `rename_todo_list`,
  `create_todo_section`, `rename_todo_section`
- Todos: `create_todo`, `create_todos`, `update_todo`, `move_todo`,
  `set_todo_completed`, `delete_todo`
- Recipes: `list_recipes_to_fix`, `get_recipe`, `save_failed_recipe`,
  `set_recipe_categories`

`list_todos` returns open todos unless `completed` is true. It pages through one
list at a time (`limit` defaults to 50, max 100); pass `next_cursor` back until
it is null. Omit `list_id` and `section_id` to walk every accessible list.

Pass `query` to `list_todos` to find todos by title. It matches any part of the
title and ignores case, accents and extra spaces, so `cesnjak` finds
`Češnjak`; notes are not searched. A page can then hold matches from several
lists. It can also be empty with a `next_cursor` in very large accounts, so
only a null `next_cursor` means the search is finished. Convex still reads
every todo it checks; the saving is in calls and response size.

`create_todos` creates up to 50 todos in one transaction. Every tool declares
an `outputSchema` for its `structuredContent`.

## Current Routes

- `/`: shared root page example in `src/pages/Root.tsx`
- `/home`: authenticated todo workspace in `src/pages/authenticated/home/Home.tsx`
- `/public`: unauthenticated example page in `src/pages/unauthenticated/public/Public.tsx`

## Adding New Pages

- Keep `/` as the special root file in `src/pages/Root.tsx`.
- Put authenticated routes under `src/pages/authenticated/...`.
- Put unauthenticated routes under `src/pages/unauthenticated/...`.
- Mirror nested route segments with kebab-case folders.
- Name page files in PascalCase.

Examples:

- `/dashboard` → `src/pages/authenticated/dashboard/Dashboard.tsx`
- `/home/home-detail` → `src/pages/authenticated/home/home-detail/HomeDetail.tsx`
- `/public` → `src/pages/unauthenticated/public/Public.tsx`

## Hooks, Types, and Modals

- Route-scoped hooks should live in matching folders like
  `src/hooks/todo/use-todo.ts` when a hook is needed.
- Route-scoped types should live in matching folders like
  `src/types/todo/todo.types.ts`.
- Shared modal components should live under `src/components/modals/...`.
- Register global modal entries in `src/context/modal/ModalProvider.tsx`.

## Import Policy

- Prefer direct imports from the concrete module path, for example
  `@/components/todo/TodoWorkspace` or `@/components/ui/button`.
- Keep root barrel files only for intentionally shared public entry points.
- When adding new files, update a root barrel only if that module is meant to be
  a shared template-level export.

## Provider Pattern

- `src/context/convex/AuthProvider.tsx` configures Convex Auth for the app.

### Commands to check package.json versions

```bash
# Lists latest versions
npx npm-check-updates

# Applies versions to package.json
npx npm-check-updates -u

```
