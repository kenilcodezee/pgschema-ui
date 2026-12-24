import { describe, expect, it } from 'vitest';
import {
  buildPgschemaInvocation,
  generatePgschemaToml,
  mergeIgnoreSchemas,
} from '../runners/pgschemaRunner.js';
import { LockTimeoutSchema } from '../types.js';

describe('pgschemaRunner', () => {
  it('generates v2.0 pgschema.toml [ignore] section cleanly', () => {
    const toml = generatePgschemaToml({
      schemas: ['auth', 'storage'],
      tables: ['temp_*', '!temp_core'],
      views: [],
    });
    expect(toml).toBe(
      '[ignore]\nschemas = ["auth", "storage"]\ntables = ["temp_*", "!temp_core"]\n',
    );
    expect(generatePgschemaToml({})).toBe('');
  });

  it('never leaks passwords into CLI arguments across WSL and Docker modes', async () => {
    const secret = 'SuperSecret123!';
    const jobDir = '/tmp/pgschema-ui/test-job';

    const wslSpec = await buildPgschemaInvocation({
      mode: 'wsl',
      args: ['plan', '--host', 'localhost', '--db', 'mydb', '--file', `${jobDir}/source.sql`],
      jobDir,
      extraEnv: { PGPASSWORD: secret },
    });
    expect(wslSpec.command).toBe('wsl');
    expect(wslSpec.argv.join(' ')).not.toContain(secret);
    expect(wslSpec.argv).toContain('./source.sql');
    expect(wslSpec.env.PGPASSWORD).toBe(secret);
    expect(wslSpec.env.WSLENV).toContain('PGPASSWORD');

    const dockerSpec = await buildPgschemaInvocation({
      mode: 'docker',
      args: ['plan', '--host', 'localhost', '--db', 'mydb', '--file', `${jobDir}/source.sql`],
      jobDir,
      extraEnv: { PGPASSWORD: secret },
    });
    expect(dockerSpec.command).toBe('docker');
    expect(dockerSpec.argv).toContain('/workspace/source.sql');
    expect(dockerSpec.argv).toContain('-e');
    expect(dockerSpec.argv).toContain(`PGPASSWORD=${secret}`);
    expect(dockerSpec.argv).not.toContain('--password');
  });

  it('merges cross-schema ignore rules and validates lock_timeout strictly', () => {
    const merged = mergeIgnoreSchemas({ schemas: ['auth'], tables: ['tmp_*'] }, ['public', 'auth']);
    expect(merged?.schemas).toEqual(['auth', 'public']);
    expect(merged?.tables).toEqual(['tmp_*']);

    expect(LockTimeoutSchema.parse('30s')).toBe('30s');
    expect(LockTimeoutSchema.parse('500ms')).toBe('500ms');
    expect(LockTimeoutSchema.parse('')).toBe('');
    expect(() => LockTimeoutSchema.parse("30s'; DROP TABLE users; --")).toThrow();
  });
});
