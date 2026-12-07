import { json, requireLogAccess } from "@/lib/auth";
import { probeDatabase } from "@/lib/db";
import { withDbRoute } from "@/lib/api-db";

function deploymentSha(): string | null {
  for (const key of ["VERCEL_GIT_COMMIT_SHA", "CURSOR_GIT_COMMIT_SHA", "GIT_COMMIT_SHA"] as const) {
    const value = process.env[key]?.trim() ?? "";
    if (value !== "") return value;
  }
  return null;
}

export async function GET(request: Request) {
  return withDbRoute(async () => {
    const access = await requireLogAccess(request);
    if (access instanceof Response) return access;

    const db = await probeDatabase();
    return json({ db, sha: deploymentSha() });
  });
}