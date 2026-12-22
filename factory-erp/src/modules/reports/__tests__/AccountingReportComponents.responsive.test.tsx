/**
 * Layout/bidi regression tests for the accounting report components.
 *
 * jsdom performs no layout, so every assertion here is on the CLASS LIST or the
 * DOM STRUCTURE that decides the layout — the same style as the other
 * responsive-audit tests in this repo. What is pinned, and why it matters:
 *
 *  - `ReportSection` / `CashFlowSection` line rows: a long account name next to a
 *    9-digit amount used to make the AMOUNT wrap mid-number and the two spans
 *    touch, because neither side was allowed to shrink.
 *  - the account code is a Latin identifier: it goes in its own `dir="ltr"`
 *    isolate, and the sign of a cash-flow line belongs to the AMOUNT, inside
 *    the same isolate, never in front of the label.
 *  - every report table that scrolls horizontally carries a `min-w`, or the
 *    browser compresses the columns instead of engaging the scroller.
 *  - ONE numeral system: the ledger and the statements must agree.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const hooks = vi.hoisted(() => ({
  gl: { rows: [] as unknown[], truncated: false },
  arAging: [] as unknown[],
  arAgingDetail: [] as unknown[],
  cashFlow: null as unknown,
}));

vi.mock('../hooks/useAccountingReports', () => ({
  useGeneralLedger: () => ({ data: hooks.gl, isLoading: false }),
  useTrialBalance: () => ({ data: undefined, isLoading: false }),
  useIncomeStatement: () => ({ data: undefined, isLoading: false }),
  useBalanceSheet: () => ({ data: undefined, isLoading: false }),
  useCashFlow: () => ({ data: hooks.cashFlow, isLoading: false }),
  useArAging: () => ({ data: hooks.arAging, isLoading: false }),
  useApAging: () => ({ data: [], isLoading: false }),
  useArAgingDetail: () => ({ data: hooks.arAgingDetail, isLoading: false }),
  useApAgingDetail: () => ({ data: [], isLoading: false }),
  useInventoryValuation: () => ({ data: undefined, isLoading: false }),
  useVatSummary: () => ({ data: undefined, isLoading: false }),
  useDunning: () => ({ data: [], isLoading: false }),
  useFxExposure: () => ({ data: [], isLoading: false }),
  useRecordDunningNotice: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFxRevaluation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../../../services/AccountingService', () => ({
  accountingService: { getChart: async () => [] },
}));

// The permission gates read the auth store, which imports the Firebase client.
// Mocking the module keeps this suite Firestore-free (enforced by the I/O gate).
vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const {
  DateRangePicker,
  AsOfDatePicker,
  ReportSection,
  CashFlowSection,
  GeneralLedgerTab,
  ArAgingTab,
  AccountingReportsTab,
} = await import('../components/AccountingReportComponents');

const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </MemoryRouter>,
  );
}

/** The `<table>` a component rendered, plus the scroller that wraps it. */
function tableInfo(): { table: HTMLTableElement; scroller: HTMLElement } {
  const table = document.querySelector('table') as HTMLTableElement;
  return { table, scroller: table.closest('.overflow-x-auto') as HTMLElement };
}

beforeEach(() => {
  hooks.gl = { rows: [], truncated: false };
  hooks.arAging = [];
  hooks.arAgingDetail = [];
  hooks.cashFlow = null;
});

// Auto-cleanup is not registered by the shared setup file, and the assertions
// below query `document`, so each test must start from an empty document.
afterEach(cleanup);

describe('DateRangePicker / AsOfDatePicker responsiveness (B43)', () => {
  it('the range picker wraps and its date inputs are full width below sm', () => {
    wrap(createElement(DateRangePicker, { from: new Date('2026-01-01'), to: new Date('2026-03-31'), onChange: () => {} }));
    const root = document.querySelector('input[type="date"]')!.parentElement!;
    expect(root.className).toContain('flex-wrap');
    for (const input of Array.from(root.querySelectorAll('input[type="date"]'))) {
      expect(input.className).toContain('w-full');
      expect(input.className).toContain('sm:w-auto');
    }
  });

  it('the as-of picker wraps and its date input is full width below sm', () => {
    wrap(createElement(AsOfDatePicker, { value: new Date('2026-03-31'), onChange: () => {} }));
    const input = document.querySelector('input[type="date"]')!;
    expect(input.parentElement!.className).toContain('flex-wrap');
    expect(input.className).toContain('w-full');
    expect(input.className).toContain('sm:w-auto');
  });
});

