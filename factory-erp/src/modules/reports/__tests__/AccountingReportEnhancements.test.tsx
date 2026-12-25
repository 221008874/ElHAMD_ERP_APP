/**
 * Behaviour tests for the report enhancements: prior-period comparison,
 * trial-balance filtering + drill-down, aging/ledger summaries and the
 * balance-sheet ratios.
 *
 * Firebase-free like the sibling responsive suite: the report hooks are cut at
 * the module boundary and the chart query is stubbed, so these assert on
 * rendered business content only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';

const state = vi.hoisted(() => ({
  income: null as unknown,
  balanceSheet: null as unknown,
  trialBalance: null as unknown,
  arAging: [] as unknown[],
  gl: { rows: [] as unknown[], truncated: false },
  vat: undefined as unknown,
}));

vi.mock('../hooks/useAccountingReports', () => ({
  useGeneralLedger: () => ({ data: state.gl, isLoading: false }),
  useTrialBalance: () => ({ data: state.trialBalance, isLoading: false }),
  useIncomeStatement: () => ({ data: state.income, isLoading: false }),
  useBalanceSheet: () => ({ data: state.balanceSheet, isLoading: false }),
  useCashFlow: () => ({ data: undefined, isLoading: false }),
  useArAging: () => ({ data: state.arAging, isLoading: false }),
  useApAging: () => ({ data: [], isLoading: false }),
  useArAgingDetail: () => ({ data: [], isLoading: false }),
  useApAgingDetail: () => ({ data: [], isLoading: false }),
  useInventoryValuation: () => ({ data: undefined, isLoading: false }),
  useVatSummary: () => ({ data: state.vat, isLoading: false }),
  useDunning: () => ({ data: [], isLoading: false }),
  useFxExposure: () => ({ data: [], isLoading: false }),
  useRecordDunningNotice: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFxRevaluation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

const accounts = [
  { id: 'a1', code: '1110', name: 'النقدية', accountType: 'asset', allowPosting: true, isGroup: false },
  { id: 'a2', code: '2110', name: 'الدائنون', accountType: 'liability', allowPosting: true, isGroup: false },
];

vi.mock('../../../services/AccountingService', () => ({
  accountingService: { getChart: async () => accounts },
}));

vi.mock('../../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const {
  GeneralLedgerTab,
  TrialBalanceTab,
  IncomeStatementTab,
  ArAgingTab,
  BalanceSheetTab,
  VatSummaryTab,
  AccountingReportsTab,
} = await import('../components/AccountingReportComponents');

const fmtMoney = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>{node}</QueryClientProvider>
    </MemoryRouter>,
  );
}

/** The value of the SummaryTile whose label is exactly `label`. */
function tileValue(label: string): string {
  const labelEl = screen.getByText(label);
  return labelEl.parentElement!.querySelector('bdi')!.textContent ?? '';
}

const incomeStatement = {
  period: { from: new Date(2026, 0, 1), to: new Date(2026, 5, 30) },
  revenue: [{ accountId: 'a3', accountCode: '4110', accountName: 'إيرادات المبيعات', amount: 1000 }],
  totalRevenue: 1000,
  costOfGoodsSold: [{ accountId: 'a4', accountCode: '5110', accountName: 'تكلفة المبيعات', amount: 400 }],
  totalCogs: 400,
  grossProfit: 600,
  operatingExpenses: [{ accountId: 'a5', accountCode: '5210', accountName: 'مصروفات إدارية', amount: 100 }],
  totalOperatingExpenses: 100,
  otherIncome: [{ accountId: 'a6', accountCode: '4310', accountName: 'إيرادات أخرى', amount: 50 }],
  totalOtherIncome: 50,
  otherExpenses: [],
  totalOtherExpenses: 0,
  netIncome: 550,
};

const balanceSheet = {
  asOfDate: new Date(2026, 5, 30),
  currentAssets: [{ accountId: 'a1', accountCode: '1110', accountName: 'النقدية', amount: 500 }],
  totalCurrentAssets: 500,
  nonCurrentAssets: [],
  totalNonCurrentAssets: 0,
  totalAssets: 500,
  currentLiabilities: [{ accountId: 'a2', accountCode: '2110', accountName: 'الدائنون', amount: -200 }],
  totalCurrentLiabilities: -200,
  nonCurrentLiabilities: [],
  totalNonCurrentLiabilities: 0,
  totalLiabilities: -200,
  equity: [],
  totalEquity: -300,
  currentPeriodEarnings: 0,
  currentPeriod: { fiscalYearStart: new Date(2026, 0, 1), asOf: new Date(2026, 5, 30), periodId: 'fp-1' },
  imbalance: 0,
};

