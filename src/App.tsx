import { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  createTargetSchemas,
  deleteConnectionProfile,
  fetchProfiles,
  fetchRunners,
  runCompare,
  saveConnectionProfile,
  triggerApply,
} from './api/client';
import { AdvancedOptionsDrawer } from './components/AdvancedOptionsDrawer';
import { ApplyConfirmModal } from './components/ApplyConfirmModal';
import { ConnectionCard } from './components/ConnectionCard';
import { DiffWorkbench } from './components/DiffWorkbench';
import { HeaderBar } from './components/HeaderBar';
import { SchemaSelectorBar } from './components/SchemaSelectorBar';
import type {
  ApplyLogEvent,
  CompareJobResult,
  ConnectionProfile,
  DbConnectionForm,
  IgnoreConfigForm,
  RunnerDetectionInfo,
  RunnerMode,
} from './types/api';

const EMPTY_IGNORE: IgnoreConfigForm = {
  schemas: [],
  tables: [],
  views: [],
  functions: [],
  procedures: [],
  aggregates: [],
  types: [],
  sequences: [],
  indexes: [],
  constraints: [],
  triggers: [],
  privileges: [],
  default_privileges: [],
};

const DEFAULT_CONN: DbConnectionForm = {
  host: 'localhost',
  port: 5432,
  database: 'postgres',
  user: 'postgres',
  password: '',
  sslmode: 'prefer',
};

