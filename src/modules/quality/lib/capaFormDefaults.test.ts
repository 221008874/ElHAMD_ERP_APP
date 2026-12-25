import { describe, test, expect } from 'vitest';
import {
  MANUAL_CAPA_SOURCE,
  defaultCapaSource,
  hasCompleteActionRow,
  buildCapaActionPayload,
  resolveUserDisplayName,
  trimToUndefined,
  findSourceNcr,
  ncrSeverityLabel,
} from './capaFormDefaults';
import type { Ncr } from '../../../types/firebase';

const users = new Map([
  ['user-2', 'أحمد محمد'],
  ['user-3', 'سارة علي'],
]);

const ncr = (over: Partial<Ncr> = {}): Ncr =>
  ({
    id: 'ncr-1',
    ncrNumber: 'NCR-20260715-001',
    title: 'شرخ في اللحام',
    severity: 'critical',
  }) as Ncr;

describe('defaultCapaSource (source defaults by entry point)', () => {
  test('NCR-launched entry (ncrId present) defaults to ncr', () => {
    expect(defaultCapaSource('ncr-1')).toBe('ncr');
  });

  test('manual entry (no ncrId) defaults to the non-ncr default', () => {
    expect(defaultCapaSource('')).toBe(MANUAL_CAPA_SOURCE);
    expect(MANUAL_CAPA_SOURCE).not.toBe('ncr');
  });

  test('manual default is a valid Capa source', () => {
    expect(['ncr', 'audit', 'customer_feedback', 'internal_review', 'management_review', 'other']).toContain(
      MANUAL_CAPA_SOURCE,
    );
  });
});

describe('multi-action editor at create', () => {
  test('requires at least one row with description + responsible', () => {
    expect(hasCompleteActionRow([])).toBe(false);
    expect(hasCompleteActionRow([{ description: '', responsible: '', dueDate: '2026-07-01' }])).toBe(false);
    expect(
      hasCompleteActionRow([{ description: 'إصلاح', responsible: '', dueDate: '2026-07-01' }]),
    ).toBe(false);
    expect(
      hasCompleteActionRow([{ description: '', responsible: 'user-3', dueDate: '2026-07-01' }]),
    ).toBe(false);
    expect(
      hasCompleteActionRow([{ description: 'إصلاح', responsible: 'user-3', dueDate: '2026-07-01' }]),
    ).toBe(true);
  });

  test('builds one payload action per complete row, dropping incomplete rows', () => {
    const payload = buildCapaActionPayload(
      [
        { description: 'استبدال العدة', responsible: 'user-3', dueDate: '2026-07-01' },
        { description: '', responsible: '', dueDate: '2026-07-02' },
        { description: 'تحديث الإجراء', responsible: 'user-2', dueDate: '2026-07-10' },
      ],
      users,
    );
    expect(payload).toHaveLength(2);
    expect(payload[0]).toMatchObject({
      description: 'استبدال العدة',
      responsiblePerson: 'user-3',
      responsiblePersonName: 'سارة علي',
    });
    expect(payload[0].dueDate).toEqual(new Date('2026-07-01'));
    expect(payload[1].responsiblePersonName).toBe('أحمد محمد');
  });

  test('legacy display-name responsible passes through when unresolvable', () => {
    const payload = buildCapaActionPayload(
      [{ description: 'إصلاح', responsible: 'فني قديم', dueDate: '2026-07-01' }],
      users,
    );
    expect(payload[0].responsiblePerson).toBe('فني قديم');
    expect(payload[0].responsiblePersonName).toBe('فني قديم');
  });
});

describe('assignee / product persistence', () => {
  test('stored name wins when present (legacy display-name entries keep working)', () => {
    expect(resolveUserDisplayName('فني قديم', 'فني قديم', users)).toBe('فني قديم');
  });

  test('id resolves to the user-list name when no stored name', () => {
    expect(resolveUserDisplayName('user-2', '', users)).toBe('أحمد محمد');
  });

  test('legacy id-shaped value passes through when unresolvable', () => {
    expect(resolveUserDisplayName('user-9', '', users)).toBe('user-9');
  });

  test('empty assignee falls back to —', () => {
    expect(resolveUserDisplayName('', '', users)).toBe('—');
  });

  test('blank product/link fields collapse to undefined (stay absent from payload)', () => {
    expect(trimToUndefined('')).toBeUndefined();
    expect(trimToUndefined('   ')).toBeUndefined();
    expect(trimToUndefined(undefined)).toBeUndefined();
    expect(trimToUndefined('prod-1')).toBe('prod-1');
  });
});

describe('card-header source-NCR enrichment', () => {
  const byId = new Map([['ncr-1', ncr()]]);
  const byNumber = new Map([['NCR-20260715-001', ncr()]]);

  test('joins on ncrId first', () => {
    expect(findSourceNcr({ ncrId: 'ncr-1', ncrNumber: 'NCR-20260715-001' }, byId, byNumber)?.title).toBe(
      'شرخ في اللحام',
    );
  });

  test('falls back to ncrNumber when ncrId is missing/unknown', () => {
    expect(findSourceNcr({ ncrNumber: 'NCR-20260715-001' }, byId, byNumber)?.severity).toBe('critical');
    expect(findSourceNcr({ ncrId: 'ncr-missing', ncrNumber: 'NCR-20260715-001' }, byId, byNumber)).toBeDefined();
  });

  test('unresolvable link yields undefined so the header shows — fallbacks', () => {
    expect(findSourceNcr({ ncrId: 'ncr-missing', ncrNumber: 'NCR-404' }, byId, byNumber)).toBeUndefined();
    expect(findSourceNcr({}, byId, byNumber)).toBeUndefined();
  });

  test('severity labels with — fallback (never raw ids)', () => {
    expect(ncrSeverityLabel('critical')).toBe('حرج');
    expect(ncrSeverityLabel('major')).toBe('رئيسي');
    expect(ncrSeverityLabel('minor')).toBe('بسيط');
    expect(ncrSeverityLabel(undefined)).toBe('—');
    expect(ncrSeverityLabel('unknown')).toBe('—');
  });
});