beforeEach(() => {
  state.income = incomeStatement;
  state.balanceSheet = balanceSheet;
  state.trialBalance = {
    rows: [
      { accountId: 'a1', accountCode: '1110', accountName: 'النقدية', accountType: 'asset', totalDebit: 500, totalCredit: 0, balance: 500, balanceSide: 'debit' },
      { accountId: 'a2', accountCode: '2110', accountName: 'الدائنون', accountType: 'liability', totalDebit: 0, totalCredit: 500, balance: 500, balanceSide: 'credit' },
    ],
    totalDebit: 500,
    totalCredit: 500,
  };
  state.arAging = [
    { counterpartyId: 'c1', counterpartyName: 'عميل أ', current: 100, days1_30: 50, days31_60: 0, days61_90: 0, days90_plus: 300, total: 450 },
  ];
  state.gl = {
    truncated: false,
    rows: [
      { entryId: 'je1', accountId: 'a1', accountCode: '1110', accountName: 'النقدية', entryNumber: 'JE-1', entryDate: new Date(2026, 0, 5), description: 'قيد', sourceModule: 'manual', sourceDocumentType: '', sourceDocumentId: '', debit: 100, credit: 0, balance: 100 },
      { entryId: 'je2', accountId: 'a1', accountCode: '1110', accountName: 'النقدية', entryNumber: 'JE-2', entryDate: new Date(2026, 0, 6), description: 'قيد', sourceModule: 'manual', sourceDocumentType: '', sourceDocumentId: '', debit: 0, credit: 30, balance: 70 },
    ],
  };
  state.vat = undefined;
});

afterEach(cleanup);

