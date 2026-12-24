import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FileText,
  Layers,
  Play,
  Search,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { artifactDownloadUrl } from '../api/client';
import { DiffcheckerViewer } from './DiffcheckerViewer';
import type {
  ApplyLogEvent,
  CompareJobResult,
  MigrationHazard,
  ObjectDiffItem,
  SchemaCompareResult,
} from '../types/api';

interface DiffWorkbenchProps {
  result: CompareJobResult;
  applyStatus: 'idle' | 'running' | 'succeeded' | 'failed';
  applyLogs: ApplyLogEvent[];
  onOpenApplyModal: (selectedSchemas: string[]) => void;
  onCreateMissingSchemas?: (schemas: string[]) => Promise<void>;
}

type WorkbenchTab = 'overview' | 'side-by-side' | 'migration' | 'apply';

function statusBadge(status: ObjectDiffItem['status']) {
  switch (status) {
    case 'added':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    case 'modified':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    case 'removed':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    case 'unchanged':
      return 'bg-slate-800 text-slate-400 border-slate-700';
  }
}

function hazardStyle(severity: MigrationHazard['severity']) {
  switch (severity) {
    case 'high':
      return 'bg-rose-500/10 border-rose-500/40 text-rose-200';
    case 'medium':
      return 'bg-amber-500/10 border-amber-500/40 text-amber-200';
    case 'info':
      return 'bg-sky-500/10 border-sky-500/30 text-sky-200';
  }
}

