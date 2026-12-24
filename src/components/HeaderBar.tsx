import { ArrowLeftRight, Database, GitCompare, Loader2, ShieldCheck, Terminal } from 'lucide-react';
import type { RunnerDetectionInfo, RunnerMode } from '../types/api';

interface HeaderBarProps {
  runnerInfo: RunnerDetectionInfo | null;
  runnerMode: RunnerMode;
  onChangeRunnerMode: (mode: RunnerMode) => void;
  canSwap: boolean;
  onSwap: () => void;
  comparing: boolean;
  onCompare: () => void;
}

export function HeaderBar({
  runnerInfo,
  runnerMode,
  onChangeRunnerMode,
  canSwap,
  onSwap,
  comparing,
  onCompare,
}: HeaderBarProps) {
  const currentRunner = runnerInfo?.runners[runnerMode];
  const isAvailable = currentRunner?.available ?? false;
  const versionText =
    runnerMode === 'native'
      ? runnerInfo?.runners.native.version
      : runnerMode === 'wsl'
        ? runnerInfo?.runners.wsl.version
        : null;

  return (
    <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-30">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
            <Database className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-white">pgschema UI</h1>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                PG 14–18+
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Visual PostgreSQL Schema Compare &amp; Declarative Migration Workbench
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs">
            <Terminal className="w-3.5 h-3.5 text-slate-400" />
            <span className="text-slate-400">Runner:</span>
            <select
              aria-label="pgschema runner mode"
              value={runnerMode}
              onChange={(e) => onChangeRunnerMode(e.target.value as RunnerMode)}
              className="bg-transparent text-slate-100 font-medium focus:outline-none cursor-pointer"
            >
              <option value="native" className="bg-slate-900">
                Native (macOS / Linux)
              </option>
              <option value="wsl" className="bg-slate-900">
                WSL2 (Windows)
              </option>
              <option value="docker" className="bg-slate-900">
                Docker
              </option>
            </select>
            {runnerInfo && (
              <span
                title={isAvailable ? 'Runner detected' : currentRunner?.reason}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono ${
                  isAvailable
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                {isAvailable ? (versionText ? `v${versionText}` : 'Ready') : 'Unavailable'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onSwap}
            disabled={!canSwap || comparing}
            title="Swap Source and Target connections"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 border border-slate-700 transition cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Swap
          </button>

          <button
            type="button"
            onClick={onCompare}
            disabled={comparing}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white shadow-sm shadow-emerald-950/40 transition cursor-pointer"
          >
            {comparing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Comparing...
              </>
            ) : (
              <>
                <GitCompare className="w-4 h-4" />
                Compare Schemas
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