describe('ReportSection line and total rows (B/C3/C4/C5)', () => {
  it('the label can shrink and truncate, and the amount can never wrap', () => {
    wrap(createElement(ReportSection, {
      title: 'الإيرادات',
      lines: [{ accountCode: '4110', accountName: 'إيرادات بيع سلع طويل الاسم جدا', amount: 1234567.89 }],
      total: 1234567.89,
      totalLabel: 'إجمالي الإيرادات',
      fmt,
    }));

    const label = screen.getByTitle('4110 – إيرادات بيع سلع طويل الاسم جدا');
    expect(label.className).toContain('min-w-0');
    expect(label.className).toContain('flex-1');
    expect(label.className).toContain('truncate');

    const amount = label.parentElement!.querySelector('span.font-mono') as HTMLElement;
    expect(amount.className).toContain('shrink-0');
    expect(amount.className).toContain('whitespace-nowrap');
    expect(amount.className).toContain('tabular-nums');
    expect(amount.className).toContain('text-end');

    // The total row — the number an accountant reads first — carries the same
    // three classes.
    const totalRow = screen.getByTitle('إجمالي الإيرادات').parentElement!;
    expect(totalRow.className).toContain('gap-3');
    const total = totalRow.querySelector('span.font-mono') as HTMLElement;
    expect(total.className).toContain('shrink-0');
    expect(total.className).toContain('whitespace-nowrap');
    expect(total.className).toContain('tabular-nums');
  });

  it('the account code is an isolated LTR run separated by an en dash, not a bare hyphen', () => {
    wrap(createElement(ReportSection, {
      title: 'الإيرادات',
      lines: [{ accountCode: '4110', accountName: 'إيرادات', amount: 10 }],
      totalLabel: 'الإجمالي',
      fmt,
    }));

    const label = screen.getByTitle('4110 – إيرادات');
    const code = label.querySelector('bdi') as HTMLElement;
    expect(code).not.toBeNull();
    expect(code.getAttribute('dir')).toBe('ltr');
    expect(code.textContent).toBe('4110');
    // The separator is an EN DASH (U+2013). An ASCII hyphen-minus is bidi class
    // ES and is absorbed into the preceding digit run (UBA rule W7), which is
    // what put the code on the wrong side of the Arabic name.
    expect(label.textContent).toContain('–');
    expect(label.textContent).not.toContain('4110-');
  });

  it('the amount uses the same numeral system as the formatter that produced it', () => {
    wrap(createElement(ReportSection, {
      title: 'الإيرادات',
      lines: [{ accountCode: '4110', accountName: 'إيرادات', amount: 1234.5 }],
      totalLabel: 'الإجمالي',
      fmt,
    }));
    const amount = screen.getByTitle('4110 – إيرادات').parentElement!.querySelector('span.font-mono')!;
    expect(amount.textContent).toBe(fmt(1234.5));
  });
});

describe('CashFlowSection sign placement and bidi (B/C3 + C6)', () => {
  const section = {
    title: 'التدفقات التشغيلية',
    inflows: [{ accountCode: '1110', accountName: 'النقدية', amount: 500 }],
    totalInflow: 500,
    outflows: [{ accountCode: '4110', accountName: 'المبيعات', amount: 250 }],
    totalOutflow: 250,
    net: 250,
    fmt,
  };

  it('the +/- sign sits inside the amount isolate, never in front of the label', () => {
    wrap(createElement(CashFlowSection, section));

    const inflowLabel = screen.getByTitle('1110 – النقدية');
    expect(inflowLabel.textContent).not.toContain('+');
    expect(inflowLabel.textContent).not.toContain('-');

    const inflow = inflowLabel.nextElementSibling as HTMLElement;
    expect(inflow.tagName).toBe('BDI');
    expect(inflow.getAttribute('dir')).toBe('ltr');
    expect(inflow.textContent).toBe(`+${fmt(500)}`);

    const outflowLabel = screen.getByTitle('4110 – المبيعات');
    const outflow = outflowLabel.nextElementSibling as HTMLElement;
    expect(outflow.tagName).toBe('BDI');
    expect(outflow.textContent).toBe(`-${fmt(250)}`);
  });

  it('the net figure is isolated too, so a negative net keeps its sign on the digits', () => {
    wrap(createElement(CashFlowSection, { ...section, net: -120 }));
    const net = screen.getByTitle('صافي التدفقات التشغيلية').nextElementSibling as HTMLElement;
    expect(net.tagName).toBe('BDI');
    expect(net.getAttribute('dir')).toBe('ltr');
    // The sign and the digits are the SAME isolate: no sibling text node
    // carries the minus, which is the defect the isolated-sign rule fixes.
    expect(net.textContent).toBe(fmt(-120));
    expect(net.textContent).toMatch(/-/);
    expect(net.textContent).toContain('١٢٠');
    expect(net.parentElement!.textContent!.startsWith('-')).toBe(false);
  });
});