function formatAttachedSummary(counts: ObjectDiffItem['attachedCounts']): string | null {
  if (!counts) return null;
  const parts: string[] = [];
  if (counts.constraints > 0) parts.push(`${counts.constraints} constraint${counts.constraints === 1 ? '' : 's'}`);
  if (counts.indexes > 0) parts.push(`${counts.indexes} index${counts.indexes === 1 ? '' : 'es'}`);
  if (counts.triggers > 0) parts.push(`${counts.triggers} trigger${counts.triggers === 1 ? '' : 's'}`);
  if (counts.policies > 0) parts.push(`${counts.policies} polic${counts.policies === 1 ? 'y' : 'ies'}`);
  if (counts.hasRls) parts.push('RLS');
  if (counts.privileges > 0) parts.push(`${counts.privileges} grant${counts.privileges === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function DiffWorkbench({
  result,
  applyStatus,
  applyLogs,
  onOpenApplyModal,
  onCreateMissingSchemas,
}: DiffWorkbenchProps) {
  const [activeSchema, setActiveSchema] = useState<string>(result.schemas[0]?.schema ?? 'public');
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('overview');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ObjectDiffItem['status']>('all');
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);
  const [showRawHumanPlan, setShowRawHumanPlan] = useState(false);
  const [creatingSchemas, setCreatingSchemas] = useState(false);
  const [showEchoedDdlLogs, setShowEchoedDdlLogs] = useState(false);

  useEffect(() => {
    if (applyStatus === 'running') {
      setActiveTab('apply');
    }
  }, [applyStatus]);

  const schemaData: SchemaCompareResult =
    result.schemas.find((s) => s.schema === activeSchema) ?? result.schemas[0];

  const filteredObjects = useMemo(() => {
    if (!schemaData) return [];
    const q = search.trim().toLowerCase();
    return schemaData.objectDiffs.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.objectType.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [schemaData, search, statusFilter]);

  const selectedObject =
    schemaData?.objectDiffs.find((o) => o.id === selectedObjectId) ??
    filteredObjects[0] ??
    null;

  const handleCopySql = async () => {
    if (!schemaData?.migrationSql) return;
    await navigator.clipboard.writeText(schemaData.migrationSql);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 1800);
  };

  const schemasWithChanges = result.schemas.filter((s) => s.hasChanges).map((s) => s.schema);

  const { visibleApplyLogs, echoedLogCount } = useMemo(() => {
    if (showEchoedDdlLogs) {
      return { visibleApplyLogs: applyLogs, echoedLogCount: 0 };
    }
    const visible: ApplyLogEvent[] = [];
    let inPreEcho = false;
    let hiddenCount = 0;

    for (const entry of applyLogs) {
      if (entry.stream === 'stdout' && entry.text.trim() === 'DDL to be executed:') {
        inPreEcho = true;
        hiddenCount += 1;
        continue;
      }
      if (inPreEcho) {
        if (entry.stream === 'stdout' && entry.text.trim() === 'Applying changes...') {
          inPreEcho = false;
          visible.push(entry);
        } else if (entry.stream === 'error' || entry.stream === 'stderr' || entry.stream === 'done') {
          inPreEcho = false;
          visible.push(entry);
        } else {
          hiddenCount += 1;
        }
        continue;
      }
      visible.push(entry);
    }

    return { visibleApplyLogs: visible, echoedLogCount: hiddenCount };
  }, [applyLogs, showEchoedDdlLogs]);

  if (!schemaData) return null;

  return (
    <div className="rounded-xl bg-slate-900/80 border border-slate-800 overflow-hidden flex flex-col">
      {/* Top Status & Preflight Bar */}
      <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-900">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs font-mono px-2.5 py-1 rounded bg-slate-950 border border-slate-800 text-slate-300">
            pgschema {result.pgschemaVersion}
          </span>
          <span className="text-xs text-slate-400">
            Target: <strong className="text-slate-200 font-mono">{result.targetDisplay.database}</strong>
            {result.preflight.targetMajorVersion ? ` (PG ${result.preflight.targetMajorVersion})` : ''}
          </span>
          {result.totalChanges === 0 ? (
            <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Schemas match — no changes needed
            </span>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-mono">
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                +{schemaData.summary.add} add
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                ~{schemaData.summary.change} change
              </span>
              <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                -{schemaData.summary.destroy} drop
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={artifactDownloadUrl(result.jobId, schemaData.schema, 'migration')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            <Download className="w-3.5 h-3.5" />
            migration.sql
          </a>
          <a
            href={artifactDownloadUrl(result.jobId, schemaData.schema, 'plan')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            <FileJson className="w-3.5 h-3.5" />
            plan.json
          </a>
          <button
            type="button"
            disabled={schemasWithChanges.length === 0 || applyStatus === 'running'}
            onClick={() => onOpenApplyModal(schemasWithChanges)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Apply Migration ({schemasWithChanges.length} schema{schemasWithChanges.length === 1 ? '' : 's'})
          </button>
        </div>
      </div>

      {/* Schema tabs if multiple schemas */}
      {result.schemas.length > 1 && (
        <div className="px-4 py-2 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center gap-2">
          <Layers className="w-3.5 h-3.5 text-slate-400" />
          {result.schemas.map((s) => (
            <button
              key={s.schema}
              type="button"
              onClick={() => {
                setActiveSchema(s.schema);
                setSelectedObjectId(null);
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-mono border cursor-pointer ${
                s.schema === schemaData.schema
                  ? 'bg-slate-800 text-white border-slate-600'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {s.schema} ({s.summary.total})
            </button>
          ))}
        </div>
      )}

      {/* Preflight & pgschema CLI Warnings */}
      {result.preflight.warnings.length > 0 && (
        <div className="mx-4 mt-3 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              Pre-flight Environment Notes
            </div>
            {result.preflight.missingTargetSchemas.length > 0 && onCreateMissingSchemas && (
              <button
                type="button"
                disabled={creatingSchemas}
                onClick={async () => {
                  setCreatingSchemas(true);
                  try {
                    await onCreateMissingSchemas(result.preflight.missingTargetSchemas);
                  } finally {
                    setCreatingSchemas(false);
                  }
                }}
                className="px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-medium cursor-pointer"
              >
                {creatingSchemas
                  ? 'Creating...'
                  : `Create Missing Schema(s): ${result.preflight.missingTargetSchemas.join(', ')}`}
              </button>
            )}
          </div>
          {result.preflight.warnings.map((w, i) => (
            <div key={i} className="pl-5 text-amber-100/90">
              • {w}
            </div>
          ))}
        </div>
      )}

      {schemaData.pgschemaWarnings.length > 0 && (
        <div className="mx-4 mt-3 p-3 rounded-lg bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200 flex flex-col gap-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-sky-400" />
            pgschema CLI Notices ({schemaData.schema})
          </div>
          {schemaData.pgschemaWarnings.map((w, i) => (
            <div key={i} className="pl-5 font-mono text-[11px] text-sky-100/90">
              • {w}
            </div>
          ))}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="px-4 pt-3 border-b border-slate-800 flex flex-wrap gap-1">
        {(
          [
            { id: 'overview', label: `Object Tree & Summary (${schemaData.objectDiffs.length})` },
            { id: 'side-by-side', label: 'Side-by-Side DDL Diff' },
            { id: 'migration', label: `Migration Script (${schemaData.planJson.groups?.length ?? 0} groups)` },
            { id: 'apply', label: 'Apply & Live Logs' },
          ] as Array<{ id: WorkbenchTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-medium border-b-2 transition cursor-pointer ${
              activeTab === tab.id
                ? 'border-emerald-400 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="p-4">
        {activeTab === 'overview' && (
          <div className="flex flex-col gap-4">
            {/* Hazards */}
            {schemaData.hazards.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-400" />
                  Detected Hazards &amp; Operational Notes ({schemaData.hazards.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {schemaData.hazards.map((h, idx) => (
                    <div key={idx} className={`rounded-lg border p-2.5 text-xs ${hazardStyle(h.severity)}`}>
                      <div className="flex items-center justify-between gap-2 font-semibold">
                        <span>{h.title}</span>
                        <span className="uppercase font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/25">
                          {h.severity}
                        </span>
                      </div>
                      <p className="mt-1 opacity-90">{h.description}</p>
                      <pre className="mt-1.5 p-1.5 rounded bg-black/30 font-mono text-[11px] overflow-x-auto">
                        {h.sql}
                      </pre>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* By-type summary */}
            {Object.keys(schemaData.summary.byType).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {Object.entries(schemaData.summary.byType).map(([type, counts]) => (
                  <div
                    key={type}
                    className="px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs flex items-center gap-2"
                  >
                    <span className="font-medium text-slate-200 capitalize">{type}</span>
                    <span className="font-mono text-emerald-400">+{counts.add}</span>
                    <span className="font-mono text-amber-400">~{counts.change}</span>
                    <span className="font-mono text-rose-400">-{counts.destroy}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Filter & Object Table */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter objects by name or type..."
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {(['all', 'added', 'modified', 'removed', 'unchanged'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md text-xs capitalize border cursor-pointer ${
                      statusFilter === st
                        ? 'bg-slate-800 text-white border-slate-600'
                        : 'bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Object Type</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredObjects.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                        No objects match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredObjects.map((obj) => (
                      <tr key={obj.id} className="hover:bg-slate-800/40">
                        <td className="px-3 py-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[11px] font-mono uppercase ${statusBadge(obj.status)}`}
                          >
                            {obj.status}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-300">{obj.objectType}</td>
                        <td className="px-3 py-2 font-mono text-white">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{obj.name}</span>
                            {formatAttachedSummary(obj.attachedCounts) && (
                              <span className="text-[11px] font-sans text-slate-400 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800">
                                {formatAttachedSummary(obj.attachedCounts)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedObjectId(obj.id);
                              setActiveTab('side-by-side');
                            }}
                            className="text-sky-400 hover:text-sky-300 font-medium cursor-pointer"
                          >
                            Inspect DDL →
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'side-by-side' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-400">Object:</span>
                <select
                  value={selectedObject?.id ?? ''}
                  onChange={(e) => setSelectedObjectId(e.target.value)}
                  className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs font-mono text-slate-100 min-w-[260px]"
                >
                  {schemaData.objectDiffs.map((o) => (
                    <option key={o.id} value={o.id}>
                      [{o.status.toUpperCase()}] {o.objectType} — {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <a
                  href={artifactDownloadUrl(result.jobId, schemaData.schema, 'target')}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Download target.sql
                </a>
                <a
                  href={artifactDownloadUrl(result.jobId, schemaData.schema, 'source')}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Download source.sql
                </a>
              </div>
            </div>

            {selectedObject ? (
              <DiffcheckerViewer
                targetDdl={selectedObject.targetDdl}
                sourceDdl={selectedObject.sourceDdl}
              />
            ) : (
              <DiffcheckerViewer targetDdl={schemaData.targetSql} sourceDdl={schemaData.sourceSql} />
            )}
          </div>
        )}

        {activeTab === 'migration' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-400 flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                <span>
                  Dependency-ordered DDL generated by <code className="text-slate-200">pgschema plan</code> (schema &amp; privileges only; row data is not migrated)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRawHumanPlan((v) => !v)}
                  className="px-3 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
                >
                  {showRawHumanPlan ? 'View Execution Groups' : 'View Raw plan.txt'}
                </button>
                <a
                  href={artifactDownloadUrl(result.jobId, schemaData.schema, 'human')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  plan.txt
                </a>
                <button
                  type="button"
                  onClick={handleCopySql}
                  disabled={!schemaData.migrationSql}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 border border-slate-700 cursor-pointer"
                >
                  {copiedSql ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedSql ? 'Copied SQL' : 'Copy migration.sql'}
                </button>
              </div>
            </div>

            {showRawHumanPlan ? (
              <pre className="p-4 rounded-lg border border-slate-800 bg-slate-950 font-mono text-xs text-slate-200 overflow-x-auto whitespace-pre-wrap max-h-[520px] overflow-y-auto">
                {schemaData.humanPlan || 'No human-readable plan output.'}
              </pre>
            ) : (schemaData.planJson.groups ?? []).length > 0 ? (
              <div className="flex flex-col gap-3">
                {(schemaData.planJson.groups ?? []).map((group, gIdx) => (
                  <div key={gIdx} className="rounded-lg border border-slate-800 bg-slate-950 overflow-hidden">
                    <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        Execution Group #{gIdx + 1} ({group.steps.length} step{group.steps.length === 1 ? '' : 's'})
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {group.steps.some((s) => s.directive || /CONCURRENTLY/i.test(s.sql))
                          ? 'Isolated / Online Step'
                          : 'Transactional Group'}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-800/70">
                      {group.steps.map((step, sIdx) => (
                        <div key={sIdx} className="p-3 flex flex-col gap-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                            {step.operation && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 uppercase">
                                {step.operation}
                              </span>
                            )}
                            {step.type && <span className="text-sky-300">{step.type}</span>}
                            {step.path && <span className="text-slate-400">{step.path}</span>}
                            {step.directive && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                directive: {step.directive.type}
                              </span>
                            )}
                          </div>
                          <pre className="text-xs font-mono text-slate-100 overflow-x-auto whitespace-pre-wrap">
                            {step.sql}
                          </pre>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-6 rounded-lg border border-slate-800 bg-slate-950 text-center text-xs text-slate-400">
                No SQL migration statements needed for schema <code className="text-slate-200">{schemaData.schema}</code>.
              </div>
            )}
          </div>
        )}

        {activeTab === 'apply' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-950 border border-slate-800 text-xs">
              <div className="flex flex-col gap-1">
                <span className="text-slate-300 font-medium">
                  Plan Fingerprint Lock:{' '}
                  <code className="text-emerald-300 font-mono">
                    {schemaData.planJson.source_fingerprint?.hash
                      ? String(schemaData.planJson.source_fingerprint.hash).slice(0, 16) + '...'
                      : 'N/A'}
                  </code>
                </span>
                <span className="text-slate-500">
                  Apply uses <code className="text-slate-300">pgschema apply --plan plan.json</code> so changes abort if the target schema drifted after planning.
                </span>
              </div>

              <button
                type="button"
                disabled={schemasWithChanges.length === 0 || applyStatus === 'running'}
                onClick={() => onOpenApplyModal(schemasWithChanges)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {applyStatus === 'running' ? 'Applying...' : 'Confirm & Apply Plan'}
              </button>
            </div>

            <div className="rounded-lg border border-slate-800 bg-black/60 overflow-hidden">
              <div className="px-3 py-2 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                  Live Execution Console
                </span>
                <div className="flex items-center gap-3">
                  {(echoedLogCount > 0 || showEchoedDdlLogs) && (
                    <button
                      type="button"
                      onClick={() => setShowEchoedDdlLogs((v) => !v)}
                      className="text-[11px] text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      {showEchoedDdlLogs
                        ? 'Hide Pre-Execution DDL Echo'
                        : `Show Pre-Execution DDL Echo (${echoedLogCount} lines)`}
                    </button>
                  )}
                  <span className="font-mono text-[11px] uppercase text-slate-400">
                    Status: {applyStatus}
                  </span>
                </div>
              </div>
              <div className="p-3 font-mono text-xs min-h-[220px] max-h-[420px] overflow-y-auto flex flex-col gap-1">
                {visibleApplyLogs.length === 0 ? (
                  <span className="text-slate-600">
                    Click &quot;Apply Migration&quot; to execute the reviewed plan and stream real-time logs here.
                  </span>
                ) : (
                  visibleApplyLogs.map((log, i) => (
                    <div
                      key={i}
                      className={
                        log.stream === 'error' || log.stream === 'stderr'
                          ? 'text-rose-300'
                          : log.stream === 'done'
                            ? 'text-emerald-400 font-semibold'
                            : log.stream === 'info'
                              ? 'text-sky-300'
                              : 'text-slate-200'
                      }
                    >
                      <span className="text-slate-600 mr-2">[{log.ts.slice(11, 19)}]</span>
                      {log.text}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
