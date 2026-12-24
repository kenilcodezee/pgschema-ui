import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveNativeBinary } from '../runners/pgschemaRunner.js';
import { startApplyJob } from '../services/applyService.js';
import { runCompareJob } from '../services/compareService.js';
import { getJob } from '../services/jobStore.js';
import type { DbConnectionInput } from '../types.js';

const runSuffix = crypto.randomBytes(4).toString('hex');
const SRC_DB = `pgschema_ui_test_src_${runSuffix}`;
const TGT_DB = `pgschema_ui_test_tgt_${runSuffix}`;
const PG_USER = process.env.PGUSER || process.env.USER || 'apple';

const adminConn = {
  host: '127.0.0.1',
  port: 5432,
  database: 'postgres',
  user: PG_USER,
};

function makeConn(database: string): DbConnectionInput {
  return {
    host: '127.0.0.1',
    port: 5432,
    database,
    user: PG_USER,
    password: '',
    sslmode: 'disable',
  };
}

async function execSql(database: string, sql: string) {
  const pool = new Pool({ ...adminConn, database });
  try {
    await pool.query(sql);
  } finally {
    await pool.end();
  }
}

describe('live PostgreSQL compare & apply integration', () => {
  beforeAll(async () => {
    const bin = await resolveNativeBinary();
    if (!bin) {
      throw new Error('pgschema native binary is required for integration test');
    }

    await execSql('postgres', `CREATE DATABASE "${SRC_DB}"`);
    await execSql('postgres', `CREATE DATABASE "${TGT_DB}"`);

    // Source DB: modern PG 14+ objects (enum, generated column, trigger, function, view, RLS policy)
    await execSql(
      SRC_DB,
      `
      CREATE SCHEMA app;
      CREATE TYPE order_status AS ENUM ('pending', 'paid', 'cancelled');

      CREATE TABLE customers (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        email TEXT NOT NULL UNIQUE
      );

      CREATE TABLE orders (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        status order_status NOT NULL DEFAULT 'pending',
        qty INTEGER NOT NULL,
        unit_price_cents INTEGER NOT NULL,
        total_cents INTEGER GENERATED ALWAYS AS (qty * unit_price_cents) STORED,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE app.customer_events (
        id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        customer_id INTEGER NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
        event_name TEXT NOT NULL
      );

      CREATE INDEX idx_orders_status ON orders(status);

      CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
      BEGIN
        NEW.updated_at := now();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER trg_orders_touch
        BEFORE UPDATE ON orders
        FOR EACH ROW
        EXECUTE FUNCTION touch_updated_at();

      CREATE VIEW paid_orders AS
        SELECT id, total_cents FROM orders WHERE status = 'paid';

      ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
      CREATE POLICY orders_read_all ON orders FOR SELECT USING (true);
      `,
    );

    // Target DB: older subset + destructive extras (legacy_col and legacy_notes table)
    await execSql(
      TGT_DB,
      `
      CREATE SCHEMA app;
      CREATE TYPE order_status AS ENUM ('pending', 'paid');

      CREATE TABLE customers (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        email TEXT NOT NULL
      );

      CREATE TABLE orders (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        status order_status NOT NULL DEFAULT 'pending',
        qty INTEGER NOT NULL,
        unit_price_cents INTEGER NOT NULL,
        legacy_col TEXT,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE legacy_notes (
        id SERIAL PRIMARY KEY,
        note TEXT
      );
      `,
    );
  }, 30000);

  afterAll(async () => {
    await execSql('postgres', `DROP DATABASE IF EXISTS "${SRC_DB}" WITH (FORCE)`);
    await execSql('postgres', `DROP DATABASE IF EXISTS "${TGT_DB}" WITH (FORCE)`);
  }, 30000);

  it('compares multi-schema cross-FKs, blocks unsafe apply without DB name confirm, and migrates cleanly', async () => {
    const compare = await runCompareJob({
      runnerMode: 'native',
      sourceMode: 'database',
      sourceDb: makeConn(SRC_DB),
      targetDb: makeConn(TGT_DB),
      schemas: ['public', 'app'],
      qualifySchema: false,
      noComments: true,
      autoStubCrossSchemaFks: true,
    });

    expect(compare.totalChanges).toBeGreaterThan(0);
    expect(compare.highHazardCount).toBeGreaterThan(0);
    const pub = compare.schemas.find((s) => s.schema === 'public')!;
    const app = compare.schemas.find((s) => s.schema === 'app')!;
    expect(pub.hasChanges).toBe(true);
    expect(app.hasChanges).toBe(true);
    expect(app.migrationSql).toContain('customer_events');
    // Even with noComments: true, objectDiffs still parse cleanly
    expect(pub.objectDiffs.some((d) => d.name === 'legacy_notes' && d.status === 'removed')).toBe(true);
    expect(pub.objectDiffs.some((d) => d.name === 'paid_orders' && d.status === 'added')).toBe(true);
    expect(pub.sourceSql).not.toContain('-- Name:');

    // Should refuse apply when confirmation database name is missing/wrong
    expect(() =>
      startApplyJob({
        jobId: compare.jobId,
        schemas: ['public', 'app'],
        lockTimeout: '10s',
        confirmDatabaseName: 'wrong_db',
      }),
    ).toThrow(/Confirm by entering exact target database name/);

    // Apply with valid confirmation across both schemas
    startApplyJob({
      jobId: compare.jobId,
      schemas: ['public', 'app'],
      lockTimeout: '10s',
      confirmDatabaseName: TGT_DB,
    });

    const job = getJob(compare.jobId)!;
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Apply timed out')), 30000);
      const check = () => {
        if (job.applyStatus === 'succeeded') {
          clearTimeout(timeout);
          resolve();
        } else if (job.applyStatus === 'failed') {
          clearTimeout(timeout);
          reject(new Error(`Apply failed: ${job.applyLogs.map((l) => l.text).join('\n')}`));
        }
      };
      check();
      job.listeners.add(() => check());
    });

    // Re-compare should now show zero changes across both schemas
    const afterCompare = await runCompareJob({
      runnerMode: 'native',
      sourceMode: 'database',
      sourceDb: makeConn(SRC_DB),
      targetDb: makeConn(TGT_DB),
      schemas: ['public', 'app'],
      qualifySchema: false,
      noComments: false,
      autoStubCrossSchemaFks: true,
    });

    expect(afterCompare.totalChanges).toBe(0);
    expect(afterCompare.schemas.every((s) => !s.hasChanges)).toBe(true);

    // Clean up temporary job directories created during test
    await fs.rm(job.jobDir, { recursive: true, force: true });
    const afterJob = getJob(afterCompare.jobId);
    if (afterJob) {
      await fs.rm(afterJob.jobDir, { recursive: true, force: true });
    }
  }, 60000);
});
