import { useState } from 'react';
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import type { DbConnectionForm, IgnoreConfigForm, SSLMode } from '../types/api';

interface AdvancedOptionsDrawerProps {
  lockTimeout: string;
  onChangeLockTimeout: (val: string) => void;
  qualifySchema: boolean;
  onChangeQualifySchema: (val: boolean) => void;
  noComments: boolean;
  onChangeNoComments: (val: boolean) => void;
  autoStubCrossSchemaFks: boolean;
  onChangeAutoStubCrossSchemaFks: (val: boolean) => void;
  ignoreConfig: IgnoreConfigForm;
  onChangeIgnoreConfig: (next: IgnoreConfigForm) => void;
  useExternalPlanDb: boolean;
  onToggleExternalPlanDb: (val: boolean) => void;
  externalPlanDb: DbConnectionForm;
  onChangeExternalPlanDb: (next: DbConnectionForm) => void;
}

const IGNORE_FIELDS: Array<{ key: keyof IgnoreConfigForm; label: string; placeholder: string }> = [
  { key: 'schemas', label: 'Schemas', placeholder: 'auth, storage' },
  { key: 'tables', label: 'Tables', placeholder: 'temp_*, test_*' },
  { key: 'views', label: 'Views', placeholder: 'debug_*' },
  { key: 'functions', label: 'Functions', placeholder: 'fn_temp_*' },
  { key: 'procedures', label: 'Procedures', placeholder: 'sp_temp_*' },
  { key: 'aggregates', label: 'Aggregates', placeholder: 'agg_test_*' },
  { key: 'types', label: 'Types / Enums', placeholder: 'type_test_*' },
  { key: 'sequences', label: 'Sequences', placeholder: 'seq_temp_*' },
  { key: 'indexes', label: 'Indexes', placeholder: 'idx_temp_*' },
  { key: 'constraints', label: 'Constraints', placeholder: 'fk_legacy_*' },
  { key: 'triggers', label: 'Triggers', placeholder: '_vectorizer_*' },
  { key: 'privileges', label: 'Privileges (Roles)', placeholder: 'deploy_bot' },
  { key: 'default_privileges', label: 'Default Privileges', placeholder: 'deploy_bot' },
];

function parseCsv(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function AdvancedOptionsDrawer({
  lockTimeout,
  onChangeLockTimeout,
  qualifySchema,
  onChangeQualifySchema,
  noComments,
  onChangeNoComments,
  autoStubCrossSchemaFks,
  onChangeAutoStubCrossSchemaFks,
  ignoreConfig,
  onChangeIgnoreConfig,
  useExternalPlanDb,
  onToggleExternalPlanDb,
  externalPlanDb,
  onChangeExternalPlanDb,
}: AdvancedOptionsDrawerProps) {
  const [open, setOpen] = useState(false);

  const activeIgnoreCount = Object.values(ignoreConfig).reduce((acc, arr) => acc + arr.length, 0);

  return (
    <div className="rounded-xl bg-slate-900/60 border border-slate-800">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
          <span>Advanced Options (pgschema.toml [ignore], Lock Timeout, External Plan DB)</span>
          {activeIgnoreCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 font-mono text-[10px]">
              {activeIgnoreCount} ignore rule{activeIgnoreCount === 1 ? '' : 's'}
            </span>
          )}
          {useExternalPlanDb && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-mono text-[10px]">
              External Plan DB
            </span>
          )}
        </div>
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-2 border-t border-slate-800 grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* General Options */}
          <div className="flex flex-col gap-3">
            <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
              Dump &amp; Apply Flags
            </h3>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-400">Apply Lock Timeout (--lock-timeout)</span>
              <input
                type="text"
                value={lockTimeout}
                onChange={(e) => onChangeLockTimeout(e.target.value)}
                placeholder="30s"
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={qualifySchema}
                onChange={(e) => onChangeQualifySchema(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950"
              />
              <span>Force schema qualification (--qualify-schema)</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={noComments}
                onChange={(e) => onChangeNoComments(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950"
              />
              <span>Omit comment headers in downloaded SQL</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoStubCrossSchemaFks}
                onChange={(e) => onChangeAutoStubCrossSchemaFks(e.target.checked)}
                className="rounded border-slate-700 bg-slate-950"
              />
              <span>Auto-stub cross-schema FKs from Target DB</span>
            </label>
          </div>

          {/* Ignore rules */}
          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
              pgschema.toml [ignore] Rules (comma-separated)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {IGNORE_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-0.5">
                  <span className="text-[11px] text-slate-400">{field.label}</span>
                  <input
                    type="text"
                    value={ignoreConfig[field.key].join(', ')}
                    onChange={(e) =>
                      onChangeIgnoreConfig({
                        ...ignoreConfig,
                        [field.key]: parseCsv(e.target.value),
                      })
                    }
                    placeholder={field.placeholder}
                    className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* External Plan DB */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
                External Plan DB (--plan-host)
              </h3>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useExternalPlanDb}
                  onChange={(e) => onToggleExternalPlanDb(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-950"
                />
                Enable
              </label>
            </div>
            <p className="text-[11px] text-slate-400">
              Only needed if your schema uses third-party extensions like <code className="text-slate-300">postgis</code> or{' '}
              <code className="text-slate-300">pgvector</code> not bundled in pgschema&apos;s embedded Postgres.
            </p>
            {useExternalPlanDb && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={externalPlanDb.host}
                  onChange={(e) => onChangeExternalPlanDb({ ...externalPlanDb, host: e.target.value })}
                  placeholder="Plan host"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                />
                <input
                  type="number"
                  value={externalPlanDb.port}
                  onChange={(e) =>
                    onChangeExternalPlanDb({ ...externalPlanDb, port: Number(e.target.value) || 5432 })
                  }
                  placeholder="5432"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                />
                <input
                  type="text"
                  value={externalPlanDb.database}
                  onChange={(e) => onChangeExternalPlanDb({ ...externalPlanDb, database: e.target.value })}
                  placeholder="pgschema_plan"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                />
                <input
                  type="text"
                  value={externalPlanDb.user}
                  onChange={(e) => onChangeExternalPlanDb({ ...externalPlanDb, user: e.target.value })}
                  placeholder="postgres"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                />
                <input
                  type="password"
                  value={externalPlanDb.password}
                  onChange={(e) => onChangeExternalPlanDb({ ...externalPlanDb, password: e.target.value })}
                  placeholder="Password"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                />
                <select
                  value={externalPlanDb.sslmode}
                  onChange={(e) =>
                    onChangeExternalPlanDb({ ...externalPlanDb, sslmode: e.target.value as SSLMode })
                  }
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100"
                >
                  <option value="prefer">prefer</option>
                  <option value="disable">disable</option>
                  <option value="require">require</option>
                </select>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
