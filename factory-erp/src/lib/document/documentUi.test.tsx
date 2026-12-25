import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocumentPrintSheet } from './DocumentPrintSheet';
import { DocumentExportMenu } from '../../components/feedback/DocumentExportMenu';
import { buildCanonicalDocument, type BusinessReportData } from './model';
import { buildFactoryDocumentIdentity } from './identity';
import { resetPdfFontCache } from './renderPdf';

const surfaces: Array<{ title: string; description?: string }> = [];
let auditOk = true;
const auditPosts: Array<Record<string, unknown>> = [];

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
vi.stubGlobal('crypto', {
  subtle: { digest: async () => new Uint8Array(32).fill(9).buffer },
  getRandomValues: (a: Uint8Array) => { a.fill(1); return a; },
});

const data = (): BusinessReportData => ({
  title: 'دفتر الأستاذ العام',
  filename: 'general-ledger',
  orientation: 'landscape',
  columns: [
    { key: 'code', label: 'رقم الحساب' },
    { key: 'name', label: 'الحساب' },
    { key: 'debit', label: 'مدين', type: 'number' },
  ],
  rows: [
    { code: '1141', name: 'المواد الخام', debit: 200 },
    { code: '2110', name: 'حسابات الدفع', debit: 0 },
  ],
});

beforeEach(() => {
  surfaces.length = 0;
  auditPosts.length = 0;
  auditOk = true;
  resetPdfFontCache();
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:mock', revokeObjectURL: () => undefined });
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      auditPosts.push(JSON.parse(String(init.body)));
      return { ok: auditOk, status: auditOk ? 201 : 403, json: async () => ({}) } as unknown as Response;
    }
    return { ok: true, arrayBuffer: async () => new Uint8Array([1, 2]).buffer } as unknown as Response;
  }));
});

async function sheet() {
  const model = buildCanonicalDocument(data());
  const identity = await buildFactoryDocumentIdentity(model);
  return { model, identity };
}

