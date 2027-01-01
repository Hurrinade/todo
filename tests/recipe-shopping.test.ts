import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { dirname, join } from "node:path";

import { api, components, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { profileOwnerId } from "../convex/shared/auth";
import { registerPackageComponents } from "./auth-fixtures";
import { modulesIn } from "./convex-modules";

const RICE = "300 g rice";

// Two signed-in family members sharing a recipe list. Only the cook is on
// the shopping list.
async function setup() {
  const t = convexTest(schema, modulesIn("convex"));
  const authPackage = Bun.resolveSync(
    "@convex-dev/auth/package.json",
    import.meta.dir,
  );
  await registerPackageComponents(
    t,
    join(dirname(authPackage), "src/component"),
    "auth",
  );

  const signIn = async (email: string) => {
    const { userId, accessToken, refreshToken } = await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("users", {
        email,
        updatedAt: Date.now(),
      });
      const profile = await ctx.db.get("users", profileId);
      if (!profile) throw new Error("Fixture profile missing.");
      const identity = await ctx.db.insert("authIdentities", { profileId });
      // Mint a real core session without running an email or OAuth flow.
      const tokens = await ctx.runMutation(
        components.auth.public._internal_dangerous_signIn,
        {
          userId: identity,
          claims: { method: "fixture", profile: {} },
          componentPath: "authEmail",
          accessTokenTtlSeconds: 60,
          refreshInactivityTimeoutSeconds: 86400,
          sessionMaxLifetimeSeconds: 86400,
        },
      );
      return {
        userId: profileOwnerId(profile),
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
    });
    const { sub, iss } = JSON.parse(
      Buffer.from(accessToken.split(".")[1], "base64url").toString(),
    );
    return {
      userId,
      refreshToken,
      client: t.withIdentity({ subject: sub, issuer: iss }),
    };
  };

  const cook = await signIn("cook@example.test");
  const guest = await signIn("guest@example.test");
  const ids = await t.run(async (ctx) => {
    const newList = (title: string, kind: "recipe" | "regular") =>
      ctx.db.insert("todoLists", {
        title,
        kind,
        userId: cook.userId,
        openTodoCount: 0,
        completedTodoCount: 0,
        memberCount: 1,
        updatedAt: 0,
      });
    const recipeListId = await newList("Recipes", "recipe");
    const shoppingListId = await newList("Shopping", "regular");

    for (const userId of [cook.userId, guest.userId]) {
      await ctx.db.insert("todoListUsers", { listId: recipeListId, userId });
    }
    await ctx.db.insert("todoListUsers", {
      listId: shoppingListId,
      userId: cook.userId,
    });

    const todoId = await ctx.db.insert("todos", {
      listId: recipeListId,
      title: { type: "doc", content: [] },
      isCompleted: false,
      order: 0,
      updatedAt: 0,
    });
    const recipeId = await ctx.db.insert("recipes", {
      listId: recipeListId,
      todoId,
      status: "ready",
      ingredients: [RICE, "1 onion"],
      steps: [],
      updatedAt: 0,
    });

    return { shoppingListId, recipeListId, recipeId, todoId };
  });

  return { t, cook, guest, ...ids };
}

test("an added line shows until it is checked off, once per list", async () => {
  const { cook, shoppingListId, recipeId } = await setup();
  const add = () =>
    cook.client.mutation(api.mutations.todos.createFromRecipe, {
      recipeId,
      ingredient: RICE,
      listId: shoppingListId,
      title: "600 g rice",
    });

  const todoId = await add();
  expect(await add()).toBe(todoId);
  expect(
    await cook.client.query(api.queries.recipes.shoppingLinks, { recipeId }),
  ).toMatchObject([
    { todoId, ingredient: RICE, list: { _id: shoppingListId } },
  ]);

  await cook.client.mutation(internal.mutations.todos.setCompletedForUser, {
    userId: cook.userId,
    todoId,
    completed: true,
  });
  expect(
    await cook.client.query(api.queries.recipes.shoppingLinks, { recipeId }),
  ).toEqual([]);
});

test("links into lists a viewer cannot open stay hidden and closed to them", async () => {
  const { cook, guest, shoppingListId, recipeId } = await setup();

  const todoId = await cook.client.mutation(
    api.mutations.todos.createFromRecipe,
    {
      recipeId,
      ingredient: RICE,
      listId: shoppingListId,
      title: RICE,
    },
  );

  expect(
    await guest.client.query(api.queries.recipes.shoppingLinks, { recipeId }),
  ).toEqual([]);
  // Opening a copied todo URL shows it as unavailable, never its contents.
  expect(
    await cook.client.query(api.queries.todos.get, { todoId }),
  ).not.toBeNull();
  expect(
    await guest.client.query(api.queries.todos.get, { todoId }),
  ).toBeNull();
  await expect(
    guest.client.mutation(api.mutations.todos.createFromRecipe, {
      recipeId,
      ingredient: RICE,
      listId: shoppingListId,
      title: RICE,
    }),
  ).rejects.toThrow("Todo list was not found.");
});

test("live recipe reads clear after session revocation and writes still require sign-in", async () => {
  const { t, cook, guest, recipeListId, shoppingListId, recipeId, todoId } =
    await setup();
  expect(
    await cook.client.query(api.queries.recipes.list, { listId: recipeListId }),
  ).toMatchObject([{ _id: todoId }]);
  await expect(
    guest.client.query(api.queries.recipes.list, { listId: shoppingListId }),
  ).rejects.toThrow("Todo list was not found.");

  // A subscription can rerun with its original JWT after the session is deleted.
  await t.mutation(api.nativeAuth.signOut, { refreshToken: cook.refreshToken });
  expect(await cook.client.query(api.queries.todoLists.list, {})).toEqual([]);
  expect(
    await cook.client.query(api.queries.recipes.list, { listId: recipeListId }),
  ).toEqual([]);
  expect(
    await cook.client.query(api.queries.recipes.shoppingLinks, { recipeId }),
  ).toEqual([]);
  expect(await cook.client.query(api.queries.todos.get, { todoId })).toBeNull();
  await expect(
    cook.client.mutation(api.mutations.todos.createFromRecipe, {
      recipeId,
      ingredient: RICE,
      listId: shoppingListId,
      title: RICE,
    }),
  ).rejects.toThrow("You must be signed in.");
});

