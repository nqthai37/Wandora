import "server-only";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { resolve } from "node:path";
import {
  Pool,
  types as pgTypes,
  type PoolClient,
  type QueryResultRow,
} from "pg";
import type { PlanRecord, SaveReceipt } from "./types";

const TABLES = `
  CREATE TABLE IF NOT EXISTS plans (
    id TEXT PRIMARY KEY, payload TEXT NOT NULL, group_id TEXT, creator_id TEXT,
    state TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS receipts (
    scope TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, payload TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS snapshots (
    plan_id TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (plan_id, version)
  );
  CREATE TABLE IF NOT EXISTS run_logs (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, at TEXT NOT NULL,
    n INTEGER NOT NULL, line TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS run_logs_run ON run_logs (run_id, at, n);
  CREATE INDEX IF NOT EXISTS run_logs_at ON run_logs (at);
  CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT 'agent-plans-slo',
    fired_at TEXT NOT NULL, resolved_at TEXT,
    bad INTEGER NOT NULL, total INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS alerts_open
    ON alerts (name) WHERE resolved_at IS NULL;
CREATE TABLE IF NOT EXISTS personal_places (
 uid TEXT NOT NULL, place TEXT NOT NULL, wish INTEGER NOT NULL DEFAULT 0,
 visited TEXT, stars INTEGER CHECK (stars BETWEEN 1 AND 5), note TEXT,
 PRIMARY KEY(uid,place), CHECK(stars IS NULL OR visited IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY, author TEXT NOT NULL, place TEXT NOT NULL, message TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hearts(post TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY(post,uid));
CREATE TABLE IF NOT EXISTS comments(id TEXT PRIMARY KEY, post TEXT NOT NULL, author TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companions(uid TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS blocks(uid TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(uid,target));
CREATE TABLE IF NOT EXISTS safety_reports(id TEXT PRIMARY KEY, reporter TEXT NOT NULL, target TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL, place_id TEXT NOT NULL,
    starts_at TEXT NOT NULL, reason TEXT NOT NULL, note TEXT NOT NULL,
    reporter TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE (run_id, place_id, starts_at, reason, reporter)
  );
  CREATE TABLE IF NOT EXISTS forecasts (
    id TEXT PRIMARY KEY, at TEXT NOT NULL, hours TEXT NOT NULL
  );
`;

export class PlanStore implements AppStore {
  readonly database: DatabaseSync;
  private transactionTail: Promise<void> = Promise.resolve();

