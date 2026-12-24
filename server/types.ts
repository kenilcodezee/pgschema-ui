import { z } from 'zod';

export const RunnerModeSchema = z.enum(['native', 'wsl', 'docker']);
export type RunnerMode = z.infer<typeof RunnerModeSchema>;

export const SSLModeSchema = z.enum([
  'disable',
  'allow',
  'prefer',
  'require',
  'verify-ca',
  'verify-full',
]);
export type SSLMode = z.infer<typeof SSLModeSchema>;

export const LockTimeoutSchema = z
  .string()
  .trim()
  .max(32)
  .regex(/^(?:\d+(?:ms|s|min|h|d))?$/i, 'Invalid lock timeout (use e.g. 30s, 500ms, 5min)')
  .default('30s');

export const DbConnectionSchema = z.object({
  host: z.string().trim().min(1, 'Host is required'),
  port: z.coerce.number().int().min(1).max(65535).default(5432),
  database: z.string().trim().min(1, 'Database name is required'),
  user: z.string().trim().min(1, 'User is required'),
  password: z.string().default(''),
  sslmode: SSLModeSchema.default('prefer'),
  sslRootCertPath: z.string().trim().optional(),
  sslCertPath: z.string().trim().optional(),
  sslKeyPath: z.string().trim().optional(),
});
export type DbConnectionInput = z.infer<typeof DbConnectionSchema>;

export const IgnoreConfigSchema = z.object({
  schemas: z.array(z.string().trim().min(1)).default([]),
  tables: z.array(z.string().trim().min(1)).default([]),
  views: z.array(z.string().trim().min(1)).default([]),
  functions: z.array(z.string().trim().min(1)).default([]),
  procedures: z.array(z.string().trim().min(1)).default([]),
  aggregates: z.array(z.string().trim().min(1)).default([]),
  types: z.array(z.string().trim().min(1)).default([]),
  sequences: z.array(z.string().trim().min(1)).default([]),
  indexes: z.array(z.string().trim().min(1)).default([]),
  constraints: z.array(z.string().trim().min(1)).default([]),
  triggers: z.array(z.string().trim().min(1)).default([]),
  privileges: z.array(z.string().trim().min(1)).default([]),
  default_privileges: z.array(z.string().trim().min(1)).default([]),
});
export type IgnoreConfig = z.infer<typeof IgnoreConfigSchema>;

export const CompareRequestSchema = z
  .object({
    runnerMode: RunnerModeSchema.default('native'),
    sourceMode: z.enum(['database', 'sql']).default('database'),
    sourceDb: DbConnectionSchema.optional(),
    sourceSql: z.string().optional(),
    targetDb: DbConnectionSchema,
    schemas: z.array(z.string().trim().min(1)).min(1).default(['public']),
    qualifySchema: z.boolean().default(false),
    noComments: z.boolean().default(false),
    autoStubCrossSchemaFks: z.boolean().default(true),
    ignoreConfig: IgnoreConfigSchema.partial().optional(),
    externalPlanDb: DbConnectionSchema.optional(),
  })
  .superRefine((val, ctx) => {
    if (val.sourceMode === 'database' && !val.sourceDb) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sourceDb is required when sourceMode is "database"',
        path: ['sourceDb'],
      });
    }
    if (val.sourceMode === 'sql' && (!val.sourceSql || val.sourceSql.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sourceSql is required when sourceMode is "sql"',
        path: ['sourceSql'],
      });
    }
  });
export type CompareRequest = z.infer<typeof CompareRequestSchema>;

export const ApplyRequestSchema = z.object({
  jobId: z.string().trim().min(1),
  schemas: z.array(z.string().trim().min(1)).optional(),
  lockTimeout: LockTimeoutSchema,
  confirmDatabaseName: z.string().optional(),
  targetPassword: z.string().optional(),
});
export type ApplyRequest = z.infer<typeof ApplyRequestSchema>;

export const CreateSchemasRequestSchema = z.object({
  targetDb: DbConnectionSchema,
  schemas: z.array(z.string().trim().min(1)).min(1),
});

export const ConnectionProfileSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80),
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65535).default(5432),
  database: z.string().trim().min(1),
  user: z.string().trim().min(1),
  sslmode: SSLModeSchema.default('prefer'),
  sslRootCertPath: z.string().trim().optional(),
  sslCertPath: z.string().trim().optional(),
  sslKeyPath: z.string().trim().optional(),
  defaultSchema: z.string().trim().default('public'),
});
export type ConnectionProfile = z.infer<typeof ConnectionProfileSchema>;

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

export interface PgschemaExecutionGroup {
  steps: PgschemaStep[];
}

export interface PgschemaPlanJson {
  version: string;
  pgschema_version: string;
  created_at: string;
  source_fingerprint?: {
    hash?: string;
    [key: string]: unknown;
  };
  groups: PgschemaExecutionGroup[] | null;
}

export interface TypeSummary {
  add: number;
  change: number;
  destroy: number;
}

export interface PlanSummary {
  total: number;
  add: number;
  change: number;
  destroy: number;
  byType: Record<string, TypeSummary>;
}

export type HazardSeverity = 'high' | 'medium' | 'info';

export interface MigrationHazard {
  severity: HazardSeverity;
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

export interface PreflightExtension {
  name: string;
  schema: string;
  version: string;
  isContrib: boolean;
}

export interface PreflightReport {
  sourceMajorVersion: number | null;
  targetMajorVersion: number | null;
  allTargetSchemas: string[];
  missingTargetSchemas: string[];
  targetExtensions: PreflightExtension[];
  nonContribExtensions: PreflightExtension[];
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

export interface RunnerDetectionInfo {
  platform: NodeJS.Platform;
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
