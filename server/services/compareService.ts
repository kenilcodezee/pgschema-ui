import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  generatePgschemaToml,
  mergeIgnoreSchemas,
  resolveNativeBinary,
  runPgschemaCommand,
} from '../runners/pgschemaRunner.js';
import type {
  CompareJobResult,
  CompareRequest,
  DbConnectionInput,
  PgschemaPlanJson,
  SchemaCompareResult,
} from '../types.js';
import { createJobDirectory, registerJob, type StoredSchemaJob } from './jobStore.js';
import { detectHazards, summarizePlan } from './planAnalyzer.js';
import { runPreflightCheck } from './postgresInspect.js';
import { buildObjectDiffs, stripDumpCommentHeaders } from './sqlObjectSplitter.js';

function sanitizeErrorText(text: string, passwords: string[]): string {
  let clean = text;
  for (const pwd of passwords) {
    if (pwd) {
      clean = clean.split(pwd).join('***');
    }
  }
  return clean.trim();
}

function buildConnArgs(conn: DbConnectionInput, schema: string): string[] {
  return [
    '--host',
    conn.host,
    '--port',
    String(conn.port),
    '--db',
    conn.database,
    '--user',
    conn.user,
    '--sslmode',
    conn.sslmode,
    '--schema',
    schema,
  ];
}

function buildPlanDbArgs(planDb?: DbConnectionInput): string[] {
  if (!planDb) return [];
  return [
    '--plan-host',
    planDb.host,
    '--plan-port',
    String(planDb.port),
    '--plan-db',
    planDb.database,
    '--plan-user',
    planDb.user,
    '--plan-sslmode',
    planDb.sslmode,
  ];
}

function buildPgEnv(conn: DbConnectionInput, planDb?: DbConnectionInput): Record<string, string> {
  const env: Record<string, string> = {
    PGPASSWORD: conn.password,
    PGAPPNAME: 'pgschema-ui',
  };
  if (conn.sslRootCertPath) env.PGSSLROOTCERT = conn.sslRootCertPath;
  if (conn.sslCertPath) env.PGSSLCERT = conn.sslCertPath;
  if (conn.sslKeyPath) env.PGSSLKEY = conn.sslKeyPath;
  if (planDb?.password) env.PGSCHEMA_PLAN_PASSWORD = planDb.password;
  return env;
}

