import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { config } from "../config.ts";
import { migrations } from "./migrations.ts";
import * as schema from "./schema.ts";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

interface Connection {
  db: Db;
  /** Runs several statements in one transaction, for migrations. */
  script(sql: string): Promise<void>;
  close(): Promise<void>;
}

async function connect(): Promise<Connection> {
  if (config.databaseUrl) {
    const [{ default: postgres }, { drizzle }] = await Promise.all([
      import("postgres"),
      import("drizzle-orm/postgres-js"),
    ]);
    // Neon's pooler cannot keep prepared statements between transactions.
    const client = postgres(config.databaseUrl, { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} });
    return {
      db: drizzle(client, { schema }) as unknown as Db,
      script: async (sql) => void (await client.begin((tx) => tx.unsafe(sql).simple())),
      close: () => client.end({ timeout: 5 }),
    };
  }
  if (config.stage !== "local") throw new Error("DATABASE_URL is not set");
  return embedded(process.env.LOCAL_DATABASE ?? ".data/postgres");
}

/** In-process Postgres: local development without any account, and the tests. */
export async function embedded(directory?: string): Promise<Connection> {
  const [{ PGlite }, { drizzle }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
  ]);
  if (directory) await import("node:fs").then((fs) => fs.mkdirSync(directory, { recursive: true }));
  const client = new PGlite(directory);
  return {
    db: drizzle(client, { schema }) as unknown as Db,
    script: async (sql) => void (await client.transaction((tx) => tx.exec(sql))),
    close: () => client.close(),
  };
}

export async function migrate(connection: Connection): Promise<string[]> {
  const name = config.databaseSchema;
  if (!/^[a-z_]+$/.test(name)) throw new Error(`Unsafe schema name: ${name}`);
  await connection.script(`
    create schema if not exists ${name};
    create table if not exists ${name}.migrations (id text primary key, applied_at timestamptz not null default now());
  `);
  const { rows } = normalise<{ id: string }>(
    await connection.db.execute(`select id from ${name}.migrations`),
  );
  const done = new Set(rows.map((row) => row.id));
  const applied: string[] = [];
  for (const step of migrations) {
    if (done.has(step.id)) continue;
    await connection.script(`
      set local search_path to ${name};
      ${step.sql}
      insert into ${name}.migrations (id) values ('${step.id}');
    `);
    applied.push(step.id);
  }
  return applied;
}

/** postgres-js returns the rows directly, PGlite wraps them. */
export function normalise<T>(result: unknown): { rows: T[] } {
  return Array.isArray(result) ? { rows: result as T[] } : (result as { rows: T[] });
}

const shared = globalThis as unknown as { freebieDb?: Promise<Connection> };

export async function connection(): Promise<Connection> {
  shared.freebieDb ??= connect().catch((error) => {
    shared.freebieDb = undefined;
    throw error;
  });
  return shared.freebieDb;
}

export async function database(): Promise<Db> {
  return (await connection()).db;
}
