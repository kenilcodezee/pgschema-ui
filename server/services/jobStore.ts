import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CompareJobResult, DbConnectionInput, IgnoreConfig, RunnerMode } from '../types.js';

export interface StoredSchemaJob {
  schema: string;
  subDir: string;
  planPath: string;
  planHumanPath: string;
  migrationSqlPath: string;
  sourceSqlPath: string;
  targetSqlPath: string;
  hasChanges: boolean;
}

export interface StoredJob {
  jobId: string;
  jobDir: string;
  createdAtMs: number;
  runnerMode: RunnerMode;
  targetDb: Omit<DbConnectionInput, 'password'>;
  ignoreConfig?: Partial<IgnoreConfig>;
  schemas: StoredSchemaJob[];
  result: CompareJobResult;
  applyStatus: 'idle' | 'running' | 'succeeded' | 'failed';
  applyLogs: Array<{ ts: string; stream: 'info' | 'stdout' | 'stderr' | 'error' | 'done'; text: string }>;
  listeners: Set<(event: { ts: string; stream: 'info' | 'stdout' | 'stderr' | 'error' | 'done'; text: string }) => void>;
}

const jobs = new Map<string, StoredJob>();
const MAX_JOBS = 15;
const JOB_TTL_MS = 2 * 60 * 60 * 1000;

export async function createJobDirectory(jobId: string): Promise<string> {
  const dir = path.join(os.tmpdir(), 'pgschema-ui', jobId);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

export async function registerJob(job: StoredJob): Promise<void> {
  jobs.set(job.jobId, job);

  const now = Date.now();
  for (const existing of jobs.values()) {
    if (
      existing.jobId !== job.jobId &&
      existing.applyStatus !== 'running' &&
      now - existing.createdAtMs > JOB_TTL_MS
    ) {
      jobs.delete(existing.jobId);
      await fs.rm(existing.jobDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  if (jobs.size > MAX_JOBS) {
    const oldest = Array.from(jobs.values())
      .filter((j) => j.applyStatus !== 'running' && j.jobId !== job.jobId)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    while (jobs.size > MAX_JOBS && oldest.length > 0) {
      const victim = oldest.shift()!;
      jobs.delete(victim.jobId);
      await fs.rm(victim.jobDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export function getJob(jobId: string): StoredJob | undefined {
  return jobs.get(jobId);
}

export function emitJobLog(
  job: StoredJob,
  stream: 'info' | 'stdout' | 'stderr' | 'error' | 'done',
  text: string,
): void {
  const event = { ts: new Date().toISOString(), stream, text };
  job.applyLogs.push(event);
  for (const listener of job.listeners) {
    listener(event);
  }
}

export async function cleanupAllJobs(): Promise<void> {
  const dirs = Array.from(jobs.values()).map((j) => j.jobDir);
  jobs.clear();
  await Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }).catch(() => undefined)));
}
