import { json, requireLogAccess } from "@/lib/auth";
import { withDbRoute } from "@/lib/api-db";
import { readWhoopStatus } from "@/lib/whoop-store";
import { whoopConfigured } from "@/lib/whoop-oauth";

/** Same auth as /api/log. Reports connection state only — never tokens or secrets. */
export async function GET(request: Request) {
  return withDbRoute(async () => {
    const access = await requireLogAccess(request);
    if (access instanceof Response) return access;
    if (!whoopConfigured()) return json({ error: "WHOOP not configured" }, 503);
    return json(await readWhoopStatus());
  
  });}
