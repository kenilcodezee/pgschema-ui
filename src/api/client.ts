import type {
  CompareJobResult,
  ConnectionProfile,
  DbConnectionForm,
  DbTestResult,
  IgnoreConfigForm,
  RunnerDetectionInfo,
  RunnerMode,
} from '../types/api';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fetchRunners(): Promise<RunnerDetectionInfo> {
  return requestJson<RunnerDetectionInfo>('/api/runners');
}

export function testDbConnection(conn: DbConnectionForm): Promise<DbTestResult> {
  return requestJson<DbTestResult>('/api/db/test', {
    method: 'POST',
    body: JSON.stringify(conn),
  });
}

export async function fetchDatabases(conn: DbConnectionForm): Promise<string[]> {
  const data = await requestJson<{ databases: string[] }>('/api/db/databases', {
    method: 'POST',
    body: JSON.stringify(conn),
  });
  return data.databases;
}

export async function fetchSchemas(conn: DbConnectionForm): Promise<string[]> {
  const data = await requestJson<{ schemas: string[] }>('/api/db/schemas', {
    method: 'POST',
    body: JSON.stringify(conn),
  });
  return data.schemas;
}

export function runCompare(payload: {
  runnerMode: RunnerMode;
  sourceMode: 'database' | 'sql';
  sourceDb?: DbConnectionForm;
  sourceSql?: string;
  targetDb: DbConnectionForm;
  schemas: string[];
  qualifySchema: boolean;
  noComments: boolean;
  autoStubCrossSchemaFks: boolean;
  ignoreConfig?: Partial<IgnoreConfigForm>;
  externalPlanDb?: DbConnectionForm;
}): Promise<CompareJobResult> {
  return requestJson<CompareJobResult>('/api/compare', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createTargetSchemas(
  targetDb: DbConnectionForm,
  schemas: string[],
): Promise<{ created: string[] }> {
  return requestJson<{ created: string[] }>('/api/db/create-schemas', {
    method: 'POST',
    body: JSON.stringify({ targetDb, schemas }),
  });
}

export function triggerApply(payload: {
  jobId: string;
  schemas?: string[];
  lockTimeout: string;
  confirmDatabaseName?: string;
  targetPassword?: string;
}): Promise<{ started: true; jobId: string }> {
  return requestJson<{ started: true; jobId: string }>('/api/apply', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchProfiles(): Promise<ConnectionProfile[]> {
  const data = await requestJson<{ profiles: ConnectionProfile[] }>('/api/profiles');
  return data.profiles;
}

export async function saveConnectionProfile(
  profile: Omit<ConnectionProfile, 'id'> & { id?: string },
): Promise<ConnectionProfile[]> {
  const data = await requestJson<{ profiles: ConnectionProfile[] }>('/api/profiles', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
  return data.profiles;
}

export async function deleteConnectionProfile(id: string): Promise<ConnectionProfile[]> {
  const data = await requestJson<{ profiles: ConnectionProfile[] }>(`/api/profiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return data.profiles;
}

export function artifactDownloadUrl(
  jobId: string,
  schema: string,
  kind: 'migration' | 'plan' | 'human' | 'source' | 'target',
): string {
  return `/api/jobs/${encodeURIComponent(jobId)}/artifact/${encodeURIComponent(schema)}/${kind}`;
}
