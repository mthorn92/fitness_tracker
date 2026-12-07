import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

export const DATABASE_URL_ENV_KEYS = [
  "FITNESS_DATABASE_URL",
  "DATABASE_URL",
  "POSTGRES_URL",
  "DATABASE_URL_UNPOOLED",
  "POSTGRES_URL_NON_POOLING",
] as const;

export type DatabaseUrlEnvKey = (typeof DATABASE_URL_ENV_KEYS)[number];

export const HEALTH_ENV_KEY_NAMES = [
  ...DATABASE_URL_ENV_KEYS,
  "CURSOR_APP_DB_INSTALLATION_ID",
  "CURSOR_APP_DB_STORE_ID",
  "CURSOR_APP_ID",
  "LOG_API_TOKEN",
  "WHOOP_CLIENT_ID",
] as const;

type GlobalDb = {
  __fitnessPool?: pg.Pool;
  __fitnessPoolUrl?: string;
  __fitnessPglite?: Promise<PGlite>;
};

const globalForDb = globalThis as typeof globalThis & GlobalDb;

const QUERY_TIMEOUT_MS = 15_000;
const CONNECTION_TIMEOUT_MS = 5_000;

export class DatabaseUrlMissingError extends Error {
  readonly code = "database_url_missing" as const;

  constructor(message = "DATABASE_URL missing on this deployment") {
    super(message);
    this.name = "DatabaseUrlMissingError";
  }
}

export class DatabaseUnreachableError extends Error {
  readonly code = "database_unreachable" as const;

  constructor(cause?: unknown) {
    super("database unreachable");
    this.name = "DatabaseUnreachableError";
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

export type SqlQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

function trimmed(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function isHostedDeployment(): boolean {
  return trimmed(process.env.CURSOR_APP_ID) !== "" || trimmed(process.env.VERCEL) !== "";
}

export function resolveDatabaseUrl(): { url: string; source: DatabaseUrlEnvKey | null } {
  for (const key of DATABASE_URL_ENV_KEYS) {
    const url = trimmed(process.env[key]);
    if (url !== "") return { url, source: key };
  }
  return { url: "", source: null };
}

function databaseUrl(): string {
  return resolveDatabaseUrl().url;
}

function pgliteAllowedWithoutUrl(): boolean {
  if (process.env.FITNESS_PGLITE_MEMORY === "1") return true;
  return !isHostedDeployment();
}

function requireDatabaseUrlOrPglite(): "postgres" | "pglite" {
  const url = databaseUrl();
  if (url !== "") return "postgres";
  if (pgliteAllowedWithoutUrl()) return "pglite";
  throw new DatabaseUrlMissingError();
}

function isConnectionError(error: unknown): boolean {
  if (error && typeof error === "object" && "code" in error) {
    const code = String((error as { code: unknown }).code);
    if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "ETIMEDOUT" || code === "ECONNRESET") {
      return true;
    }
  }
  if (error instanceof pg.DatabaseError) {
    return (
      error.code === "57P01" ||
      error.code === "53300" ||
      error.code === "08000" ||
      error.code === "08003" ||
      error.code === "08006" ||
      /connection terminated|timeout expired|could not connect/i.test(error.message)
    );
  }
  if (error instanceof Error && /database probe timeout|connection terminated|could not connect/i.test(error.message)) {
    return true;
  }
  return false;
}

export function isDatabaseUnavailable(error: unknown): boolean {
  if (error instanceof DatabaseUrlMissingError || error instanceof DatabaseUnreachableError) {
    return true;
  }
  return isConnectionError(error);
}

export async function probeDatabase(
  timeoutMs = CONNECTION_TIMEOUT_MS,
): Promise<"connected" | "missing_url" | "unreachable"> {
  const url = databaseUrl();
  if (url === "") {
    if (!pgliteAllowedWithoutUrl()) return "missing_url";
    try {
      await sql("select 1");
      return "connected";
    } catch {
      return "unreachable";
    }
  }
  try {
    await Promise.race([
      sql("select 1"),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("database probe timeout")), timeoutMs);
      }),
    ]);
    return "connected";
  } catch (error) {
    if (error instanceof DatabaseUrlMissingError) return "missing_url";
    return "unreachable";
  }
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const mode = requireDatabaseUrlOrPglite();
  if (mode === "postgres") {
    try {
      const pool = poolFor(databaseUrl());
      const result = await pool.query(text, params);
      return result.rows as T[];
    } catch (error) {
      if (error instanceof DatabaseUrlMissingError) throw error;
      if (isConnectionError(error)) throw new DatabaseUnreachableError(error);
      throw error;
    }
  }
  const db = await pglite();
  return (await db.query<T>(text, params)).rows;
}

/** One Postgres transaction. The callback's queries share a connection, so row locks hold until it returns. */
export async function withTransaction<T>(fn: (query: SqlQuery) => Promise<T>): Promise<T> {
  const mode = requireDatabaseUrlOrPglite();
  if (mode === "postgres") {
    const pool = poolFor(databaseUrl());
    let client: pg.PoolClient;
    try {
      client = await pool.connect();
    } catch (error) {
      throw new DatabaseUnreachableError(error);
    }
    try {
      await client.query("begin");
      const result = await fn(async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) => {
        const result = await client.query(text, params);
        return result.rows as Row[];
      });
      await client.query("commit");
      client.release();
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      const releaseError = error instanceof Error ? error : new Error(String(error));
      client.release(releaseError);
      if (error instanceof DatabaseUrlMissingError) throw error;
      if (isConnectionError(error)) throw new DatabaseUnreachableError(error);
      throw error;
    }
  }
  const db = await pglite();
  return db.transaction(async (tx) => {
    return fn(async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) => {
      const result = await tx.query<Row>(text, params);
      return result.rows;
    });
  });
}

function poolFor(url: string): pg.Pool {
  if (globalForDb.__fitnessPool && globalForDb.__fitnessPoolUrl === url) {
    return globalForDb.__fitnessPool;
  }
  if (globalForDb.__fitnessPool) {
    void globalForDb.__fitnessPool.end().catch(() => {});
    globalForDb.__fitnessPool = undefined;
    globalForDb.__fitnessPoolUrl = undefined;
  }
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  pool.on("error", (error) => {
    console.error("[db] idle pool client error", error);
  });
  globalForDb.__fitnessPool = pool;
  globalForDb.__fitnessPoolUrl = url;
  return pool;
}

export function envKeyPresence(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const key of HEALTH_ENV_KEY_NAMES) {
    out[key] = trimmed(process.env[key]) !== "";
  }
  return out;
}

function pglite(): Promise<PGlite> {
  globalForDb.__fitnessPglite ??= startLocal().catch((error: unknown) => {
    globalForDb.__fitnessPglite = undefined;
    throw error;
  });
  return globalForDb.__fitnessPglite;
}

async function startLocal(): Promise<PGlite> {
  const memory = process.env.FITNESS_PGLITE_MEMORY === "1";
  const dataDir = memory ? undefined : path.join(process.cwd(), ".data", "pglite");
  if (dataDir) {
    await mkdir(path.dirname(dataDir), { recursive: true });
  }
  const db = new PGlite(dataDir);
  const dir = path.join(process.cwd(), "migrations");
  const files = (await readdir(dir).catch(() => []))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    await db.exec(await readFile(path.join(dir, file), "utf8"));
  }
  return db;
}