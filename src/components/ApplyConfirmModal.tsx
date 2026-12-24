import { useState } from 'react';
import { AlertTriangle, Play, X } from 'lucide-react';
import type { CompareJobResult } from '../types/api';

interface ApplyConfirmModalProps {
  open: boolean;
  result: CompareJobResult;
  selectedSchemas: string[];
  lockTimeout: string;
  onClose: () => void;
  onConfirm: (confirmDbName: string) => Promise<void>;
}

export function ApplyConfirmModal({
  open,
  result,
  selectedSchemas,
  lockTimeout,
  onClose,
  onConfirm,
}: ApplyConfirmModalProps) {
  const [typedDb, setTypedDb] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const highHazards = result.schemas
    .filter((s) => selectedSchemas.includes(s.schema))
    .flatMap((s) => s.hazards.filter((h) => h.severity === 'high'));

  const requiresTyping = highHazards.length > 0;
  const canProceed = !requiresTyping || typedDb === result.targetDisplay.database;

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(typedDb);
      setTypedDb('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Confirm Migration Apply</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex flex-col gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 flex flex-col gap-1">
            <div>
              <span className="text-slate-400">Target Database:</span>{' '}
              <strong className="text-white font-mono">
                {result.targetDisplay.user}@{result.targetDisplay.host}:{result.targetDisplay.port}/
                {result.targetDisplay.database}
              </strong>
            </div>
            <div>
              <span className="text-slate-400">Schemas:</span>{' '}
              <span className="font-mono text-emerald-300">{selectedSchemas.join(', ')}</span>
            </div>
            <div>
              <span className="text-slate-400">Lock Timeout:</span>{' '}
              <span className="font-mono text-slate-200">{lockTimeout || 'PostgreSQL default'}</span>
            </div>
          </div>

          {selectedSchemas.length > 1 && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-200">
              Multi-schema apply runs one <code className="font-mono">pgschema apply</code> command per schema; each schema commits independently.
            </div>
          )}

          {requiresTyping && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/40 text-rose-200 flex flex-col gap-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                {highHazards.length} Destructive Change(s) Detected
              </div>
              <p className="text-rose-100/90">
                Type the target database name <code className="px-1 py-0.5 rounded bg-black/40 font-mono">{result.targetDisplay.database}</code> below to confirm execution:
              </p>
              <input
                type="text"
                value={typedDb}
                onChange={(e) => setTypedDb(e.target.value)}
                placeholder={result.targetDisplay.database}
                className="rounded-lg bg-slate-950 border border-rose-500/50 px-3 py-1.5 text-xs font-mono text-white focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/60 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canProceed || submitting}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-white cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {submitting ? 'Starting...' : 'Execute Migration'}
          </button>
        </div>
      </div>
    </div>
  );
}
