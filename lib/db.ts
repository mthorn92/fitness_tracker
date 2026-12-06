import { mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

type GlobalDb = {
  __fitnessPool?: pg.Pool;
  __fitnessPglite?: Promise<PGlite>;
};

const globalForDb = globalThis as typeof globalThis & GlobalDb;
const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";

export type SqlQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (databaseUrl !== "") {
    const pool = poolFor(databaseUrl);
    return (await pool.query(text, params)).rows as T[];
  }
  const db = await pglite();
  return (await db.query<T>(text, params)).rows;
}

/** One Postgres transaction. The callback's queries share a connection, so row locks hold until it returns. */
export async function withTransaction<T>(fn: (query: SqlQuery) => Promise<T>): Promise<T> {
  if (databaseUrl !== "") {
    const client = await poolFor(databaseUrl).connect();
    try {
      await client.query("begin");
      try {
        const result = await fn(async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) => {
          const result = await client.query(text, params);
          return result.rows as Row[];
        });
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    } finally {
      client.release();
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
  globalForDb.__fitnessPool ??= new pg.Pool({ connectionString: url, max: 5 });
  return globalForDb.__fitnessPool;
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