test("editing a recipe keeps its categories unless they are changed", async () => {
  const { t, cook, recipeId, todoId } = await setup();
  await t.mutation(internal.mutations.recipes.setCategoriesForUser, {
    userId: cook.userId,
    recipes: [{ todoId, categories: ["poultry"] }],
  });
  const edit = { todoId, ingredients: [RICE], steps: ["Boil."] };
  const getCategories = () =>
    t.run(async (ctx) => (await ctx.db.get(recipeId))?.categories);

  await cook.client.mutation(api.mutations.recipes.updateContent, edit);
  expect(await getCategories()).toEqual(["poultry"]);

  await cook.client.mutation(api.mutations.recipes.updateContent, {
    ...edit,
    categories: ["vegetarian"],
  });
  expect(await getCategories()).toEqual(["vegetarian"]);
});

// Changes made offline arrive late, when others may have changed things too.
test("a late clear spares todos someone else checked after it was asked for", async () => {
  const { t, cook, shoppingListId } = await setup();
  const hour = 60 * 60 * 1000;
  const requestedAt = Date.now() - 3 * hour;
  const addCompleted = (completedAt: number, clientId?: string) =>
    t.run((ctx) =>
      ctx.db.insert("todos", {
        listId: shoppingListId,
        title: { type: "doc", content: [] },
        isCompleted: true,
        completedAt,
        clientId,
        order: 0,
        updatedAt: 0,
      }),
    );
  const clientId = `new-${crypto.randomUUID()}`;
  await addCompleted(requestedAt - hour);
  // Checked offline before the clear, but it only reached the server now.
  await addCompleted(Date.now(), clientId);
  const checkedByGuest = await addCompleted(requestedAt + hour);

  await cook.client.mutation(api.mutations.todos.clearCompleted, {
    listId: shoppingListId,
    requestedAt,
    todoIds: [clientId],
  });

  const left = await t.run((ctx) =>
    ctx.db
      .query("todos")
      .withIndex("by_list_id_completed_and_order", (q) =>
        q.eq("listId", shoppingListId),
      )
      .collect(),
  );
  expect(left.map(({ _id }) => _id)).toEqual([checkedByGuest]);
});

test("a late recipe edit never overwrites someone else's", async () => {
  const { t, cook, guest, recipeId, todoId } = await setup();
  const base = { ingredients: [RICE, "1 onion"], steps: [] };
  const mine = { ingredients: [RICE], steps: ["Mine."] };
  const save = (client: typeof cook.client, steps: string[]) =>
    client.mutation(api.mutations.recipes.updateContent, {
      ...mine,
      todoId,
      steps,
      expected: base,
    });
  const getSteps = () =>
    t.run(async (ctx) => (await ctx.db.get(recipeId))?.steps);

  await save(guest.client, ["Theirs."]);
  await expect(save(cook.client, ["Mine."])).rejects.toThrow(
    "This recipe has changed.",
  );
  expect(await getSteps()).toEqual(["Theirs."]);

  // Sending the same edit again after a lost answer is fine.
  await save(guest.client, ["Theirs."]);
  expect(await getSteps()).toEqual(["Theirs."]);
});

test("a recipe made offline syncs once, and its shopping items survive changes", async () => {
  const { t, cook, guest, recipeListId, shoppingListId } = await setup();
  const clientId = `new-${crypto.randomUUID()}`;
  const create = (client: typeof cook.client) =>
    client.mutation(api.mutations.recipes.create, {
      listId: recipeListId,
      text: "Risotto",
      clientId,
    });
  const { todoId } = await create(cook.client);
  expect((await create(cook.client)).todoId).toBe(todoId);

  await cook.client.mutation(api.mutations.recipes.updateContent, {
    todoId: clientId,
    ingredients: [RICE],
    steps: [],
    expected: { ingredients: [], steps: [] },
  });
  const addLine = (ingredient: string, id: string) =>
    cook.client.mutation(api.mutations.todos.createFromRecipe, {
      recipeId: clientId,
      ingredient,
      listId: shoppingListId,
      title: ingredient,
      clientId: id,
    });
  const linkedId = `new-${crypto.randomUUID()}`;
  const linked = await addLine(RICE, linkedId);
  expect(await addLine(RICE, linkedId)).toBe(linked);
  expect(
    await cook.client.query(api.queries.recipes.shoppingLinks, {
      recipeId: clientId,
    }),
  ).toMatchObject([{ todoId: linked, ingredient: RICE }]);

  // The line is no longer in the recipe, but it is still needed.
  const unlinked = await addLine("saffron", `new-${crypto.randomUUID()}`);
  expect(
    await t.run(async (ctx) => (await ctx.db.get(unlinked))?.fromRecipe),
  ).toBeNull();

  // A client ID gives nobody access to a list they are not on.
  await expect(
    guest.client.mutation(api.mutations.todos.createFromRecipe, {
      recipeId: clientId,
      ingredient: RICE,
      listId: recipeListId,
      title: RICE,
      clientId: linkedId,
    }),
  ).rejects.toThrow("Todo list was not found.");
});
