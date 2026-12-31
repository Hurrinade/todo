import { api } from "@convex/_generated/api";
import { AuthLoading, useConvexAuth } from "convex/react";
import { Suspense, useDeferredValue } from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  type Location,
} from "react-router";

import OfflineBanner from "@/components/common/OfflineBanner";
import { Toaster } from "@/components/ui/sonner";
import { Spinner } from "@/components/ui/spinner";
import { envConfig } from "@/config/env";
import { useT } from "@/hooks";
import { lazyPage } from "@/lib/lazy-page";
import Root from "@/pages/Root";
import { useOfflineStore } from "@/stores";
import { getResultKey } from "@/utils";

const Home = lazyPage(() => import("@/pages/authenticated/home/Home"));
const TodoDetail = lazyPage(
  () => import("@/pages/authenticated/home/todos/TodoDetail"),
);
const ShareRecipe = lazyPage(
  () => import("@/pages/authenticated/share/ShareRecipe"),
);
const Invite = lazyPage(() => import("@/pages/unauthenticated/invite/Invite"));

// Where Convex Auth keeps the refresh token. If a new version of the library
// moves it, Home just waits for the session before it mounts.
const SESSION_KEY = `__convexAuthRefreshToken_${envConfig.convexUrl.replace(/[^a-zA-Z0-9]/g, "")}`;

/**
 * Whether Home can mount before the server confirms the stored session. A
 * sign-in callback has to stay in the URL until the auth client reads it.
 */
function canMountHomeEarly({ search, hash }: Location) {
  return !search && !hash && localStorage.getItem(SESSION_KEY) != null;
}

function ProtectedRoutes() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const location = useLocation();
  // Deferred, so waiting for the code of Home does not show a loading page.
  const mountEarly = useDeferredValue(
    location.pathname.startsWith("/home") && canMountHomeEarly(location),
    false,
  );

  // Home shows the copy on this device until the session is confirmed. Mounting
  // it now also sends its queries together with the session.
  if (isLoading) {
    return mountEarly ? <Outlet /> : null;
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}

function StartPage() {
  const { isLoading } = useConvexAuth();
  const location = useLocation();

  if (isLoading && canMountHomeEarly(location)) {
    return <Navigate to="/home" replace />;
  }

  return <Root />;
}

function App() {
  return (
    <div className="flex h-svh flex-col overflow-hidden pt-[env(safe-area-inset-top)] supports-[height:100dvh]:h-dvh">
      <OfflineBanner />
      <main className="min-w-0 flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/" element={<StartPage />} />
            <Route path="/invite/:token" element={<Invite />} />

            <Route element={<ProtectedRoutes />}>
              <Route path="/home" element={<Home />}>
                <Route path="todos/:todoId" element={<TodoDetail />} />
              </Route>
              <Route path="/share" element={<ShareRecipe />} />
            </Route>
          </Routes>
        </Suspense>
      </main>
      <SessionLoading />
      <Toaster
        position="bottom-right"
        duration={2000}
        mobileOffset={{ bottom: "calc(1rem + env(safe-area-inset-bottom))" }}
      />
    </div>
  );
}

/** Covers the app until the session is confirmed, unless Home has a copy to show. */
function SessionLoading() {
  const { pathname } = useLocation();
  const hasCopy = useOfflineStore(
    (state) => getResultKey(api.queries.todoLists.list, {}) in state.results,
  );

  if (hasCopy && pathname.startsWith("/home")) {
    return null;
  }

  return (
    <AuthLoading>
      <div className="absolute inset-0 flex items-center justify-center bg-background/50 backdrop-blur-sm">
        <Spinner />
      </div>
    </AuthLoading>
  );
}

function RouteLoading() {
  const t = useT();

  return (
    <div
      className="flex h-full min-h-40 items-center justify-center bg-background"
      role="status"
      aria-label={t.common.loadingPage}
    >
      <Spinner />
    </div>
  );
}

export default App;
