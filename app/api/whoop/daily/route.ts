import { json, requireLogAccess } from "@/lib/auth";
import { withDbRoute } from "@/lib/api-db";
import { loadWhoopDaily, parseWhoopRange, parseWhoopRefresh } from "@/lib/whoop";
import { whoopConfigured } from "@/lib/whoop-oauth";

/** Same auth as /api/log. Syncs the requested Melbourne dates, then returns stored rows. */
export async function GET(request: Request) {
  return withDbRoute(async () => {
    const access = await requireLogAccess(request);
    if (access instanceof Response) return access;
    if (!whoopConfigured()) return json({ error: "WHOOP not configured" }, 503);
  
    const url = new URL(request.url);
    const range = parseWhoopRange(url);
    if (!range.ok) return json({ error: range.error }, 400);
  
    const body = await loadWhoopDaily(range.from, range.to, {
      sync: parseWhoopRefresh(url.searchParams.get("refresh")),
    });
    return json(body);
  
  });}
