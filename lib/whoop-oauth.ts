import { timingSafeEqual } from "node:crypto";
import { requestOrigin } from "@/lib/strava-oauth";

const STATE_COOKIE = "whoop_oauth_state";

export const WHOOP_PUBLIC_REDIRECT_URI = "https://training-log.apps.grok.bot/api/whoop/callback";

/** Redirect URI registered with WHOOP; stable behind the app gate and overridable locally. */
export function whoopRedirectUri(request: Request): string {
  const override = process.env.WHOOP_REDIRECT_URI?.trim();
  if (override) return override;
  const origin = requestOrigin(request);
  const host = new URL(origin).hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return whoopCallbackUrl(origin);
  }
  return WHOOP_PUBLIC_REDIRECT_URI;
}

export const WHOOP_AUTHORIZE_URL = "https://api.prod.whoop.com/oauth/oauth2/auth";
export const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
export const WHOOP_SCOPES =
  "offline read:cycles read:recovery read:sleep read:workout read:profile read:body_measurement";

export function whoopConfigured(): boolean {
  return clientId() !== "" && clientSecret() !== "";
}

export function whoopClientId(): string {
  return clientId();
}

export function whoopClientSecret(): string {
  return clientSecret();
}

export function whoopAuthorizeUrl(options: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(WHOOP_AUTHORIZE_URL);
  url.searchParams.set("client_id", options.clientId);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", WHOOP_SCOPES);
  url.searchParams.set("state", options.state);
  return url.toString();
}

export function whoopCallbackUrl(origin: string): string {
  return new URL("/api/whoop/callback", origin).toString();
}

export function whoopStateCookie(state: string, secure: boolean): string {
  return cookie(STATE_COOKIE, state, { maxAge: 600, secure });
}

export function clearWhoopStateCookie(secure: boolean): string {
  return cookie(STATE_COOKIE, "", { maxAge: 0, secure });
}

export function readWhoopStateCookie(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) !== STATE_COOKIE) continue;
    try {
      return decodeURIComponent(trimmed.slice(eq + 1));
    } catch {
      return null;
    }
  }
  return null;
}

export function whoopStatesMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function clientId(): string {
  return process.env.WHOOP_CLIENT_ID?.trim() ?? "";
}

function clientSecret(): string {
  return process.env.WHOOP_CLIENT_SECRET?.trim() ?? "";
}

function cookie(name: string, value: string, options: { maxAge: number; secure: boolean }): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/api/whoop",
    `Max-Age=${options.maxAge}`,
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}