describe('income statement comparison', () => {
  it('applies a period preset to the date inputs', () => {
    wrap(createElement(IncomeStatementTab, { canExport: true }));
    fireEvent.click(screen.getByRole('button', { name: 'هذا الشهر' }));
    const inputs = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    expect(inputs[0]!.value).toBe(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`);
    expect(inputs[1]!.value).toBe(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
  });

  it('adds the prior-period and delta columns only when comparison is on', () => {
    wrap(createElement(IncomeStatementTab, { canExport: true }));
    const toggle = screen.getByRole('button', { name: 'مقارنة بالفترة السابقة' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByText('الفترة السابقة', { selector: 'span' })).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    // Column legend + the two comparison tiles.
    expect(screen.getByText('الفترة السابقة', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText('صافي الدخل — الفترة الحالية')).toBeInTheDocument();
    expect(screen.getByText('صافي الدخل — الفترة السابقة')).toBeInTheDocument();
    expect(tileValue('صافي الدخل — الفترة الحالية')).toBe(fmtMoney(550));
  });

  it('keeps the single-column layout by default', () => {
    wrap(createElement(IncomeStatementTab, { canExport: true }));
    expect(screen.getByText('إجمالي الإيرادات')).toBeInTheDocument();
    expect(screen.queryByText('التغير في صافي الدخل')).toBeNull();
  });

  it('drills from a statement line into the ledger', () => {
    const onDrillDown = vi.fn();
    wrap(createElement(IncomeStatementTab, { canExport: true, onDrillDown }));
    fireEvent.click(screen.getByRole('button', { name: /4110/ }));
    expect(onDrillDown).toHaveBeenCalledWith('a3');
  });

  it('renders statement lines as plain text without a drill-down handler', () => {
    wrap(createElement(IncomeStatementTab, { canExport: true }));
    expect(screen.queryByRole('button', { name: /4110/ })).toBeNull();
  });
});

describe('trial balance filter and drill-down', () => {
  it('calls onDrillDown with the account id', () => {
    const onDrillDown = vi.fn();
    wrap(createElement(TrialBalanceTab, { canExport: true, onDrillDown }));
    fireEvent.click(screen.getByRole('button', { name: 'النقدية' }));
    expect(onDrillDown).toHaveBeenCalledWith('a1');
  });

  it('renders no drill-down button when no handler is provided', () => {
    wrap(createElement(TrialBalanceTab, { canExport: true }));
    expect(screen.queryByRole('button', { name: 'النقدية' })).toBeNull();
    expect(screen.getByText('النقدية')).toBeInTheDocument();
  });

  it('narrows the rows and totals by account type', () => {
    wrap(createElement(TrialBalanceTab, { canExport: true }));
    expect(screen.getByRole('heading', { name: /ميزان المراجعة/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'الأصول' }));
    expect(screen.getByText('النقدية')).toBeInTheDocument();
    expect(screen.queryByText('الدائنون')).toBeNull();
    // One type alone never balances, so the verdict is replaced by what is shown.
    expect(screen.getByText(/عرض .* حساب من نوع الأصول/)).toBeInTheDocument();
    expect(screen.queryByText('الميزان متوازن')).toBeNull();
  });
});

describe('AR aging summary', () => {
  it('aggregates the buckets into tiles above the table', () => {
    wrap(createElement(ArAgingTab, { canExport: true }));
    expect(tileValue('إجمالي المستحق')).toBe(fmtMoney(450));
    expect(tileValue('المتأخر عن الاستحقاق')).toBe(fmtMoney(350));
    expect(tileValue('أكثر من ٩٠ يومًا')).toBe(fmtMoney(300));
    expect(tileValue('غير مستحق بعد')).toBe(fmtMoney(100));
  });
});

describe('general ledger summary', () => {
  it('shows the opening/closing figures and a debit/credit footer', () => {
    wrap(createElement(GeneralLedgerTab, { canExport: true }));
    expect(tileValue('الرصيد الافتتاحي')).toBe(fmtMoney(0));
    expect(tileValue('إجمالي المدين')).toBe(fmtMoney(100));
    expect(tileValue('إجمالي الدائن')).toBe(fmtMoney(30));
    expect(tileValue('صافي الحركة')).toBe(fmtMoney(70));

    const footer = document.querySelector('tfoot') as HTMLElement;
    expect(within(footer).getByText(fmtMoney(100))).toBeInTheDocument();
    expect(within(footer).getByText(fmtMoney(30))).toBeInTheDocument();
  });
});

describe('balance sheet ratios', () => {
  it('derives working capital, current ratio and debt ratio', () => {
    wrap(createElement(BalanceSheetTab, { canExport: true }));
    expect(tileValue('رأس المال العامل')).toBe(fmtMoney(300));
    expect(tileValue('النسبة الجارية')).toBe((2.5).toLocaleString('ar-EG', { maximumFractionDigits: 2 }));
    expect(tileValue('نسبة المديونية')).toBe(`${(40).toLocaleString('ar-EG', { maximumFractionDigits: 1 })}%`);
  });
});

describe('VAT detail', () => {
  it('lists the invoices behind the totals and filters by kind', () => {
    state.vat = {
      outputVat: 140,
      inputVat: 40,
      netVat: 100,
      outputInvoices: 1,
      inputInvoices: 1,
      rows: [
        { invoiceId: 'i1', invoiceNumber: 'CINV-1', kind: 'output', date: new Date(2026, 0, 5), counterparty: 'عميل أ', taxAmount: 140, total: 1140 },
        { invoiceId: 'i2', invoiceNumber: 'SINV-1', kind: 'input', date: new Date(2026, 0, 6), counterparty: 'مورد ب', taxAmount: 40, total: 240 },
      ],
    };
    wrap(createElement(VatSummaryTab, { canExport: true }));
    expect(screen.getByText('CINV-1')).toBeInTheDocument();
    expect(screen.getByText('SINV-1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ضريبة المدخلات' }));
    expect(screen.queryByText('CINV-1')).toBeNull();
    expect(screen.getByText('SINV-1')).toBeInTheDocument();
  });
});

describe('accounting hub drill-down', () => {
  it('opens the ledger on the account chosen in the trial balance', async () => {
    wrap(createElement(AccountingReportsTab, { canExport: true }));
    fireEvent.click(screen.getByRole('button', { name: 'ميزان المراجعة' }));
    fireEvent.click(await screen.findByRole('button', { name: 'النقدية' }));

    expect(await screen.findByRole('heading', { name: /دفتر الأستاذ العام/ })).toBeInTheDocument();
    await waitFor(() => {
      const trigger = document.querySelector('button[aria-haspopup="listbox"]') as HTMLElement;
      expect(trigger.textContent).toContain('النقدية');
    });
  });
});
