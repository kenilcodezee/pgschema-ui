import fs from 'node:fs/promises';
import { Pool } from 'pg';
import type { DbConnectionInput, PreflightExtension, PreflightReport } from '../types.js';

const CONTRIB_EXTENSIONS = new Set([
  'plpgsql',
  'adminpack',
  'amcheck',
  'autoinc',
  'bloom',
  'btree_gin',
  'btree_gist',
  'citext',
  'cube',
  'dblink',
  'dict_int',
  'dict_xsyn',
  'earthdistance',
  'file_fdw',
  'fuzzystrmatch',
  'hstore',
  'intagg',
  'intarray',
  'isn',
  'lo',
  'ltree',
  'moddatetime',
  'old_snapshot',
  'pageinspect',
  'pg_buffercache',
  'pg_freespacemap',
  'pg_prewarm',
  'pg_stat_statements',
  'pg_surgery',
  'pg_trgm',
  'pg_visibility',
  'pg_walinspect',
  'pgcrypto',
  'pgrowlocks',
  'pgstattuple',
  'postgres_fdw',
  'refint',
  'seg',
  'sslinfo',
  'tablefunc',
  'tcn',
  'tsm_system_rows',
  'tsm_system_time',
  'unaccent',
  'uuid-ossp',
  'xml2',
]);

async function mapSslOption(
  conn: DbConnectionInput,
): Promise<boolean | { rejectUnauthorized: boolean; ca?: string; cert?: string; key?: string }> {
  switch (conn.sslmode) {
    case 'disable':
      return false;
    case 'allow':
    case 'prefer':
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify-ca':
    case 'verify-full': {
      const tls: { rejectUnauthorized: boolean; ca?: string; cert?: string; key?: string } = {
        rejectUnauthorized: true,
      };
      if (conn.sslRootCertPath) {
        tls.ca = await fs.readFile(conn.sslRootCertPath, 'utf8');
      }
      if (conn.sslCertPath) {
        tls.cert = await fs.readFile(conn.sslCertPath, 'utf8');
      }
      if (conn.sslKeyPath) {
        tls.key = await fs.readFile(conn.sslKeyPath, 'utf8');
      }
      return tls;
    }
  }
}

