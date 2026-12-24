import { useMemo, useRef, useState } from 'react';
import { diffLines, diffWordsWithSpace, type Change } from 'diff';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  FoldVertical,
  Rows3,
  UnfoldVertical,
  WrapText,
} from 'lucide-react';

interface DiffcheckerViewerProps {
  targetDdl: string;
  sourceDdl: string;
  leftTitle?: string;
  rightTitle?: string;
}

type RowKind = 'unchanged' | 'modified' | 'removed' | 'added';

interface AlignedRow {
  rowIndex: number;
  kind: RowKind;
  hunkId: number | null;
  leftNum: number | null;
  rightNum: number | null;
  leftText: string | null;
  rightText: string | null;
  wordParts?: Change[];
}

type DisplayItem =
  | { type: 'row'; row: AlignedRow }
  | { type: 'collapsed'; id: string; count: number; startRow: number; endRow: number };

function splitLinesClean(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function buildAlignedDiff(targetDdl: string, sourceDdl: string): {
  rows: AlignedRow[];
  removals: number;
  additions: number;
  hunkCount: number;
} {
  const parts = diffLines(targetDdl, sourceDdl);
  const rows: AlignedRow[] = [];

  let leftNum = 1;
  let rightNum = 1;
  let removals = 0;
  let additions = 0;
  let hunkCount = 0;

  let i = 0;
  while (i < parts.length) {
    const cur = parts[i];

    if (!cur.added && !cur.removed) {
      const lines = splitLinesClean(cur.value);
      for (const line of lines) {
        rows.push({
          rowIndex: rows.length,
          kind: 'unchanged',
          hunkId: null,
          leftNum: leftNum++,
          rightNum: rightNum++,
          leftText: line,
          rightText: line,
        });
      }
      i += 1;
      continue;
    }

    // Group adjacent removed + added into one paired change hunk
    const removedLines: string[] = [];
    const addedLines: string[] = [];

    if (cur.removed) {
      removedLines.push(...splitLinesClean(cur.value));
      i += 1;
      if (i < parts.length && parts[i].added) {
        addedLines.push(...splitLinesClean(parts[i].value));
        i += 1;
      }
    } else if (cur.added) {
      addedLines.push(...splitLinesClean(cur.value));
      i += 1;
    }

    const currentHunk = hunkCount++;
    removals += removedLines.length;
    additions += addedLines.length;

    const maxLen = Math.max(removedLines.length, addedLines.length);
    for (let k = 0; k < maxLen; k += 1) {
      const hasLeft = k < removedLines.length;
      const hasRight = k < addedLines.length;
      const leftText = hasLeft ? removedLines[k] : null;
      const rightText = hasRight ? addedLines[k] : null;

      let kind: RowKind = 'modified';
      let wordParts: Change[] | undefined;

      if (hasLeft && hasRight) {
        kind = 'modified';
        // Compute token-level inline diff for reasonable line lengths
        if ((leftText?.length ?? 0) + (rightText?.length ?? 0) <= 1200) {
          wordParts = diffWordsWithSpace(leftText ?? '', rightText ?? '');
        }
      } else if (hasLeft) {
        kind = 'removed';
      } else {
        kind = 'added';
      }

      rows.push({
        rowIndex: rows.length,
        kind,
        hunkId: currentHunk,
        leftNum: hasLeft ? leftNum++ : null,
        rightNum: hasRight ? rightNum++ : null,
        leftText,
        rightText,
        wordParts,
      });
    }
  }

  return { rows, removals, additions, hunkCount };
}

function buildDisplayItems(
  rows: AlignedRow[],
  collapseUnchanged: boolean,
  expandedBlocks: Set<string>,
  hunkCount: number,
): DisplayItem[] {
  if (!collapseUnchanged || hunkCount === 0 || rows.length <= 16) {
    return rows.map((row) => ({ type: 'row', row }));
  }

  const CONTEXT = 3;
  const visible = new Array<boolean>(rows.length).fill(false);

  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].kind !== 'unchanged') {
      const start = Math.max(0, i - CONTEXT);
      const end = Math.min(rows.length - 1, i + CONTEXT);
      for (let j = start; j <= end; j += 1) {
        visible[j] = true;
      }
    }
  }

  const items: DisplayItem[] = [];
  let i = 0;
  while (i < rows.length) {
    if (visible[i]) {
      items.push({ type: 'row', row: rows[i] });
      i += 1;
    } else {
      const start = i;
      while (i < rows.length && !visible[i]) i += 1;
      const end = i - 1;
      const count = end - start + 1;
      const id = `${start}-${end}`;
      if (count <= 2 || expandedBlocks.has(id)) {
        for (let j = start; j <= end; j += 1) {
          items.push({ type: 'row', row: rows[j] });
        }
      } else {
        items.push({ type: 'collapsed', id, count, startRow: start, endRow: end });
      }
    }
  }
  return items;
}