function parseWarningLines(stderr: string, passwords: string[]): string[] {
  if (!stderr.trim()) return [];
  const cleaned = sanitizeErrorText(stderr, passwords);
  return cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function safeDirSlug(schema: string, index: number): string {
  const safe = schema.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${index}_${safe || 'schema'}`;
}

export async function runCompareJob(input: CompareRequest): Promise<CompareJobResult> {
  const jobId = crypto.randomUUID();
  const jobDir = await createJobDirectory(jobId);

  const passwords = [
    input.sourceDb?.password ?? '',
    input.targetDb.password,
    input.externalPlanDb?.password ?? '',
  ];

  const preflight = await runPreflightCheck({
    sourceDb: input.sourceMode === 'database' ? input.sourceDb : undefined,
    targetDb: input.targetDb,
    schemas: input.schemas,
    hasExternalPlanDb: Boolean(input.externalPlanDb),
  });

  let pgschemaVersion = '2.0.2';
  if (input.runnerMode === 'native') {
    const bin = await resolveNativeBinary();
    if (bin?.version) pgschemaVersion = bin.version;
  }

  const schemaResults: SchemaCompareResult[] = [];
  const storedSchemas: StoredSchemaJob[] = [];

  for (let i = 0; i < input.schemas.length; i += 1) {
    const schema = input.schemas[i];
    const subDir = path.join(jobDir, safeDirSlug(schema, i));
    await fs.mkdir(subDir, { recursive: true });

    // Per-schema pgschema.toml: includes user's ignore rules plus optional
    // auto-stubbing of other Target DB schemas so cross-schema FKs resolve cleanly.
    const extraIgnoredSchemas = input.autoStubCrossSchemaFks
      ? preflight.allTargetSchemas.filter((s) => s !== schema)
      : [];
    const effectiveIgnore = mergeIgnoreSchemas(input.ignoreConfig, extraIgnoredSchemas);
    const tomlContent = generatePgschemaToml(effectiveIgnore);
    if (tomlContent) {
      await fs.writeFile(path.join(subDir, 'pgschema.toml'), tomlContent, 'utf8');
    }

    const sourceSqlPath = path.join(subDir, 'source.sql');
    const sourceDownloadPath = path.join(subDir, 'source.download.sql');
    const targetSqlPath = path.join(subDir, 'target.sql');
    const targetDownloadPath = path.join(subDir, 'target.download.sql');
    const planJsonPath = path.join(subDir, 'plan.json');
    const migrationSqlPath = path.join(subDir, 'migration.sql');
    const planHumanPath = path.join(subDir, 'plan.txt');

    const warningsSet = new Set<string>();

    // Always dump WITH comments internally so sqlObjectSplitter parses every object cleanly;
    // strip headers for download only if user enabled noComments.
    let sourceSql = '';
    if (input.sourceMode === 'database' && input.sourceDb) {
      const dumpArgs = [
        'dump',
        ...buildConnArgs(input.sourceDb, schema),
        ...(input.qualifySchema ? ['--qualify-schema'] : []),
      ];
      const dumpRes = await runPgschemaCommand({
        mode: input.runnerMode,
        args: dumpArgs,
        jobDir: subDir,
        extraEnv: buildPgEnv(input.sourceDb),
      });
      for (const w of parseWarningLines(dumpRes.stderr, passwords)) warningsSet.add(w);
      if (dumpRes.exitCode !== 0) {
        const msg = sanitizeErrorText(dumpRes.stderr || dumpRes.stdout, passwords);
        throw new Error(`Failed to dump source schema "${schema}": ${msg}`);
      }
      sourceSql = dumpRes.stdout;
      await fs.writeFile(sourceSqlPath, sourceSql, 'utf8');
    } else {
      sourceSql = input.sourceSql ?? '';
      await fs.writeFile(sourceSqlPath, sourceSql, 'utf8');
    }

    const targetSchemaExisted = !preflight.missingTargetSchemas.includes(schema);
    let targetSql = '';
    if (targetSchemaExisted) {
      const tgtDumpArgs = [
        'dump',
        ...buildConnArgs(input.targetDb, schema),
        ...(input.qualifySchema ? ['--qualify-schema'] : []),
      ];
      const tgtDumpRes = await runPgschemaCommand({
        mode: input.runnerMode,
        args: tgtDumpArgs,
        jobDir: subDir,
        extraEnv: buildPgEnv(input.targetDb),
      });
      for (const w of parseWarningLines(tgtDumpRes.stderr, passwords)) warningsSet.add(w);
      if (tgtDumpRes.exitCode === 0) {
        targetSql = tgtDumpRes.stdout;
      }
    }
    await fs.writeFile(targetSqlPath, targetSql, 'utf8');

    const sourceForDownload = input.noComments ? stripDumpCommentHeaders(sourceSql) : sourceSql;
    const targetForDownload = input.noComments ? stripDumpCommentHeaders(targetSql) : targetSql;
    await fs.writeFile(sourceDownloadPath, sourceForDownload, 'utf8');
    await fs.writeFile(targetDownloadPath, targetForDownload, 'utf8');

    const planArgs = [
      'plan',
      ...buildConnArgs(input.targetDb, schema),
      ...buildPlanDbArgs(input.externalPlanDb),
      '--file',
      sourceSqlPath,
      '--output-json',
      planJsonPath,
      '--output-sql',
      migrationSqlPath,
      '--output-human',
      planHumanPath,
      '--no-color',
    ];

    const planRes = await runPgschemaCommand({
      mode: input.runnerMode,
      args: planArgs,
      jobDir: subDir,
      extraEnv: buildPgEnv(input.targetDb, input.externalPlanDb),
    });

    for (const w of parseWarningLines(planRes.stderr, passwords)) warningsSet.add(w);

    if (planRes.exitCode !== 0) {
      let msg = sanitizeErrorText(planRes.stderr || planRes.stdout, passwords);
      if (msg.includes('stub for ignored table') && /type\s+"[^"]+"\s+does not exist/i.test(msg)) {
        msg +=
          '\n\nActionable Hint: An ignored cross-schema FK target table uses a custom PostgreSQL TYPE/ENUM/DOMAIN that pgschema embedded stubbing does not recreate. Enable External Plan DB (--plan-host) in Advanced Options pointing to a database where that schema/type exists.';
      }
      throw new Error(`Failed to plan schema "${schema}": ${msg}`);
    }

    const planRaw = await fs.readFile(planJsonPath, 'utf8');
    const planJson = JSON.parse(planRaw) as PgschemaPlanJson;
    if (planJson.pgschema_version) {
      pgschemaVersion = planJson.pgschema_version;
    }

    const migrationSql = await fs.readFile(migrationSqlPath, 'utf8').catch(() => '');
    const humanPlan = await fs.readFile(planHumanPath, 'utf8').catch(() => '');

    const hasChanges = (planJson.groups ?? []).some((g) => (g.steps ?? []).length > 0);
    const summary = summarizePlan(planJson);
    const hazards = detectHazards(planJson);
    const objectDiffs = buildObjectDiffs(schema, targetSql, sourceSql);

    schemaResults.push({
      schema,
      targetSchemaExisted,
      hasChanges,
      planJson,
      summary,
      hazards,
      pgschemaWarnings: Array.from(warningsSet),
      humanPlan,
      migrationSql,
      sourceSql: sourceForDownload,
      targetSql: targetForDownload,
      objectDiffs,
    });

    storedSchemas.push({
      schema,
      subDir,
      planPath: planJsonPath,
      planHumanPath,
      migrationSqlPath,
      sourceSqlPath: sourceDownloadPath,
      targetSqlPath: targetDownloadPath,
      hasChanges,
    });
  }

  const totalChanges = schemaResults.reduce((acc, s) => acc + s.summary.total, 0);
  const highHazardCount = schemaResults.reduce(
    (acc, s) => acc + s.hazards.filter((h) => h.severity === 'high').length,
    0,
  );

  const result: CompareJobResult = {
    jobId,
    createdAt: new Date().toISOString(),
    runnerMode: input.runnerMode,
    pgschemaVersion,
    sourceMode: input.sourceMode,
    targetDisplay: {
      host: input.targetDb.host,
      port: input.targetDb.port,
      database: input.targetDb.database,
      user: input.targetDb.user,
      sslmode: input.targetDb.sslmode,
    },
    preflight,
    totalChanges,
    highHazardCount,
    schemas: schemaResults,
  };

  const { password: _omitted, ...safeTarget } = input.targetDb;
  await registerJob({
    jobId,
    jobDir,
    createdAtMs: Date.now(),
    runnerMode: input.runnerMode,
    targetDb: safeTarget,
    ignoreConfig: input.ignoreConfig,
    schemas: storedSchemas,
    result,
    applyStatus: 'idle',
    applyLogs: [],
    listeners: new Set(),
  });

  return result;
}
