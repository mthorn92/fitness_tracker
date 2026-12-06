/** Refresh a WHOOP access token when it expires within this window. */
export const WHOOP_REFRESH_SKEW_MS = 5 * 60 * 1000;

export type WhoopTokenState = {
  accessToken: string | null;
  refreshToken: string | null;
  expiresAtMs: number | null;
  scope: string | null;
  needsReauth: boolean;
};

export type WhoopTokenUpdate = {
  accessToken: string;
  refreshToken: string;
  expiresAtMs: number;
  scope: string | null;
};

export type WhoopTokenRequest =
  | { ok: true; token: WhoopTokenUpdate }
  | { ok: false; invalidGrant: boolean };

export type WhoopAccessError = "not_connected" | "needs_reauth" | "refresh_failed";

export type WhoopAccess =
  | { ok: true; accessToken: string }
  | { ok: false; error: WhoopAccessError };

type LockBody = (
  state: WhoopTokenState | null,
  persist: (update: WhoopTokenUpdate) => Promise<void>,
  markNeedsReauth: () => Promise<void>,
) => Promise<WhoopAccess>;

/**
 * Caller holds the row lock for the whole callback, including the token HTTP call.
 * State is whatever the lock read after it acquired the lock, so a waiter re-checks expiry
 * and does not refresh again when the first caller already saved a new refresh token.
 */
export async function withFreshWhoopAccess(args: {
  now: number;
  force?: boolean;
  lock: (body: LockBody) => Promise<WhoopAccess>;
  refresh: (refreshToken: string) => Promise<WhoopTokenRequest>;
}): Promise<WhoopAccess> {
  return args.lock(async (state, persist, markNeedsReauth) => {
    const refreshToken = state?.refreshToken?.trim() ?? "";
    if (refreshToken === "") return { ok: false, error: "not_connected" };
    if (state?.needsReauth) return { ok: false, error: "needs_reauth" };
    const accessToken = state?.accessToken?.trim() ?? "";
    const stillValid =
      !args.force &&
      accessToken !== "" &&
      state?.expiresAtMs != null &&
      state.expiresAtMs - args.now > WHOOP_REFRESH_SKEW_MS;
    if (stillValid) return { ok: true, accessToken };

    let outcome: WhoopTokenRequest;
    try {
      outcome = await args.refresh(refreshToken);
    } catch {
      return { ok: false, error: "refresh_failed" };
    }
    if (!outcome.ok) {
      if (outcome.invalidGrant) {
        await markNeedsReauth();
        return { ok: false, error: "needs_reauth" };
      }
      return { ok: false, error: "refresh_failed" };
    }
    await persist(outcome.token);
    return { ok: true, accessToken: outcome.token.accessToken };
  });
}
