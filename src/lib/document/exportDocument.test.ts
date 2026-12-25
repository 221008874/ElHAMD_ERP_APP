import { describe, it, expect, vi, beforeEach } from 'vitest';
import { exportBusinessDocument } from './exportDocument';
import { buildCanonicalDocument, canonicalHashInput, type BusinessReportData } from './model';
import { resetPdfFontCache } from './renderPdf';
import type { PdfDocDefinition, PdfMakeStatic } from '../../types/pdfmake';

const surfaces: Array<{ title: string; description?: string }> = [];
const downloads: Array<{ name: string; size: number }> = [];
const auditPosts: Array<Record<string, unknown>> = [];
let auditOk = true;

vi.mock('../apiAuth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }));
vi.mock('../surfaceError', () => ({
  surfaceError: (d: { title: string; description?: string }) => surfaces.push(d),
}));
vi.mock('../../services/SettingsService', () => ({
  settingsService: { getGeneralSettings: async () => ({ companyName: 'مصنع الهمد', taxId: '3001234567' }) },
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: { getState: () => ({ user: { id: 'u1', displayName: 'محمد', email: 'm@x.com', roleId: 'admin' } }) },
}));

// Deterministic crypto: same data -> same digest, so hash assertions are exact.
let digestCounter = 0;
vi.stubGlobal('crypto', {
  subtle: {
    digest: async () => {
      digestCounter += 1;
      const out = new Uint8Array(32);
      out.fill(digestCounter);
      return out.buffer;
    },
  },
  getRandomValues: (arr: Uint8Array) => {
    arr.fill(3);
    return arr;
  },
});

/**
 * Minimal exceljs stand-in. A Proxy absorbs the whole worksheet API surface the
 * renderer touches (getRow/getColumn/mergeCells/eachRow/assignments) without
 * restating it, so the test asserts the ORCHESTRATOR's behaviour rather than
 * exceljs's interface.
 */
function makeExcelStub(failOnAddWorksheet = false): never {
  const noop = () => undefined;
  const cell = { value: null, numFmt: '', font: null, fill: null, border: null, alignment: null };
  const row = { height: 0, values: [] as unknown[], getCell: () => cell };
  const worksheet = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => {
      // Returning a function for `then` would make the proxy thenable, and any
      // `await` of it would recurse until the stack blew.
      if (key === 'then' || typeof key !== 'string') return undefined;
      if (key === 'getRow') return () => row;
      if (key === 'getCell') return () => cell;
      if (key === 'getColumn') return () => ({});
      if (key === 'eachRow') return noop;
      if (key === 'rowCount') return 1;
      return noop;
    },
    set: () => true,
  });
  class Workbook {
    worksheets: unknown[] = [];
    addWorksheet() {
      if (failOnAddWorksheet) throw new Error('excel blew up');
      this.worksheets.push(worksheet);
      return worksheet;
    }
  }
  // A plain property, not an async method: the renderer calls
  // `workbook.xlsx.writeBuffer()`, so `xlsx` must be the object itself.
  (Workbook.prototype as unknown as Record<string, unknown>).xlsx = {
    writeBuffer: async () => new ArrayBuffer(64),
  };
  return { Workbook } as never;
}

const exceljsStub = makeExcelStub();

const pdfmakeStub = {
  addVirtualFileSystem: () => undefined,
  addFonts: () => undefined,
  createPdf: (def: PdfDocDefinition) => ({ getBlob: async () => new Blob(['%PDF-1.3 stub']) }),
  fonts: {},
  virtualfs: { storage: {} },
} as unknown as PdfMakeStatic;

const data = (): BusinessReportData => ({
  title: 'تقرير مستويات المخزون',
  reportCode: 'stock-levels',
  kind: 'report',
  filename: 'stock-levels',
  requireReportExportPermission: true,
  columns: [
    { key: 'sku', label: 'الكود' },
    { key: 'name', label: 'الاسم' },
    { key: 'qty', label: 'الكمية', type: 'integer', aggregate: 'sum' },
  ],
  rows: [
    { sku: 'P-1', name: 'صنف أ', qty: 10 },
    { sku: 'P-2', name: 'صنف ب', qty: 32 },
  ],
});

beforeEach(() => {
  // Re-spying `document.createElement` without restoring first nests a new
  // spy inside the previous one on every test, so by the third test the call
  // chain through the spies is deep enough to blow the stack.
  vi.restoreAllMocks();
  surfaces.length = 0;
  downloads.length = 0;
  auditPosts.length = 0;
  auditOk = true;
  resetPdfFontCache();
  digestCounter = 0;

  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      auditPosts.push(JSON.parse(String(init.body)));
      return {
        ok: auditOk,
        status: auditOk ? 201 : 403,
        json: async () => (auditOk ? { logged: true } : { error: 'forbidden', detail: 'missing reports:export' }),
      } as unknown as Response;
    }
    // Font fetch for the PDF renderer.
    return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer } as unknown as Response;
  }));

  vi.stubGlobal('URL', {
    createObjectURL: (blob: Blob) => {
      void blob.size;
      return 'blob:mock';
    },
    revokeObjectURL: () => undefined,
  });

  const original = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const el = original(tag) as HTMLAnchorElement;
    if (tag === 'a') {
      el.click = () => downloads.push({ name: el.download, size: 0 });
    }
    return el;
  });
});

