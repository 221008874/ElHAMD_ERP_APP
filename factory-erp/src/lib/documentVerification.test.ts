import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  newExportId,
  sha256Hex,
  verificationBlock,
  verificationFooterLines,
  verificationFooterRows,
  type DocumentVerification,
} from './documentVerification';

// `./documentVerification` reaches `./apiAuth`, which reaches `src/lib/firebase.ts`.
// That module calls `initializeApp()` + `initializeFirestore()` at IMPORT time, so
// merely loading the graph under test would construct a live Firestore client.
// Stub it so this suite cannot reach the SDK. See audit/static/firebase-reachability.mjs.
vi.mock('./firebase', () => ({ db: {}, auth: {}, default: {} }));

vi.mock('../services/AuditService', () => ({
  AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../services/SettingsService', () => ({
  settingsService: { getGeneralSettings: vi.fn().mockResolvedValue(null) },
}));

describe('sha256Hex', () => {
  it('produces a 64-char hex digest', async () => {
    const hex = await sha256Hex('abc');
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic and input-sensitive', async () => {
    const a1 = await sha256Hex('lines\n1\n2');
    const a2 = await sha256Hex('lines\n1\n2');
    const b = await sha256Hex('lines\n1\n3');
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });
});

describe('newExportId', () => {
  it('embeds the date and a readable suffix', () => {
    const id = newExportId(new Date(2026, 8, 24, 15, 2));
    expect(id).toMatch(/^EXP-20260924-[A-HJ-NP-Z2-9]{6}$/);
  });

  it('uses the UTC date so the id agrees with the UTC timestamp recorded beside it', () => {
    // 23:30 UTC is already the NEXT calendar day in Egypt (UTC+2). The id is
    // cross-referenced against `generatedAt` (UTC), so it must say the 24th.
    const id = newExportId(new Date(Date.UTC(2026, 8, 24, 23, 30)));
    expect(id).toMatch(/^EXP-20260924-/);
  });

  it('is unique across calls', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newExportId()));
    expect(ids.size).toBe(50);
  });
});

const sample: DocumentVerification = {
  company: { name: 'ELHAMD ERP', taxId: '3001234567', nameEn: 'Elhamd' },
  user: { id: 'u-1', displayName: 'سالم', email: 'salem@test.com', role: 'admin' },
  generatedAt: '2026-09-24T09:31:22.000Z',
  generatedAtLabel: '2026-09-24 12:31',
  exportId: 'EXP-20260924-X7QK2M',
  sha256: 'a'.repeat(64),
  rowCount: 12,
};

describe('verificationBlock', () => {
  it('carries company, generator, export id, row count and hash', () => {
    const lines = verificationBlock(sample);
    const joined = lines.join('\n');
    expect(lines.every((l) => l.startsWith('# '))).toBe(true);
    expect(joined).toContain('document: ELHAMD ERP');
    expect(joined).toContain('export_id: EXP-20260924-X7QK2M');
    // Middle dot, not angle brackets: `<`/`>` are bidi-mirrored, so brackets
    // render as `>salem@test.com<` in an Arabic (RTL) paragraph.
    expect(joined).toContain('generated_by: سالم · salem@test.com');
    expect(joined).not.toContain('<salem@test.com>');
    expect(joined).toContain('generated_by_role: admin');
    expect(joined).toContain('company_tax_id: 3001234567');
    expect(joined).toContain('rows: 12');
    expect(joined).toContain('sha256: ' + 'a'.repeat(64));
  });

  it('falls back to system when no user', () => {
    const joined = verificationBlock({ ...sample, user: undefined }).join('\n');
    expect(joined).toContain('generated_by: system');
  });
});

describe('verificationFooterRows/Lines', () => {
  it('emits matching label/value pairs', () => {
    const rows = verificationFooterRows(sample);
    expect(rows.map(([k]) => k)).toEqual([
      'export_id',
      'generated_at_utc',
      'generated_by',
      'generated_by_role',
      'company_tax_id',
      'rows',
      'sha256',
      'verify',
    ]);
    expect(verificationFooterLines(sample)).toEqual(rows.map(([k, v]) => `${k}: ${v}`));
  });
});

afterEach(() => {
  vi.clearAllMocks();
});