describe('print sheet', () => {
  it('renders the document right-to-left with a semantic table', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const root = container.querySelector('.doc-print-sheet')!;
    expect(root.getAttribute('dir')).toBe('rtl');
    const table = container.querySelector('table')!;
    expect(table.querySelectorAll('thead th')).toHaveLength(3);
    // Two data rows plus the totals row.
    expect(table.querySelectorAll('tbody tr')).toHaveLength(3);
    // A <thead> is what makes the header repeat on every printed page.
    expect(table.querySelector('thead')).not.toBeNull();
  });

  it('states the total in words (تفقيط) when the document has one monetary column', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    // The fixture has a single numeric column (`debit`), whose derived total is 200.
    expect(container.textContent).toContain('تفقيط الإجمالي');
    expect(container.textContent).toContain('فقط مائتان لا غير');
  });

  it('carries the currency into the words when the caller knows it', async () => {
    const { model, identity } = await sheet();
    const { container } = render(
      <DocumentPrintSheet model={model} identity={identity} currencyName="جنيه مصري" />,
    );
    expect(container.textContent).toContain('فقط مائتان جنيه مصري لا غير');
  });

  it('reads the currency from a MONETARY column when the caller does not pass one', async () => {
    const model = buildCanonicalDocument({
      ...data(),
      columns: [{ key: 'amount', label: 'المبلغ', type: 'currency', currencyName: 'جنيه مصري' }],
      rows: [{ amount: 200 }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.textContent).toContain('فقط مائتان جنيه مصري لا غير');
  });

  it('never borrows a currency name for a non-monetary total', async () => {
    // A quantity column may carry the field, but speaking it as money would be
    // a confident wrong claim.
    const model = buildCanonicalDocument({
      ...data(),
      columns: [{ key: 'qty', label: 'الكمية', type: 'number', currencyName: 'جنيه مصري' }],
      rows: [{ qty: 200 }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.textContent).toContain('فقط مائتان لا غير');
  });

  it('honours declared column widths with a colgroup', async () => {
    const model = buildCanonicalDocument({
      ...data(),
      columns: [
        { key: 'code', label: 'الكود', width: 30 },
        { key: 'name', label: 'الحساب', width: 10 },
      ],
      rows: [{ code: '1141', name: 'المواد الخام' }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const cols = [...container.querySelectorAll('colgroup col')] as HTMLElement[];
    expect(cols).toHaveLength(2);
    expect(cols[0]?.style.width).toBe('75%');
    expect(cols[1]?.style.width).toBe('25%');
  });

  it('omits the words when the total is ambiguous (two monetary columns)', async () => {
    const model = buildCanonicalDocument({
      ...data(),
      columns: [
        { key: 'code', label: 'رقم الحساب' },
        { key: 'debit', label: 'مدين', type: 'number' },
        { key: 'credit', label: 'دائن', type: 'number' },
      ],
      rows: [{ code: '1141', debit: 200, credit: 200 }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    // Two numeric columns: which one is "the" total is unknowable, so nothing
    // is stated in words rather than stating the wrong figure.
    expect(container.textContent).not.toContain('تفقيط الإجمالي');
  });

  it('repeats the header and never splits a row, via print CSS in the stylesheet', async () => {
    const { model, identity } = await sheet();
    render(<DocumentPrintSheet model={model} identity={identity} />);
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toContain('.doc-print-table thead');
    expect(css).toContain('display: table-header-group');
    expect(css).toContain('page-break-inside: avoid');
  });

  it('selects a named A4 @page matching the model orientation, so print matches the PDF paper', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.querySelector('.doc-print-sheet')?.getAttribute('data-orientation')).toBe('landscape');
    const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8');
    // Named pages, because @page cannot be scoped to an element.
    expect(css).toContain('@page docPrintLandscape');
    expect(css).toContain('@page docPrintPortrait');
    expect(css).toMatch(/size:\s*A4\s+landscape/);
    expect(css).toMatch(/size:\s*A4\s+portrait/);
  });

  it('renders a portrait sheet for a narrow report', async () => {
    const model = buildCanonicalDocument({
      ...data(),
      orientation: 'portrait',
      columns: [{ key: 'code', label: 'رقم الحساب' }],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.querySelector('.doc-print-sheet')?.getAttribute('data-orientation')).toBe('portrait');
  });

  it('carries the totals row', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.textContent).toContain('الإجمالي');
    expect(container.textContent).toContain('200.00');
  });

  it('does not echo data-row values into the totals row', async () => {
    // Regression: an isolation helper that fell back to the first row's text
    // when a column had no aggregate made the totals row repeat the whole
    // first data row, which reads as a second record rather than a total.
    const model = buildCanonicalDocument({
      ...data(),
      columns: [
        { key: 'code', label: 'رقم الحساب' },
        { key: 'name', label: 'الحساب' },
        { key: 'debit', label: 'مدين', type: 'number', aggregate: 'sum' },
        { key: 'balance', label: 'الرصيد', type: 'number', aggregate: 'none' },
      ],
      rows: [
        { code: '1141', name: 'المواد الخام', debit: 200, balance: 200 },
        { code: '2110', name: 'حسابات الدفع', debit: 0, balance: -200 },
      ],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);

    const totalsCells = [...container.querySelectorAll('tbody tr')].at(-1)!;
    const texts = [...totalsCells.querySelectorAll('td')].map((td) => td.textContent ?? '');
    expect(texts[0]).toBe('الإجمالي');
    // Only the aggregated column carries a value.
    expect(texts[2]).toBe('200.00');
    expect(texts[3]).toBe('');
    // The identifier and description columns must be empty, never '1141'/'المواد الخام'.
    expect(texts).not.toContain('1141');
    expect(texts.some((t) => t.includes('المواد الخام'))).toBe(false);
  });

  it('isolates numeric cells in an LTR isolate so a minus sign stays attached', async () => {
    // Regression: a minus sign is bidi-NEUTRAL, so in the RTL sheet it rendered
    // as "12,500.00-" -- a credit balance that reads as a debit at a glance.
    const model = buildCanonicalDocument({
      ...data(),
      columns: [
        { key: 'name', label: 'الحساب' },
        { key: 'balance', label: 'الرصيد', type: 'number', aggregate: 'none' },
      ],
      rows: [
        { name: 'حسابات الدفع', balance: -12500 },
        { name: 'المواد الخام', balance: 12500 },
      ],
    });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const bdi = [...container.querySelectorAll('tbody bdi[dir="ltr"]')].map((b) => b.textContent);
    expect(bdi).toContain('-12,500.00');
    // Text cells are NOT isolated, so Arabic stays in the document direction.
    expect(container.querySelectorAll('tbody td:first-child bdi')).toHaveLength(0);
  });

  it('isolates machine tokens with bdi so Arabic labels stay attached', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    // Both machine tokens are wrapped in an LTR isolate inside monospace, so the
    // bidi algorithm cannot reorder them away from their Arabic labels.
    const bdi = [...container.querySelectorAll('bdi[dir="ltr"].font-mono')].map(
      (el) => el.textContent ?? '',
    );
    expect(bdi).toContain(identity.sha256);
    expect(bdi).toContain(identity.exportId);
  });

  it('prints the verification statement and a scannable QR', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.textContent).toContain('لا يُعتبر هذا المستند صحيحاً');
    expect(container.textContent).toContain(identity.exportId);
    // The QR is drawn black-on-white and labelled, so it stays scannable when
    // the page is printed on a mono printer.
    const fills = [...container.querySelectorAll('svg path')].map((p) => p.getAttribute('fill'));
    expect(fills.length).toBeGreaterThan(0);
    for (const fill of fills) {
      expect(['#000000', '#ffffff']).toContain(fill);
    }
  });

  it('uses greyscale only, so nothing depends on colour', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const classes = [...container.querySelectorAll('*')].flatMap((el) => [...el.classList]);
    // No Tailwind palette utility that carries hue.
    const hueClasses = classes.filter((c) =>
      /^(bg|text|border)-(red|green|blue|yellow|amber|emerald|orange|purple|pink|indigo|teal|cyan|sky|rose|lime|violet|fuchsia)-/.test(c),
    );
    expect(hueClasses).toEqual([]);
    // Every literal colour present must be a pure grey (R === G === B). The QR
    // itself uses #000000/#ffffff, which is exactly the point: it stays
    // scannable in mono.
    const hexes = [...container.innerHTML.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0]);
    expect(hexes.length).toBeGreaterThan(0);
    for (const hex of hexes) {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      expect(g, `${hex} is not greyscale`).toBe(r);
      expect(b, `${hex} is not greyscale`).toBe(r);
    }
  });

  it('renders a formal hierarchy: letterhead, title, facts, data, proof', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const root = container.querySelector('.doc-print-sheet')!;

    // 1. Letterhead: the factory name is the largest type on the page.
    const name = root.querySelector('header h1')!;
    expect(name.textContent).toBe(identity.company?.name);
    const nameSize = Number(getComputedStyle(name).fontSize.replace('px', ''));
    const titleSize = Number(getComputedStyle(root.querySelector('h2')!).fontSize.replace('px', ''));
    const cellSize = Number(
      getComputedStyle(root.querySelector('tbody td')!).fontSize.replace('px', ''),
    );
    expect(nameSize).toBeGreaterThan(titleSize);
    expect(titleSize).toBeGreaterThan(cellSize);

    // 2. The registration number keeps its label, rather than floating bare.
    expect(root.textContent).toContain('السجل الضريبي: 3001234567');

    // 3. Attribution belongs in the facts band, above the data.
    const facts = root.querySelector('dl')!;
    expect(facts.textContent).toContain('أصدره');
    expect(facts.textContent).toContain(identity.user!.displayName);
    expect(facts.textContent).toContain('تاريخ الإصدار');
  });

  it('reduces the integrity block to one discreet reference line', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const footer = container.querySelector('footer')!;
    const text = footer.textContent ?? '';
    // Present: the status, the export id, the FULL hash, the claim.
    expect(text).toContain('مُوثَّق في سجل التدقيق');
    expect(text).toContain(identity.exportId);
    expect(text).toContain(identity.sha256);
    expect(text).toContain('لا يُعتبر هذا المستند صحيحاً');
    // Absent: the machine-key dump that dominated the first design.
    for (const key of ['export_id', 'generated_at_utc', 'generated_by_role', 'company_tax_id', 'rows:']) {
      expect(text).not.toContain(key);
    }
    // The QR caption must not repeat the status line beside it.
    expect(text.match(/مُوثَّق في سجل التدقيق/g)).toHaveLength(1);
  });

  it('lets a wide table scroll in the preview without clipping when printed', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const scroller = container.querySelector('.overflow-x-auto');
    expect(scroller).not.toBeNull();
    // The override must be present or the printed page gets clipped.
    expect(scroller!.className).toContain('print:overflow-visible');
  });

  it('stacks the letterhead on narrow screens so a long name is not shredded', async () => {
    const { model, identity } = await sheet();
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    const header = container.querySelector('.doc-print-sheet header')!;
    expect(header.className).toContain('flex-col');
    expect(header.className).toContain('sm:flex-row');
  });

  it('renders an empty report without throwing', async () => {
    const model = buildCanonicalDocument({ ...data(), rows: [] });
    const identity = await buildFactoryDocumentIdentity(model);
    const { container } = render(<DocumentPrintSheet model={model} identity={identity} />);
    expect(container.textContent).toContain('لا توجد بيانات');
  });
});

