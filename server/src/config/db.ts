import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { Pool, type QueryResultRow } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export interface DbClient {
  query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

let pool: Pool | null = null;
let pglite: PGlite | null = null;
let txQueue: Promise<unknown> = Promise.resolve();

function resolveSslConfig(): { rejectUnauthorized: boolean } | undefined {
  const url = env.databaseUrl;
  if (!url || url.includes("sslmode=disable")) return undefined;
  if (url.includes("supabase") || url.includes("sslmode=require") || env.nodeEnv === "production") {
    return { rejectUnauthorized: env.dbSslRejectUnauthorized };
  }
  return undefined;
}

export async function connectDB(): Promise<void> {
  if (env.nodeEnv === "production" && !env.databaseUrl) {
    throw new Error("Refusing to fall back to local PGlite in production: DATABASE_URL is required");
  }

  if (env.databaseUrl && env.nodeEnv !== "test") {
    if (!pool) {
      pool = new Pool({
        connectionString: env.databaseUrl,
        max: env.dbPoolMax,
        idleTimeoutMillis: env.dbIdleTimeoutMs,
        connectionTimeoutMillis: env.dbConnectionTimeoutMs,
        statement_timeout: env.dbStatementTimeoutMs > 0 ? env.dbStatementTimeoutMs : undefined,
        ssl: resolveSslConfig(),
      });
      pool.on("error", (err) => {
        logger.error("Unexpected PostgreSQL pool error", { message: err.message });
      });
    }
    await pool.query("SELECT 1");
    await ensureOwnerNumberConstraintRelaxed();
    return;
  }

  if (env.nodeEnv === "production") {
    throw new Error("PGlite is forbidden in production");
  }

  if (!pglite) {
    // Use in-memory PGlite in tests; persistent local directory in dev when DATABASE_URL is unset
    const dataDir =
      env.nodeEnv === "test"
        ? undefined
        : path.resolve(REPO_ROOT, ".pglite-data");
    pglite = new PGlite(dataDir);
    await pglite.waitReady;
    await ensureSchema();
    await ensureOwnerNumberConstraintRelaxed();
  }
}

async function ensureOwnerNumberConstraintRelaxed(): Promise<void> {
  const statements = [
    "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_owner_number_check",
    "ALTER TABLE users ADD CONSTRAINT users_owner_number_check CHECK (owner_number IS NULL OR owner_number >= 1)",
    "ALTER TABLE owner_invites DROP CONSTRAINT IF EXISTS owner_invites_owner_number_check",
    "ALTER TABLE owner_invites ADD CONSTRAINT owner_invites_owner_number_check CHECK (owner_number IS NULL OR owner_number >= 1)",
    "ALTER TABLE wallet_transactions ALTER COLUMN actor_id DROP NOT NULL",
    "ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_actor_id_fkey",
    "ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL",
  ];
  for (const stmt of statements) {
    try {
      await query(stmt);
    } catch {
      // Ignore if table doesn't exist yet or constraint already matches
    }
  }
}

export async function ensureSchema(): Promise<void> {
  const candidates = [
    path.resolve(REPO_ROOT, "supabase/schema.sql"),
    path.resolve(process.cwd(), "supabase/schema.sql"),
    path.resolve(process.cwd(), "../supabase/schema.sql"),
  ];
  const schemaPath = candidates.find((p) => fs.existsSync(p));
  if (!schemaPath) return;
  const sql = fs.readFileSync(schemaPath, "utf8");
  // PGlite doesn't need pgcrypto if gen_random_uuid() is built-in (PG13+), strip CREATE EXTENSION if needed
  if (pglite) {
    const cleaned = sql.replace(/CREATE EXTENSION IF NOT EXISTS "pgcrypto";/gi, "");
    await pglite.exec(cleaned);
  } else if (pool) {
    await pool.query(sql);
  }
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<{ rows: T[]; rowCount: number | null }> {
  if (pool) {
    const res = await pool.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rowCount };
  }
  if (!pglite) {
    if (env.nodeEnv === "production") {
      throw new Error("PostgreSQL pool is not initialized in production");
    }
    await connectDB();
  }
  const res = await pglite!.query<T>(sql, params);
  return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const wrapped: DbClient = {
        query: async <R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await client.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rowCount };
        },
      };
      const result = await fn(wrapped);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  // PGlite serializes concurrent transactions cleanly via a promise queue
  if (!pglite && env.nodeEnv === "production") {
    throw new Error("PostgreSQL pool is not initialized in production");
  }
  const run = txQueue.then(async () => {
    if (!pglite) await connectDB();
    return pglite!.transaction(async (tx) => {
      const wrapped: DbClient = {
        query: async <R extends QueryResultRow = Record<string, unknown>>(
          sql: string,
          params: unknown[] = []
        ) => {
          const res = await tx.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
        },
      };
      return fn(wrapped);
    });
  });
  txQueue = run.catch(() => {});
  return run;
}

export async function disconnectDB(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
  if (pglite) {
    await pglite.close();
    pglite = null;
  }
}

/**
 * Ensures the configured bootstrap admin account exists with ADMIN role and current credentials.
 */
async function upsertAdminAccount(name: string, email: string, password: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(password, 10);

  // Ensure this email is not listed as an Owner invite or Owner wallet
  await query("DELETE FROM owner_invites WHERE LOWER(email) = $1", [normalizedEmail]);

  const { rows } = await query<{ id: string }>(
    "SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1",
    [normalizedEmail]
  );

  if (rows[0]) {
    await query("DELETE FROM owner_wallets WHERE owner_id = $1", [rows[0].id]);
    await query(
      `UPDATE users
       SET name = $1, email = $2, password_hash = $3, role = 'ADMIN', owner_number = NULL, is_active = TRUE, updated_at = NOW()
       WHERE id = $4`,
      [name, normalizedEmail, passwordHash, rows[0].id]
    );
    return;
  }

  await query(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'ADMIN', TRUE)`,
    [name, normalizedEmail, passwordHash]
  );
}

export async function ensureBootstrapAdmin(): Promise<void> {
  await upsertAdminAccount(env.adminName, env.adminEmail, env.adminPassword);

  const requiredAdmins: Array<{ name: string; email: string; password: string }> = [
    { name: "Kaizen Admin", email: "admin@gmail.com", password: "admin@123" },
    { name: "Aarav Pathak (Admin)", email: "aaravpathak9984@gmail.com", password: "Aaravpathak321/" },
  ];

  const configured = env.adminEmail.trim().toLowerCase();
  for (const admin of requiredAdmins) {
    if (configured !== admin.email) {
      await upsertAdminAccount(admin.name, admin.email, admin.password);
    }
  }
}
