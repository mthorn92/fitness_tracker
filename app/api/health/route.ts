import { json, requireLogAccess } from "@/lib/auth";
import { envKeyPresence, probeDatabase, resolveDatabaseUrl } from "@/lib/db";
import { withDbRoute } from "@/lib/api-db";

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function deploymentSha(): string | null {
  const baked = trimmed(process.env.BUILD_SHA);
  if (baked !== "") return baked;
  for (const key of ["VERCEL_GIT_COMMIT_SHA", "CURSOR_GIT_COMMIT_SHA", "GIT_COMMIT_SHA"] as const) {
    const value = trimmed(process.env[key]);
    if (value !== "") return value;
  }
  return null;
}

function deploymentLabel(): string | null {
  const id = trimmed(process.env.VERCEL_DEPLOYMENT_ID);
  if (id !== "") return id;
  const url = trimmed(process.env.VERCEL_URL);
  if (url !== "") return url;
  return null;
}

export async function GET(request: Request) {
  return withDbRoute(async () => {
    const access = await requireLogAccess(request);
    if (access instanceof Response) return access;

    const db = await probeDatabase();
    const { source: url_source } = resolveDatabaseUrl();
    return json({
      db,
      sha: deploymentSha(),
      env_keys: envKeyPresence(),
      url_source,
      deployment: deploymentLabel(),
    });
  });
}