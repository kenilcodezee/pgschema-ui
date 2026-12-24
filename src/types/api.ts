export type RunnerMode = 'native' | 'wsl' | 'docker';

export type SSLMode =
  | 'disable'
  | 'allow'
  | 'prefer'
  | 'require'
  | 'verify-ca'
  | 'verify-full';

export interface DbConnectionForm {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  sslmode: SSLMode;
  sslRootCertPath?: string;
  sslCertPath?: string;
  sslKeyPath?: string;
}

export interface IgnoreConfigForm {
  schemas: string[];
  tables: string[];
  views: string[];
  functions: string[];
  procedures: string[];
  aggregates: string[];
  types: string[];
  sequences: string[];
  indexes: string[];
  constraints: string[];
  triggers: string[];
  privileges: string[];
  default_privileges: string[];
}

export interface ConnectionProfile {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  user: string;
  sslmode: SSLMode;
  sslRootCertPath?: string;
  sslCertPath?: string;
  sslKeyPath?: string;
  defaultSchema: string;
}

export interface RunnerDetectionInfo {
  platform: string;
  recommendedMode: RunnerMode;
  runners: {
    native: {
      available: boolean;
      binaryPath: string | null;
      version: string | null;
      reason?: string;
    };
    wsl: {
      available: boolean;
      version: string | null;
      reason?: string;
    };
    docker: {
      available: boolean;
      reason?: string;
    };
  };
}

export interface DbTestResult {
  ok: true;
  serverVersion: string;
  majorVersion: number;
  currentUser: string;
  isSuperuser: boolean;
  latencyMs: number;
  supportedByPgschema: boolean;
}

export interface PgschemaStep {
  sql: string;
  directive?: {
    type: string;
    message: string;
  };
  type?: string;
  operation?: string;
  path?: string;
}

export interface PgschemaPlanJson {
  version: string;
  pgschema_version: string;
  created_at: string;
  source_fingerprint?: {
    hash?: string;
    [key: string]: unknown;
  };
  groups: Array<{ steps: PgschemaStep[] }> | null;
}

export interface PlanSummary {
  total: number;
  add: number;
  change: number;
  destroy: number;
  byType: Record<string, { add: number; change: number; destroy: number }>;
}

export interface MigrationHazard {
  severity: 'high' | 'medium' | 'info';
  code: string;
  title: string;
  description: string;
  sql: string;
  groupIndex: number;
  stepIndex: number;
}

export interface ObjectDiffItem {
  id: string;
  schema: string;
  objectType: string;
  name: string;
  status: 'added' | 'modified' | 'removed' | 'unchanged';
  targetDdl: string;
  sourceDdl: string;
  unifiedDiff: string;
  attachedCounts?: {
    constraints: number;
    indexes: number;
    triggers: number;
    policies: number;
    hasRls: boolean;
    privileges: number;
  };
}

export interface PreflightReport {
  sourceMajorVersion: number | null;
  targetMajorVersion: number | null;
  allTargetSchemas: string[];
  missingTargetSchemas: string[];
  targetExtensions: Array<{
    name: string;
    schema: string;
    version: string;
    isContrib: boolean;
  }>;
  nonContribExtensions: Array<{
    name: string;
    schema: string;
    version: string;
    isContrib: boolean;
  }>;
  warnings: string[];
}

export interface SchemaCompareResult {
  schema: string;
  targetSchemaExisted: boolean;
  hasChanges: boolean;
  planJson: PgschemaPlanJson;
  summary: PlanSummary;
  hazards: MigrationHazard[];
  pgschemaWarnings: string[];
  humanPlan: string;
  migrationSql: string;
  sourceSql: string;
  targetSql: string;
  objectDiffs: ObjectDiffItem[];
}

export interface CompareJobResult {
  jobId: string;
  createdAt: string;
  runnerMode: RunnerMode;
  pgschemaVersion: string;
  sourceMode: 'database' | 'sql';
  targetDisplay: {
    host: string;
    port: number;
    database: string;
    user: string;
    sslmode: SSLMode;
  };
  preflight: PreflightReport;
  totalChanges: number;
  highHazardCount: number;
  schemas: SchemaCompareResult[];
}

export interface ApplyLogEvent {
  ts: string;
  stream: 'info' | 'stdout' | 'stderr' | 'error' | 'done';
  text: string;
}
