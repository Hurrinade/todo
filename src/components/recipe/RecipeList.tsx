import { api } from "@convex/_generated/api";
import { getRecipeHost, RECIPE_CATEGORIES } from "@convex/shared/recipe";
import { ArrowLeft, ChefHat, ChevronRight, Link2, Search } from "lucide-react";
import { Activity, useState } from "react";
import { useLocation, useMatch, useNavigate } from "react-router";

import { TodoEmptyState } from "@/components/todo/TodoEmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDragScroll, useOfflineQuery, useT } from "@/hooks";
import type { Messages } from "@/i18n";
import { cn } from "@/lib/utils";
import type {
  RecipeListItem,
  RecipeShelfKey,
  TodoListSummary,
  TodoWorkspaceLocationState,
} from "@/types";
import {
  getServingCount,
  getStableId,
  getTodoTitleText,
  normalizeRecipeSearch,
} from "@/utils";

// Search and category shelves show once a list no longer fits on a phone
// screen.
const LONG_LIST_MIN_RECIPES = 7;

type RecipeShelf = {
  key: RecipeShelfKey;
  recipes: RecipeListItem[];
};

type RecipeListProps = {
  listId: TodoListSummary["_id"];
  isActive: boolean;
};

/**
 * A recipe list as a photo gallery. Long lists show a shelf per category, and
 * a shelf's heading opens the whole category. Each card opens the saved copy
 * on the todo detail route, where recipes are also deleted.
 *
 * TodoWorkspace keeps every recipe list mounted and shows the active one.
 * Views opened once stay in the page while hidden, so recipes and photos load
 * once instead of on every visit. The query stays out here because hiding a
 * component with Activity also drops its subscription.
 */
export function RecipeList({ listId, isActive }: RecipeListProps) {
  const recipes = useOfflineQuery(api.queries.recipes.list, { listId });
  const { openShelfKey, showShelf } = useRecipeShelfNavigation(listId);
  const [visitedShelfKeys, setVisitedShelfKeys] = useState<RecipeShelfKey[]>(
    [],
  );
  const t = useT();

  // The open category in the history belongs to the active list.
  if (isActive && openShelfKey && !visitedShelfKeys.includes(openShelfKey)) {
    setVisitedShelfKeys([...visitedShelfKeys, openShelfKey]);
  }

  if (recipes === undefined) {
    return !isActive ? null : (
      <div className="flex min-h-40 items-center justify-center rounded-lg border border-border bg-card/55 text-sm text-muted-foreground">
        {t.recipe.loadingList}
      </div>
    );
  }

  if (recipes.length === 0) {
    return !isActive ? null : (
      <TodoEmptyState
        icon={ChefHat}
        title={t.recipe.empty}
        description={t.recipe.emptyDescription}
      />
    );
  }

  return [undefined, ...visitedShelfKeys].map((shelfKey) => (
    <RecipeGallery
      key={shelfKey ?? "shelves"}
      recipes={recipes}
      openShelfKey={shelfKey}
      isVisible={isActive && shelfKey === openShelfKey}
      onShowShelf={showShelf}
    />
  ));
}

