import { api } from "@convex/_generated/api";
import { getRecipeHost, getRecipeLinkLabel } from "@convex/shared/recipe";
import { createClientId } from "@convex/shared/clientId";
import { useConvex, useMutation } from "convex/react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Minus,
  Pencil,
  Plus,
  Save,
  ShoppingCart,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";

import {
  RECIPE_EDITOR_FORM_ID,
  RecipeEditor,
} from "@/components/recipe/RecipeEditor";
import { RECIPE_SECTION_HEADING } from "@/components/recipe/recipe-styles";
import { TodoDetailTitle } from "@/components/todo/TodoDetailTitle";
import { TodoNoteEditor } from "@/components/todo/TodoNoteEditor";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useModal, useOfflineQuery, useT, useWakeLock } from "@/hooks";
import { translateAppError } from "@/i18n";
import {
  discardChange,
  findEdit,
  isConflict,
  overwriteRecipe,
  queueChange,
  retryChange,
} from "@/lib/todo-sync";
import { cn } from "@/lib/utils";
import {
  useNetworkStore,
  useOfflineStore,
  useShoppingListStore,
} from "@/stores";
import type { RecipeDetailViewProps, TodoRecipe } from "@/types";
import {
  createTodoTitleContent,
  getStableId,
  hasId,
  getServingCount,
  getTodoTitleText,
  MAX_TODO_TITLE_LENGTH,
  scaleIngredientQuantity,
  splitIngredientQuantity,
} from "@/utils";

/**
 * The todo detail view for recipe lists. With a photo, the title sits on it
 * and the recipe rises over it on a light sheet; without one, the sheet
 * starts under the header. TodoDetail picks this view when a todo has a recipe
 * and keys it by todo, so edit and cooking state start fresh per recipe.
 * Recipes typed by hand open in the editor until they have content.
 */
