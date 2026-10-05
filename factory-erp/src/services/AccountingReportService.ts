import { journalService } from './JournalService';
import { accountingService, accountingSettingsService } from './AccountingService';
import { invoiceService } from './InvoiceService';
import { customerInvoiceService } from './CustomerInvoiceService';
import { fxRateService } from './FxRateService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { where, Timestamp } from 'firebase/firestore';
import type { Account, AccountCategory } from '../types/firebase/accounts';
import type { JournalEntry } from '../types/firebase/journal_entries';
import type { ArAgingDetailRow } from '../types/firebase/customer_invoices';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import type { ApAgingDetailRow } from '../types/firebase/supplier_invoices';
import type {
  GeneralLedgerRow,
  TrialBalanceRow,
  IncomeStatementData,
  BalanceSheetData,
  CashFlowData,
  ArAgingRow,
  ApAgingRow,
  InventoryValuationRow,
  FxExposureRow,
  DunningRow,
} from '../types/firebase/accounting_reports';

type ReportAccount = Omit<
  Pick<Account, 'id' | 'code' | 'name' | 'isGroup' | 'allowPosting' | 'category' | 'cashFlowCategory' | 'isInventory'>,
  'accountType'
> & { accountType: Account['accountType'] | '' };

class AccountingReportService {
  private static instance: AccountingReportService;
  private constructor() {}
  static getInstance(): AccountingReportService {
    if (!AccountingReportService.instance) AccountingReportService.instance = new AccountingReportService();
    return AccountingReportService.instance;
  }

  /**
   * Resolve the financial-statement category of an account. When an account
   * carries explicit `category` metadata it wins; otherwise fall back to a
   * sensible default derived from the fundamental `accountType` so that
   * legacy / user-created accounts without metadata are still classified
   * without relying on any account-code prefix convention.
   */
  private resolveCategory(acc: ReportAccount): AccountCategory {
    if (acc.category) return acc.category;
    switch (acc.accountType) {
      case 'revenue': return 'revenue';
      case 'equity': return 'equity';
      case 'liability': return 'current_liability';
      case 'expense': return 'operating_expense';
      case 'asset':
      default:
        return 'current_asset';
    }
  }

