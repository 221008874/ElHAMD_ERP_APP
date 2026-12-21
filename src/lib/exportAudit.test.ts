import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ExportAuditError, recordExportAudit, type DocumentVerification } from './documentVerification';
import { exportToCsv } from './exportCsv';

const verification: DocumentVerification = {
  company: { name: 'مصنع الاختبار', taxId: '3001234567' },
  user: { id: 'user-1', displayName: 'مستخدم', email: 'user@example.com', role: 'admin' },
  generatedAt: '2026-09-26T10:00:00.000Z',
  generatedAtLabel: '2026-09-26 12:00',
  exportId: 'EXP-20260926-ABC234',
  sha256: 'b'.repeat(64),
  rowCount: 2,
};

const surfaces: Array<{ title: string; description?: string }> = [];
const downloads: string[] = [];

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

vi.mock('./surfaceError', () => ({
  surfaceError: (detail: { title: string; description?: string }) => {
    surfaces.push(detail);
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
  surfaces.length = 0;
  downloads.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 201, json: async () => ({ logged: true }) })));
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:mock',
    revokeObjectURL: () => undefined,
  });
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const element = originalCreateElement(tag) as HTMLAnchorElement;
    if (tag === 'a') {
      element.click = () => {
        downloads.push(element.download);
      };
    }
    return element;
  });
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

describe('exportToCsv', () => {
  it('includes the verification footer only after the audit write succeeded', async () => {
    exportToCsv([{ code: 'A', qty: 1 }], [{ key: 'code', label: 'الكود' }], 'rows', { reportName: 'تقرير' });
    await vi.waitFor(() => expect(downloads).toHaveLength(1));

    expect(downloads[0]).toBe('rows.csv');
    expect(surfaces).toHaveLength(0);
  });

  it('writes NO file when the audit write is refused, and says so', async () => {
    // The audit round trip is the server-side authorization gate
    // (reports:read + reports:export, or documents:read). When it is refused
    // the export must fail closed: producing the file anyway let a caller with
    // neither permission walk away with the whole report, and the file it
    // produced carried a verification block asserting a governed export that
    // was never recorded. Nothing unrecorded is written.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) })),
    );

    exportToCsv([{ code: 'A', qty: 1 }], [{ key: 'code', label: 'الكود' }], 'rows', { reportName: 'تقرير' });
    await vi.waitFor(() => expect(surfaces).toHaveLength(1));

      expect(downloads).toHaveLength(0);
      expect(surfaces[0]?.title).toBe('تعذّر توثيق التصدير');
      // The refusal is still SHOWN — translated, not hidden and not degraded to a
      // generic failure. Previously this asserted `/Forbidden/`, i.e. it pinned
      // the raw API response reaching an Arabic-only UI.
      expect(surfaces[0]?.description).toMatch(/صلاحية/);
      expect(surfaces[0]?.description).not.toMatch(/Forbidden/i);
      expect(surfaces[0]?.description).toMatch(/لم يتم تصدير الملف/);
    });

  it('writes NO file when the audit write fails on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Network request failed'); }));

    exportToCsv([{ code: 'A', qty: 1 }], [{ key: 'code', label: 'الكود' }], 'rows', { reportName: 'تقرير' });
    await vi.waitFor(() => expect(surfaces).toHaveLength(1));

    expect(downloads).toHaveLength(0);
  });

  it('stays plain and ungoverned when no metadata is supplied', async () => {
    exportToCsv([{ code: 'A' }], [{ key: 'code', label: 'الكود' }], 'rows');
    await vi.waitFor(() => expect(downloads).toHaveLength(1));

    expect((globalThis.fetch as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });
});
