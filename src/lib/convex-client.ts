import { api } from "@convex/_generated/api";
import { ConvexReactClient } from "convex/react";

import { envConfig } from "@/config/env";
import { keepSessionFresh } from "@/lib/stored-session";
import { confirmOwner, unconfirmOwner } from "@/stores/offline/offline-store";

/**
 * Convex Auth passes its token fetcher to `setAuth`, so it is wrapped here.
 * Each session also asks who is signed in, because the data saved for offline
 * use belongs to one person.
 */
class SessionClient extends ConvexReactClient {
  private session = new AbortController();
  private stopWatchingOwner = () => {};

  override setAuth(
    ...[fetchToken, ...callbacks]: Parameters<ConvexReactClient["setAuth"]>
  ) {
    this.endSession();
    this.session = new AbortController();
    super.setAuth(
      keepSessionFresh(fetchToken, this.session.signal),
      ...callbacks,
    );

    const owner = this.watchQuery(api.nativeAccount.me, {});
    this.stopWatchingOwner = owner.onUpdate(() => {
      const profile = owner.localQueryResult();

      if (profile) {
        confirmOwner(profile.id);
      }
    });
  }

  override clearAuth() {
    this.endSession();
    super.clearAuth();
  }

  private endSession() {
    this.session.abort();
    this.stopWatchingOwner();
    this.stopWatchingOwner = () => {};
    unconfirmOwner();
  }
}

export const convex = new SessionClient(envConfig.convexUrl);
