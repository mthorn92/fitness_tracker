import { json } from "@/lib/auth";
import { isDatabaseUnavailable } from "@/lib/db";

export async function withDbRoute(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      return json({ error: "database_unavailable" }, 503);
    }
    throw error;
  }
}