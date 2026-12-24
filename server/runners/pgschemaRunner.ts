import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { IgnoreConfig, RunnerDetectionInfo, RunnerMode } from '../types.js';

const execFileAsync = promisify(execFile);

const CANDIDATE_PATHS = [
  'pgschema',
  '/opt/homebrew/bin/pgschema',
  '/usr/local/bin/pgschema',
  path.join(os.homedir(), '.local', 'bin', 'pgschema'),
];

async function probeBinary(cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 6000 });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const error = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (error.stdout ?? '').trim(),
      stderr: (error.stderr ?? error.message ?? '').trim(),
    };
  }
}

export async function resolveNativeBinary(): Promise<{ path: string; version: string } | null> {
  if (process.platform === 'win32') {
    return null;
  }
  for (const candidate of CANDIDATE_PATHS) {
    if (candidate.includes(path.sep)) {
      try {
        await fs.access(candidate, fs.constants.X_OK);
      } catch {
        continue;
      }
    }
    const res = await probeBinary(candidate, ['--version']);
    if (res.ok && res.stdout) {
      return { path: candidate, version: res.stdout.split('\n')[0].trim() };
    }
  }
  return null;
}

export async function detectRunners(): Promise<RunnerDetectionInfo> {
  const platform = process.platform;
  const nativeFound = await resolveNativeBinary();

  let wslInfo: RunnerDetectionInfo['runners']['wsl'] = {
    available: false,
    version: null,
    reason: platform === 'win32' ? 'WSL pgschema not detected' : 'WSL is only used on Windows',
  };

  if (platform === 'win32') {
    const wslDirect = await probeBinary('wsl', ['pgschema', '--version']);
    if (wslDirect.ok && wslDirect.stdout) {
      wslInfo = { available: true, version: wslDirect.stdout.split('\n')[0].trim() };
    } else {
      const wslLogin = await probeBinary('wsl', ['bash', '-lc', 'pgschema --version']);
      if (wslLogin.ok && wslLogin.stdout) {
        wslInfo = { available: true, version: wslLogin.stdout.split('\n')[0].trim() };
      } else {
        wslInfo.reason = wslDirect.stderr || wslLogin.stderr || 'pgschema not found inside WSL';
      }
    }
  }

  const dockerRes = await probeBinary('docker', ['--version']);
  const dockerInfo: RunnerDetectionInfo['runners']['docker'] = dockerRes.ok
    ? { available: true }
    : { available: false, reason: 'Docker CLI not installed' };

  let recommendedMode: RunnerMode = 'native';
  if (platform === 'win32') {
    recommendedMode = wslInfo.available ? 'wsl' : dockerInfo.available ? 'docker' : 'wsl';
  } else if (!nativeFound && dockerInfo.available) {
    recommendedMode = 'docker';
  }

  return {
    platform,
    recommendedMode,
    runners: {
      native: nativeFound
        ? { available: true, binaryPath: nativeFound.path, version: nativeFound.version }
        : {
            available: false,
            binaryPath: null,
            version: null,
            reason:
              platform === 'win32'
                ? 'Native Windows is unsupported by pgschema; use WSL2 or Docker'
                : 'pgschema binary not found in PATH, /opt/homebrew/bin, /usr/local/bin, or ~/.local/bin',
          },
      wsl: wslInfo,
      docker: dockerInfo,
    },
  };
}

const IGNORE_KEYS: Array<keyof IgnoreConfig> = [
  'schemas',
  'tables',
  'views',
  'functions',
  'procedures',
  'aggregates',
  'types',
  'sequences',
  'indexes',
  'constraints',
  'triggers',
  'privileges',
  'default_privileges',
];

function escapeTomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function mergeIgnoreSchemas(
  baseIgnore: Partial<IgnoreConfig> | undefined,
  extraIgnoredSchemas: string[],
): Partial<IgnoreConfig> | undefined {
  if (extraIgnoredSchemas.length === 0) return baseIgnore;
  const mergedSchemas = Array.from(
    new Set([...(baseIgnore?.schemas ?? []), ...extraIgnoredSchemas]),
  );
  return {
    ...(baseIgnore ?? {}),
    schemas: mergedSchemas,
  };
}

export function generatePgschemaToml(ignoreConfig?: Partial<IgnoreConfig>): string {
  if (!ignoreConfig) return '';
  const lines: string[] = [];

  for (const key of IGNORE_KEYS) {
    const patterns = ignoreConfig[key]?.map((p) => p.trim()).filter(Boolean) ?? [];
    if (patterns.length > 0) {
      lines.push(`${key} = [${patterns.map(escapeTomlString).join(', ')}]`);
    }
  }

  if (lines.length === 0) return '';
  return `[ignore]\n${lines.join('\n')}\n`;
}

