import { json, requireLogAccess } from "@/lib/auth";
import { withDbRoute } from "@/lib/api-db";
import { htmlPage, requestOrigin } from "@/lib/strava-oauth";
import { exchangeWhoopCode } from "@/lib/whoop";
import {
  clearWhoopStateCookie,
  readWhoopStateCookie,
  whoopConfigured,
  whoopRedirectUri,
  whoopStatesMatch,
} from "@/lib/whoop-oauth";

/**
 * WHOOP sends the browser back here with a one-time code.
 * The code is exchanged on the server. The page never shows the code or the token.
 */
export async function GET(request: Request) {
  return withDbRoute(async () => {
    const access = await requireLogAccess(request);
    if (access instanceof Response) return access;
    if (!whoopConfigured()) return json({ error: "WHOOP not configured" }, 503);
  
    const origin = requestOrigin(request);
    const secure = origin.startsWith("https://");
    const url = new URL(request.url);
    const clear = clearWhoopStateCookie(secure);
    if (url.searchParams.get("error")) {
      return htmlWithCookie(
        htmlPage(
          "WHOOP was not connected",
          "Access was not granted. You can try again from the connect link.",
          400,
        ),
        clear,
      );
    }
  
    const code = url.searchParams.get("code")?.trim() ?? "";
    const state = url.searchParams.get("state")?.trim() ?? "";
    const expected = readWhoopStateCookie(request.headers.get("cookie"));
    if (code === "" || expected == null || !whoopStatesMatch(state, expected)) {
      return htmlWithCookie(
        htmlPage(
          "That connection link expired",
          "Start again from the connect link. The code from WHOOP is only valid once.",
          400,
        ),
        clear,
      );
    }
  
    let result: Awaited<ReturnType<typeof exchangeWhoopCode>>;
    try {
      result = await exchangeWhoopCode(code, whoopRedirectUri(request));
    } catch {
      return htmlWithCookie(
        htmlPage(
          "WHOOP was not connected",
          "The server could not save the connection. Try again from the connect link in a moment.",
          503,
        ),
        clear,
      );
    }
    if (result !== "saved") {
      const message =
        result === "unconfigured"
          ? "Add WHOOP_CLIENT_ID and WHOOP_CLIENT_SECRET on the server, then try again."
          : "WHOOP did not accept the connection. Start again from the connect link.";
      return htmlWithCookie(htmlPage("WHOOP was not connected", message, 400), clear);
    }
  
    return new Response(null, {
      status: 302,
      headers: {
        location: new URL("/?whoop=connected", origin).toString(),
        "set-cookie": clear,
        "cache-control": "private, no-store",
      },
    });
  
  });}

function htmlWithCookie(response: Response, cookie: string): Response {
  const headers = new Headers(response.headers);
  headers.set("set-cookie", cookie);
  return new Response(response.body, { status: response.status, headers });
}