  private async getReportAccounts(entries: JournalEntry[]): Promise<ReportAccount[]> {
    const accounts = await accountingService.getReportAccounts();
    const accountMap = new Map<string, ReportAccount>(accounts.map((account) => [account.id, account]));
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (accountMap.has(line.accountId)) continue;
        accountMap.set(line.accountId, {
          id: line.accountId,
          code: line.accountCode || line.accountId,
          name: line.accountName || line.accountId,
          accountType: '',
          isGroup: false,
          allowPosting: true,
        });
      }
    }
    return [...accountMap.values()].sort((a, b) => a.code.localeCompare(b.code));
  }

  private lineMatchesCostCenter(line: { dimensions?: Record<string, string> }, costCenterId?: string): boolean {
    if (!costCenterId) return true;
    return line.dimensions?.costCenterId === costCenterId;
  }

  // ────────── General Ledger ──────────
  /** Row cap keeps huge ranges from blowing the Vercel timeout / Spark quota. */
  static readonly GL_ROW_LIMIT = 2000;

  async getGeneralLedger(from: Date, to: Date, costCenterId?: string): Promise<{ rows: GeneralLedgerRow[]; truncated: boolean }> {
    const entries = await journalService.getAllPostedEntriesByDateRange(from, to);
    const accounts = await this.getReportAccounts(entries);
    const accountMap = new Map<string, ReportAccount>();
    for (const a of accounts) accountMap.set(a.id, a);

    const rows: GeneralLedgerRow[] = [];
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (!this.lineMatchesCostCenter(line, costCenterId)) continue;
        rows.push({
          accountId: line.accountId,
          accountCode: line.accountCode,
          accountName: line.accountName,
          accountType: accountMap.get(line.accountId)?.accountType ?? '',
          entryId: entry.id,
          entryNumber: entry.entryNumber,
          entryDate: entry.entryDate.toDate(),
          description: line.description ?? entry.description,
          sourceModule: entry.sourceModule,
          sourceDocumentId: entry.sourceDocumentId,
          sourceDocumentType: entry.sourceDocumentType,
          debit: line.debit,
          credit: line.credit,
          balance: 0,
        });
      }
    }
    rows.sort((a, b) => a.accountCode.localeCompare(b.accountCode) || a.entryDate.getTime() - b.entryDate.getTime());

    // running balance per account
    const runningBalances = new Map<string, number>();
    for (const row of rows) {
      const prev = runningBalances.get(row.accountId) ?? 0;
      const next = prev + row.debit - row.credit;
      row.balance = Math.round(next * 100) / 100;
      runningBalances.set(row.accountId, next);
    }
    const truncated = rows.length > AccountingReportService.GL_ROW_LIMIT;
    return { rows: truncated ? rows.slice(0, AccountingReportService.GL_ROW_LIMIT) : rows, truncated };
  }

  // ────────── Trial Balance ──────────
  async getTrialBalance(from: Date, to: Date, costCenterId?: string): Promise<{
    rows: TrialBalanceRow[];
    totalDebit: number;
    totalCredit: number;
  }> {
    const entries = await journalService.getAllPostedEntriesByDateRange(from, to);
    const accounts = await this.getReportAccounts(entries);
    const postingAccounts = accounts.filter((a) => a.allowPosting && !a.isGroup);

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (!this.lineMatchesCostCenter(line, costCenterId)) continue;
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    const rows: TrialBalanceRow[] = [];
    for (const acc of postingAccounts) {
      const totalDebit = Math.round((debitMap.get(acc.id) ?? 0) * 100) / 100;
      const totalCredit = Math.round((creditMap.get(acc.id) ?? 0) * 100) / 100;
      if (totalDebit === 0 && totalCredit === 0) continue;
      const balance = totalDebit - totalCredit;
      rows.push({
        accountId: acc.id,
        accountCode: acc.code,
        accountName: acc.name,
        accountType: acc.accountType,
        totalDebit,
        totalCredit,
        balance: Math.abs(Math.round(balance * 100) / 100),
        balanceSide: balance >= 0 ? 'debit' : 'credit',
      });
    }
    rows.sort((a, b) => a.accountCode.localeCompare(b.accountCode));
    const totalDebit = Math.round(rows.reduce((s, r) => s + r.totalDebit, 0) * 100) / 100;
    const totalCredit = Math.round(rows.reduce((s, r) => s + r.totalCredit, 0) * 100) / 100;
    return { rows, totalDebit, totalCredit };
  }

  // ────────── Income Statement ──────────
  async getIncomeStatement(from: Date, to: Date, costCenterId?: string): Promise<IncomeStatementData> {
    const entries = await journalService.getAllPostedEntriesByDateRange(from, to);
    const accounts = await this.getReportAccounts(entries);

    const revenueAccounts = accounts.filter((a) => a.accountType === 'revenue' && a.allowPosting);
    const cogsAccounts = accounts.filter((a) => this.resolveCategory(a) === 'cogs' && a.allowPosting);
    const operatingExpenseAccounts = accounts.filter(
      (a) => a.allowPosting
        && this.resolveCategory(a) === 'operating_expense',
    );
    const otherIncomeAccounts = accounts.filter((a) => this.resolveCategory(a) === 'other_income' && a.allowPosting);
    const otherExpenseAccounts = accounts.filter((a) => this.resolveCategory(a) === 'other_expense' && a.allowPosting);

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        if (!this.lineMatchesCostCenter(line, costCenterId)) continue;
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    const getNet = (accs: ReportAccount[], debitNormal = false) =>
      accs.map((a) => {
        const debit = debitMap.get(a.id) ?? 0;
        const credit = creditMap.get(a.id) ?? 0;
        return {
          accountId: a.id,
          accountCode: a.code,
          accountName: a.name,
          amount: Math.round(((debitNormal ? debit - credit : credit - debit)) * 100) / 100,
        };
      }).filter((l) => Math.abs(l.amount) > 0.005);

    const revenue = getNet(revenueAccounts);
    const totalRevenue = Math.round(revenue.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    const cogs = getNet(cogsAccounts, true);
    const totalCogs = Math.round(cogs.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    const operatingExpenses = getNet(operatingExpenseAccounts, true);
    const totalOperatingExpenses = Math.round(operatingExpenses.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    const otherIncome = getNet(otherIncomeAccounts);
    const totalOtherIncome = Math.round(otherIncome.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    const otherExpenses = getNet(otherExpenseAccounts, true);
    const totalOtherExpenses = Math.round(otherExpenses.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    const grossProfit = Math.round((totalRevenue - totalCogs) * 100) / 100;
    const netIncome = Math.round((grossProfit - totalOperatingExpenses + totalOtherIncome - totalOtherExpenses) * 100) / 100;

    return { period: { from, to }, revenue, totalRevenue, costOfGoodsSold: cogs, totalCogs, grossProfit, operatingExpenses, totalOperatingExpenses, otherIncome, totalOtherIncome, otherExpenses, totalOtherExpenses, netIncome };
  }

  // ────────── Balance Sheet ──────────
  async getBalanceSheet(asOfDate: Date): Promise<BalanceSheetData> {
    // WI-5 (Spark): bound the read server-side — identical to the old
    // getPostedEntries() + client-side <= asOfDate filter.
    const entries = await journalService.getAllPostedEntriesByDateRange(new Date(0), asOfDate);
    const accounts = await this.getReportAccounts(entries);

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    const getNet = (accs: ReportAccount[]) =>
      accs.map((a) => ({
        accountId: a.id,
        accountCode: a.code,
        accountName: a.name,
        amount: Math.round(((debitMap.get(a.id) ?? 0) - (creditMap.get(a.id) ?? 0)) * 100) / 100,
      })).filter((l) => Math.abs(l.amount) > 0.005);

    const currentAssetAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && this.resolveCategory(a) === 'current_asset');
    const nonCurrentAssetAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && this.resolveCategory(a) === 'non_current_asset');
    const accumDepAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && this.resolveCategory(a) === 'accum_depreciation');
    const currentLiabAccounts = accounts.filter((a) => a.accountType === 'liability' && a.allowPosting && this.resolveCategory(a) === 'current_liability');
    const nonCurrentLiabAccounts = accounts.filter((a) => a.accountType === 'liability' && a.allowPosting && this.resolveCategory(a) === 'non_current_liability');
    const equityAccounts = accounts.filter((a) => a.accountType === 'equity' && a.allowPosting);

    const currentAssets = getNet(currentAssetAccounts);
    const nonCurrentAssets = getNet(nonCurrentAssetAccounts);
    const accumDep = getNet(accumDepAccounts);

    // accumulated depreciation is a contra-asset (credit balance = positive net, but we show as negative asset)
    const totalAccumDep = Math.round(accumDep.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    const totalCurrentAssets = Math.round(currentAssets.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    const totalNonCurrentAssets = Math.round((nonCurrentAssets.reduce((s, l) => s + l.amount, 0) + totalAccumDep) * 100) / 100;
    const totalAssets = Math.round((totalCurrentAssets + totalNonCurrentAssets) * 100) / 100;

    const currentLiabilities = getNet(currentLiabAccounts);
    const totalCurrentLiabilities = Math.round(currentLiabilities.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    const nonCurrentLiabilities = getNet(nonCurrentLiabAccounts);
    const totalNonCurrentLiabilities = Math.round(nonCurrentLiabilities.reduce((s, l) => s + l.amount, 0) * 100) / 100;
    const totalLiabilities = Math.round((totalCurrentLiabilities + totalNonCurrentLiabilities) * 100) / 100;

    const equity = getNet(equityAccounts);
    const totalEquity = Math.round(equity.reduce((s, l) => s + l.amount, 0) * 100) / 100;

    // ── Current-period earnings ────────────────────────────────────────────
    // A balance sheet has to balance, and the only balance-sheet account that
    // can carry un-transferred profit is equity. Revenue and expense accounts
    // are deliberately not shown here, so the net of every P&L account up to the
    // cutoff is added as a single credit-normal equity line.
    //
    // This does NOT double-count closed periods, and does not need to: closing a
    // period posts a `period_closing` entry that zeroes its P&L accounts and
    // credits retained earnings, so a closed period contributes 0 here and its
    // earnings are already inside `totalEquity`. That is exactly the required
    // behaviour — current earnings move into retained earnings ONLY at closing,
    // and before that they sit on their own line.
    //
    // Bounds respected: `entries` is already limited to `entryDate <= asOfDate`,
    // so no future period can contribute, and the figures are the cumulative
    // posted balance of each P&L account rather than a re-scan.
    const pnlAccounts = accounts.filter(
      (a) => (a.accountType === 'revenue' || a.accountType === 'expense') && a.allowPosting && !a.isGroup,
    );
    const revenueTotal = pnlAccounts
      .filter((a) => a.accountType === 'revenue')
      .reduce((s, a) => s + (creditMap.get(a.id) ?? 0) - (debitMap.get(a.id) ?? 0), 0);
    const expenseTotal = pnlAccounts
      .filter((a) => a.accountType === 'expense')
      .reduce((s, a) => s + (debitMap.get(a.id) ?? 0) - (creditMap.get(a.id) ?? 0), 0);
    const currentPeriodEarnings = Math.round((revenueTotal - expenseTotal) * 100) / 100;

    // Cutoff context: the fiscal period containing the report date, and the
    // start of the fiscal year it belongs to (from `fiscalYearStartMonth`).
    const periodId = await this.findPeriodIdForDate(asOfDate);
    const settings = await accountingSettingsService.getSettings();
    const startMonth = (settings?.fiscalYearStartMonth ?? 1) - 1;
    let fiscalYearStart = new Date(asOfDate.getFullYear(), startMonth, 1);
    if (asOfDate < fiscalYearStart) {
      fiscalYearStart = new Date(asOfDate.getFullYear() - 1, startMonth, 1);
    }

    // Sign conventions, stated explicitly because they differ by design:
    //   assets               debit-normal  -> a debit balance is POSITIVE
    //   liabilities, equity  the service reports `debit - credit`, so a
    //                         credit balance is NEGATIVE
    //   currentPeriodEarnings credit-normal  -> a profit is POSITIVE
    // Therefore the balancing identity is
    //     assets = -(liabilities + equity) + currentPeriodEarnings
    // and `imbalance` is the residual of exactly that, with no sign flipping and
    // no absolute value used to force it to zero.
    const imbalance = Math.round(
      (totalAssets + totalLiabilities + totalEquity - currentPeriodEarnings) * 100,
    ) / 100;

    return {
      asOfDate,
      currentAssets,
      totalCurrentAssets,
      nonCurrentAssets: [...nonCurrentAssets, ...accumDep],
      totalNonCurrentAssets,
      totalAssets,
      currentLiabilities,
      totalCurrentLiabilities,
      nonCurrentLiabilities,
      totalNonCurrentLiabilities,
      totalLiabilities,
      equity,
      totalEquity,
      currentPeriodEarnings,
      currentPeriod: { fiscalYearStart, asOf: asOfDate, periodId },
      imbalance,
    };
  }

  /**
   * The fiscal period whose window contains `date`, or null when none is
   * configured. Read non-transactionally: a missing period only costs the
   * balance sheet its cutoff *label*, never a figure.
   */
  private async findPeriodIdForDate(date: Date): Promise<string | null> {
    try {
      const periods = await fiscalPeriodService.getAllActive();
      for (const p of periods) {
        const start = (p.startDate as Timestamp).toDate();
        const end = (p.endDate as Timestamp).toDate();
        if (date >= start && date <= end) return p.id;
      }
    } catch {
      return null;
    }
    return null;
  }

  // ────────── Cash Flow ──────────
  async getCashFlow(from: Date, to: Date): Promise<CashFlowData> {
    const entries = await journalService.getAllPostedEntriesByDateRange(from, to);
    const accounts = await this.getReportAccounts(entries);

    // debitMap/creditMap for the period
    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    // Cash received from operations: credits to revenue accounts (cash received)
    // or credits to operating-current assets (e.g. accounts receivable).
    const operatingInflowAccounts = accounts.filter(
      (a) => a.allowPosting
        && a.cashFlowCategory === 'operating'
        && (a.accountType === 'revenue' || a.accountType === 'asset'),
    );
    const operatingInflows = operatingInflowAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: creditMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    // Cash paid for operations: debits to operating expense accounts.
    const operatingOutflows = accounts
      .filter((a) => a.allowPosting && a.cashFlowCategory === 'operating' && a.accountType === 'expense')
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: debitMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    // Investing: capital-asset accounts classified as investing. debit = purchase, credit = sale
    const investingAccounts = accounts.filter((a) => a.allowPosting && a.cashFlowCategory === 'investing');
    const investingInflows = investingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: creditMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);
    const investingOutflows = investingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: debitMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    // Financing: liability/equity accounts classified as financing. credit = borrowing/investment, debit = repayment
    const financingAccounts = accounts.filter((a) => a.allowPosting && a.cashFlowCategory === 'financing');
    const financingInflows = financingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: creditMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);
    const financingOutflows = financingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: debitMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    const round = (v: number) => Math.round(v * 100) / 100;
    const totalOperatingInflows = round(operatingInflows.reduce((s, l) => s + l.amount, 0));
    const totalOperatingOutflows = round(operatingOutflows.reduce((s, l) => s + l.amount, 0));
    const netOperatingCashFlow = round(totalOperatingInflows - totalOperatingOutflows);
    const totalInvestingInflows = round(investingInflows.reduce((s, l) => s + l.amount, 0));
    const totalInvestingOutflows = round(investingOutflows.reduce((s, l) => s + l.amount, 0));
    const netInvestingCashFlow = round(totalInvestingInflows - totalInvestingOutflows);
    const totalFinancingInflows = round(financingInflows.reduce((s, l) => s + l.amount, 0));
    const totalFinancingOutflows = round(financingOutflows.reduce((s, l) => s + l.amount, 0));
    const netFinancingCashFlow = round(totalFinancingInflows - totalFinancingOutflows);
    const netCashChange = round(netOperatingCashFlow + netInvestingCashFlow + netFinancingCashFlow);

    return {
      period: { from, to },
      operatingInflows, totalOperatingInflows,
      operatingOutflows, totalOperatingOutflows,
      netOperatingCashFlow,
      investingInflows, totalInvestingInflows,
      investingOutflows, totalInvestingOutflows,
      netInvestingCashFlow,
      financingInflows, totalFinancingInflows,
      financingOutflows, totalFinancingOutflows,
      netFinancingCashFlow,
      netCashChange,
    };
  }

  // ────────── AR Aging ──────────
  async getArAging(asOfDate: Date = new Date()): Promise<ArAgingRow[]> {
    const buckets = await customerInvoiceService.getArAging(asOfDate);
    return buckets.map((b) => ({
      counterpartyId: b.customerId,
      counterpartyName: b.customerName,
      current: b.current,
      days1_30: b.days1_30,
      days31_60: b.days31_60,
      days61_90: b.days61_90,
      days90_plus: b.days90_plus,
      total: b.total,
    }));
  }

  // ────────── AP Aging ──────────
  async getApAging(asOfDate: Date = new Date()): Promise<ApAgingRow[]> {
    const buckets = await invoiceService.getApAging(asOfDate);
    return buckets.map((b) => ({
      counterpartyId: b.supplierId,
      counterpartyName: b.supplierName,
      current: b.current,
      days1_30: b.days1_30,
      days31_60: b.days31_60,
      days61_90: b.days61_90,
      days90_plus: b.days90_plus,
      total: b.total,
    }));
  }

  // ────────── AR/AP Aging invoice detail (G05, read-only drill-down) ──────────
  /** Invoice rows behind the AR buckets; sums reconcile to getArAging totals. */
  async getArAgingDetail(asOfDate: Date = new Date()): Promise<ArAgingDetailRow[]> {
    return customerInvoiceService.getArAgingDetail(asOfDate);
  }

  /** Invoice rows behind the AP buckets; sums reconcile to getApAging totals. */
  async getApAgingDetail(asOfDate: Date = new Date()): Promise<ApAgingDetailRow[]> {
    return invoiceService.getApAgingDetail(asOfDate);
  }

  async getVatSummary(from: Date, to: Date): Promise<{ outputVat: number; inputVat: number; netVat: number; outputInvoices: number; inputInvoices: number }> {
    // WI-5 (Spark): scope reads server-side (open-ish statuses + period
    // start) instead of full-table scans; the <= to bound + status skips
    // stay client-side exactly as before.
    const [allCustomerInvoices, allSupplierInvoices] = await Promise.all([
      customerInvoiceService.query({
        constraints: [
          where('status', 'in', ['posted', 'partially_paid', 'paid']),
          where('invoiceDate', '>=', Timestamp.fromDate(from)),
        ],
      }),
      invoiceService.query({
        constraints: [
          where('status', 'in', ['matched', 'posted', 'partially_paid', 'paid']),
          where('invoiceDate', '>=', Timestamp.fromDate(from)),
        ],
      }),
    ]);
    const inRange = (d: unknown): boolean => {
      const date = (d as { toDate?: () => Date })?.toDate?.() ?? (d as Date);
      const t = date instanceof Date ? date.getTime() : new Date(date as string).getTime();
      return t >= from.getTime() && t <= to.getTime();
    };
    let outputVat = 0, inputVat = 0, outputInvoices = 0, inputInvoices = 0;
    for (const inv of allCustomerInvoices) {
      if (inv.status === 'cancelled' || inv.status === 'draft') continue;
      if (!inRange(inv.invoiceDate)) continue;
      outputVat += inv.taxTotal ?? 0;
      outputInvoices++;
    }
    for (const inv of allSupplierInvoices) {
      if (inv.status === 'cancelled' || inv.status === 'draft') continue;
      if (!inRange(inv.invoiceDate)) continue;
      inputVat += inv.taxTotal ?? 0;
      inputInvoices++;
    }
    return { outputVat: Math.round(outputVat * 100) / 100, inputVat: Math.round(inputVat * 100) / 100, netVat: Math.round((outputVat - inputVat) * 100) / 100, outputInvoices, inputInvoices };
  }

  // ────────── Dunning (escalation levels over AR aging) ──────────
  async getDunning(asOfDate: Date = new Date()): Promise<DunningRow[]> {
    return customerInvoiceService.getDunningCandidates(asOfDate);
  }

  // ────────── FX Exposure (report-only; no revaluation postings) ──────────
  async getFxExposure(asOfDate: Date = new Date()): Promise<FxExposureRow[]> {
    const base = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
    // WI-5 (Spark): read open-ish statuses only instead of full tables.
    const [customerInvoices, supplierInvoices] = await Promise.all([
      customerInvoiceService.query({
        constraints: [where('status', 'in', ['posted', 'partially_paid', 'paid'])],
      }),
      invoiceService.query({
        constraints: [where('status', 'in', ['matched', 'posted', 'partially_paid', 'paid'])],
      }),
    ]);
    const rateCache = new Map<string, number | null>();
    const currentBasePerForeign = async (foreign: string): Promise<number | null> => {
      if (foreign === base) return 1;
      if (!rateCache.has(foreign)) {
        // FxRate stores target-per-base; invoices book base-per-foreign.
        const direct = await fxRateService.getRate(foreign, base, asOfDate);
        if (direct != null) {
          rateCache.set(foreign, direct);
        } else {
          const inverse = await fxRateService.getRate(base, foreign, asOfDate);
          rateCache.set(foreign, inverse != null && inverse !== 0 ? 1 / inverse : null);
        }
      }
      return rateCache.get(foreign) ?? null;
    };

    const rows: FxExposureRow[] = [];
    const collect = async (
      kind: 'AR' | 'AP',
      inv: {
        id: string; invoiceNumber: string; currency: string;
        balance: number; status: string; exchangeRate?: number;
        revaluedBaseAmount?: number;
        customerId?: string; customerName?: string; supplierId?: string; supplierName?: string;
      },
    ) => {
      if (inv.status === 'cancelled' || inv.status === 'draft') return;
      if (inv.balance <= 0.005) return;
      if (!inv.currency || inv.currency === base) return;
      const bookedRate = inv.exchangeRate ?? 1;
      const currentRate = await currentBasePerForeign(inv.currency);
      const bookedBase = Math.round(inv.balance * bookedRate * 100) / 100;
      // The ledger carries the transaction's base amount PLUS whatever prior
      // revaluation runs have already recognised. Measuring the movement
      // against the CARRYING value rather than the booked one is what keeps a
      // revaluation incremental: the original transaction is translated once, at
      // posting, and each run only books the difference since the last run.
      const revaluedBase = Math.round((inv.revaluedBaseAmount ?? 0) * 100) / 100;
      const carryingBase = Math.round((bookedBase + revaluedBase) * 100) / 100;
      const currentBase = currentRate == null ? null : Math.round(inv.balance * currentRate * 100) / 100;
      rows.push({
        kind,
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        counterpartyId: inv.customerId ?? inv.supplierId ?? '',
        counterpartyName: inv.customerName ?? inv.supplierName ?? '',
        currency: inv.currency,
        foreignBalance: inv.balance,
        bookedRate,
        currentRate,
        bookedBase,
        currentBase,
        revaluedBase,
        carryingBase,
        unrealized: currentBase == null ? null : Math.round((currentBase - carryingBase) * 100) / 100,
      });
    };
    for (const inv of customerInvoices) await collect('AR', inv);
    for (const inv of supplierInvoices) await collect('AP', inv);
    return rows.sort((a, b) => Math.abs(b.unrealized ?? 0) - Math.abs(a.unrealized ?? 0));
  }

  // ────────── Inventory Valuation ──────────
  async getInventoryValuation(): Promise<InventoryValuationRow[]> {
    // WI-5 (Spark): valuation is as-of-now — bound the read server-side.
    // (Excludes pathological future-dated entries the old full scan kept.)
    const entries = await journalService.getAllPostedEntriesByDateRange(new Date(0), new Date());
    const accounts = await this.getReportAccounts(entries);
    const inventoryAccounts = accounts.filter((a) => a.allowPosting && a.isInventory === true);
    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    return inventoryAccounts.map((a) => {
      const totalDebit = debitMap.get(a.id) ?? 0;
      const totalCredit = creditMap.get(a.id) ?? 0;
      const totalValue = Math.round((totalDebit - totalCredit) * 100) / 100;
      return {
        accountId: a.id,
        accountCode: a.code,
        accountName: a.name,
        quantity: 0,
        unitCost: 0,
        totalValue: Math.abs(totalValue),
      };
    }).filter((r) => Math.abs(r.totalValue) > 0.005);
  }
}

export const accountingReportService = AccountingReportService.getInstance();
