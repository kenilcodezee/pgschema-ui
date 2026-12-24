import { createTwoFilesPatch } from 'diff';
import type { ObjectDiffItem } from '../types.js';

export interface ParsedSqlObject {
  key: string;
  objectType: string;
  name: string;
  ddl: string;
  attachedCounts?: ObjectDiffItem['attachedCounts'];
}

interface RawBlock {
  rawName: string;
  objectType: string;
  ddl: string;
}

const HEADER_REGEX = /^--\s*Name:\s*(.+?);\s*Type:\s*(.+?);\s*Schema:\s*(.+?);\s*Owner:\s*(.+?)\s*$/;

function normalizeIdentifier(rawIdent: string): string {
  // Strip schema prefix if present (e.g. "public"."employee_work_details" -> employee_work_details)
  const parts = rawIdent.trim().split('.');
  const last = parts[parts.length - 1] ?? rawIdent;
  return last.replace(/^"(.*)"$/, '$1').trim();
}

function extractTargetRelationFromSql(objectType: string, ddl: string): string | null {
  if (objectType === 'CONSTRAINT') {
    const m = /\bALTER\s+TABLE\s+(?:ONLY\s+)?([^\s(;]+)/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  if (objectType === 'INDEX') {
    const m = /\bON\s+(?:ONLY\s+)?([^\s(;]+)/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  if (objectType === 'RLS') {
    const m = /\bALTER\s+TABLE\s+(?:ONLY\s+)?([^\s(;]+)/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  if (objectType === 'POLICY') {
    const m = /\bON\s+([^\s(;]+)/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  if (objectType === 'TRIGGER') {
    const m = /\bON\s+([^\s(;]+)/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  if (objectType === 'PRIVILEGE' || objectType === 'COLUMN PRIVILEGE') {
    // Handles: GRANT ... ON [TABLE] <rel> TO ... / REVOKE ... ON [TABLE] <rel> FROM ...
    const m = /\bON\s+(?:TABLE\s+)?([^\s(;]+)\s+(?:TO|FROM)\b/i.exec(ddl);
    return m?.[1] ? normalizeIdentifier(m[1]) : null;
  }
  return null;
}

function extractAttachedIndexName(ddl: string): string | null {
  const m = /\bALTER\s+INDEX\s+(?:IF\s+EXISTS\s+)?([^\s(;]+)\s+ATTACH\s+PARTITION\b/i.exec(ddl);
  return m?.[1] ? normalizeIdentifier(m[1]) : null;
}

function disambiguateTableScopedName(objectType: string, rawName: string, ddl: string): string {
  const rel = extractTargetRelationFromSql(objectType, ddl);
  if (rel && (objectType === 'TRIGGER' || objectType === 'POLICY' || objectType === 'CONSTRAINT')) {
    return `${rel}.${rawName}`;
  }
  return rawName;
}

export function stripDumpCommentHeaders(dumpSql: string): string {
  if (!dumpSql) return '';
  const lines = dumpSql.split(/\r?\n/);
  const out: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (
      lines[i].trim() === '--' &&
      i + 1 < lines.length &&
      HEADER_REGEX.test(lines[i + 1]) &&
      i + 2 < lines.length &&
      lines[i + 2].trim() === '--'
    ) {
      i += 2;
      continue;
    }
    if (HEADER_REGEX.test(lines[i])) {
      continue;
    }
    out.push(lines[i]);
  }

  return out.join('\n').replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
}

function parseRawBlocks(dumpSql: string): RawBlock[] {
  if (!dumpSql.trim()) return [];

  const lines = dumpSql.split(/\r?\n/);
  const blocks: RawBlock[] = [];

  let currentName = '';
  let currentType = '';
  let buffer: string[] = [];

  const flush = () => {
    if (!currentName || !currentType) return;
    const ddl = buffer.join('\n').trim();
    if (!ddl) return;
    blocks.push({
      rawName: currentName.trim(),
      objectType: currentType.trim().toUpperCase(),
      ddl,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const match = HEADER_REGEX.exec(line);
    if (match) {
      if (buffer.length > 0 && buffer[buffer.length - 1].trim() === '--') {
        buffer.pop();
      }
      flush();
      currentName = match[1];
      currentType = match[2];
      buffer = [];
      if (i + 1 < lines.length && lines[i + 1].trim() === '--') {
        i += 1;
      }
      continue;
    }

    if (currentName) {
      buffer.push(line);
    }
  }
  flush();

  return blocks;
}

interface RelationBucket {
  key: string;
  objectType: 'TABLE' | 'VIEW' | 'MATERIALIZED VIEW';
  name: string;
  normName: string;
  baseDdls: string[];
  constraints: string[];
  indexes: string[];
  rls: string[];
  policies: string[];
  triggers: string[];
  privileges: string[];
}

function formatRelationBucketDdl(bucket: RelationBucket): string {
  const parts: string[] = [];
  parts.push(bucket.baseDdls.join('\n\n'));

  if (bucket.constraints.length > 0) {
    parts.push(`-- Constraints & Foreign Keys\n${bucket.constraints.join('\n')}`);
  }
  if (bucket.indexes.length > 0) {
    parts.push(`-- Indexes\n${bucket.indexes.join('\n')}`);
  }
  if (bucket.rls.length > 0 || bucket.policies.length > 0) {
    const secLines = [...bucket.rls, ...bucket.policies];
    parts.push(`-- Row-Level Security & Policies\n${secLines.join('\n')}`);
  }
  if (bucket.triggers.length > 0) {
    parts.push(`-- Table Triggers\n${bucket.triggers.join('\n')}`);
  }
  if (bucket.privileges.length > 0) {
    parts.push(`-- Privileges\n${bucket.privileges.join('\n')}`);
  }

  return parts.join('\n\n');
}

export function parseDumpedObjects(dumpSql: string): ParsedSqlObject[] {
  const rawBlocks = parseRawBlocks(dumpSql);
  if (rawBlocks.length === 0) return [];

  // First pass: register all top-level relations (TABLE, VIEW, MATERIALIZED VIEW)
  const relations = new Map<string, RelationBucket>();
  const relationOrder: string[] = [];

  for (const blk of rawBlocks) {
    if (
      blk.objectType === 'TABLE' ||
      blk.objectType === 'VIEW' ||
      blk.objectType === 'MATERIALIZED VIEW'
    ) {
      const normName = normalizeIdentifier(blk.rawName);
      let bucket = relations.get(normName);
      if (!bucket) {
        bucket = {
          key: `${blk.objectType}::${normName}`,
          objectType: blk.objectType,
          name: normName,
          normName,
          baseDdls: [],
          constraints: [],
          indexes: [],
          rls: [],
          policies: [],
          triggers: [],
          privileges: [],
        };
        relations.set(normName, bucket);
        relationOrder.push(normName);
      }
      bucket.baseDdls.push(blk.ddl);
    }
  }

  // Second pass: attach table/view-owned objects to their parent relation,
  // and preserve standalone objects (functions, procedures, types, sequences, etc.).
  const indexToRelation = new Map<string, string>();
  const standaloneMap = new Map<string, ParsedSqlObject>();
  const standaloneOrder: string[] = [];

  const addStandalone = (blk: RawBlock) => {
    const cleanName = disambiguateTableScopedName(blk.objectType, blk.rawName, blk.ddl);
    const key = `${blk.objectType}::${cleanName}`;
    const existing = standaloneMap.get(key);
    if (existing) {
      existing.ddl = `${existing.ddl}\n\n${blk.ddl}`;
    } else {
      standaloneMap.set(key, {
        key,
        objectType: blk.objectType,
        name: cleanName,
        ddl: blk.ddl,
      });
      standaloneOrder.push(key);
    }
  };

  for (const blk of rawBlocks) {
    if (
      blk.objectType === 'TABLE' ||
      blk.objectType === 'VIEW' ||
      blk.objectType === 'MATERIALIZED VIEW'
    ) {
      continue;
    }

    if (blk.objectType === 'CONSTRAINT') {
      const rel = extractTargetRelationFromSql('CONSTRAINT', blk.ddl);
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.constraints.push(blk.ddl);
        continue;
      }
    } else if (blk.objectType === 'INDEX') {
      let rel = extractTargetRelationFromSql('INDEX', blk.ddl);
      if (rel) {
        indexToRelation.set(normalizeIdentifier(blk.rawName), rel);
      } else {
        const attachedIdx = extractAttachedIndexName(blk.ddl);
        if (attachedIdx) {
          rel = indexToRelation.get(attachedIdx) ?? null;
        }
      }
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.indexes.push(blk.ddl);
        continue;
      }
    } else if (blk.objectType === 'RLS') {
      const rel = extractTargetRelationFromSql('RLS', blk.ddl);
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.rls.push(blk.ddl);
        continue;
      }
    } else if (blk.objectType === 'POLICY') {
      const rel = extractTargetRelationFromSql('POLICY', blk.ddl);
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.policies.push(blk.ddl);
        continue;
      }
    } else if (blk.objectType === 'TRIGGER') {
      const rel = extractTargetRelationFromSql('TRIGGER', blk.ddl);
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.triggers.push(blk.ddl);
        continue;
      }
    } else if (blk.objectType === 'PRIVILEGE' || blk.objectType === 'COLUMN PRIVILEGE') {
      const rel = extractTargetRelationFromSql(blk.objectType, blk.ddl);
      const bucket = rel ? relations.get(rel) : undefined;
      if (bucket) {
        bucket.privileges.push(blk.ddl);
        continue;
      }
    }

    addStandalone(blk);
  }

  const results: ParsedSqlObject[] = [];

  for (const normName of relationOrder) {
    const bucket = relations.get(normName)!;
    results.push({
      key: bucket.key,
      objectType: bucket.objectType,
      name: bucket.name,
      ddl: formatRelationBucketDdl(bucket),
      attachedCounts: {
        constraints: bucket.constraints.length,
        indexes: bucket.indexes.length,
        triggers: bucket.triggers.length,
        policies: bucket.policies.length,
        hasRls: bucket.rls.length > 0,
        privileges: bucket.privileges.length,
      },
    });
  }

  for (const key of standaloneOrder) {
    results.push(standaloneMap.get(key)!);
  }

  return results;
}

export function buildObjectDiffs(
  schema: string,
  targetSql: string,
  sourceSql: string,
): ObjectDiffItem[] {
  const targetObjects = parseDumpedObjects(targetSql);
  const sourceObjects = parseDumpedObjects(sourceSql);

  const targetMap = new Map(targetObjects.map((o) => [o.key, o]));
  const sourceMap = new Map(sourceObjects.map((o) => [o.key, o]));

  const allKeys = Array.from(new Set([...sourceMap.keys(), ...targetMap.keys()]));

  const items: ObjectDiffItem[] = [];
  for (const key of allKeys) {
    const tgt = targetMap.get(key);
    const src = sourceMap.get(key);

    const objectType = src?.objectType ?? tgt?.objectType ?? 'OBJECT';
    const name = src?.name ?? tgt?.name ?? key;
    const targetDdl = tgt?.ddl ?? '';
    const sourceDdl = src?.ddl ?? '';

    let status: ObjectDiffItem['status'] = 'unchanged';
    if (!tgt && src) status = 'added';
    else if (tgt && !src) status = 'removed';
    else if (targetDdl !== sourceDdl) status = 'modified';

    const unifiedDiff =
      status === 'unchanged'
        ? ''
        : createTwoFilesPatch(
            `target/${schema}/${name}`,
            `source/${schema}/${name}`,
            targetDdl ? `${targetDdl}\n` : '',
            sourceDdl ? `${sourceDdl}\n` : '',
            'Target (Current)',
            'Source (Desired)',
            { context: 3 },
          );

    items.push({
      id: `${schema}::${key}`,
      schema,
      objectType,
      name,
      status,
      targetDdl,
      sourceDdl,
      unifiedDiff,
      attachedCounts: src?.attachedCounts ?? tgt?.attachedCounts,
    });
  }

  const order: Record<ObjectDiffItem['status'], number> = {
    removed: 0,
    modified: 1,
    added: 2,
    unchanged: 3,
  };

  items.sort((a, b) => {
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    if (a.objectType !== b.objectType) return a.objectType.localeCompare(b.objectType);
    return a.name.localeCompare(b.name);
  });

  return items;
}
