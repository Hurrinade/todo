import type { ConvexReactClient } from "convex/react";
import { useConvex } from "convex/react";
import { lazy, useState } from "react";
import type { ComponentType } from "react";
import { useNavigate } from "react-router";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks";

const RELOADED_BUILDS_KEY = "ritodo:reloaded-builds";
const WORKER_TIMEOUT_MS = 10_000;

// Drafts also live outside the visible fields, such as in the composer of
// another list. So any typing or form button since the start counts as one.
let mayHaveDraft = false;

function noteDraft({ type, target }: Event) {
  mayHaveDraft ||=
    type === "input" || (target instanceof Element && !!target.closest("form"));
}

window.addEventListener("input", noteDraft);
window.addEventListener("click", noteDraft);

/**
 * React.lazy for parts of the app that have their own file. A deploy removes
 * the old files, so an app opened before it can fail to load one. Then this
 * reloads by itself if no text or change can be lost, or shows a message in
 * its place.
 */
export function lazyPage<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  { isRoute = true } = {},
) {
  let loaded: ComponentType<Props> | undefined;

  function PageOrMessage(props: Props) {
    const [Page, setPage] = useState(() => loaded);
    const [offersReload, setOffersReload] = useState(false);
    const navigate = useNavigate();
    const t = useT();

    if (Page) {
      return <Page {...props} />;
    }

    const handleRetry = async () => {
      try {
        loaded = (await load()).default;
        setPage(() => loaded);
      } catch {
        setOffersReload(true);
      }
    };

    return (
      <div className="flex h-full min-h-40 items-center justify-center bg-background">
        <div
          className="flex flex-wrap items-center gap-2 px-3 pb-2 text-sm"
          role="alert"
        >
          <span className="text-destructive">{t.common.loadFailed}</span>
          <Button
            type="button"
            size="mobile"
            variant="outline"
            onClick={() => void (offersReload ? reload() : handleRetry())}
          >
            {offersReload ? t.common.reloadWithoutDrafts : t.common.retry}
          </Button>
          {isRoute && (
            <Button
              type="button"
              size="mobile"
              variant="ghost"
              onClick={() => void navigate("/home", { replace: true })}
            >
              {t.todos.backToWorkspace}
            </Button>
          )}
        </div>
      </div>
    );
  }

  const loadOrReload = async (convex: ConvexReactClient) => {
    // Includes changes made while the connection was down.
    const isSafe = () =>
      !mayHaveDraft && !convex.connectionState().hasInflightRequests;

    try {
      // The second try covers a short network drop.
      return await load().catch(async () => {
        await wait(1000);
        return load();
      });
    } catch {
      if (navigator.onLine && isSafe() && isFirstReload()) {
        await reload(isSafe);
      }

      return { default: PageOrMessage };
    }
  };

  let Part: ReturnType<typeof lazy<ComponentType<Props>>> | undefined;

  function LazyPart(props: Props) {
    const convex = useConvex();
    Part ??= lazy(() => loadOrReload(convex));

    return <Part {...props} />;
  }

  return LazyPart;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One automatic reload per build, and none if that can't be remembered. */
function isFirstReload() {
  const build = document.querySelector<HTMLScriptElement>(
    "script[type=module]",
  );

  try {
    const builds = sessionStorage.getItem(RELOADED_BUILDS_KEY) ?? "";
    sessionStorage.setItem(RELOADED_BUILDS_KEY, `${builds} ${build?.src}`);
    return !builds.includes(String(build?.src));
  } catch {
    return false;
  }
}

/** The old service worker would open the old build again, so update it first. */
async function reload(isStillSafe = () => true) {
  const update = async () => {
    const worker = navigator.serviceWorker;
    const registration = await worker?.getRegistration();
    await registration?.update();

    if (registration?.installing) {
      await new Promise((resolve) => {
        worker.addEventListener("controllerchange", resolve, { once: true });
      });
    }
  };

  await Promise.race([update().catch(() => {}), wait(WORKER_TIMEOUT_MS)]);

  if (isStillSafe()) {
    window.location.reload();
    // Keeps the loading state up until the page goes away.
    await wait(WORKER_TIMEOUT_MS);
  }
}
