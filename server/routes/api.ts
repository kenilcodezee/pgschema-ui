import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { Router } from 'express';
import { z } from 'zod';
import { detectRunners } from '../runners/pgschemaRunner.js';
import { startApplyJob } from '../services/applyService.js';
import { runCompareJob } from '../services/compareService.js';
import { getJob } from '../services/jobStore.js';
import {
  createMissingSchemas,
  listDatabases,
  listSchemas,
  testConnection,
} from '../services/postgresInspect.js';
import { deleteProfile, listProfiles, saveProfile } from '../services/profileStore.js';
import {
  ApplyRequestSchema,
  CompareRequestSchema,
  ConnectionProfileSchema,
  CreateSchemasRequestSchema,
  DbConnectionSchema,
} from '../types.js';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'pgschema-ui' });
});

apiRouter.get('/runners', async (_req, res, next) => {
  try {
    const info = await detectRunners();
    res.json(info);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/db/test', async (req, res, next) => {
  try {
    const conn = DbConnectionSchema.parse(req.body);
    const info = await testConnection(conn);
    res.json(info);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/db/databases', async (req, res, next) => {
  try {
    const conn = DbConnectionSchema.parse(req.body);
    const databases = await listDatabases(conn);
    res.json({ databases });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/db/schemas', async (req, res, next) => {
  try {
    const conn = DbConnectionSchema.parse(req.body);
    const schemas = await listSchemas(conn);
    res.json({ schemas });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/db/create-schemas', async (req, res, next) => {
  try {
    const parsed = CreateSchemasRequestSchema.parse(req.body);
    const created = await createMissingSchemas(parsed.targetDb, parsed.schemas);
    res.json({ created });
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/compare', async (req, res, next) => {
  try {
    const parsed = CompareRequestSchema.parse(req.body);
    const result = await runCompareJob(parsed);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

apiRouter.post('/apply', async (req, res, next) => {
  try {
    const parsed = ApplyRequestSchema.parse(req.body);
    const status = startApplyJob(parsed);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/jobs/:jobId/stream', (req, res) => {
  const job = getJob(req.params.jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (payload: unknown) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  for (const event of job.applyLogs) {
    send(event);
  }

  if (job.applyStatus === 'succeeded' || job.applyStatus === 'failed') {
    res.end();
    return;
  }

  const listener = (event: { ts: string; stream: string; text: string }) => {
    send(event);
    if (event.stream === 'done') {
      job.listeners.delete(listener);
      res.end();
    }
  };

  job.listeners.add(listener);
  req.on('close', () => {
    job.listeners.delete(listener);
  });
});

apiRouter.get('/jobs/:jobId/artifact/:schema/:kind', async (req, res, next) => {
  try {
    const job = getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }

    const schemaItem = job.schemas.find((s) => s.schema === req.params.schema);
    if (!schemaItem) {
      res.status(404).json({ error: 'Schema not found in job' });
      return;
    }

    const map: Record<string, { file: string; filename: string; type: string }> = {
      migration: {
        file: schemaItem.migrationSqlPath,
        filename: `${schemaItem.schema}_migration.sql`,
        type: 'application/sql; charset=utf-8',
      },
      plan: {
        file: schemaItem.planPath,
        filename: `${schemaItem.schema}_plan.json`,
        type: 'application/json; charset=utf-8',
      },
      human: {
        file: schemaItem.planHumanPath,
        filename: `${schemaItem.schema}_plan.txt`,
        type: 'text/plain; charset=utf-8',
      },
      source: {
        file: schemaItem.sourceSqlPath,
        filename: `${schemaItem.schema}_source.sql`,
        type: 'application/sql; charset=utf-8',
      },
      target: {
        file: schemaItem.targetSqlPath,
        filename: `${schemaItem.schema}_target.sql`,
        type: 'application/sql; charset=utf-8',
      },
    };

    const meta = map[req.params.kind];
    if (!meta) {
      res.status(400).json({ error: 'Invalid artifact kind' });
      return;
    }

    const content = await fs.readFile(meta.file, 'utf8');
    res.setHeader('Content-Type', meta.type);
    res.setHeader('Content-Disposition', `attachment; filename="${meta.filename}"`);
    res.send(content);
  } catch (err) {
    next(err);
  }
});

apiRouter.get('/profiles', async (_req, res, next) => {
  try {
    const profiles = await listProfiles();
    res.json({ profiles });
  } catch (err) {
    next(err);
  }
});

const SaveProfileInput = ConnectionProfileSchema.omit({ id: true }).extend({
  id: z.string().trim().optional(),
});

apiRouter.post('/profiles', async (req, res, next) => {
  try {
    const parsed = SaveProfileInput.parse(req.body);
    const profiles = await saveProfile({
      ...parsed,
      id: parsed.id || crypto.randomUUID(),
    });
    res.json({ profiles });
  } catch (err) {
    next(err);
  }
});

apiRouter.delete('/profiles/:id', async (req, res, next) => {
  try {
    const profiles = await deleteProfile(req.params.id);
    res.json({ profiles });
  } catch (err) {
    next(err);
  }
});