async function withPgClient<T>(
  conn: DbConnectionInput,
  fn: (client: import('pg').PoolClient) => Promise<T>,
): Promise<T> {
  const ssl = await mapSslOption(conn);
  const pool = new Pool({
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user: conn.user,
    password: conn.password || undefined,
    ssl,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 5000,
    max: 1,
  });

  try {
    const client = await pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

export async function testConnection(conn: DbConnectionInput): Promise<{
  ok: true;
  serverVersion: string;
  majorVersion: number;
  currentUser: string;
  isSuperuser: boolean;
  latencyMs: number;
  supportedByPgschema: boolean;
}> {
  const started = Date.now();
  return withPgClient(conn, async (client) => {
    const res = await client.query<{
      server_version: string;
      server_version_num: string;
      current_user: string;
      is_superuser: boolean;
    }>(`
      SELECT
        current_setting('server_version') AS server_version,
        current_setting('server_version_num') AS server_version_num,
        current_user,
        (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser
    `);
    const row = res.rows[0];
    const versionNum = Number.parseInt(row.server_version_num, 10);
    const majorVersion = Math.floor(versionNum / 10000);
    return {
      ok: true,
      serverVersion: row.server_version,
      majorVersion,
      currentUser: row.current_user,
      isSuperuser: Boolean(row.is_superuser),
      latencyMs: Date.now() - started,
      supportedByPgschema: majorVersion >= 14 && majorVersion <= 18,
    };
  });
}

export async function listDatabases(conn: DbConnectionInput): Promise<string[]> {
  return withPgClient(conn, async (client) => {
    const res = await client.query<{ datname: string }>(`
      SELECT datname
      FROM pg_database
      WHERE datistemplate = false
      ORDER BY datname ASC
    `);
    return res.rows.map((r) => r.datname);
  });
}

export async function listSchemas(conn: DbConnectionInput): Promise<string[]> {
  return withPgClient(conn, async (client) => {
    const res = await client.query<{ nspname: string }>(`
      SELECT nspname
      FROM pg_namespace
      WHERE nspname NOT LIKE 'pg_%'
        AND nspname <> 'information_schema'
      ORDER BY (nspname = 'public') DESC, nspname ASC
    `);
    return res.rows.map((r) => r.nspname);
  });
}

export async function createMissingSchemas(
  conn: DbConnectionInput,
  schemas: string[],
): Promise<string[]> {
  return withPgClient(conn, async (client) => {
    const created: string[] = [];
    for (const schema of schemas) {
      const quoted = `"${schema.replace(/"/g, '""')}"`;
      await client.query(`CREATE SCHEMA IF NOT EXISTS ${quoted}`);
      created.push(schema);
    }
    return created;
  });
}

export async function runPreflightCheck(opts: {
  sourceDb?: DbConnectionInput;
  targetDb: DbConnectionInput;
  schemas: string[];
  hasExternalPlanDb: boolean;
}): Promise<PreflightReport> {
  const warnings: string[] = [];

  let sourceMajorVersion: number | null = null;
  if (opts.sourceDb) {
    const srcInfo = await testConnection(opts.sourceDb);
    sourceMajorVersion = srcInfo.majorVersion;
    if (sourceMajorVersion < 14) {
      warnings.push(
        `Source PostgreSQL is v${sourceMajorVersion}. pgschema embedded engine supports PostgreSQL 14–18.`,
      );
    }
  }

  const tgtInfo = await testConnection(opts.targetDb);
  const targetMajorVersion = tgtInfo.majorVersion;
  if (targetMajorVersion < 14) {
    warnings.push(
      `Target PostgreSQL is v${targetMajorVersion}. pgschema embedded engine supports PostgreSQL 14–18.`,
    );
  }
  if (targetMajorVersion > 18) {
    warnings.push(
      `Target PostgreSQL is v${targetMajorVersion}. Embedded planner only supports 14–18; configure External Plan DB (--plan-host) if needed.`,
    );
  }
  if (sourceMajorVersion !== null && sourceMajorVersion > targetMajorVersion) {
    warnings.push(
      `Source PostgreSQL (v${sourceMajorVersion}) is newer than Target PostgreSQL (v${targetMajorVersion}). Verify dumped syntax is compatible with v${targetMajorVersion}.`,
    );
  }

  const targetInspection = await withPgClient(opts.targetDb, async (client) => {
    const allSchemaRes = await client.query<{ nspname: string }>(`
      SELECT nspname
      FROM pg_namespace
      WHERE nspname NOT LIKE 'pg_%'
        AND nspname <> 'information_schema'
      ORDER BY nspname ASC
    `);

    const extRes = await client.query<{
      extname: string;
      nspname: string;
      extversion: string;
    }>(`
      SELECT e.extname, n.nspname, e.extversion
      FROM pg_extension e
      JOIN pg_namespace n ON n.oid = e.extnamespace
      ORDER BY e.extname ASC
    `);

    const allTargetSchemas = allSchemaRes.rows.map((r) => r.nspname);
    return {
      allTargetSchemas,
      existingSchemas: new Set(allTargetSchemas),
      extensions: extRes.rows.map<PreflightExtension>((r) => ({
        name: r.extname,
        schema: r.nspname,
        version: r.extversion,
        isContrib: CONTRIB_EXTENSIONS.has(r.extname),
      })),
    };
  });

  const missingTargetSchemas = opts.schemas.filter((s) => !targetInspection.existingSchemas.has(s));
  if (missingTargetSchemas.length > 0) {
    warnings.push(
      `Target database is missing schema(s): ${missingTargetSchemas.join(', ')}. pgschema does not emit CREATE SCHEMA; create them on Target before planning/applying.`,
    );
  }

  const nonContribExtensions = targetInspection.extensions.filter((e) => !e.isContrib);
  if (nonContribExtensions.length > 0 && !opts.hasExternalPlanDb) {
    warnings.push(
      `Target uses non-contrib extension(s): ${nonContribExtensions.map((e) => e.name).join(', ')}. If your schema uses their types/functions, configure an External Plan DB (--plan-host) in Advanced Options.`,
    );
  }

  return {
    sourceMajorVersion,
    targetMajorVersion,
    allTargetSchemas: targetInspection.allTargetSchemas,
    missingTargetSchemas,
    targetExtensions: targetInspection.extensions,
    nonContribExtensions,
    warnings,
  };
}
