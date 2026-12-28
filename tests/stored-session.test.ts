import { beforeAll, expect, test } from "bun:test";

import { keepSessionFresh } from "../src/lib/stored-session";

beforeAll(() => {
  Object.assign(globalThis, { window: globalThis });
});

/** Lets the failed try settle, then ends the wait like a returning network. */
async function goOnline() {
  await Bun.sleep(5);
  window.dispatchEvent(new Event("online"));
}

// An error or a second refresh here would freeze the app and lose queued writes.
test("a failed refresh is tried again and shared by every caller", async () => {
  let calls = 0;
  const fetchToken = keepSessionFresh(async () => {
    calls++;
    if (calls === 1) {
      throw new Error("Service temporarily unavailable");
    }
    return "new token";
  }, new AbortController().signal);

  const tokens = Promise.all([
    fetchToken({ forceRefreshToken: true }),
    fetchToken({ forceRefreshToken: true }),
  ]);
  await goOnline();

  expect(await tokens).toEqual(["new token", "new token"]);
  expect(calls).toBe(2);
});

test("an ended session and a sign-out are never retried", async () => {
  let calls = 0;
  const ended = keepSessionFresh(async () => {
    calls++;
    return null;
  }, new AbortController().signal);
  expect(await ended({ forceRefreshToken: true })).toBeNull();
  expect(calls).toBe(1);

  calls = 0;
  const session = new AbortController();
  const failing = keepSessionFresh(async () => {
    calls++;
    throw new Error("offline");
  }, session.signal);
  const token = failing({ forceRefreshToken: true });
  await Bun.sleep(5);
  session.abort();
  expect(await token).toBeNull();
  await goOnline();
  await Bun.sleep(5);
  expect(calls).toBe(1);
});
