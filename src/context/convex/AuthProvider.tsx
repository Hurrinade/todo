import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { useConvexAuth, useQuery } from "convex/react";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { api } from "@convex/_generated/api";
import { convex } from "@/lib/convex-client";
import { rememberLastUsedEmail } from "@/lib/last-used-email";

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
