import { describe, expect, it } from 'vitest';
import {
  buildObjectDiffs,
  parseDumpedObjects,
  stripDumpCommentHeaders,
} from '../services/sqlObjectSplitter.js';

describe('sqlObjectSplitter', () => {
  const targetDump = `--
-- pgschema database dump
--

--
-- Name: users; Type: TABLE; Schema: -; Owner: -
--

CREATE TABLE IF NOT EXISTS users (
    id integer NOT NULL,
    old_col text
);

--
-- Name: legacy; Type: TABLE; Schema: -; Owner: -
--

CREATE TABLE IF NOT EXISTS legacy (
    id integer NOT NULL
);
`;

  const sourceDump = `--
-- pgschema database dump
--

--
-- Name: users; Type: TABLE; Schema: -; Owner: -
--

CREATE TABLE IF NOT EXISTS users (
    id integer NOT NULL,
    email text NOT NULL
);

--
-- Name: active_users; Type: VIEW; Schema: -; Owner: -
--

CREATE VIEW active_users AS SELECT id FROM users;
`;

  it('parses pgschema dump headers into objects', () => {
    const parsed = parseDumpedObjects(targetDump);
    expect(parsed.map((o) => `${o.objectType}:${o.name}`)).toEqual([
      'TABLE:users',
      'TABLE:legacy',
    ]);
  });

  it('builds added, modified, and removed object diffs', () => {
    const diffs = buildObjectDiffs('public', targetDump, sourceDump);
    const byName = Object.fromEntries(diffs.map((d) => [d.name, d]));
    expect(byName.legacy.status).toBe('removed');
    expect(byName.users.status).toBe('modified');
    expect(byName.active_users.status).toBe('added');
    expect(byName.users.unifiedDiff).toContain('-    old_col text');
    expect(byName.users.unifiedDiff).toContain('+    email text NOT NULL');
  });

  it('disambiguates standalone triggers on external tables and strips comment headers', () => {
    const multiTriggerDump = `--
-- Name: set_updated_at; Type: TRIGGER; Schema: -; Owner: -
--

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON external_users FOR EACH ROW EXECUTE FUNCTION touch();

--
-- Name: set_updated_at; Type: TRIGGER; Schema: -; Owner: -
--

CREATE OR REPLACE TRIGGER set_updated_at BEFORE UPDATE ON external_orders FOR EACH ROW EXECUTE FUNCTION touch();
`;
    const parsed = parseDumpedObjects(multiTriggerDump);
    expect(parsed.map((o) => o.name)).toEqual([
      'external_users.set_updated_at',
      'external_orders.set_updated_at',
    ]);

    const stripped = stripDumpCommentHeaders(multiTriggerDump);
    expect(stripped).not.toContain('-- Name:');
    expect(stripped).toContain('CREATE OR REPLACE TRIGGER set_updated_at');
  });

  it('consolidates constraints, indexes, RLS, policies, triggers, and grants into their parent table', () => {
    const tableDump = `--
-- Name: employee_work_details; Type: TABLE; Schema: -; Owner: -
--

CREATE TABLE IF NOT EXISTS employee_work_details (
    id uuid NOT NULL,
    employee_id uuid NOT NULL,
    CONSTRAINT employee_work_details_pkey PRIMARY KEY (id)
);

--
-- Name: employee_work_details_employee_id_fkey; Type: CONSTRAINT; Schema: -; Owner: -
--

ALTER TABLE employee_work_details ADD CONSTRAINT employee_work_details_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES employees(id);

--
-- Name: idx_employee_work_details_employee; Type: INDEX; Schema: -; Owner: -
--

CREATE INDEX IF NOT EXISTS idx_employee_work_details_employee ON employee_work_details (employee_id);

--
-- Name: employee_work_details; Type: RLS; Schema: -; Owner: -
--

ALTER TABLE employee_work_details ENABLE ROW LEVEL SECURITY;

--
-- Name: p_read; Type: POLICY; Schema: -; Owner: -
--

CREATE POLICY p_read ON employee_work_details FOR SELECT USING (true);

--
-- Name: trg_sync; Type: TRIGGER; Schema: -; Owner: -
--

CREATE TRIGGER trg_sync AFTER INSERT ON employee_work_details FOR EACH ROW EXECUTE FUNCTION sync_fn();

--
-- Name: employee_work_details; Type: PRIVILEGE; Schema: -; Owner: -
--

GRANT SELECT ON TABLE employee_work_details TO app_reader;
`;
    const parsed = parseDumpedObjects(tableDump);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].objectType).toBe('TABLE');
    expect(parsed[0].name).toBe('employee_work_details');
    expect(parsed[0].attachedCounts).toEqual({
      constraints: 1,
      indexes: 1,
      triggers: 1,
      policies: 1,
      hasRls: true,
      privileges: 1,
    });
    expect(parsed[0].ddl).toContain('-- Constraints & Foreign Keys');
    expect(parsed[0].ddl).toContain('-- Indexes');
    expect(parsed[0].ddl).toContain('-- Row-Level Security & Policies');
    expect(parsed[0].ddl).toContain('-- Table Triggers');
    expect(parsed[0].ddl).toContain('-- Privileges');
  });
});
