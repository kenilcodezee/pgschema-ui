import { useState } from 'react';
import {
  BookmarkPlus,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { fetchDatabases, testDbConnection } from '../api/client';
import type { ConnectionProfile, DbConnectionForm, DbTestResult, SSLMode } from '../types/api';

interface ConnectionCardProps {
  role: 'source' | 'target';
  title: string;
  subtitle: string;
  conn: DbConnectionForm;
  onChange: (next: DbConnectionForm) => void;
  sourceMode?: 'database' | 'sql';
  onChangeSourceMode?: (mode: 'database' | 'sql') => void;
  sourceSql?: string;
  onChangeSourceSql?: (sql: string) => void;
  profiles: ConnectionProfile[];
  onSaveProfile: (name: string, conn: DbConnectionForm) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  onSelectProfile: (profile: ConnectionProfile) => void;
}

const SSL_MODES: SSLMode[] = ['prefer', 'disable', 'allow', 'require', 'verify-ca', 'verify-full'];

export function ConnectionCard({
  role,
  title,
  subtitle,
  conn,
  onChange,
  sourceMode = 'database',
  onChangeSourceMode,
  sourceSql = '',
  onChangeSourceSql,
  profiles,
  onSaveProfile,
  onDeleteProfile,
  onSelectProfile,
}: ConnectionCardProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<DbTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [loadingDbs, setLoadingDbs] = useState(false);
  const [dbList, setDbList] = useState<string[]>([]);
  const [savingName, setSavingName] = useState('');
  const [showSaveBox, setShowSaveBox] = useState(false);

  const accentBorder = role === 'source' ? 'border-sky-500/30' : 'border-amber-500/30';
  const accentBadge =
    role === 'source'
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

  const handleTest = async () => {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const res = await testDbConnection(conn);
      setTestResult(res);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleLoadDatabases = async () => {
    setLoadingDbs(true);
    setTestError(null);
    try {
      const list = await fetchDatabases({ ...conn, database: conn.database || 'postgres' });
      setDbList(list);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDbs(false);
    }
  };

  const handleFileUpload = (file: File | undefined) => {
    if (!file || !onChangeSourceSql) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChangeSourceSql(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleSave = async () => {
    if (!savingName.trim()) return;
    await onSaveProfile(savingName.trim(), conn);
    setSavingName('');
    setShowSaveBox(false);
  };

  return (
    <section className={`rounded-xl bg-slate-900/80 border ${accentBorder} p-4 flex flex-col gap-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded border ${accentBadge}`}>
            {title}
          </span>
          <span className="text-xs text-slate-400">{subtitle}</span>
        </div>

        {role === 'source' && onChangeSourceMode && (
          <div className="inline-flex rounded-lg bg-slate-950 p-0.5 border border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => onChangeSourceMode('database')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
                sourceMode === 'database'
                  ? 'bg-slate-800 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              Live DB
            </button>
            <button
              type="button"
              onClick={() => onChangeSourceMode('sql')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition cursor-pointer ${
                sourceMode === 'sql'
                  ? 'bg-slate-800 text-white font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileCode2 className="w-3.5 h-3.5" />
              SQL File
            </button>
          </div>
        )}
      </div>

      {role === 'source' && sourceMode === 'sql' ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">
              Paste desired-state PostgreSQL DDL or upload a `.sql` schema file:
            </span>
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Upload .sql
              <input
                type="file"
                accept=".sql,.txt"
                className="hidden"
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
            </label>
          </div>
          <textarea
            value={sourceSql}
            onChange={(e) => onChangeSourceSql?.(e.target.value)}
            rows={9}
            placeholder="CREATE TABLE public.users (id SERIAL PRIMARY KEY, email TEXT NOT NULL);"
            className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
          />
        </div>
      ) : (
        <>
          {/* Profile bar */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`${title} saved profile`}
              defaultValue=""
              onChange={(e) => {
                const found = profiles.find((p) => p.id === e.target.value);
                if (found) onSelectProfile(found);
              }}
              className="flex-1 min-w-[160px] rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-slate-600"
            >
              <option value="">Load saved profile (no passwords stored)...</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.user}@{p.host}:{p.port}/{p.database})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowSaveBox((v) => !v)}
              title="Save connection profile (without password)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save
            </button>

            {profiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const match = profiles.find(
                    (p) =>
                      p.host === conn.host &&
                      p.port === conn.port &&
                      p.database === conn.database &&
                      p.user === conn.user,
                  );
                  if (match) void onDeleteProfile(match.id);
                }}
                title="Delete matching saved profile"
                className="inline-flex items-center p-1.5 rounded-lg text-xs bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {showSaveBox && (
            <div className="flex items-center gap-2 p-2 rounded-lg bg-slate-950 border border-slate-800">
              <input
                type="text"
                value={savingName}
                onChange={(e) => setSavingName(e.target.value)}
                placeholder="Profile name (e.g. Local Dev)"
                className="flex-1 rounded bg-slate-900 border border-slate-700 px-2.5 py-1 text-xs text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSave}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
              >
                Save Profile
              </button>
            </div>
          )}

          {/* Connection fields */}
          <div className="grid grid-cols-12 gap-2.5">
            <label className="col-span-8 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-400">Host</span>
              <input
                type="text"
                value={conn.host}
                onChange={(e) => onChange({ ...conn, host: e.target.value })}
                placeholder="localhost"
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <label className="col-span-4 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-400">Port</span>
              <input
                type="number"
                value={conn.port}
                onChange={(e) => onChange({ ...conn, port: Number(e.target.value) || 5432 })}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <div className="col-span-7 flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-400">Database</span>
                <button
                  type="button"
                  onClick={handleLoadDatabases}
                  disabled={loadingDbs}
                  className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  {loadingDbs ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                  List DBs
                </button>
              </div>
              {dbList.length > 0 ? (
                <div className="flex gap-1">
                  <select
                    aria-label={`${title} database list`}
                    value={dbList.includes(conn.database) ? conn.database : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        onChange({ ...conn, database: e.target.value });
                      }
                    }}
                    className="w-full rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                  >
                    {!dbList.includes(conn.database) && (
                      <option value="__custom__">{conn.database || 'Select database...'}</option>
                    )}
                    {dbList.map((db) => (
                      <option key={db} value={db}>
                        {db}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <input
                  type="text"
                  value={conn.database}
                  onChange={(e) => onChange({ ...conn, database: e.target.value })}
                  placeholder="postgres"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                />
              )}
            </div>

            <label className="col-span-5 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-400">SSL Mode</span>
              <select
                value={conn.sslmode}
                onChange={(e) => onChange({ ...conn, sslmode: e.target.value as SSLMode })}
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {SSL_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="col-span-6 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-400">Username</span>
              <input
                type="text"
                value={conn.user}
                onChange={(e) => onChange({ ...conn, user: e.target.value })}
                placeholder="postgres"
                className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </label>

            <div className="col-span-6 flex flex-col gap-1">
              <span className="text-[11px] font-medium text-slate-400">Password (session only)</span>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={conn.password}
                  onChange={(e) => onChange({ ...conn, password: e.target.value })}
                  placeholder="Optional for trust/peer"
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 pl-2.5 pr-8 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {(conn.sslmode === 'verify-ca' || conn.sslmode === 'verify-full') && (
              <div className="col-span-12 grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <input
                  type="text"
                  value={conn.sslRootCertPath ?? ''}
                  onChange={(e) => onChange({ ...conn, sslRootCertPath: e.target.value })}
                  placeholder="PGSSLROOTCERT path (CA .pem)"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-[11px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={conn.sslCertPath ?? ''}
                  onChange={(e) => onChange({ ...conn, sslCertPath: e.target.value })}
                  placeholder="PGSSLCERT path (optional)"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-[11px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
                />
                <input
                  type="text"
                  value={conn.sslKeyPath ?? ''}
                  onChange={(e) => onChange({ ...conn, sslKeyPath: e.target.value })}
                  placeholder="PGSSLKEY path (optional)"
                  className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-[11px] font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-sky-500"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 border border-slate-700 transition cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              Test Connection
            </button>

            {testResult && (
              <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5" />
                PG {testResult.serverVersion.split(' ')[0]} • {testResult.latencyMs}ms
                {!testResult.supportedByPgschema && ' (outside 14–18!)'}
              </span>
            )}

            {testError && (
              <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/30 max-w-full truncate" title={testError}>
                <XCircle className="w-3.5 h-3.5 shrink-0" />
                {testError}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