function renderInlineTokens(parts: Change[], side: 'left' | 'right') {
  return parts.map((p, idx) => {
    if (side === 'left') {
      if (p.added) return null;
      if (p.removed) {
        return (
          <span key={idx} className="bg-rose-500/40 text-rose-50 rounded-[2px] px-[1px]">
            {p.value}
          </span>
        );
      }
      return <span key={idx}>{p.value}</span>;
    }
    if (p.removed) return null;
    if (p.added) {
      return (
        <span key={idx} className="bg-emerald-500/40 text-emerald-50 rounded-[2px] px-[1px]">
          {p.value}
        </span>
      );
    }
    return <span key={idx}>{p.value}</span>;
  });
}

export function DiffcheckerViewer({
  targetDdl,
  sourceDdl,
  leftTitle = 'Target DB (Current State)',
  rightTitle = 'Source (Desired State)',
}: DiffcheckerViewerProps) {
  const [viewMode, setViewMode] = useState<'split' | 'unified'>('split');
  const [collapseUnchanged, setCollapseUnchanged] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [expandedBlocks, setExpandedBlocks] = useState<Set<string>>(() => new Set());
  const [activeHunk, setActiveHunk] = useState(0);
  const [copiedSide, setCopiedSide] = useState<'left' | 'right' | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const hunkRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const { rows, removals, additions, hunkCount } = useMemo(
    () => buildAlignedDiff(targetDdl, sourceDdl),
    [targetDdl, sourceDdl],
  );

  const displayItems = useMemo(
    () => buildDisplayItems(rows, collapseUnchanged, expandedBlocks, hunkCount),
    [rows, collapseUnchanged, expandedBlocks, hunkCount],
  );

  const jumpToHunk = (nextIndex: number) => {
    if (hunkCount === 0) return;
    const wrapped = ((nextIndex % hunkCount) + hunkCount) % hunkCount;
    setActiveHunk(wrapped);
    const el = hunkRefs.current.get(wrapped);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleCopy = async (side: 'left' | 'right') => {
    const text = side === 'left' ? targetDdl : sourceDdl;
    await navigator.clipboard.writeText(text);
    setCopiedSide(side);
    setTimeout(() => setCopiedSide(null), 1500);
  };

  const firstRowOfHunk = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of rows) {
      if (r.hunkId !== null && !map.has(r.hunkId)) {
        map.set(r.hunkId, r.rowIndex);
      }
    }
    return map;
  }, [rows]);

  const codeWrapClass = wrapLines
    ? 'whitespace-pre-wrap break-all'
    : 'whitespace-pre';

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden flex flex-col">
      {/* Diffchecker-style Toolbar */}
      <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 font-mono">
            -{removals} removal{removals === 1 ? '' : 's'}
          </span>
          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
            +{additions} addition{additions === 1 ? '' : 's'}
          </span>
          <span className="text-slate-400 font-mono">
            {hunkCount === 0 ? 'Identical' : `${hunkCount} change block${hunkCount === 1 ? '' : 's'}`}
          </span>

          {hunkCount > 0 && (
            <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-950 overflow-hidden ml-1">
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk - 1)}
                title="Previous change block"
                className="px-2 py-1 hover:bg-slate-800 text-slate-300 flex items-center gap-1 cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 py-1 border-x border-slate-800 font-mono text-[11px] text-slate-400">
                {Math.min(activeHunk + 1, hunkCount)}/{hunkCount}
              </span>
              <button
                type="button"
                onClick={() => jumpToHunk(activeHunk + 1)}
                title="Next change block"
                className="px-2 py-1 hover:bg-slate-800 text-slate-300 flex items-center gap-1 cursor-pointer"
              >
                Next
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hunkCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setExpandedBlocks(new Set());
                setCollapseUnchanged((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border transition cursor-pointer ${
                collapseUnchanged
                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
              }`}
            >
              {collapseUnchanged ? (
                <UnfoldVertical className="w-3.5 h-3.5" />
              ) : (
                <FoldVertical className="w-3.5 h-3.5" />
              )}
              {collapseUnchanged ? 'Show Full DDL' : 'Collapse Unchanged'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setWrapLines((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border transition cursor-pointer ${
              wrapLines
                ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
            }`}
          >
            <WrapText className="w-3.5 h-3.5" />
            Wrap
          </button>

          <div className="inline-flex rounded-md border border-slate-700 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs cursor-pointer ${
                viewMode === 'split' ? 'bg-slate-800 text-white font-medium' : 'text-slate-400'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              Split
            </button>
            <button
              type="button"
              onClick={() => setViewMode('unified')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs cursor-pointer ${
                viewMode === 'unified' ? 'bg-slate-800 text-white font-medium' : 'text-slate-400'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" />
              Unified
            </button>
          </div>
        </div>
      </div>

      {/* Column Headers */}
      {viewMode === 'split' && (
        <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-900/70 text-xs">
          <div className="px-3 py-1.5 border-r border-slate-800 flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-300">{leftTitle}</span>
            <button
              type="button"
              onClick={() => handleCopy('left')}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              {copiedSide === 'left' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              Copy
            </button>
          </div>
          <div className="px-3 py-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold text-sky-300">{rightTitle}</span>
            <button
              type="button"
              onClick={() => handleCopy('right')}
              className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              {copiedSide === 'right' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              Copy
            </button>
          </div>
        </div>
      )}

      {/* Synchronized Row-Aligned Body */}
      <div
        ref={containerRef}
        className="max-h-[580px] overflow-y-auto overflow-x-auto font-mono text-xs leading-5"
      >
        {rows.length === 0 ? (
          <div className="p-8 text-center text-slate-500 italic">No DDL content on either side.</div>
        ) : viewMode === 'split' ? (
          <div className="min-w-full">
            {displayItems.map((item) => {
              if (item.type === 'collapsed') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setExpandedBlocks((prev) => new Set([...prev, item.id]))
                    }
                    className="w-full py-1.5 px-3 bg-slate-900/90 hover:bg-slate-800 border-y border-slate-800/80 text-center text-[11px] text-sky-300 cursor-pointer"
                  >
                    ⋯ Expand {item.count} unchanged lines ⋯
                  </button>
                );
              }

              const r = item.row;
              const isHunkStart = r.hunkId !== null && firstRowOfHunk.get(r.hunkId) === r.rowIndex;
              const isActiveHunk = r.hunkId !== null && r.hunkId === activeHunk;

              const leftBg =
                r.leftText === null
                  ? 'bg-slate-900/50 text-slate-600'
                  : r.kind === 'removed' || r.kind === 'modified'
                    ? 'bg-rose-500/12 text-rose-100'
                    : 'text-slate-300';

              const rightBg =
                r.rightText === null
                  ? 'bg-slate-900/50 text-slate-600'
                  : r.kind === 'added' || r.kind === 'modified'
                    ? 'bg-emerald-500/12 text-emerald-100'
                    : 'text-slate-300';

              return (
                <div
                  key={r.rowIndex}
                  ref={(el) => {
                    if (isHunkStart && r.hunkId !== null) {
                      if (el) hunkRefs.current.set(r.hunkId, el);
                      else hunkRefs.current.delete(r.hunkId);
                    }
                  }}
                  className={`grid grid-cols-2 border-b border-slate-900/60 ${
                    isActiveHunk ? 'ring-1 ring-inset ring-amber-400/40' : ''
                  }`}
                >
                  {/* Left Cell */}
                  <div className={`flex items-stretch border-r border-slate-800 min-w-0 ${leftBg}`}>
                    <span className="w-11 shrink-0 select-none text-right pr-2 py-0.5 text-[11px] text-slate-600 border-r border-slate-800/70 bg-black/20">
                      {r.leftNum ?? ''}
                    </span>
                    <span className="w-5 shrink-0 select-none text-center py-0.5 text-rose-400 font-bold">
                      {r.leftText !== null && (r.kind === 'removed' || r.kind === 'modified') ? '-' : ''}
                    </span>
                    <div className={`flex-1 py-0.5 pr-3 min-w-0 ${codeWrapClass}`}>
                      {r.leftText === null
                        ? ''
                        : r.wordParts
                          ? renderInlineTokens(r.wordParts, 'left')
                          : r.leftText}
                    </div>
                  </div>

                  {/* Right Cell */}
                  <div className={`flex items-stretch min-w-0 ${rightBg}`}>
                    <span className="w-11 shrink-0 select-none text-right pr-2 py-0.5 text-[11px] text-slate-600 border-r border-slate-800/70 bg-black/20">
                      {r.rightNum ?? ''}
                    </span>
                    <span className="w-5 shrink-0 select-none text-center py-0.5 text-emerald-400 font-bold">
                      {r.rightText !== null && (r.kind === 'added' || r.kind === 'modified') ? '+' : ''}
                    </span>
                    <div className={`flex-1 py-0.5 pr-3 min-w-0 ${codeWrapClass}`}>
                      {r.rightText === null
                        ? ''
                        : r.wordParts
                          ? renderInlineTokens(r.wordParts, 'right')
                          : r.rightText}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* Unified View */
          <div className="min-w-full">
            {displayItems.map((item) => {
              if (item.type === 'collapsed') {
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      setExpandedBlocks((prev) => new Set([...prev, item.id]))
                    }
                    className="w-full py-1.5 px-3 bg-slate-900/90 hover:bg-slate-800 border-y border-slate-800/80 text-center text-[11px] text-sky-300 cursor-pointer"
                  >
                    ⋯ Expand {item.count} unchanged lines ⋯
                  </button>
                );
              }

              const r = item.row;
              if (r.kind === 'unchanged') {
                return (
                  <div key={r.rowIndex} className="flex items-stretch text-slate-300 border-b border-slate-900/60">
                    <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-slate-600 bg-black/20 select-none">
                      {r.leftNum}
                    </span>
                    <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-slate-600 border-r border-slate-800 bg-black/20 select-none">
                      {r.rightNum}
                    </span>
                    <span className="w-6 shrink-0 text-center py-0.5 select-none" />
                    <div className={`flex-1 py-0.5 pr-3 min-w-0 ${codeWrapClass}`}>{r.leftText}</div>
                  </div>
                );
              }

              return (
                <div key={r.rowIndex} className="flex flex-col">
                  {r.leftText !== null && (
                    <div className="flex items-stretch bg-rose-500/12 text-rose-100 border-b border-slate-900/60">
                      <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-rose-400/70 bg-black/20 select-none">
                        {r.leftNum}
                      </span>
                      <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-slate-700 border-r border-slate-800 bg-black/20 select-none" />
                      <span className="w-6 shrink-0 text-center py-0.5 text-rose-400 font-bold select-none">-</span>
                      <div className={`flex-1 py-0.5 pr-3 min-w-0 ${codeWrapClass}`}>
                        {r.wordParts ? renderInlineTokens(r.wordParts, 'left') : r.leftText}
                      </div>
                    </div>
                  )}
                  {r.rightText !== null && (
                    <div className="flex items-stretch bg-emerald-500/12 text-emerald-100 border-b border-slate-900/60">
                      <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-slate-700 bg-black/20 select-none" />
                      <span className="w-10 shrink-0 text-right pr-2 py-0.5 text-[11px] text-emerald-400/70 border-r border-slate-800 bg-black/20 select-none">
                        {r.rightNum}
                      </span>
                      <span className="w-6 shrink-0 text-center py-0.5 text-emerald-400 font-bold select-none">+</span>
                      <div className={`flex-1 py-0.5 pr-3 min-w-0 ${codeWrapClass}`}>
                        {r.wordParts ? renderInlineTokens(r.wordParts, 'right') : r.rightText}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