export function RecipeDetailView({
  detail,
  recipe,
  onClose,
  onRenameTodo,
  noteDrafts,
  presentation,
}: RecipeDetailViewProps) {
  const { todo } = detail;
  const t = useT();
  const hasPhoto = Boolean(recipe.imageUrl);
  // The photo of this recipe's card, if its list is loaded. It fills the space
  // while the full photo downloads.
  const cardPhotoUrl = useConvex()
    .watchQuery(api.queries.recipes.list, { listId: todo.listId })
    .localQueryResult()
    ?.find((item) => item._id === todo._id)?.recipe?.imageUrl;
  const isEmpty = recipe.ingredients.length === 0 && recipe.steps.length === 0;
  const [isEditing, setIsEditing] = useState(
    recipe.status === "ready" && isEmpty,
  );
  const canEdit = recipe.status !== "importing" && !isEditing;
  // Until the copy loads, show the whole link so it's clear which page it is,
  // unless the title already is that link.
  const showFullLink =
    recipe.sourceUrl !== undefined &&
    recipe.status !== "ready" &&
    getTodoTitleText(todo.title) !== getRecipeLinkLabel(recipe.sourceUrl);
  const handleEdit = canEdit
    ? () => {
        setIsEditing(true);
      }
    : undefined;
  const handleCancelEdit = isEditing
    ? () => {
        setIsEditing(false);
      }
    : undefined;
  const title = (
    <TodoDetailTitle
      key={`${getStableId(todo)}-${JSON.stringify(todo.title)}`}
      todo={todo}
      onRenameTodo={onRenameTodo}
      className={cn(
        "[&_.ProseMirror]:text-[1.75rem] [&_.ProseMirror]:font-bold [&_.ProseMirror]:tracking-tight @2xl:[&_.ProseMirror]:text-4xl",
        hasPhoto &&
          "text-white data-[editing=true]:focus-within:bg-black/40 dark:data-[editing=true]:focus-within:bg-black/40 [&_a]:text-white",
      )}
    />
  );

  return (
    <main className="@container h-full w-full overflow-y-auto bg-card text-card-foreground">
      {hasPhoto ? (
        <div className="relative">
          <img
            src={recipe.imageUrl ?? undefined}
            alt=""
            style={{
              backgroundImage: cardPhotoUrl
                ? `url("${cardPhotoUrl}")`
                : undefined,
            }}
            className="aspect-4/3 max-h-[28rem] min-h-72 w-full bg-cover bg-center object-cover @2xl:aspect-video"
          />
          <div className="pointer-events-none absolute inset-0 bg-linear-to-b from-black/40 via-transparent via-35% to-black/80" />
          <RecipeHeader
            detail={detail}
            onImage
            onClose={onClose}
            onEdit={handleEdit}
            onCancelEdit={handleCancelEdit}
            presentation={presentation}
          />
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 px-5 pb-12 @2xl:px-8">
            {recipe.sourceUrl ? (
              <SourceLink
                sourceUrl={recipe.sourceUrl}
                className="text-white/85"
                showFullLink={showFullLink}
              />
            ) : null}
            {title}
          </div>
        </div>
      ) : (
        <RecipeHeader
          detail={detail}
          onImage={false}
          onClose={onClose}
          onEdit={handleEdit}
          onCancelEdit={handleCancelEdit}
          presentation={presentation}
        />
      )}

      <div
        className={cn(
          "relative flex min-w-0 flex-col gap-8 bg-card px-5 pt-6 pb-[calc(2rem+env(safe-area-inset-bottom))] @2xl:px-8",
          // In dark mode a hairline keeps the sheet's edge off a dark photo.
          hasPhoto &&
            "-mt-7 rounded-t-[1.75rem] dark:shadow-[inset_0_1px_0_var(--border)]",
        )}
      >
        {hasPhoto ? null : (
          <div className="flex min-w-0 flex-col gap-1">
            {recipe.sourceUrl ? (
              <SourceLink
                sourceUrl={recipe.sourceUrl}
                className="text-primary"
                showFullLink={showFullLink}
              />
            ) : null}
            {title}
          </div>
        )}

        {isEditing ? (
          <RecipeEditor
            todoId={getStableId(todo)}
            recipe={recipe}
            onDone={() => {
              setIsEditing(false);
            }}
          />
        ) : (
          <>
            <RecipeSyncError todoId={getStableId(todo)} />
            <RecipeStatus
              todoId={todo._id}
              recipe={recipe}
              onEdit={handleEdit}
            />
            {recipe.status === "ready" && isEmpty ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
                <p>{t.recipe.noContent}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleEdit}
                >
                  {t.recipe.writeIn}
                </Button>
              </div>
            ) : null}
            <RecipeOverview recipe={recipe} />
            <RecipeIngredients
              // Edited servings or lines reset the stepper.
              key={JSON.stringify([recipe.servings, recipe.ingredients])}
              recipe={recipe}
            />
            <RecipeMethod recipe={recipe} />
          </>
        )}

        <section className="flex min-w-0 flex-col gap-2.5">
          <label htmlFor="todo-description" className={RECIPE_SECTION_HEADING}>
            {t.recipe.notes}
          </label>
          <TodoNoteEditor
            key={getStableId(todo)}
            todo={todo}
            noteDrafts={noteDrafts}
          />
        </section>

        {recipe.importedAt && recipe.sourceUrl ? (
          <p className="text-xs text-muted-foreground">
            {t.recipe.savedFrom(
              recipe.importedAt,
              getRecipeHost(recipe.sourceUrl),
            )}
          </p>
        ) : null}
      </div>
    </main>
  );
}

type RecipeHeaderProps = Pick<
  RecipeDetailViewProps,
  "detail" | "onClose" | "presentation"
> & {
  onImage: boolean;
  onEdit: (() => void) | undefined;
  /** Set while editing: the header then only offers save and cancel. */
  onCancelEdit: (() => void) | undefined;
};

