import { describe, it, expect, vi } from 'vitest';
import { buildCanonicalDocument, type BusinessReportData } from './model';
import { buildFactoryDocumentIdentity, type FactoryDocumentIdentity } from './identity';
import { buildPdfDocDefinition, contentWidthFor, renderPdf, resetPdfFontCache, PDF_FONT_FAMILY } from './renderPdf';
import { prepareRtlText } from './rtlText';

vi.mock('../apiAuth', () => ({ getAuthHeaders: async () => ({}) }));
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    getGeneralSettings: async () => ({
      companyName: 'مصنع الهمد',
      companyNameEn: 'ELHAMD Factory',
      taxId: '3001234567',
      address: 'المنصورة - الجمهورية',
      contactPhone: '0100000000',
    }),
  },
}));
vi.mock('../../stores/authStore', () => ({
  useAuthStore: {
    getState: () => ({ user: { id: 'u1', displayName: 'محمد', email: 'm@x.com', roleId: 'admin' } }),
  },
}));

const data = (rowCount = 2): BusinessReportData => ({
  title: 'دفتر الأستاذ العام',
  subtitle: 'من 2026-09-01 إلى 2026-09-30',
  reportCode: 'general-ledger',
  kind: 'report',
  filename: 'general-ledger',
  orientation: 'landscape',
  meta: { الفترة: 'سبتمبر 2026' },
  columns: [
    { key: 'accountCode', label: 'رقم الحساب' },
    { key: 'accountName', label: 'الحساب' },
    { key: 'entryNumber', label: 'رقم القيد' },
    { key: 'entryDate', label: 'التاريخ', type: 'date' },
    { key: 'description', label: 'البيان' },
    { key: 'debit', label: 'مدين', type: 'number', aggregate: 'sum' },
    { key: 'credit', label: 'دائن', type: 'number', aggregate: 'sum' },
  ],
  rows: Array.from({ length: rowCount }, (_, i) => ({
    accountCode: String(1141 + i),
    accountName: 'المواد الخام ' + (i + 1),
    entryNumber: 'JE-000024',
    entryDate: '2026-09-28',
    description: 'GR-000013 - Probe Widget (10 × 20) — وصف عربي',
    debit: 200,
    credit: 0,
  })),
});

async function build(rowCount = 2) {
  const model = buildCanonicalDocument(data(rowCount));
  const identity = await buildFactoryDocumentIdentity(model);
  return { model, identity, doc: buildPdfDocDefinition(model, identity) };
}

/** Find the single table node in a definition. */
function tableOf(doc: PdfDocDefinition) {
  const node = doc.content.find((c) => c.table);
  expect(node, 'document must contain a table').toBeDefined();
  return node!.table!;
}

/** Collect every string in the document, recursing through nested nodes. */
function allText(nodes: PdfContent[]): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      // A table's `body` is an array of arrays of cells; walk it like anything else.
      // `qr` is the machine payload of the verification code, not visible text,
      // so it is excluded (it legitimately carries `export_id=` etc).
      Object.entries(rec).forEach(([key, value]) => {
        if (key !== 'qr') walk(value);
      });
    }
  };
  nodes.forEach(walk);
  return out.join(' | ');
}

