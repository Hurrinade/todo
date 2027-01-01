import { api } from "@convex/_generated/api";
import { getRecipeLinkLabel, normalizeRecipeUrl } from "@convex/shared/recipe";
import { createClientId } from "@convex/shared/clientId";
import { ChefHat } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router";

import { Button } from "@/components/ui/button";
import { useOfflineQuery, useT } from "@/hooks";
import { queueChange } from "@/lib/todo-sync";
import type { TodoListSummary } from "@/types";

/**
 * Where the installed app lands when a page is shared to RiTodo (Android).
 * The manifest's share_target sends the link as `url`, or inside `text`.
 * The family picks a recipe list and the recipe saves like a pasted link.
 */
export default function ShareRecipe() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const t = useT();
  const lists = useOfflineQuery(api.queries.todoLists.list, {});
  const sharedUrl = getSharedUrl(searchParams);
  const recipeLists = lists?.filter((list) => list.kind === "recipe");

  const openList = (listId?: TodoListSummary["_id"]) => {
    void navigate("/home", {
      replace: true,
      state: listId ? { selectedListId: listId } : undefined,
    });
  };

  const handleSave = (listId: TodoListSummary["_id"]) => {
    if (sharedUrl) {
      queueChange({
        type: "createRecipe",
        todoId: createClientId<"todos">(),
        listId,
        title: getRecipeLinkLabel(sharedUrl),
        sourceUrl: sharedUrl,
      });
      openList(listId);
    }
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col gap-6 px-5 py-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-bold tracking-tight">{t.share.title}</h1>
        {sharedUrl ? (
          <p className="text-sm break-all text-muted-foreground">
            {getRecipeLinkLabel(sharedUrl)}
          </p>
        ) : null}
      </header>

      {!sharedUrl ? (
        <p className="text-sm text-muted-foreground">{t.share.noLink}</p>
      ) : recipeLists === undefined ? (
        <p className="text-sm text-muted-foreground">{t.share.loading}</p>
      ) : recipeLists.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.share.noRecipeLists}</p>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold tracking-widest text-muted-foreground uppercase">
            {t.share.saveTo}
          </h2>
          <ul className="flex flex-col gap-2">
            {recipeLists.map((list) => (
              <li key={list._id}>
                <button
                  type="button"
                  onClick={() => {
                    handleSave(list._id);
                  }}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl bg-card px-4 text-left font-semibold text-card-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
                >
                  <span aria-hidden="true" className="text-lg leading-none">
                    {list.emoji ?? <ChefHat className="size-5" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{list.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Button
        type="button"
        size="lg"
        variant="ghost"
        className="self-start"
        onClick={() => {
          openList();
        }}
      >
        {t.share.openApp}
      </Button>
    </div>
  );
}

// Android apps put the link in `url`, `text` or both, sometimes after the
// page title ("Šnenokle https://..."), so take the first link found.
function getSharedUrl(searchParams: URLSearchParams) {
  const candidates = [searchParams.get("url"), searchParams.get("text")];

  for (const candidate of candidates) {
    const link = candidate?.match(/https?:\/\/\S+/i)?.[0];

    if (link) {
      try {
        return normalizeRecipeUrl(link);
      } catch {
        // Not a usable link; try the next field.
      }
    }
  }

  return null;
}