describe('export format picker', () => {
  it('offers Excel, PDF, CSV and print from one button', async () => {
    render(<DocumentExportMenu getData={() => data()} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    // Format names are Arabic with the Latin extension kept, so the user sees
    // `إكسل (xlsx)` / `ملف CSV` rather than a bare English menu in an Arabic UI.
    expect(await screen.findByRole('menuitem', { name: /^إكسل \(xlsx\)/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^ملف PDF/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^ملف CSV/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /^طباعة/ })).toBeTruthy();
  });

  it('stays inside a narrow viewport: the menu is width-capped, not fixed', async () => {
    render(<DocumentExportMenu getData={() => data()} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    const menu = (await screen.findByRole('menu')) as HTMLElement;
    // min() against the viewport, so a 320px screen cannot overflow.
    expect(menu.className).toContain('min(20rem,calc(100vw-1.5rem))');
    // The trigger has a min width and a fixed height: no reflow at 320-430px.
    const trigger = screen.getByRole('button', { name: /تصدير/ });
    expect(trigger.className).toContain('min-w-[5.5rem]');
    expect(trigger.className).toContain('h-9');
  });

  it('closes on Escape and on an outside click', async () => {
    render(<DocumentExportMenu getData={() => data()} />);
    const trigger = screen.getByRole('button', { name: /تصدير/ });
    fireEvent.click(trigger);
    expect(await screen.findByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(trigger);
    expect(await screen.findByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('exposes the picker as an accessible menu button', () => {
    render(<DocumentExportMenu getData={() => data()} />);
    const trigger = screen.getByRole('button', { name: /تصدير/ });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('disables the trigger and explains why when the permission is missing', () => {
    render(
      <DocumentExportMenu getData={() => data()} canExport={false} disabledReason="reports:export" />,
    );
    const trigger = screen.getByRole('button', { name: /تصدير/ }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute('title')).toBe('reports:export');
  });

  it('audits before printing and opens the print sheet', async () => {
    render(<DocumentExportMenu getData={() => data()} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^طباعة/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('دفتر الأستاذ العام');
    expect(dialog.textContent).toContain('المواد الخام');
    expect(dialog.textContent).toContain('الإجمالي');
    expect(auditPosts).toHaveLength(1);
    expect(auditPosts[0]?.exportFormat).toBe('print');
  });

  it('refuses to print when the audit is rejected', async () => {
    auditOk = false;
    render(<DocumentExportMenu getData={() => data()} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^طباعة/ }));
    await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does nothing when the report data is not loaded', async () => {
    render(<DocumentExportMenu getData={() => null} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^ملف CSV/ }));
    await waitFor(() => expect(auditPosts).toHaveLength(0));
  });

  it('awaits an async data resolver before auditing', async () => {
    // Paginated reports read the remaining pages at export time; the audit
    // must happen after that read, on the complete data.
    render(<DocumentExportMenu getData={async () => data()} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^طباعة/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(auditPosts).toHaveLength(1);
  });

  it('reports a failed async resolver and exports nothing', async () => {
    render(<DocumentExportMenu getData={async () => { throw new Error('offline'); }} />);
    fireEvent.click(screen.getByRole('button', { name: /تصدير/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^ملف CSV/ }));
    await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
    expect(auditPosts).toHaveLength(0);
  });
});
