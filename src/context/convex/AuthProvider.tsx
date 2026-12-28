import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient, useConvexAuth, useQuery } from "convex/react";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { api } from "@convex/_generated/api";
import { envConfig } from "@/config/env";
import { rememberLastUsedEmail } from "@/lib/last-used-email";
import { keepSessionFresh } from "@/lib/stored-session";

/** Convex Auth passes its token fetcher to `setAuth`, so it is wrapped here. */
class SessionClient extends ConvexReactClient {
  private session = new AbortController();

  override setAuth(
    ...[fetchToken, ...callbacks]: Parameters<ConvexReactClient["setAuth"]>
  ) {
    this.session.abort();
    this.session = new AbortController();
    super.setAuth(
      keepSessionFresh(fetchToken, this.session.signal),
      ...callbacks,
    );
  }

  override clearAuth() {
    this.session.abort();
    super.clearAuth();
  }
}

const convex = new SessionClient(envConfig.convexUrl);

// How long a closed todo or recipe stays subscribed, so it reopens instantly
// and up to date.
const QUERY_CACHE_EXPIRATION_MS = 60 * 60 * 1000;

export default function AuthProvider({ children }: { children: ReactNode }) {
  return (
    <ConvexAuthProvider client={convex} api={api.nativeAuth}>
      <ConvexQueryCacheProvider expiration={QUERY_CACHE_EXPIRATION_MS}>
        <RememberSignedInEmail />
        {children}
      </ConvexQueryCacheProvider>
    </ConvexAuthProvider>
  );
}

function RememberSignedInEmail() {
  const { isAuthenticated } = useConvexAuth();
  const profile = useQuery(api.nativeAccount.me, isAuthenticated ? {} : "skip");
  const email = profile?.email;

  // Google and email callbacks both finish outside the original form.
  useEffect(() => {
    if (email) {
      rememberLastUsedEmail(email);
    }
  }, [email]);
  return null;
}