export interface InvocationSpec {
  command: string;
  argv: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

function rewritePathForDocker(arg: string, jobDir: string): string {
  if (arg === jobDir) return '/workspace';
  if (arg.startsWith(jobDir + path.sep)) {
    const rel = path.relative(jobDir, arg).split(path.sep).join('/');
    return `/workspace/${rel}`;
  }
  return arg;
}

function rewriteHostForDocker(host: string): string {
  if (process.platform === 'linux') return host;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return 'host.docker.internal';
  }
  return host;
}

export async function buildPgschemaInvocation(opts: {
  mode: RunnerMode;
  args: string[];
  jobDir: string;
  extraEnv?: Record<string, string>;
}): Promise<InvocationSpec> {
  const { mode, args, jobDir, extraEnv = {} } = opts;

  if (mode === 'native') {
    const resolved = await resolveNativeBinary();
    if (!resolved) {
      throw new Error(
        'pgschema CLI was not found on this machine. Install it via Homebrew (brew install pgplex/pgschema/pgschema) or choose WSL2/Docker mode.',
      );
    }
    return {
      command: resolved.path,
      argv: args,
      cwd: jobDir,
      env: { ...process.env, ...extraEnv },
    };
  }

  if (mode === 'wsl') {
    const envKeys = Object.keys(extraEnv);
    const existingWslEnv = process.env.WSLENV ? process.env.WSLENV.split(':') : [];
    const mergedWslEnv = Array.from(new Set([...existingWslEnv, ...envKeys])).join(':');

    const wslArgs = args.map((arg) => {
      if (arg.startsWith(jobDir)) {
        const rel = path.relative(jobDir, arg).split(path.sep).join('/');
        return rel ? `./${rel}` : '.';
      }
      return arg;
    });

    return {
      command: 'wsl',
      argv: ['pgschema', ...wslArgs],
      cwd: jobDir,
      env: {
        ...process.env,
        ...extraEnv,
        ...(mergedWslEnv ? { WSLENV: mergedWslEnv } : {}),
      },
    };
  }

  // Docker mode
  const dockerArgs: string[] = ['run', '--rm', '-v', `${jobDir}:/workspace`, '-w', '/workspace'];
  if (process.platform === 'linux') {
    dockerArgs.push('--network', 'host');
  }
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value !== '') {
      dockerArgs.push('-e', `${key}=${value}`);
    }
  }
  dockerArgs.push('pgplex/pgschema:latest');

  for (let i = 0; i < args.length; i += 1) {
    const current = args[i];
    if ((current === '--host' || current === '--plan-host') && i + 1 < args.length) {
      dockerArgs.push(current, rewriteHostForDocker(args[i + 1]));
      i += 1;
      continue;
    }
    dockerArgs.push(rewritePathForDocker(current, jobDir));
  }

  return {
    command: 'docker',
    argv: dockerArgs,
    cwd: jobDir,
    env: process.env,
  };
}

export interface RunCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function runPgschemaCommand(opts: {
  mode: RunnerMode;
  args: string[];
  jobDir: string;
  extraEnv?: Record<string, string>;
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
}): Promise<RunCommandResult> {
  const invocation = await buildPgschemaInvocation(opts);
  const timeoutMs = opts.timeoutMs ?? 180_000;

  return new Promise<RunCommandResult>((resolve, reject) => {
    const child = spawn(invocation.command, invocation.argv, {
      cwd: invocation.cwd,
      env: invocation.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000);
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (opts.onStdoutLine) {
        stdoutBuf += text;
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.length > 0) opts.onStdoutLine(line);
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (opts.onStderrLine) {
        stderrBuf += text;
        const lines = stderrBuf.split(/\r?\n/);
        stderrBuf = lines.pop() ?? '';
        for (const line of lines) {
          if (line.length > 0) opts.onStderrLine(line);
        }
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to start ${invocation.command}: ${err.message}`));
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (opts.onStdoutLine && stdoutBuf.length > 0) opts.onStdoutLine(stdoutBuf);
      if (opts.onStderrLine && stderrBuf.length > 0) opts.onStderrLine(stderrBuf);
      if (timedOut) {
        reject(new Error(`pgschema command timed out after ${Math.round(timeoutMs / 1000)}s`));
        return;
      }
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
      });
    });
  });
}