// The shelves, or one category when `openShelfKey` is set. Each time it shows,
// it starts at the top with an empty search.
function RecipeGallery({
  recipes,
  openShelfKey,
  isVisible,
  onShowShelf,
}: {
  recipes: RecipeListItem[];
  openShelfKey: RecipeShelfKey | undefined;
  isVisible: boolean;
  onShowShelf: (key: RecipeShelfKey | undefined) => void;
}) {
  const [search, setSearch] = useState("");
  const t = useT();

  if (!isVisible && search) {
    setSearch("");
  }

  const query = normalizeRecipeSearch(search);
  const isLongList = recipes.length >= LONG_LIST_MIN_RECIPES;
  const shelves = isLongList ? getRecipeShelves(recipes) : [];
  // An open category closes by itself when its last recipe leaves it.
  const openShelf = shelves.find((shelf) => shelf.key === openShelfKey);
  const visibleRecipes = openShelf?.recipes ?? recipes;
  const matches = query
    ? visibleRecipes.filter((item) =>
        normalizeRecipeSearch(
          `${getTodoTitleText(item.title)} ${item.recipe?.sourceUrl ?? ""}`,
        ).includes(query),
      )
    : visibleRecipes;

  return (
    <Activity mode={isVisible ? "visible" : "hidden"}>
      <div
        ref={scrollToStart}
        className="@container flex scroll-mt-2.5 flex-col gap-3"
      >
        {openShelf ? (
          <div className="flex min-w-0 items-center gap-1 px-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-mobile"
              aria-label={t.recipe.back}
              onClick={() => {
                onShowShelf(undefined);
              }}
            >
              <ArrowLeft />
            </Button>
            <h2 className="flex min-w-0 items-baseline gap-2 text-lg font-semibold">
              <span className="truncate">
                {getShelfTitle(openShelf.key, t)}
              </span>
              <span className="font-normal text-muted-foreground tabular-nums">
                {openShelf.recipes.length}
              </span>
            </h2>
          </div>
        ) : null}
        {isLongList || search ? (
          <div className="relative px-1">
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label={t.recipe.search}
              placeholder={t.recipe.search}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              className="h-11 pl-9 pointer-fine:h-9"
            />
          </div>
        ) : null}
        {shelves.length > 0 && !openShelf && !query ? (
          shelves.map((shelf) => (
            <RecipeShelfRow
              key={shelf.key}
              shelf={shelf}
              onOpen={() => {
                onShowShelf(shelf.key);
              }}
            />
          ))
        ) : matches.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted-foreground">
            {t.recipe.noMatch(search.trim())}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 px-1 @xl:grid-cols-3 @4xl:grid-cols-4">
            {matches.map((item) => (
              <li key={getStableId(item)} className="min-w-0">
                <RecipeCard item={item} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Activity>
  );
}

// Activity attaches refs again when it shows its content, so this runs on
// every visit.
function scrollToStart(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "start" });
}

/**
 * Keeps the open category in the browser history. On wide screens the list
 * stays usable next to an open recipe; changing the category there keeps the
 * recipe open.
 */
function useRecipeShelfNavigation(listId: TodoListSummary["_id"]) {
  const navigate = useNavigate();
  const location = useLocation();
  const isDetailOpen = useMatch("/home/todos/:todoId") != null;
  const locationState = location.state as TodoWorkspaceLocationState | null;

  const showShelf = (key: RecipeShelfKey | undefined) => {
    if (!isDetailOpen && key === undefined && locationState?.openedFromList) {
      void navigate(-1);
      return;
    }

    void navigate(isDetailOpen ? location.pathname : "/home", {
      replace: isDetailOpen || key === undefined,
      state: {
        selectedListId: listId,
        openRecipeShelf: key,
        openedFromList: !isDetailOpen && key !== undefined,
      } satisfies TodoWorkspaceLocationState,
    });
  };

  return { openShelfKey: locationState?.openRecipeShelf, showShelf };
}

// One category as a row that scrolls sideways, by touch, trackpad or mouse drag.
function RecipeShelfRow({
  shelf,
  onOpen,
}: {
  shelf: RecipeShelf;
  onOpen: () => void;
}) {
  const t = useT();
  const title = getShelfTitle(shelf.key, t);
  const total = shelf.recipes.length;
  const dragScroll = useDragScroll<HTMLUListElement>();

  return (
    <section className="flex min-w-0 flex-col">
      <h2>
        <Button
          type="button"
          variant="ghost"
          aria-label={t.recipe.openCategory(title, total)}
          onClick={onOpen}
          className="h-11 w-full justify-start gap-2 px-2 text-lg font-semibold pointer-fine:h-9"
        >
          {title}
          <span className="font-normal text-muted-foreground tabular-nums">
            {total}
          </span>
          <ChevronRight className="ml-auto size-5" />
        </Button>
      </h2>
      <ul
        {...dragScroll}
        // Snapping would fight the mouse while it drags.
        className="no-scrollbar flex snap-x scroll-px-1 gap-2.5 overflow-x-auto px-1 pt-1 pb-2 select-none pointer-fine:snap-none"
      >
        {shelf.recipes.map((item) => (
          <li
            key={getStableId(item)}
            className="w-[41%] shrink-0 snap-start @xl:w-[28%] @4xl:w-[21%]"
          >
            <RecipeCard item={item} compact />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Groups recipes by category, biggest first. A recipe with two categories is
 * in both. Recipes nobody categorized yet, like new ones, come first. Empty
 * when nothing is categorized, so those lists stay a plain gallery.
 */
function getRecipeShelves(recipes: RecipeListItem[]): RecipeShelf[] {
  const categorized = RECIPE_CATEGORIES.map((category) => ({
    key: category,
    recipes: recipes.filter((item) =>
      item.recipe?.categories?.includes(category),
    ),
  }))
    .filter((shelf) => shelf.recipes.length > 0)
    .sort((a, b) => b.recipes.length - a.recipes.length);
  const uncategorized = recipes.filter(
    (item) => !item.recipe?.categories?.length,
  );

  return categorized.length > 0 && uncategorized.length > 0
    ? [{ key: "uncategorized", recipes: uncategorized }, ...categorized]
    : categorized;
}

function getShelfTitle(key: RecipeShelfKey, t: Messages) {
  return key === "uncategorized"
    ? t.recipe.uncategorized
    : t.recipe.categories[key];
}

// Compact cards leave out the time and servings.
function RecipeCard({
  item,
  compact = false,
}: {
  item: RecipeListItem;
  compact?: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const isDetailOpen = useMatch("/home/todos/:todoId") != null;
  const title = getTodoTitleText(item.title);
  const t = useT();
  const { recipe } = item;

  return (
    <button
      type="button"
      onClick={() => {
        const locationState =
          location.state as TodoWorkspaceLocationState | null;

        void navigate(`/home/todos/${getStableId(item)}`, {
          state: {
            selectedListId: item.listId,
            openRecipeShelf: locationState?.openRecipeShelf,
            openedFromList: !isDetailOpen,
          } satisfies TodoWorkspaceLocationState,
        });
      }}
      className="group flex size-full min-w-0 flex-col overflow-hidden rounded-2xl bg-card text-left text-card-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
      aria-label={t.recipe.open(title)}
    >
      <div className="flex aspect-4/3 w-full items-center justify-center overflow-hidden bg-muted text-muted-foreground">
        {recipe?.imageUrl ? (
          <img
            src={recipe.imageUrl}
            // The thumbnail is 640 px wide. Only the big cards on wide, dense
            // screens need the full photo.
            srcSet={
              recipe.photoUrl && recipe.photoUrl !== recipe.imageUrl
                ? `${recipe.imageUrl} 640w, ${recipe.photoUrl} 1600w`
                : undefined
            }
            sizes="(min-width: 1800px) 22vw, 200px"
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
        ) : recipe?.status === "importing" ? (
          <span className="text-sm">{t.recipe.savingCopy}</span>
        ) : recipe?.status === "failed" ? (
          <span className="flex flex-col items-center gap-2 px-3 text-center text-sm">
            <Link2 className="size-6" />
            {t.recipe.cardFailed}
          </span>
        ) : (
          <ChefHat className="size-6" />
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1 p-3">
        {/* Both lines keep their height when short or empty, so every card in
            the grid is the same size. */}
        <p
          className={cn(
            "line-clamp-2 min-h-[2lh] text-sm leading-snug font-semibold wrap-break-word",
            recipe?.status === "importing" && "text-muted-foreground",
          )}
        >
          {title}
        </p>
        {compact ? null : (
          <p className="min-h-[1lh] truncate text-xs text-muted-foreground">
            {recipe ? getRecipeCardDetails(recipe, t) : null}
          </p>
        )}
      </div>
    </button>
  );
}

function getRecipeCardDetails(
  recipe: NonNullable<RecipeListItem["recipe"]>,
  t: Messages,
) {
  if (recipe.status === "importing") {
    return t.recipe.justAdded;
  }

  // Yields with a number read in the app's words ("4 osobe" -> "4 servings");
  // ones without, like "1 loaf", keep the site's text.
  const servingCount = getServingCount(recipe.servings);
  const facts = [
    recipe.totalMinutes && t.recipe.minutes(recipe.totalMinutes),
    servingCount ? t.recipe.servings(servingCount) : recipe.servings,
  ].filter(Boolean);

  if (facts.length > 0) {
    return facts.join(" · ");
  }

  return recipe.sourceUrl
    ? getRecipeHost(recipe.sourceUrl)
    : t.recipe.typedByHand;
}