describe('general ledger table (E4 + D21/D22 + C15)', () => {
  beforeEach(() => {
    hooks.gl = {
      truncated: false,
      rows: [
        {
          entryId: 'je1',
          accountId: 'a1',
          accountCode: '1110',
          accountName: 'النقدية',
          entryNumber: 'JE-000001',
          entryDate: new Date('2026-01-05'),
          description: 'قيد افتتاحي',
          sourceModule: 'manual',
          sourceDocumentType: '',
          sourceDocumentId: '',
          debit: 1234.5,
          credit: 0,
          balance: 1234.5,
        },
      ],
    };
  });

  it('the scroller carries a min-w so columns are not compressed at 320px', () => {
    wrap(createElement(GeneralLedgerTab, { canExport: true }));
    const { table, scroller } = tableInfo();
    expect(scroller.className).toContain('overflow-x-auto');
    expect(table.className).toMatch(/min-w-\[\d+px\]/);
  });

  it('debit / credit / balance are end-aligned, tabular and never wrapped', () => {
    wrap(createElement(GeneralLedgerTab, { canExport: true }));
    const { table } = tableInfo();
    const cells = Array.from(table.querySelectorAll('tbody td')) as HTMLElement[];
    const money = cells.filter((c) => c.className.includes('text-end'));
    expect(money).toHaveLength(3);
    for (const cell of money) {
      expect(cell.className).toContain('font-mono');
      expect(cell.className).toContain('tabular-nums');
      expect(cell.className).toContain('whitespace-nowrap');
    }
  });

  it('the ledger uses the module ar-EG formatter, not a locale-less one (C15)', () => {
    wrap(createElement(GeneralLedgerTab, { canExport: true }));
    const { table } = tableInfo();
    const balance = (Array.from(table.querySelectorAll('tbody td')) as HTMLElement[]).at(-1)!;
    // Same figure the statements render: Arabic-Indic digits, 2 decimals.
    expect(balance.textContent).toBe((1234.5).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  });

  it('the account-code filter is full width on a phone and 256px from sm up (D)', () => {
    wrap(createElement(GeneralLedgerTab, { canExport: true }));
    const trigger = document.querySelector('button[aria-haspopup="listbox"]') as HTMLElement;
    const container = trigger.closest('div.relative') as HTMLElement;
    expect(container.className).toContain('w-full');
    expect(container.className).toContain('sm:w-64');
  });
});

describe('AR aging table (E4 + E4b + D)', () => {
  beforeEach(() => {
    hooks.arAging = [
      { counterpartyId: 'c1', counterpartyName: 'عميل أ', current: 10, days1_30: 20, days31_60: 30, days61_90: 40, days90_plus: 50, total: 150 },
    ];
    hooks.arAgingDetail = [
      { invoiceId: 'i1', customerId: 'c1', invoiceNumber: 'CINV-1', dueDate: new Date('2026-01-01'), daysOverdue: 95, balance: 50, currency: 'SAR', bucket: 'days90_plus' },
    ];
  });

  it('the table has a min-w and hides the two middle buckets below md, keeping actions', () => {
    wrap(createElement(ArAgingTab, { canExport: true }));
    const { table } = tableInfo();
    expect(table.className).toMatch(/min-w-\[\d+px\]/);

    const headers = Array.from(table.querySelectorAll('thead th')) as HTMLElement[];
    const hidden = headers.filter((h) => h.className.includes('hidden') && h.className.includes('md:table-cell'));
    expect(hidden.map((h) => h.textContent)).toEqual(['31-60 يوم', '61-90 يوم']);

    // The action column is LAST in the DOM, which in RTL is leftmost — it must
    // never be one of the hidden ones.
    const actions = headers.find((h) => h.textContent === 'الفواتير')!;
    expect(actions.className).not.toContain('hidden');
  });

  it('the "current" bucket is Arabic in the header, never the English word (D)', () => {
    wrap(createElement(ArAgingTab, { canExport: true }));
    const { table } = tableInfo();
    const headers = Array.from(table.querySelectorAll('thead th')).map((h) => h.textContent);
    expect(headers).not.toContain('Current');
    expect(headers).toContain('غير مستحق');
  });

  it('the nested invoice-detail table has its OWN scroller (E4)', async () => {
    wrap(createElement(ArAgingTab, { canExport: true }));
    const expand = screen.getByRole('button', { name: /التفصيل/ });
    await act(async () => {
      fireEvent.click(expand);
    });

    // Located from its own header, NOT by scanning the outer table's
    // `thead th` — a descendant selector also matches the NESTED table's
    // headers, which would resolve "the nested table" back to the outer one.
    const nested = screen.getByText('الشريحة').closest('table')!;
    expect(nested.className).toMatch(/min-w-\[\d+px\]/);
    const nestedScroller = nested.closest('.overflow-x-auto')!;
    // Its own wrapper, distinct from the outer aging scroller.
    expect(nestedScroller).not.toBe(tableInfo().scroller);
    // And the host cell gives back some of its padding at the base width.
    const host = nested.closest('td') as HTMLElement;
    expect(host.className).toContain('px-2');
    expect(host.className).toContain('sm:px-6');
  });
});

describe('11-tab bar wrapping', () => {
  it('every sub-tab is reachable and the bar wraps rather than clipping', () => {
    wrap(createElement(AccountingReportsTab, { canExport: true }));
    const bar = screen.getByRole('button', { name: 'دفتر الأستاذ العام' }).parentElement!;
    expect(bar.className).toContain('flex-wrap');
  });
});
