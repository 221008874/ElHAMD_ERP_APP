import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ExportAuditError, recordExportAudit, type DocumentVerification } from './documentVerification';

const verification: DocumentVerification = {
  company: { name: 'مصنع الاختبار', taxId: '3001234567' },
  user: { id: 'user-1', displayName: 'مستخدم', email: 'user@example.com', role: 'admin' },
  generatedAt: '2026-09-26T10:00:00.000Z',
  generatedAtLabel: '2026-09-26 12:00',
  exportId: 'EXP-20260926-ABC234',
  sha256: 'b'.repeat(64),
  rowCount: 2,
};

vi.mock('./apiAuth', () => ({
  getAuthHeaders: async () => ({ Authorization: 'Bearer test-token' }),
}));

vi.mock('../services/SettingsService', () => ({
  settingsService: {
    getGeneralSettings: async () => ({
      companyName: 'مصنع الاختبار',
      taxId: '3001234567',
    }),
  },
}));

vi.stubGlobal('crypto', {
  subtle: {
    digest: async () => new Uint8Array(32).fill(7).buffer,
  },
  getRandomValues: (arr: Uint8Array) => {
    arr.fill(1);
    return arr;
  },
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ logged: true }) })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recordExportAudit', () => {
  it('records the export server-side and resolves only after the audit row exists', async () => {
    await recordExportAudit(verification, {
      reportName: 'تقرير',
      reportCode: 'trial-balance',
      exportFormat: 'csv',
      rowCount: 2,
    });

    const [url, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('/api/exports/record');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer test-token');
    expect(JSON.parse(init.body)).toEqual({
      reportName: 'تقرير',
      reportCode: 'trial-balance',
      exportFormat: 'csv',
      rowCount: 2,
      sha256: verification.sha256,
      generatedAt: verification.generatedAt,
      exportId: verification.exportId,
      companyName: 'مصنع الاختبار',
      companyTaxId: '3001234567',
    });
  });

  it('routes a report export through the server-enforced reports:export endpoint', async () => {
    await recordExportAudit(verification, {
      reportName: 'تقرير',
      exportFormat: 'csv',
      rowCount: 2,
      requireReportExportPermission: true,
    });

    const [url] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toBe('/api/reports/export');
  });

  it('throws with the server reason when the audit write is refused', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 403,
        json: async () => ({ error: 'Forbidden: report export requires reports:read and reports:export' }),
      })),
    );

    const failure = await recordExportAudit(verification, {
      reportName: 'تقرير',
      exportFormat: 'csv',
      rowCount: 2,
      requireReportExportPermission: true,
    }).catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(ExportAuditError);
    expect((failure as ExportAuditError).status).toBe(403);
    expect((failure as Error).message).toMatch(/reports:export/);
  });

  it('throws on a network failure instead of swallowing it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Network request failed');
      }),
    );

    await expect(
      recordExportAudit(verification, { reportName: 'تقرير', exportFormat: 'print', rowCount: 1 }),
    ).rejects.toThrow(/Network request failed/);
  });
});
