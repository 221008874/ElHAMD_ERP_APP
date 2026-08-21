import { journalService } from './JournalService';
import { accountingService } from './AccountingService';
import { paymentService } from './PaymentService';
import { customerInvoiceService } from './CustomerInvoiceService';
import type { Account } from '../types/firebase/accounts';
import type {
  GeneralLedgerRow,
  TrialBalanceRow,
  IncomeStatementData,
  BalanceSheetData,
  CashFlowData,
  ArAgingRow,
  ApAgingRow,
  InventoryValuationRow,
} from '../types/firebase/accounting_reports';

class AccountingReportService {
  private static instance: AccountingReportService;
  private constructor() {}
  static getInstance(): AccountingReportService {
    if (!AccountingReportService.instance) AccountingReportService.instance = new AccountingReportService();
    return AccountingReportService.instance;
  }

  // ────────── General Ledger ──────────
  async getGeneralLedger(from: Date, to: Date): Promise<GeneralLedgerRow[]> {
    const entries = await journalService.getPostedEntriesByDateRange(from, to);
    const accounts = await accountingService.getChart();
    const accountMap = new Map<string, Account>();
    for (const a of accounts) accountMap.set(a.id, a);

    const rows: GeneralLedgerRow[] = [];
    for (const entry of entries) {
      for (const line of entry.lines) {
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
    return rows;
  }

  // ────────── Trial Balance ──────────
  async getTrialBalance(from: Date, to: Date): Promise<{
    rows: TrialBalanceRow[];
    totalDebit: number;
    totalCredit: number;
  }> {
    const entries = await journalService.getPostedEntriesByDateRange(from, to);
    const accounts = await accountingService.getChart();
    const postingAccounts = accounts.filter((a) => a.allowPosting && !a.isGroup);

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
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
  async getIncomeStatement(from: Date, to: Date): Promise<IncomeStatementData> {
    const entries = await journalService.getPostedEntriesByDateRange(from, to);
    const accounts = await accountingService.getChart();

    const revenueAccounts = accounts.filter((a) => a.accountType === 'revenue' && a.allowPosting);
    const cogsAccounts = accounts.filter((a) => a.code === '5100');
    const operatingExpenseAccounts = accounts.filter(
      (a) => a.accountType === 'expense' && a.allowPosting && !cogsAccounts.some((c) => c.id === a.id) && !['5800', '5900'].includes(a.code),
    );
    const otherIncomeAccounts = accounts.filter((a) => a.code === '5800');
    const otherExpenseAccounts = accounts.filter((a) => a.code === '5900');

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    const getNet = (accs: Account[], debitNormal = false) =>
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
    const allPosted = await journalService.getPostedEntries();
    const entries = allPosted.filter((e) => e.entryDate.toDate() <= asOfDate);
    const accounts = await accountingService.getChart();

    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    const getNet = (accs: Account[]) =>
      accs.map((a) => ({
        accountId: a.id,
        accountCode: a.code,
        accountName: a.name,
        amount: Math.round(((debitMap.get(a.id) ?? 0) - (creditMap.get(a.id) ?? 0)) * 100) / 100,
      })).filter((l) => Math.abs(l.amount) > 0.005);

    const currentAssetAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && a.code.startsWith('11'));
    const nonCurrentAssetAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && a.code.startsWith('12') && !a.code.startsWith('129'));
    const accumDepAccounts = accounts.filter((a) => a.accountType === 'asset' && a.allowPosting && a.code.startsWith('129'));
    const currentLiabAccounts = accounts.filter((a) => a.accountType === 'liability' && a.allowPosting && a.code.startsWith('21'));
    const nonCurrentLiabAccounts = accounts.filter((a) => a.accountType === 'liability' && a.allowPosting && a.code.startsWith('22'));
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
    };
  }

  // ────────── Cash Flow ──────────
  async getCashFlow(from: Date, to: Date): Promise<CashFlowData> {
    const entries = await journalService.getPostedEntriesByDateRange(from, to);
    const accounts = await accountingService.getChart();

    // debitMap/creditMap for the period
    const debitMap = new Map<string, number>();
    const creditMap = new Map<string, number>();
    for (const entry of entries) {
      for (const line of entry.lines) {
        debitMap.set(line.accountId, (debitMap.get(line.accountId) ?? 0) + line.debit);
        creditMap.set(line.accountId, (creditMap.get(line.accountId) ?? 0) + line.credit);
      }
    }

    // Cash received from operations: credit to revenue accounts (cash received) or debit to cash from AR
    const operatingInflows = accounts
      .filter((a) => a.allowPosting && (a.accountType === 'revenue' || a.code === '1130'))
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: creditMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    const operatingOutflows = accounts
      .filter((a) => a.allowPosting && a.accountType === 'expense' && !['5800', '5900'].includes(a.code))
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: debitMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    // Investing: fixed asset accounts (1210-1230) debit = purchase, credit = sale
    const investingAccounts = accounts.filter((a) => a.allowPosting && a.code.match(/^12[1-3]\d$/));
    const investingInflows = investingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: creditMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);
    const investingOutflows = investingAccounts
      .map((a) => ({ accountId: a.id, accountCode: a.code, accountName: a.name, amount: debitMap.get(a.id) ?? 0 }))
      .filter((l) => l.amount > 0.005);

    // Financing: liabilities (2210) credit = borrowing, debit = repayment; equity (3100) credit = investment
    const financingAccounts = accounts.filter((a) => a.allowPosting && (a.code === '2210' || a.code === '3100'));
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
    const payments = await paymentService.listPayments({ direction: 'payable' });
    const posted = payments.data.filter((p) => ['posted', 'cleared'].includes(p.status));

    const agingMap = new Map<string, ApAgingRow>();
    for (const p of posted) {
      const unallocated = p.amount - p.totalAllocated;
      if (unallocated <= 0.005) continue;

      let row = agingMap.get(p.counterpartyId);
      if (!row) {
        row = { counterpartyId: p.counterpartyId, counterpartyName: p.counterpartyName, current: 0, days1_30: 0, days31_60: 0, days61_90: 0, days90_plus: 0, total: 0 };
        agingMap.set(p.counterpartyId, row);
      }

      const diffDays = Math.ceil((asOfDate.getTime() - p.paymentDate.toDate().getTime()) / (1000 * 60 * 60 * 24));
      if (diffDays <= 0) row.current += unallocated;
      else if (diffDays <= 30) row.days1_30 += unallocated;
      else if (diffDays <= 60) row.days31_60 += unallocated;
      else if (diffDays <= 90) row.days61_90 += unallocated;
      else row.days90_plus += unallocated;
      row.total += unallocated;
    }

    return Array.from(agingMap.values()).sort((a, b) => b.total - a.total);
  }

  // ────────── Inventory Valuation ──────────
  async getInventoryValuation(): Promise<InventoryValuationRow[]> {
    const accounts = await accountingService.getChart();
    const inventoryAccounts = accounts.filter((a) => a.allowPosting && a.code.startsWith('114'));

    const entries = await journalService.getPostedEntries();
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
