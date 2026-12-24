import { runPgschemaCommand } from '../runners/pgschemaRunner.js';
import type { ApplyRequest } from '../types.js';
import { emitJobLog, getJob } from './jobStore.js';

export function startApplyJob(req: ApplyRequest): { started: true; jobId: string } {
  const job = getJob(req.jobId);
  if (!job) {
    throw new Error(`Compare job "${req.jobId}" was not found or expired. Please run Compare again.`);
  }
  if (job.applyStatus === 'running') {
    throw new Error('Migration apply is already running for this job.');
  }

  const selectedNames = req.schemas && req.schemas.length > 0 ? new Set(req.schemas) : null;
  const targets = job.schemas.filter(
    (s) => s.hasChanges && (!selectedNames || selectedNames.has(s.schema)),
  );

  if (targets.length === 0) {
    throw new Error('No pending schema changes to apply.');
  }

  const highHazards = job.result.schemas
    .filter((s) => !selectedNames || selectedNames.has(s.schema))
    .flatMap((s) => s.hazards.filter((h) => h.severity === 'high'));

  if (highHazards.length > 0) {
    if (req.confirmDatabaseName !== job.targetDb.database) {
      throw new Error(
        `Destructive changes detected (${highHazards.length} high-risk step(s)). Confirm by entering exact target database name "${job.targetDb.database}".`,
      );
    }
  }

  job.applyStatus = 'running';
  job.applyLogs = [];

  const targetPassword = req.targetPassword ?? '';
  const extraEnv: Record<string, string> = {
    PGPASSWORD: targetPassword,
    PGAPPNAME: 'pgschema-ui',
  };
  if (job.targetDb.sslRootCertPath) extraEnv.PGSSLROOTCERT = job.targetDb.sslRootCertPath;
  if (job.targetDb.sslCertPath) extraEnv.PGSSLCERT = job.targetDb.sslCertPath;
  if (job.targetDb.sslKeyPath) extraEnv.PGSSLKEY = job.targetDb.sslKeyPath;

  void (async () => {
    try {
      emitJobLog(
        job,
        'info',
        `Starting pgschema apply on ${job.targetDb.host}:${job.targetDb.port}/${job.targetDb.database} (runner=${job.runnerMode}, lock-timeout=${req.lockTimeout || 'default'})`,
      );

      for (const item of targets) {
        emitJobLog(job, 'info', `--- Applying schema "${item.schema}" using ${item.planPath} ---`);

        const args = [
          'apply',
          '--host',
          job.targetDb.host,
          '--port',
          String(job.targetDb.port),
          '--db',
          job.targetDb.database,
          '--user',
          job.targetDb.user,
          '--sslmode',
          job.targetDb.sslmode,
          '--schema',
          item.schema,
          '--plan',
          item.planPath,
          '--auto-approve',
          '--no-color',
          '--application-name',
          'pgschema-ui',
          ...(req.lockTimeout ? ['--lock-timeout', req.lockTimeout] : []),
        ];

        const res = await runPgschemaCommand({
          mode: job.runnerMode,
          args,
          jobDir: item.subDir,
          extraEnv,
          timeoutMs: 600_000,
          onStdoutLine: (line) => emitJobLog(job, 'stdout', line),
          onStderrLine: (line) => emitJobLog(job, 'stderr', line),
        });

        if (res.exitCode !== 0) {
          job.applyStatus = 'failed';
          emitJobLog(
            job,
            'error',
            `Schema "${item.schema}" apply exited with code ${res.exitCode}.`,
          );
          emitJobLog(job, 'done', 'failed');
          return;
        }
      }

      job.applyStatus = 'succeeded';
      emitJobLog(job, 'info', 'All selected schema migrations applied successfully.');
      emitJobLog(job, 'done', 'succeeded');
    } catch (err) {
      job.applyStatus = 'failed';
      emitJobLog(job, 'error', err instanceof Error ? err.message : String(err));
      emitJobLog(job, 'done', 'failed');
    }
  })();

  return { started: true, jobId: job.jobId };
}