export function App() {
  const [runnerInfo, setRunnerInfo] = useState<RunnerDetectionInfo | null>(null);
  const [runnerMode, setRunnerMode] = useState<RunnerMode>('native');
  const [profiles, setProfiles] = useState<ConnectionProfile[]>([]);

  const [sourceMode, setSourceMode] = useState<'database' | 'sql'>('database');
  const [sourceDb, setSourceDb] = useState<DbConnectionForm>({ ...DEFAULT_CONN });
  const [sourceSql, setSourceSql] = useState('');
  const [targetDb, setTargetDb] = useState<DbConnectionForm>({ ...DEFAULT_CONN });
  const [selectedSchemas, setSelectedSchemas] = useState<string[]>(['public']);

  const [lockTimeout, setLockTimeout] = useState('30s');
  const [qualifySchema, setQualifySchema] = useState(false);
  const [noComments, setNoComments] = useState(false);
  const [autoStubCrossSchemaFks, setAutoStubCrossSchemaFks] = useState(true);
  const [ignoreConfig, setIgnoreConfig] = useState<IgnoreConfigForm>(EMPTY_IGNORE);
  const [useExternalPlanDb, setUseExternalPlanDb] = useState(false);
  const [externalPlanDb, setExternalPlanDb] = useState<DbConnectionForm>({
    ...DEFAULT_CONN,
    database: 'pgschema_plan',
  });

  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [compareResult, setCompareResult] = useState<CompareJobResult | null>(null);

  const [applyModalSchemas, setApplyModalSchemas] = useState<string[] | null>(null);
  const [applyStatus, setApplyStatus] = useState<'idle' | 'running' | 'succeeded' | 'failed'>('idle');
  const [applyLogs, setApplyLogs] = useState<ApplyLogEvent[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [runners, savedProfiles] = await Promise.all([fetchRunners(), fetchProfiles()]);
        setRunnerInfo(runners);
        setRunnerMode(runners.recommendedMode);
        setProfiles(savedProfiles);
      } catch {
        // Initial probe errors surface when actions are run
      }
    })();

    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  const handleSaveProfile = async (name: string, conn: DbConnectionForm) => {
    const updated = await saveConnectionProfile({
      name,
      host: conn.host,
      port: conn.port,
      database: conn.database,
      user: conn.user,
      sslmode: conn.sslmode,
      sslRootCertPath: conn.sslRootCertPath || undefined,
      sslCertPath: conn.sslCertPath || undefined,
      sslKeyPath: conn.sslKeyPath || undefined,
      defaultSchema: selectedSchemas[0] || 'public',
    });
    setProfiles(updated);
  };

  const handleDeleteProfile = async (id: string) => {
    const updated = await deleteConnectionProfile(id);
    setProfiles(updated);
  };

  const handleSwap = () => {
    if (sourceMode !== 'database') return;
    setSourceDb(targetDb);
    setTargetDb(sourceDb);
  };

  const handleCompare = async () => {
    setComparing(true);
    setCompareError(null);
    setApplyStatus('idle');
    setApplyLogs([]);
    eventSourceRef.current?.close();

    try {
      const res = await runCompare({
        runnerMode,
        sourceMode,
        sourceDb: sourceMode === 'database' ? sourceDb : undefined,
        sourceSql: sourceMode === 'sql' ? sourceSql : undefined,
        targetDb,
        schemas: selectedSchemas,
        qualifySchema,
        noComments,
        autoStubCrossSchemaFks,
        ignoreConfig,
        externalPlanDb: useExternalPlanDb ? externalPlanDb : undefined,
      });
      setCompareResult(res);
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : String(err));
    } finally {
      setComparing(false);
    }
  };

  const handleConfirmApply = async (confirmDatabaseName: string) => {
    if (!compareResult || !applyModalSchemas) return;

    setApplyStatus('running');
    setApplyLogs([]);
    eventSourceRef.current?.close();

    await triggerApply({
      jobId: compareResult.jobId,
      schemas: applyModalSchemas,
      lockTimeout,
      confirmDatabaseName: confirmDatabaseName || undefined,
      targetPassword: targetDb.password,
    });

    const es = new EventSource(`/api/jobs/${encodeURIComponent(compareResult.jobId)}/stream`);
    eventSourceRef.current = es;

    es.onmessage = (event) => {
      const parsed = JSON.parse(event.data) as ApplyLogEvent;
      setApplyLogs((prev) => [...prev, parsed]);
      if (parsed.stream === 'done') {
        setApplyStatus(parsed.text === 'succeeded' ? 'succeeded' : 'failed');
        es.close();
      }
    };

    es.onerror = () => {
      es.close();
      setApplyStatus((prev) => (prev === 'running' ? 'failed' : prev));
    };
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <HeaderBar
        runnerInfo={runnerInfo}
        runnerMode={runnerMode}
        onChangeRunnerMode={setRunnerMode}
        canSwap={sourceMode === 'database'}
        onSwap={handleSwap}
        comparing={comparing}
        onCompare={handleCompare}
      />

      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-5 flex flex-col gap-4">
        {/* Source & Target Connection Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <ConnectionCard
            role="source"
            title="Source"
            subtitle="Reference / Desired Schema"
            conn={sourceDb}
            onChange={setSourceDb}
            sourceMode={sourceMode}
            onChangeSourceMode={setSourceMode}
            sourceSql={sourceSql}
            onChangeSourceSql={setSourceSql}
            profiles={profiles}
            onSaveProfile={handleSaveProfile}
            onDeleteProfile={handleDeleteProfile}
            onSelectProfile={(p) =>
              setSourceDb({
                host: p.host,
                port: p.port,
                database: p.database,
                user: p.user,
                password: sourceDb.password,
                sslmode: p.sslmode,
                sslRootCertPath: p.sslRootCertPath,
                sslCertPath: p.sslCertPath,
                sslKeyPath: p.sslKeyPath,
              })
            }
          />

          <ConnectionCard
            role="target"
            title="Target"
            subtitle="Database to Inspect & Migrate"
            conn={targetDb}
            onChange={setTargetDb}
            profiles={profiles}
            onSaveProfile={handleSaveProfile}
            onDeleteProfile={handleDeleteProfile}
            onSelectProfile={(p) =>
              setTargetDb({
                host: p.host,
                port: p.port,
                database: p.database,
                user: p.user,
                password: targetDb.password,
                sslmode: p.sslmode,
                sslRootCertPath: p.sslRootCertPath,
                sslCertPath: p.sslCertPath,
                sslKeyPath: p.sslKeyPath,
              })
            }
          />
        </div>

        <SchemaSelectorBar
          sourceMode={sourceMode}
          sourceDb={sourceDb}
          targetDb={targetDb}
          selectedSchemas={selectedSchemas}
          onChangeSelectedSchemas={setSelectedSchemas}
        />

        <AdvancedOptionsDrawer
          lockTimeout={lockTimeout}
          onChangeLockTimeout={setLockTimeout}
          qualifySchema={qualifySchema}
          onChangeQualifySchema={setQualifySchema}
          noComments={noComments}
          onChangeNoComments={setNoComments}
          autoStubCrossSchemaFks={autoStubCrossSchemaFks}
          onChangeAutoStubCrossSchemaFks={setAutoStubCrossSchemaFks}
          ignoreConfig={ignoreConfig}
          onChangeIgnoreConfig={setIgnoreConfig}
          useExternalPlanDb={useExternalPlanDb}
          onToggleExternalPlanDb={setUseExternalPlanDb}
          externalPlanDb={externalPlanDb}
          onChangeExternalPlanDb={setExternalPlanDb}
        />

        {compareError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-4 flex items-start gap-3 text-xs text-rose-200">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <strong className="text-rose-300">Compare Failed</strong>
              <pre className="whitespace-pre-wrap font-mono text-rose-100/90">{compareError}</pre>
            </div>
          </div>
        )}

        {compareResult && (
          <DiffWorkbench
            result={compareResult}
            applyStatus={applyStatus}
            applyLogs={applyLogs}
            onOpenApplyModal={(schemas) => setApplyModalSchemas(schemas)}
            onCreateMissingSchemas={async (missing) => {
              await createTargetSchemas(targetDb, missing);
              await handleCompare();
            }}
          />
        )}
      </main>

      {compareResult && applyModalSchemas && (
        <ApplyConfirmModal
          open={Boolean(applyModalSchemas)}
          result={compareResult}
          selectedSchemas={applyModalSchemas}
          lockTimeout={lockTimeout}
          onClose={() => setApplyModalSchemas(null)}
          onConfirm={handleConfirmApply}
        />
      )}
    </div>
  );
}

export default App;