// Back (page) or list name and close (panel), plus edit and delete. While
// editing, Save submits the editor and X cancels; both keep the recipe open. On a photo
// the buttons get a dark backdrop so they stay readable.
function RecipeHeader({
  detail,
  onImage,
  onClose,
  onEdit,
  onCancelEdit,
  presentation,
}: RecipeHeaderProps) {
  const { openModal } = useModal();
  const t = useT();
  const { todo, list } = detail;
  const isPanel = presentation === "panel";
  const iconButtonClassName = cn(
    "shrink-0 rounded-full",
    onImage
      ? "bg-black/40 text-white hover:bg-black/55 hover:text-white dark:hover:bg-black/55"
      : "text-muted-foreground hover:text-foreground",
  );

  const handleDelete = () => {
    openModal("confirm", {
      title: t.recipe.delete,
      message: t.recipe.deleteMessage,
      confirmText: t.recipe.delete,
      cancelText: t.recipe.keep,
      variant: "danger",
      allowOffline: true,
      onConfirm: () => {
        onClose();
        queueChange({ type: "remove", todoId: getStableId(todo) });
      },
    });
  };

  const headerClassName = cn(
    "flex min-w-0 items-center justify-between gap-2 px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3 @2xl:px-5",
    onImage && "absolute inset-x-0 top-0",
  );

  if (onCancelEdit) {
    return (
      <header className={cn(headerClassName, "justify-end")}>
        <Button
          type="submit"
          form={RECIPE_EDITOR_FORM_ID}
          variant="ghost"
          size="icon-mobile-sm"
          aria-label={t.recipe.save}
          className={iconButtonClassName}
        >
          <Save className="size-4.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-mobile-sm"
          onClick={onCancelEdit}
          aria-label={t.recipe.cancelEdit}
          className={iconButtonClassName}
        >
          <X className="size-5" />
        </Button>
      </header>
    );
  }

  return (
    <header className={headerClassName}>
      {isPanel ? (
        <div
          className={cn(
            "flex min-w-0 items-center gap-2 px-2 text-sm font-semibold",
            onImage && "text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.4)]",
          )}
        >
          {list.emoji ? (
            <span
              aria-hidden="true"
              className="shrink-0 text-base leading-none"
            >
              {list.emoji}
            </span>
          ) : null}
          <span className="block truncate">{list.title}</span>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon-mobile-sm"
          onClick={onClose}
          aria-label={t.recipe.back}
          className={iconButtonClassName}
        >
          <ArrowLeft className="size-5" />
        </Button>
      )}

      <div className="flex shrink-0 items-center gap-2">
        {onEdit ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile-sm"
            onClick={onEdit}
            aria-label={t.recipe.edit}
            className={iconButtonClassName}
          >
            <Pencil className="size-4.5" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-mobile-sm"
          onClick={handleDelete}
          aria-label={t.recipe.delete}
          className={iconButtonClassName}
        >
          <Trash2 className="size-4.5" />
        </Button>
        {isPanel ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-mobile-sm"
            onClick={onClose}
            aria-label={t.recipe.close}
            className={iconButtonClassName}
          >
            <X className="size-5" />
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function SourceLink({
  sourceUrl,
  className,
  showFullLink,
}: {
  sourceUrl: string;
  className: string;
  showFullLink: boolean;
}) {
  return (
    <a
      href={sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        "inline-flex w-fit max-w-full items-center gap-1 rounded-sm text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/40",
        className,
      )}
    >
      <span className={showFullLink ? "break-all" : "truncate"}>
        {showFullLink
          ? getRecipeLinkLabel(sourceUrl)
          : getRecipeHost(sourceUrl)}
      </span>
      <ArrowUpRight className="size-3.5 shrink-0" />
    </a>
  );
}

// A saved edit the server refused, mostly because someone else changed the
// recipe in the meantime. The page shows this device's version until then.
function RecipeSyncError({ todoId }: { todoId: string }) {
  const edit = useOfflineStore((state) =>
    findEdit(state.changes, "recipe", todoId),
  );
  const t = useT();

  if (!edit?.error) {
    return null;
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm"
    >
      <p className="text-destructive">
        {edit.error === "unexpected"
          ? t.common.somethingWentWrongRetry
          : t.errors[edit.error]}
      </p>
      <Button
        type="button"
        size="mobile"
        variant="outline"
        onClick={() => {
          if (isConflict(edit)) {
            overwriteRecipe(edit);
          } else {
            retryChange(edit);
          }
        }}
      >
        {isConflict(edit) ? t.recipe.saveMine : t.common.retry}
      </Button>
      <Button
        type="button"
        size="mobile"
        variant="ghost"
        onClick={() => {
          discardChange(edit);
        }}
      >
        {t.recipe.useSaved}
      </Button>
    </div>
  );
}

// Saving and failure states. A failed copy keeps the link and offers a
// retry, or typing the recipe in by hand.
function RecipeStatus({
  todoId,
  recipe,
  onEdit,
}: {
  todoId: RecipeDetailViewProps["detail"]["todo"]["_id"];
  recipe: TodoRecipe;
  onEdit: (() => void) | undefined;
}) {
  const isOnline = useNetworkStore((state) => state.isOnline);
  const retryImport = useMutation(api.mutations.recipes.retryImport);
  const [retryError, setRetryError] = useState<string | null>(null);
  const t = useT();

  if (recipe.status === "importing") {
    return (
      <p className="text-sm text-muted-foreground">
        {isOnline ? t.recipe.savingPage : t.sync.recipeWaiting}
      </p>
    );
  }

  if (recipe.status !== "failed") {
    return null;
  }

  const handleRetry = async () => {
    if (!isOnline) {
      setRetryError(t.common.offlineAction);
      return;
    }

    setRetryError(null);

    try {
      await retryImport({ todoId });
    } catch (error) {
      setRetryError(translateAppError(error, t) ?? t.common.somethingWentWrong);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <p className="text-destructive">
        {retryError ??
          t.recipe.importErrors[recipe.importError ?? "unexpected"]}
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={!isOnline}
        onClick={handleRetry}
      >
        {t.recipe.tryAgain}
      </Button>
      {onEdit ? (
        <Button type="button" size="sm" variant="ghost" onClick={onEdit}>
          {t.recipe.typeIn}
        </Button>
      ) : null}
    </div>
  );
}

// Time, servings and size at a glance, with the keep-screen-on switch for
// cooking from the phone.
function RecipeOverview({ recipe }: { recipe: TodoRecipe }) {
  const servingCount = getServingCount(recipe.servings);
  const t = useT();
  const stats = [
    recipe.totalMinutes
      ? {
          label: t.recipe.totalTime,
          value: t.recipe.minutes(recipe.totalMinutes),
        }
      : null,
    // A yield with a number shows just the number, so the label stays in
    // the app's language; one without, like "1 loaf", keeps the site's text.
    servingCount
      ? { label: t.recipe.servingsLabel, value: String(servingCount) }
      : recipe.servings
        ? { label: t.recipe.yield, value: recipe.servings }
        : null,
    recipe.ingredients.length > 0
      ? {
          label: t.recipe.ingredients,
          value: String(recipe.ingredients.length),
        }
      : null,
  ].filter((stat) => stat != null);
  const hasContent = recipe.ingredients.length > 0 || recipe.steps.length > 0;

  if (stats.length === 0 && !hasContent) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 border-b border-border pb-6">
      {stats.length > 0 ? (
        <dl className="flex flex-wrap gap-x-8 gap-y-4">
          {stats.map((stat) => (
            <div key={stat.label} className="flex flex-col-reverse gap-0.5">
              <dt className="text-xs text-muted-foreground">{stat.label}</dt>
              <dd className="text-xl font-semibold tracking-tight tabular-nums">
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {hasContent ? <KeepScreenOnButton /> : null}
    </div>
  );
}

function KeepScreenOnButton() {
  const { isSupported, isOn, setIsOn } = useWakeLock();
  const t = useT();

  if (!isSupported) {
    return null;
  }

  return (
    <Button
      type="button"
      size="lg"
      variant={isOn ? "default" : "secondary"}
      aria-pressed={isOn}
      onClick={() => {
        setIsOn(!isOn);
      }}
    >
      <Sun />
      {isOn ? t.recipe.screenOn : t.recipe.keepScreenOn}
    </Button>
  );
}

// The stepper scales every leading amount to the chosen number of servings.
// The cart adds a line, at that scale, to the shopping list picked under the
// heading (remembered per device). Lines still open on any list the viewer
// can see show a check that removes the item again. The checks follow the
// list live, so checking an item off in the shop frees its line here.
function RecipeIngredients({ recipe }: { recipe: TodoRecipe }) {
  const baseCount = getServingCount(recipe.servings);
  const [count, setCount] = useState(baseCount ?? 1);
  const t = useT();
  const savedListId = useShoppingListStore((state) => state.listId);
  const setSavedListId = useShoppingListStore((state) => state.setListId);
  const hasLines = recipe.ingredients.length > 0;
  const lists = useOfflineQuery(
    api.queries.todoLists.list,
    hasLines ? {} : "skip",
  );
  const links = useOfflineQuery(
    api.queries.recipes.shoppingLinks,
    hasLines ? { recipeId: recipe._id } : "skip",
  );
  const factor = count / (baseCount ?? 1);
  const lines = recipe.ingredients.map(splitIngredientQuantity);
  const shoppingLists = lists?.filter((list) => list.kind !== "recipe") ?? [];
  const targetList =
    shoppingLists.find((list) => savedListId && hasId(list, savedListId)) ??
    shoppingLists[0];

  if (!hasLines) {
    return null;
  }

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className={RECIPE_SECTION_HEADING}>{t.recipe.ingredients}</h2>
        {lines.some((line) => line.quantity) ? (
          <div className="-mr-2 flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-mobile-sm"
              disabled={count <= 1}
              onClick={() => {
                setCount(count - 1);
              }}
              aria-label={t.recipe.fewerServings}
              className="rounded-full"
            >
              <Minus />
            </Button>
            <span
              aria-live="polite"
              className={cn(
                "min-w-20 text-center text-sm font-medium tabular-nums",
                factor !== 1 && "text-primary",
              )}
            >
              {baseCount ? t.recipe.servings(count) : t.recipe.batches(count)}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-mobile-sm"
              disabled={count >= 99}
              onClick={() => {
                setCount(count + 1);
              }}
              aria-label={t.recipe.moreServings}
              className="rounded-full"
            >
              <Plus />
            </Button>
          </div>
        ) : null}
      </div>
      {targetList ? (
        <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
          <span className="shrink-0">{t.recipe.shoppingList}</span>
          <Select
            value={targetList._id}
            onValueChange={(value) => {
              const list = shoppingLists.find(({ _id }) => _id === value);

              if (list) {
                setSavedListId(list._id);
              }
            }}
          >
            <SelectTrigger className="min-w-0 text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {shoppingLists.map((list) => (
                <SelectItem key={list._id} value={list._id}>
                  {list.emoji ? `${list.emoji} ${list.title}` : list.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <ul className="grid min-w-0 gap-x-8 @xl:grid-cols-2">
        {lines.map(({ quantity, name }, index) => {
          const ingredient = recipe.ingredients[index] ?? name;
          const scaledQuantity = quantity
            ? scaleIngredientQuantity(quantity, factor)
            : null;
          // Prefer the link into the picked list when a line is on several.
          const link =
            links?.find(
              (candidate) =>
                candidate.ingredient === ingredient &&
                candidate.list._id === targetList?._id,
            ) ??
            links?.find((candidate) => candidate.ingredient === ingredient);

          return (
            <li
              key={`${index}-${ingredient}`}
              className="flex min-h-12 items-center gap-3 border-b border-border/60 py-1"
            >
              <span className="min-w-0 flex-1 py-1.5 leading-snug wrap-break-word">
                {scaledQuantity ? (
                  <span
                    className={cn(
                      "font-semibold tabular-nums",
                      factor !== 1 && "text-primary",
                    )}
                  >
                    {scaledQuantity}{" "}
                  </span>
                ) : null}
                {name}
                {link ? (
                  <span className="block text-xs text-success">
                    {t.recipe.inList(link.list.title)}
                  </span>
                ) : null}
              </span>
              {link ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-mobile-sm"
                  onClick={() => {
                    queueChange({ type: "remove", todoId: link.todoId });
                  }}
                  aria-label={t.recipe.removeFromList(link.list.title)}
                  className="shrink-0 rounded-full bg-success-soft text-success hover:bg-success-soft hover:text-success"
                >
                  <Check />
                </Button>
              ) : targetList ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-mobile-sm"
                  onClick={() => {
                    queueChange({
                      type: "create",
                      todoId: createClientId<"todos">(),
                      listId: targetList._id,
                      // Recipe lines can be longer than a todo title.
                      title: createTodoTitleContent(
                        (scaledQuantity
                          ? `${scaledQuantity} ${name}`
                          : name
                        ).slice(0, MAX_TODO_TITLE_LENGTH),
                      ),
                      fromRecipe: { recipeId: recipe._id, ingredient },
                    });
                  }}
                  aria-label={t.recipe.addToList(targetList.title)}
                  className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                >
                  <ShoppingCart />
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Tapping a step marks it as the current one and dims the steps before it,
// so the cook keeps their place after looking away.
function RecipeMethod({ recipe }: { recipe: TodoRecipe }) {
  const [currentStep, setCurrentStep] = useState<number | null>(null);
  const t = useT();

  if (recipe.steps.length === 0) {
    return null;
  }

  return (
    <section className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className={RECIPE_SECTION_HEADING}>{t.recipe.method}</h2>
        {currentStep == null ? (
          <span className="text-xs text-muted-foreground">
            {t.recipe.markStepHint}
          </span>
        ) : null}
      </div>
      <ol className="flex flex-col">
        {recipe.steps.map((step, index) => {
          const isCurrent = currentStep === index;
          const isDone = currentStep != null && index < currentStep;

          return (
            <li key={`${index}-${step}`}>
              <button
                type="button"
                aria-current={isCurrent ? "step" : undefined}
                onClick={() => {
                  setCurrentStep(isCurrent ? null : index);
                }}
                className={cn(
                  "-mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[2.75rem_minmax(0,1fr)] rounded-xl px-3 py-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                  isCurrent && "bg-primary/10",
                  isDone && "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "text-2xl leading-tight font-semibold tracking-tight tabular-nums",
                    isDone ? "text-muted-foreground" : "text-primary",
                  )}
                >
                  {index + 1}
                </span>
                <span className="leading-relaxed wrap-break-word">{step}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