  constructor(path: string) {
    this.database = new DatabaseSync(path);
    this.database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      ${TABLES}
    `);
    for (const column of [
      "group_id TEXT",
      "creator_id TEXT",
      "state TEXT",
      "created_at TEXT",
    ]) {
      try {
        this.database.exec(`ALTER TABLE plans ADD COLUMN ${column}`);
      } catch {
        // The column already exists in databases initialized by this version.
      }
    }
    this.database.exec(`
      UPDATE plans SET
        group_id = COALESCE(group_id, json_extract(payload, '$.plan.groupId')),
        creator_id = COALESCE(creator_id, json_extract(payload, '$.plan.creatorId')),
        state = COALESCE(state, json_extract(payload, '$.plan.state'))
      WHERE group_id IS NULL OR creator_id IS NULL OR state IS NULL;
    `);
  }

  async exec(sql: string): Promise<void> {
    this.database.exec(sql);
  }

  async run(sql: string, ...args: unknown[]) {
    return this.database.prepare(sql).run(...(args as SQLInputValue[]));
  }

  async all<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    ...args: unknown[]
  ): Promise<T[]> {
    return this.database.prepare(sql).all(...(args as SQLInputValue[])) as T[];
  }

  async get<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    ...args: unknown[]
  ): Promise<T | undefined> {
    return this.database.prepare(sql).get(...(args as SQLInputValue[])) as
      T | undefined;
  }

  getPlan(id: string): PlanRecord | undefined {
    const row = this.database
      .prepare("SELECT payload FROM plans WHERE id = ?")
      .get(id);
    return row ? (JSON.parse(String(row.payload)) as PlanRecord) : undefined;
  }

  putPlan(record: PlanRecord): void {
    this.database
      .prepare(
        `INSERT INTO plans(id, payload, group_id, creator_id, state) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, group_id = excluded.group_id,
       creator_id = excluded.creator_id, state = excluded.state, created_at = CURRENT_TIMESTAMP`,
      )
      .run(
        record.plan.id,
        JSON.stringify(record),
        record.plan.groupId,
        record.plan.creatorId,
        record.plan.state,
      );
  }

  getReceipt(
    scope: string,
  ): { fingerprint: string; receipt: SaveReceipt } | undefined {
    const row = this.database
      .prepare("SELECT fingerprint, payload FROM receipts WHERE scope = ?")
      .get(scope);
    return row
      ? {
          fingerprint: String(row.fingerprint),
          receipt: JSON.parse(String(row.payload)) as SaveReceipt,
        }
      : undefined;
  }

  publish(
    record: PlanRecord,
    scope: string,
    fingerprint: string,
    receipt: SaveReceipt,
  ): void {
    this.putPlan(record);
    this.database
      .prepare("INSERT INTO snapshots VALUES (?, ?, ?)")
      .run(
        record.plan.id,
        receipt.version,
        JSON.stringify({ plan: record.plan, receipt }),
      );
    this.database
      .prepare("INSERT INTO receipts VALUES (?, ?, ?)")
      .run(scope, fingerprint, JSON.stringify(receipt));
  }

  async transaction<T>(work: (store: AppStore) => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.transactionTail;
    this.transactionTail = new Promise<void>((resolve) => (release = resolve));
    await previous;
    let begun = false;
    try {
      this.database.exec("BEGIN IMMEDIATE");
      begun = true;
      const result = await work(this);
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      if (begun) this.database.exec("ROLLBACK");
      throw error;
    } finally {
      release();
    }
  }

  close(): void {
    this.database.close();
  }
}

export class SupabasePlanStore implements AppStore {
  private constructor(
    private readonly pool: Pool,
    private readonly client: Pool | PoolClient,
  ) {}

  static async connect(connectionString: string): Promise<SupabasePlanStore> {
    const ca = readFileSync(
      resolve(process.cwd(), "certs/supabase-root-2021.crt"),
      "utf8",
    );
    const pool = new Pool({
      connectionString,
      ssl: { ca },
      max: 3,
      types: {
        getTypeParser(oid, format) {
          if (oid === 20) return (value: string) => Number(value);
          return pgTypes.getTypeParser(oid, format);
        },
      },
    });
    const store = new SupabasePlanStore(pool, pool);
    try {
      // The server owns the tables. Browser clients use the authenticated
      // routes, never direct Supabase Data API grants on personal records.
      await store.exec(
        TABLES +
          `
        ALTER TABLE personal_places ENABLE ROW LEVEL SECURITY;
        ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
        ALTER TABLE hearts ENABLE ROW LEVEL SECURITY;
        ALTER TABLE comments ENABLE ROW LEVEL SECURITY;
        ALTER TABLE companions ENABLE ROW LEVEL SECURITY;
        ALTER TABLE blocks ENABLE ROW LEVEL SECURITY;
        ALTER TABLE safety_reports ENABLE ROW LEVEL SECURITY;
        ALTER TABLE forecasts ENABLE ROW LEVEL SECURITY;
      `,
      );
      await store.exec(`
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS group_id TEXT;
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS creator_id TEXT;
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS state TEXT;
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY, handle TEXT NOT NULL, salt TEXT, digest TEXT,
          interests TEXT NOT NULL DEFAULT '[]', active TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS users_handle_lower ON users (lower(handle));
        CREATE TABLE IF NOT EXISTS trips (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, invite TEXT UNIQUE NOT NULL,
          budget BIGINT NOT NULL, owner TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS participants (
          trip TEXT NOT NULL, "user" TEXT NOT NULL, cap BIGINT,
          PRIMARY KEY (trip, "user")
        );
        CREATE TABLE IF NOT EXISTS proposals (
          id TEXT PRIMARY KEY, owner TEXT NOT NULL, trip TEXT NOT NULL, payload TEXT NOT NULL
        );
      `);
      await store.exec(`
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS group_id TEXT;
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS creator_id TEXT;
        ALTER TABLE plans ADD COLUMN IF NOT EXISTS state TEXT;
      `);
      await store.exec(`
        UPDATE plans SET
          group_id = COALESCE(group_id, payload::jsonb #>> '{plan,groupId}'),
          creator_id = COALESCE(creator_id, payload::jsonb #>> '{plan,creatorId}'),
          state = COALESCE(state, payload::jsonb #>> '{plan,state}')
        WHERE group_id IS NULL OR creator_id IS NULL OR state IS NULL;
      `);
      return store;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code =
        error && typeof error === "object" && "code" in error
          ? String(error.code)
          : undefined;
      console.error("Supabase PostgreSQL initialization failed", {
        code,
        message: message.replace(
          /postgresql:\/\/\S+/g,
          "[redacted database URL]",
        ),
      });
      await pool.end();
      throw error;
    }
  }

  private sql(statement: string): string {
    let index = 0;
    return statement.replace(/\?/g, () => `$${++index}`);
  }

  async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }

  async run(sql: string, ...args: unknown[]) {
    return this.client.query(this.sql(sql), args);
  }

  async all<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    ...args: unknown[]
  ): Promise<T[]> {
    return (await this.run(sql, ...args)).rows as T[];
  }

  async get<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    ...args: unknown[]
  ): Promise<T | undefined> {
    return (await this.all<T>(sql, ...args))[0];
  }

  async getPlan(id: string): Promise<PlanRecord | undefined> {
    const lock = this.client === this.pool ? "" : " FOR UPDATE";
    const row = await this.get(
      `SELECT payload FROM plans WHERE id = ?${lock}`,
      id,
    );
    return row ? (JSON.parse(String(row.payload)) as PlanRecord) : undefined;
  }

  async putPlan(record: PlanRecord): Promise<void> {
    await this.run(
      `INSERT INTO plans(id, payload, group_id, creator_id, state) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, group_id = excluded.group_id,
       creator_id = excluded.creator_id, state = excluded.state, created_at = CURRENT_TIMESTAMP`,
      record.plan.id,
      JSON.stringify(record),
      record.plan.groupId,
      record.plan.creatorId,
      record.plan.state,
    );
  }

  async getReceipt(
    scope: string,
  ): Promise<{ fingerprint: string; receipt: SaveReceipt } | undefined> {
    const row = await this.get(
      "SELECT fingerprint, payload FROM receipts WHERE scope = ?",
      scope,
    );
    return row
      ? {
          fingerprint: String(row.fingerprint),
          receipt: JSON.parse(String(row.payload)) as SaveReceipt,
        }
      : undefined;
  }

  async publish(
    record: PlanRecord,
    scope: string,
    fingerprint: string,
    receipt: SaveReceipt,
  ): Promise<void> {
    await this.putPlan(record);
    await this.run(
      "INSERT INTO snapshots VALUES (?, ?, ?)",
      record.plan.id,
      receipt.version,
      JSON.stringify({ plan: record.plan, receipt }),
    );
    await this.run(
      "INSERT INTO receipts VALUES (?, ?, ?)",
      scope,
      fingerprint,
      JSON.stringify(receipt),
    );
  }

  async transaction<T>(work: (store: AppStore) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let begun = false;
    try {
      await client.query("BEGIN");
      begun = true;
      const result = await work(new SupabasePlanStore(this.pool, client));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      if (begun) await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export interface AppStore {
  exec(sql: string): Promise<void>;
  run(
    sql: string,
    ...args: unknown[]
  ): Promise<{
    changes?: number | bigint;
    rowCount?: number | null;
  }>;
  all<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    ...args: unknown[]
  ): Promise<T[]>;
  get<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    ...args: unknown[]
  ): Promise<T | undefined>;
  getPlan(id: string): PlanRecord | undefined | Promise<PlanRecord | undefined>;
  putPlan(record: PlanRecord): void | Promise<void>;
  getReceipt(
    scope: string,
  ):
    | { fingerprint: string; receipt: SaveReceipt }
    | undefined
    | Promise<{ fingerprint: string; receipt: SaveReceipt } | undefined>;
  publish(
    record: PlanRecord,
    scope: string,
    fingerprint: string,
    receipt: SaveReceipt,
  ): void | Promise<void>;
  transaction<T>(work: (store: AppStore) => Promise<T>): Promise<T>;
}
