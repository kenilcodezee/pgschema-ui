import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ZodError } from 'zod';
import { apiRouter } from './routes/api.js';
import { cleanupAllJobs } from './services/jobStore.js';

const PORT = Number(process.env.PORT ?? 4310);
const LAN_FLAG = process.argv.includes('--lan');
const HOST = process.env.HOST ?? (LAN_FLAG ? '0.0.0.0' : '127.0.0.1');
const PASSCODE = process.env.PGSCHEMA_UI_PASSCODE?.trim() || '';

const app = express();
app.use(express.json({ limit: '5mb' }));

if (PASSCODE) {
  app.use((req, res, next) => {
    if (req.path === '/api/health') {
      next();
      return;
    }
    const header = req.headers.authorization;
    if (header && header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      const provided = idx >= 0 ? decoded.slice(idx + 1) : '';
      const expectedBuf = Buffer.from(PASSCODE, 'utf8');
      const providedBuf = Buffer.from(provided, 'utf8');
      if (
        expectedBuf.length === providedBuf.length &&
        crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        next();
        return;
      }
    }
    res.setHeader('WWW-Authenticate', 'Basic realm="pgschema-ui"');
    res.status(401).send('Authentication required');
  });
}

app.use('/api', apiRouter);

// Serve built frontend when dist/ exists (works on Windows/macOS/Linux without NODE_ENV)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      });
      return;
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(500).json({ error: message });
  },
);

const server = app.listen(PORT, HOST, () => {
  console.log(`pgschema-ui listening at http://${HOST}:${PORT}`);
  if (HOST === '0.0.0.0') {
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      for (const info of entries ?? []) {
        if (info.family === 'IPv4' && !info.internal) {
          console.log(`  LAN URL: http://${info.address}:${PORT}`);
        }
      }
    }
  }
  if (PASSCODE) {
    console.log('  Access protection: Basic Auth enabled via PGSCHEMA_UI_PASSCODE');
  }
});

const shutdown = async () => {
  server.close();
  await cleanupAllJobs();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