describe('PDF document definition', () => {
  it('uses one embedded family covering Arabic and Latin', async () => {
    const { doc } = await build();
    expect(doc.defaultStyle?.font).toBe(PDF_FONT_FAMILY);
    expect(doc.defaultStyle?.alignment).toBe('right');
  });

  it('repeats the header row on every page', async () => {
    const { doc } = await build();
    expect(tableOf(doc).headerRows).toBe(1);
  });

  it('reverses the table for RTL so the first logical column sits on the right', async () => {
    const { doc } = await build();
    const header = tableOf(doc).body[0]!;
    const labels = header.map((c) => String(c.text));
    // Logical first column is rendered last (rightmost in an LTR layout engine).
    expect(labels[labels.length - 1]).toBe('رقم الحساب');
    expect(labels[0]).toBe('دائن');
    // Every row is reversed in lockstep: the values still sit under their header.
    const firstData = tableOf(doc).body[1]!;
    expect(String(firstData[firstData.length - 1]?.text)).toBe('1141');
  });

  it('aligns numeric cells to the left edge so columns line up', async () => {
    const { doc } = await build();
    const row = tableOf(doc).body[1]!;
    const debit = row.find((c) => String(c.text) === '200.00');
    expect(debit?.alignment).toBe('left');
  });

  it('carries the totals row as the final table row', async () => {
    const { doc } = await build();
    const body = tableOf(doc).body;
    const last = body[body.length - 1]!;
    const cells = last.map((c) => String(c.text));
    expect(cells).toContain('الإجمالي');
    // Two data rows of 200.00 each sum to 400.00; the totals row aggregates
    // the whole column, it does not echo the first row.
    expect(cells).toContain('400.00');
    expect(cells).toContain('0.00');
  });

  it('renders one table row per business row plus header and totals', async () => {
    const { doc } = await build(7);
    expect(tableOf(doc).body).toHaveLength(1 + 7 + 1);
  });

  it('applies A4 and the model orientation', async () => {
    const { doc } = await build();
    expect(doc.pageSize).toBe('A4');
    expect(doc.pageOrientation).toBe('landscape');
  });

  it('produces a real page-number footer on every page', async () => {
    const { doc, identity } = await build();
    expect(typeof doc.footer).toBe('function');
    const footer = (doc.footer as (p: number, n: number) => PdfContent)(3, 11);
    const text = allText(footer.columns ?? []);
    // The footer goes through the RTL run reorder, so the logical
    // "صفحة 3 من 11" is stored in visual run order. The number and the label are
    // all still there - that is what this asserts - and rtlText.test.ts owns the
    // exact ordering.
    expect(text).toContain(prepareRtlText('صفحة 3 من 11').trim());
    expect(text).toContain(identity.exportId);
  });

  it('orders the RTL letterhead and footer right-to-left', async () => {
    // pdfmake lays `columns` out left-to-right (it does no RTL reordering), so
    // the identity block (right-aligned) must be the LAST column, and the page
    // number (left-aligned) the FIRST. The order used to be the reverse, which
    // put the company name on the left of an Arabic page.
    const { doc, identity } = await build();
    const letterhead = doc.content.find((c) => Array.isArray(c.columns))!;
    const headerColumns = letterhead.columns!;
    expect(allText([headerColumns[0]!])).toContain('0100000000');
    expect(allText([headerColumns[headerColumns.length - 1]!])).toContain('مصنع الهمد');

    const footer = (doc.footer as (p: number, n: number) => PdfContent)(1, 3);
    const footerColumns = footer.columns!;
    expect(allText([footerColumns[0]!])).toContain(prepareRtlText('صفحة 1 من 3').trim());
    expect(allText([footerColumns[footerColumns.length - 1]!])).toContain(identity.exportId);
  });

  it('prints a discreet integrity reference: status, export id, full hash, audit sentence', async () => {
    const { doc, identity } = await build();
    const text = allText(doc.content);
    // Formal-document footer: one reference line, not a machine-key dump.
    expect(text).toContain('مُوثَّق في سجل التدقيق');
    expect(text).toContain(identity.exportId);
    expect(text).toContain(identity.sha256);
    expect(text).toContain('لا يُعتبر هذا المستند صحيحاً');
    // The verbose snake_case keys belong on the export-info sheet, not here.
    expect(text).not.toContain('generated_by_role');
    expect(text).not.toContain('company_tax_id');
    expect(text).not.toContain('export_id');
  });

  it('carries attribution in the facts band, not buried in the footer', async () => {
    const { doc, identity } = await build();
    const text = allText(doc.content);
    expect(text).toContain('أصدره');
    expect(text).toContain(identity.user!.displayName);
    expect(text).toContain('تاريخ الإصدار');
  });

  it('uses greyscale only', async () => {
    const { doc } = await build();
    const styles = JSON.stringify(doc.styles);
    for (const hex of ['#E6E6E6', '#F2F2F2', '#111111', '#333333', '#666666', '#BFBFBF']) {
      const r = hex.slice(1, 3);
      const g = hex.slice(3, 5);
      const b = hex.slice(5, 7);
      expect(g, `${hex} must be greyscale`).toBe(r);
      expect(b, `${hex} must be greyscale`).toBe(r);
    }
    // No saturated colour may appear anywhere in the definition.
    // No saturated colour may appear anywhere in the definition: every hex
    // colour it carries must be a grey (R == G == B). Previously the styles
    // held ARGB strings with no leading '#', so this could only assert their
    // absence; now that pdfmake gets proper '#RRGGBB' values, the actual
    // property can be checked.
    const hexColors = styles.match(/#[0-9a-f]{6}/gi) ?? [];
    const nonGrey = hexColors.filter((hex) => {
      const [r, g, b] = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)];
      return g !== r || b !== r;
    });
    expect(nonGrey).toEqual([]);
    for (const value of Object.values(doc.styles ?? {})) {
      const colour = value.color as string | undefined;
      if (colour && colour.startsWith('#')) {
        const r = colour.slice(1, 3), g = colour.slice(3, 5), b = colour.slice(5, 7);
        expect(g).toBe(r);
        expect(b).toBe(r);
      }
    }
  });

  it('never lets a row break across a page', async () => {
    const { doc } = await build();
    expect(tableOf(doc).dontBreakRows).toBe(true);
  });

  it('draws the letterhead rule across the real content width, in both orientations', async () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const model = buildCanonicalDocument({ ...data(1), orientation });
      const identity = await buildFactoryDocumentIdentity(model);
      const doc = buildPdfDocDefinition(model, identity);
      const canvas = doc.content.find((c) => c.canvas)!;
      // A fixed 515 matched neither orientation: portrait content is 533pt and
      // landscape 780pt, so the rule stopped short (a third short in landscape).
      expect(canvas.canvas![0]!.x2).toBe(contentWidthFor(orientation));
    }
  });

  it('defines the style the page footer references', async () => {
    const { doc } = await build();
    expect(doc.styles?.pageFoot).toBeDefined();
  });

  it('carries a verification QR as its own content node', async () => {
    const { doc, identity } = await build();
    // A QR node is only measurable as a standalone content node; it must carry
    // the export id so a scan can be cross-checked against the audit trail.
    const qr = doc.content.find((c) => typeof c.qr === 'string');
    expect(qr?.qr).toContain(identity.exportId);
    expect(qr?.fit).toBeGreaterThanOrEqual(100);
  });

  it('renders an explicit empty state instead of a bare header', async () => {
    const model = buildCanonicalDocument({ ...data(), rows: [] });
    const identity = await buildFactoryDocumentIdentity(model);
    const body = tableOf(buildPdfDocDefinition(model, identity)).body;
    expect(body).toHaveLength(2);
    expect(body[1]?.[0]).toMatchObject({ colSpan: model.columns.length });
  });

  it('aligns each header with the alignment of its own data', async () => {
    const { doc } = await build();
    const header = tableOf(doc).body[0]!;
    const byLabel = new Map(header.map((c) => [String(c.text), c]));
    // Text → logical start (right in RTL), money/number → end (left), date → centre.
    expect(byLabel.get('رقم الحساب')?.alignment).toBe('right');
    expect(byLabel.get('مدين')?.alignment).toBe('left');
    expect(byLabel.get('التاريخ')?.alignment).toBe('center');
  });

  it('gives the header band more padding than data rows', async () => {
    const { doc } = await build();
    const table = tableOf(doc);
    const layout = table.layout as PdfTableLayout;
    const node = { table };
    expect(layout.paddingTop!(0, node)).toBeGreaterThan(layout.paddingTop!(1, node));
    expect(layout.paddingBottom!(0, node)).toBeGreaterThan(layout.paddingBottom!(1, node));
    expect(layout.paddingLeft!(0, node)).toBeGreaterThanOrEqual(7);
  });

  it('wraps the facts band into rows instead of squeezing every fact into one line', async () => {
    const meta = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`حقل ${i + 1}`, `قيمة ${i + 1}`]),
    );
    const model = buildCanonicalDocument({ ...data(1), meta });
    const identity = await buildFactoryDocumentIdentity(model);
    const doc = buildPdfDocDefinition(model, identity);
    const factRows = doc.content
      .flatMap((c) => (Array.isArray(c.stack) ? c.stack : []))
      .filter((row) => Array.isArray((row as { columns?: unknown }).columns));
    // 9 meta + أصدره + تاريخ الإصدار = 11 facts -> 5 + 5 + 1, padded to the
    // same 5-column grid so the last row's fact stays under the row above.
    expect(factRows.map((row) => (row as { columns: unknown[] }).columns.length)).toEqual([5, 5, 5]);
  });

  it('prints the report code, like the print sheet does', async () => {
    const { doc } = await build();
    expect(allText(doc.content)).toContain('general-ledger');
  });

  it('keeps a running header on continuation pages only', async () => {
    const { doc, identity } = await build();
    expect(typeof doc.header).toBe('function');
    const header = doc.header as (page: number, count: number) => PdfContent;
    // Page 1 has the full title block already.
    expect(allText([header(1, 3)])).toBe('');
    const later = header(2, 3);
    const text = allText(later.columns ?? []);
    expect(text).toContain('دفتر الأستاذ العام');
    expect(text).toContain(identity.exportId);
  });

  it('honours declared column widths proportionally', async () => {
    const model = buildCanonicalDocument({
      ...data(1),
      columns: [
        { key: 'a', label: 'أ', width: 30 },
        { key: 'b', label: 'ب', width: 10 },
      ],
      rows: [{ a: 'x', b: 'y' }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const widths = tableOf(buildPdfDocDefinition(model, identity)).widths as number[];
    // Reversed for RTL: [b(10), a(30)].
    expect(Number(widths[0])).toBeGreaterThan(0);
    expect(Number(widths[1]) / Number(widths[0])).toBeCloseTo(3, 1);
  });
});

describe('PDF rendering', () => {
  it('fetches the vendored TTF faces, registers them, and returns a PDF blob', async () => {
    resetPdfFontCache();
    const { model, identity } = await build();

    const registered: Record<string, unknown> = {};
    let fontsArg: Record<string, unknown> | null = null;
    const vfsArg: Record<string, string> = {};
    const pdfMake = {
      addVirtualFileSystem: (v: Record<string, string>) => Object.assign(vfsArg, v),
      addFonts: (f: Record<string, unknown>) => { fontsArg = f; },
      createPdf: (def: PdfDocDefinition) => {
        registered.def = def;
        return { getBlob: async () => new Blob(['%PDF-1.3 fake'], { type: 'application/pdf' }) };
      },
      fonts: {},
      virtualfs: { storage: {} },
    } as unknown as PdfMakeStatic;

    // 2 bytes of stand-in font data per face.
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      arrayBuffer: async () => new Uint8Array([0, 1, 2, 3, 4, 5]).buffer,
      url,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await renderPdf(model, identity, pdfMake);

    expect(result.filename).toBe('general-ledger.pdf');
    expect(result.blob.type).toBe('application/pdf');
    // Both weights are fetched from the self-hosted path, never a third party.
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls).toEqual([
      '/fonts/IBMPlexSansArabic-Regular.ttf',
      '/fonts/IBMPlexSansArabic-Bold.ttf',
    ]);
    expect(Object.keys(vfsArg).sort()).toEqual([
      'IBMPlexSansArabic-Bold.ttf',
      'IBMPlexSansArabic-Regular.ttf',
    ]);
    expect(fontsArg).toEqual({
      IBMPlex: {
        normal: 'IBMPlexSansArabic-Regular.ttf',
        bold: 'IBMPlexSansArabic-Bold.ttf',
        italics: 'IBMPlexSansArabic-Regular.ttf',
        bolditalics: 'IBMPlexSansArabic-Bold.ttf',
      },
    });
    expect(registered.def).toBeDefined();
    vi.unstubAllGlobals();
  });

  it('registers the fonts only once across many exports', async () => {
    resetPdfFontCache();
    const a = buildCanonicalDocument(data(1));
    const b = buildCanonicalDocument(data(2));
    let addFontsCalls = 0;
    const pdfMake = {
      addVirtualFileSystem: () => undefined,
      addFonts: () => { addFontsCalls += 1; },
      createPdf: () => ({ getBlob: async () => new Blob(['x']) }),
      fonts: {},
      virtualfs: { storage: {} },
    } as unknown as PdfMakeStatic;
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })));

    await renderPdf(a, await buildFactoryDocumentIdentity(a), pdfMake);
    await renderPdf(b, await buildFactoryDocumentIdentity(b), pdfMake);
    expect(addFontsCalls).toBe(1);
    vi.unstubAllGlobals();
  });

  it('surfaces a font fetch failure instead of silently producing a broken PDF', async () => {
    resetPdfFontCache();
    const model = buildCanonicalDocument(data(1));
    const identity = await buildFactoryDocumentIdentity(model);
    const pdfMake = {
      addVirtualFileSystem: () => undefined,
      addFonts: () => undefined,
      createPdf: () => ({ getBlob: async () => new Blob(['x']) }),
      fonts: {},
      virtualfs: { storage: {} },
    } as unknown as PdfMakeStatic;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    await expect(renderPdf(model, identity, pdfMake)).rejects.toThrow(/تعذّر تحميل الخط/);
    vi.unstubAllGlobals();
  });
});
