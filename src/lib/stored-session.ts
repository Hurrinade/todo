import type { ConvexReactClient } from "convex/react";

type TokenFetcher = Parameters<ConvexReactClient["setAuth"]>[0];

// Convex also refreshes 10 s early. This allows for a device clock 10 s slow.
const EXPIRY_MARGIN_MS = 10_000;
const MAX_RETRY_DELAY_MS = 16_000;

/** Reads the expiry without checking the signature. The server does that. */
function expiresSoon(token: string) {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(payload)) as { exp: number };
    return exp * 1000 - Date.now() < EXPIRY_MARGIN_MS;
  } catch {
    return false;
  }
}

/** Backs off with jitter, but retries at once when the network returns. */
function waitToRetry(retry: number) {
  const longest = Math.min(1000 * 2 ** retry, MAX_RETRY_DELAY_MS);
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, longest * (0.5 + Math.random() / 2));
    window.addEventListener("online", done);
  });
}

/**
 * Wraps Convex Auth's token fetcher for `setAuth`:
 * - a stored token that is about to expire is refreshed before connecting,
 *   not after the server rejects it.
 * - a refresh that gets no answer is tried again. Convex stops its socket while
 *   it waits for a token, so an error here would freeze the app until a reload.
 *
 * An ended session is an answer: it resolves to `null` and is never retried.
 * Aborting `signal` (sign-out) also resolves to `null`, which restarts the socket.
 */
export function keepSessionFresh(
  fetchToken: TokenFetcher,
  signal: AbortSignal,
): TokenFetcher {
  const aborted = new Promise<null>((resolve) => {
    signal.addEventListener(
      "abort",
      () => {
        resolve(null);
      },
      { once: true },
    );
  });
  let refreshing: ReturnType<TokenFetcher> | undefined;

  async function refresh() {
    for (let retry = 0; !signal.aborted; retry++) {
      try {
        return await fetchToken({ forceRefreshToken: true });
      } catch (error) {
        console.warn("Session refresh failed, trying again.", error);
        await waitToRetry(retry);
      }
    }
    return null;
  }

  return async ({ forceRefreshToken }) => {
    if (!forceRefreshToken) {
      const token = await fetchToken({ forceRefreshToken });
      if (!token || !expiresSoon(token)) {
        return token;
      }
    }
    // Convex can ask again while a refresh is still being retried.
    refreshing ??= Promise.race([refresh(), aborted]).finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  };
}