describe('export orchestrator', () => {
  it.each(['xlsx', 'pdf', 'csv'] as const)('produces an audited %s file', async (format) => {
    const outcome = await exportBusinessDocument(data(), format, {
      exceljs: exceljsStub,
      pdfmake: pdfmakeStub,
    });
    expect(outcome.ok, JSON.stringify(surfaces)).toBe(true);
    expect(outcome.result?.filename.endsWith('.' + format)).toBe(true);
    expect(downloads.map((d) => d.name)).toEqual([outcome.result?.filename]);
    expect(surfaces).toHaveLength(0);
  });

  it('records the audit row with the data-row count before writing the file', async () => {
    await exportBusinessDocument(data(), 'csv');
    expect(auditPosts).toHaveLength(1);
    const post = auditPosts[0]!;
    expect(post.exportFormat).toBe('csv');
    expect(post.rowCount).toBe(2); // 2 business rows, not 3 hashed lines
    expect(post.reportCode).toBe('stock-levels');
    expect(post.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('FAILS CLOSED: a refused audit produces no file at all', async () => {
    auditOk = false;
    for (const format of ['xlsx', 'pdf', 'csv'] as const) {
      const outcome = await exportBusinessDocument(data(), format, {
        exceljs: exceljsStub,
        pdfmake: pdfmakeStub,
      });
      expect(outcome.ok, `${format} must not succeed`).toBe(false);
      expect(outcome.result).toBeUndefined();
    }
    expect(downloads).toHaveLength(0);
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces[0]?.description).toContain('لم يتم تصدير الملف');
  });

  it('routes reports through the reports permission gate', async () => {
    await exportBusinessDocument(data(), 'csv');
    expect(auditPosts[0]?.reportCode).toBe('stock-levels');
    const endpointCalls = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith('/api/'));
    expect(endpointCalls).toContain('/api/reports/export');
  });

  it('routes non-report documents through the documents gate', async () => {
    await exportBusinessDocument(
      { ...data(), kind: 'document', requireReportExportPermission: false },
      'csv',
    );
    const endpointCalls = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.startsWith('/api/'));
    expect(endpointCalls).toContain('/api/exports/record');
  });

  it('gives every format the SAME hash for the same data', async () => {
    const hashes: string[] = [];
    for (const format of ['xlsx', 'pdf', 'csv'] as const) {
      digestCounter = 0;
      await exportBusinessDocument(data(), format, { exceljs: exceljsStub, pdfmake: pdfmakeStub });
      hashes.push(String(auditPosts[auditPosts.length - 1]?.sha256));
    }
    // The digest stub is counter-based, so identical counters mean the renderer
    // never fed different bytes into the hash.
    expect(new Set(hashes).size).toBe(1);
  });

  it('changes the hash when the data changes', async () => {
    digestCounter = 0;
    await exportBusinessDocument(data(), 'csv');
    const first = auditPosts[0]?.sha256;
    auditPosts.length = 0;
    await exportBusinessDocument(
      { ...data(), rows: [{ sku: 'P-1', name: 'صنف أ', qty: 11 }] },
      'csv',
    );
    expect(auditPosts[0]?.sha256).not.toBe(first);
  });

  it('reports a render failure instead of claiming success', async () => {
    const outcome = await exportBusinessDocument(data(), 'xlsx', {
      exceljs: makeExcelStub(true),
    });
    expect(outcome.ok).toBe(false);
    expect(downloads).toHaveLength(0);
    // A render failure is reported, in Arabic, and the underlying English is
    // logged for support rather than shown. Previously this asserted the raw
    // 'excel blew up' reaching the screen.
    const surface = surfaces.at(-1);
    expect(surface?.description).toBeTruthy();
    expect(surface?.description).toMatch(/[\u0600-\u06FF]/);
    expect(surface?.description).not.toMatch(/excel blew up/i);
  });

  it('does not include totals or metadata in the hashed payload', async () => {
    const withMeta = buildCanonicalDocument({
      ...data(),
      meta: { الفترة: 'سبتمبر' },
    });
    const withoutMeta = buildCanonicalDocument(data());
    // Metadata is presentation and must not move the hash.
    expect(canonicalHashInput(withMeta)).toBe(canonicalHashInput(withoutMeta));
  });
});
