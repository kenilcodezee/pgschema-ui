import { describe, expect, it } from 'vitest';
import { detectHazards, summarizePlan } from '../services/planAnalyzer.js';
import type { PgschemaPlanJson } from '../types.js';

describe('planAnalyzer', () => {
  const samplePlan: PgschemaPlanJson = {
    version: '1.0.0',
    pgschema_version: '2.0.2',
    created_at: '2026-12-24T10:00:00Z',
    source_fingerprint: { hash: 'abc123' },
    groups: [
      {
        steps: [
          {
            sql: 'CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY);',
            type: 'table',
            operation: 'create',
            path: 'public.users',
          },
          {
            sql: 'ALTER TABLE orders ADD COLUMN note TEXT;',
            type: 'table.column',
            operation: 'create',
            path: 'public.orders.note',
          },
          {
            sql: 'ALTER TABLE orders ADD COLUMN company_id UUID NOT NULL;',
            type: 'table.column',
            operation: 'create',
            path: 'public.orders.company_id',
          },
          {
            sql: 'ALTER TABLE orders DROP COLUMN legacy_code;',
            type: 'table.column',
            operation: 'drop',
            path: 'public.orders.legacy_code',
          },
          {
            sql: 'DROP TABLE old_logs;',
            type: 'table',
            operation: 'drop',
            path: 'public.old_logs',
          },
        ],
      },
      {
        steps: [
          {
            sql: 'CREATE INDEX CONCURRENTLY idx_users_id ON users(id);',
            type: 'index',
            operation: 'create',
            path: 'public.idx_users_id',
          },
          {
            sql: "SELECT true AS done;",
            directive: { type: 'wait', message: 'Waiting for index build' },
          },
        ],
      },
    ],
  };

  it('summarizes v2.0.2 groups and steps accurately', () => {
    const summary = summarizePlan(samplePlan);
    expect(summary.add).toBe(2); // users + idx_users_id
    expect(summary.change).toBe(1); // orders (sub-resource)
    expect(summary.destroy).toBe(1); // old_logs
    expect(summary.total).toBe(4);
    expect(summary.byType.tables).toEqual({ add: 1, change: 1, destroy: 1 });
    expect(summary.byType.indexes).toEqual({ add: 1, change: 0, destroy: 0 });
  });

  it('detects high, medium, and operational hazards', () => {
    const hazards = detectHazards(samplePlan);
    const codes = hazards.map((h) => h.code);
    expect(codes).toContain('DROP_COLUMN');
    expect(codes).toContain('DROP_TABLE');
    expect(codes).toContain('ADD_NOT_NULL_NO_DEFAULT');
    expect(codes).toContain('CONCURRENT_OP');
    expect(codes).toContain('WAIT_DIRECTIVE');
    expect(hazards.filter((h) => h.severity === 'high')).toHaveLength(2);
  });
});
