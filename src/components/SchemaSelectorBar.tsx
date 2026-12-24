import { useState } from 'react';
import { Layers, Loader2, Plus, RefreshCw } from 'lucide-react';
import { fetchSchemas } from '../api/client';
import type { DbConnectionForm } from '../types/api';

interface SchemaSelectorBarProps {
  sourceMode: 'database' | 'sql';
  sourceDb: DbConnectionForm;
  targetDb: DbConnectionForm;
  selectedSchemas: string[];
  onChangeSelectedSchemas: (schemas: string[]) => void;
}

export function SchemaSelectorBar({
  sourceMode,
  sourceDb,
  targetDb,
  selectedSchemas,
  onChangeSelectedSchemas,
}: SchemaSelectorBarProps) {
  const [available, setAvailable] = useState<string[]>(['public']);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customSchema, setCustomSchema] = useState('');

  const handleLoadSchemas = async (from: 'source' | 'target') => {
    setLoading(true);
    setError(null);
    try {
      const conn = from === 'source' && sourceMode === 'database' ? sourceDb : targetDb;
      const list = await fetchSchemas(conn);
      const merged = Array.from(new Set([...list, ...selectedSchemas]));
      setAvailable(merged);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const toggleSchema = (name: string) => {
    if (selectedSchemas.includes(name)) {
      if (selectedSchemas.length === 1) return; // keep at least one
      onChangeSelectedSchemas(selectedSchemas.filter((s) => s !== name));
    } else {
      onChangeSelectedSchemas([...selectedSchemas, name]);
    }
  };

  const handleAddCustom = () => {
    const clean = customSchema.trim();
    if (!clean) return;
    if (!available.includes(clean)) setAvailable([...available, clean]);
    if (!selectedSchemas.includes(clean)) onChangeSelectedSchemas([...selectedSchemas, clean]);
    setCustomSchema('');
  };

  return (
    <div className="rounded-xl bg-slate-900/70 border border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mr-1">
          <Layers className="w-4 h-4 text-emerald-400" />
          <span>Schemas to Compare:</span>
        </div>

        {available.map((schema) => {
          const active = selectedSchemas.includes(schema);
          return (
            <button
              key={schema}
              type="button"
              onClick={() => toggleSchema(schema)}
              className={`px-2.5 py-1 rounded-md text-xs font-mono border transition cursor-pointer ${
                active
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 font-semibold'
                  : 'bg-slate-950 text-slate-400 border-slate-800 hover:border-slate-700 hover:text-slate-200'
              }`}
            >
              {schema}
            </button>
          );
        })}

        <div className="flex items-center gap-1 ml-1">
          <input
            type="text"
            value={customSchema}
            onChange={(e) => setCustomSchema(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddCustom();
            }}
            placeholder="Add schema..."
            className="w-28 rounded-md bg-slate-950 border border-slate-800 px-2 py-1 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            onClick={handleAddCustom}
            title="Add schema"
            className="p-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {error && <span className="text-xs text-rose-400 max-w-xs truncate">{error}</span>}
        {sourceMode === 'database' && (
          <button
            type="button"
            onClick={() => handleLoadSchemas('source')}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            Load Source Schemas
          </button>
        )}
        <button
          type="button"
          onClick={() => handleLoadSchemas('target')}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
          Load Target Schemas
        </button>
      </div>
    </div>
  );
}
