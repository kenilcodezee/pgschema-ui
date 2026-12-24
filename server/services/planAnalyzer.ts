import type { MigrationHazard, PgschemaPlanJson, PlanSummary } from '../types.js';

function normalizePluralType(rawType: string): string {
  const cleaned = rawType.replace(/_/g, ' ');
  if (cleaned.startsWith('table.')) return 'tables';
  if (cleaned.startsWith('view.')) return 'views';
  if (cleaned.startsWith('materialized view.')) return 'materialized views';
  if (cleaned.endsWith('s')) return cleaned;
  if (cleaned === 'index') return 'indexes';
  if (cleaned === 'policy') return 'policies';
  if (cleaned === 'default privilege') return 'default privileges';
  if (cleaned === 'column privilege') return 'column privileges';
  if (cleaned === 'revoked default privilege') return 'revoked default privileges';
  return `${cleaned}s`;
}

function mapOpToBucket(operation: string): 'add' | 'change' | 'destroy' {
  if (operation === 'create') return 'add';
  if (operation === 'drop') return 'destroy';
  return 'change';
}

export function summarizePlan(plan: PgschemaPlanJson): PlanSummary {
  const byType: PlanSummary['byType'] = {};
  const tableOps = new Map<string, string>();
  const viewOps = new Map<string, string>();
  const matViewOps = new Map<string, string>();
  const seenKeys = new Set<string>();

  const bump = (bucketName: string, opBucket: 'add' | 'change' | 'destroy') => {
    if (!byType[bucketName]) {
      byType[bucketName] = { add: 0, change: 0, destroy: 0 };
    }
    byType[bucketName][opBucket] += 1;
  };

  for (const group of plan.groups ?? []) {
    for (const step of group.steps ?? []) {
      const rawType = step.type ?? '';
      const op = step.operation ?? 'alter';
      const objPath = step.path ?? step.sql.slice(0, 60);

      if (!rawType) continue;

      if (rawType === 'table') {
        tableOps.set(objPath, op);
      } else if (rawType.startsWith('table.')) {
        const parentPath = objPath.split('.').slice(0, 2).join('.');
        if (!tableOps.has(parentPath)) {
          tableOps.set(parentPath, 'alter');
        }
      } else if (rawType === 'view') {
        const prev = viewOps.get(objPath);
        if (prev === 'recreate' && op === 'create') {
          viewOps.set(objPath, 'alter');
        } else {
          viewOps.set(objPath, op);
        }
      } else if (rawType.startsWith('view.')) {
        const parentPath = objPath.split('.').slice(0, 2).join('.');
        if (!viewOps.has(parentPath)) {
          viewOps.set(parentPath, 'alter');
        }
      } else if (rawType === 'materialized_view' || rawType === 'materialized view') {
        const prev = matViewOps.get(objPath);
        if (prev === 'recreate' && op === 'create') {
          matViewOps.set(objPath, 'alter');
        } else {
          matViewOps.set(objPath, op);
        }
      } else if (rawType.startsWith('materialized_view.') || rawType.startsWith('materialized view.')) {
        const parentPath = objPath.split('.').slice(0, 2).join('.');
        if (!matViewOps.has(parentPath)) {
          matViewOps.set(parentPath, 'alter');
        }
      } else {
        const plural = normalizePluralType(rawType);
        const dedupeKey = `${plural}::${objPath}::${op}`;
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          bump(plural, mapOpToBucket(op));
        }
      }
    }
  }

  for (const op of tableOps.values()) bump('tables', mapOpToBucket(op));
  for (const op of viewOps.values()) bump('views', mapOpToBucket(op));
  for (const op of matViewOps.values()) bump('materialized views', mapOpToBucket(op));

  let add = 0;
  let change = 0;
  let destroy = 0;
  for (const item of Object.values(byType)) {
    add += item.add;
    change += item.change;
    destroy += item.destroy;
  }

  return {
    total: add + change + destroy,
    add,
    change,
    destroy,
    byType,
  };
}

export function detectHazards(plan: PgschemaPlanJson): MigrationHazard[] {
  const hazards: MigrationHazard[] = [];

  (plan.groups ?? []).forEach((group, groupIndex) => {
    (group.steps ?? []).forEach((step, stepIndex) => {
      const upper = step.sql.toUpperCase();

      if (/\bDROP\s+TABLE\b/.test(upper)) {
        hazards.push({
          severity: 'high',
          code: 'DROP_TABLE',
          title: 'Drops an entire table',
          description: 'All rows and dependent data in this table will be permanently deleted.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      } else if (/\bDROP\s+COLUMN\b/.test(upper)) {
        hazards.push({
          severity: 'high',
          code: 'DROP_COLUMN',
          title: 'Drops a table column',
          description: 'Data stored in this column will be permanently removed (check if a rename occurred).',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      } else if (/\bDROP\s+SCHEMA\b/.test(upper) || /\bTRUNCATE\b/.test(upper)) {
        hazards.push({
          severity: 'high',
          code: 'DESTRUCTIVE_DDL',
          title: 'Destructive schema or truncate operation',
          description: 'Operation can remove objects or wipe table data.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      } else if (/\bCASCADE\b/.test(upper) && /\bDROP\b/.test(upper)) {
        hazards.push({
          severity: 'high',
          code: 'DROP_CASCADE',
          title: 'Cascading DROP statement',
          description: 'DROP ... CASCADE can remove dependent views, constraints, or triggers.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      }

      if (/\bALTER\s+COLUMN\b[\s\S]*\bTYPE\b/.test(upper)) {
        hazards.push({
          severity: 'medium',
          code: 'ALTER_COLUMN_TYPE',
          title: 'Changes column data type',
          description: 'May rewrite the table under an exclusive lock or fail if existing values cannot cast.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      } else if (
        /\bADD\s+COLUMN\b[\s\S]*\bNOT\s+NULL\b/.test(upper) &&
        !/\bDEFAULT\b/.test(upper)
      ) {
        hazards.push({
          severity: 'medium',
          code: 'ADD_NOT_NULL_NO_DEFAULT',
          title: 'Adds NOT NULL column without DEFAULT',
          description:
            'Succeeds on empty tables, but fails on populated production tables unless a DEFAULT is added or rows are backfilled first.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      } else if (/\bDROP\s+(?:FUNCTION|PROCEDURE|VIEW|MATERIALIZED\s+VIEW|TRIGGER|POLICY|TYPE|SEQUENCE)\b/.test(upper)) {
        hazards.push({
          severity: 'medium',
          code: 'DROP_OBJECT',
          title: 'Drops a database object',
          description: 'Verify no application queries or downstream views rely on the removed object.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      }

      if (/\bCONCURRENTLY\b/.test(upper)) {
        hazards.push({
          severity: 'info',
          code: 'CONCURRENT_OP',
          title: 'Non-transactional concurrent operation',
          description: 'Runs outside a transaction block; if interrupted, verify index validity.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      }

      if (step.directive?.type === 'wait') {
        hazards.push({
          severity: 'info',
          code: 'WAIT_DIRECTIVE',
          title: 'Polling wait step',
          description: step.directive.message || 'Waits for an online operation to finish before continuing.',
          sql: step.sql,
          groupIndex,
          stepIndex,
        });
      }
    });
  });

  return hazards;
}
