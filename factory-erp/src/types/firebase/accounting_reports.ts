export interface GeneralLedgerRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  entryId: string;
  entryNumber: string;
  entryDate: Date;
  description: string;
  sourceModule: string;
  sourceDocumentId: string;
  sourceDocumentType: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface TrialBalanceRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  totalDebit: number;
  totalCredit: number;
  balance: number;
  balanceSide: 'debit' | 'credit';
}

export interface IncomeStatementLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  amount: number;
}

export interface IncomeStatementData {
  period: { from: Date; to: Date };
  revenue: IncomeStatementLine[];
  totalRevenue: number;
  costOfGoodsSold: IncomeStatementLine[];
  totalCogs: number;
  grossProfit: number;
  operatingExpenses: IncomeStatementLine[];
  totalOperatingExpenses: number;
  otherIncome: IncomeStatementLine[];
  totalOtherIncome: number;
  otherExpenses: IncomeStatementLine[];
  totalOtherExpenses: number;
  netIncome: number;
}

export interface BalanceSheetLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  amount: number;
}

export interface BalanceSheetData {
  asOfDate: Date;
  currentAssets: BalanceSheetLine[];
  totalCurrentAssets: number;
  nonCurrentAssets: BalanceSheetLine[];
  totalNonCurrentAssets: number;
  totalAssets: number;
  currentLiabilities: BalanceSheetLine[];
  totalCurrentLiabilities: number;
  nonCurrentLiabilities: BalanceSheetLine[];
  totalNonCurrentLiabilities: number;
  totalLiabilities: number;
  equity: BalanceSheetLine[];
  totalEquity: number;
  /**
   * Earnings of the current fiscal year that have NOT yet been transferred to
   * retained earnings, i.e. net income of periods still open, measured through
   * the report cutoff. Presented on the equity side with a credit-normal sign
   * (a profit is positive), so the statement balances as
   * `totalAssets === -(totalLiabilities + totalEquity) + currentPeriodEarnings`
   * — `totalLiabilities` / `totalEquity` are reported as `debit - credit` and so
   * are negative for a credit-normal balance, while this figure and the assets
   * side are positive.
   *
   * It becomes part of `equity` (retained earnings) only when a fiscal period is
   * closed -- `FiscalPeriodService.closePeriod` posts the `period_closing`
   * entry that zeroes the P&L accounts and credits retained earnings, after
   * which this figure is 0 for that period by construction.
   */
  currentPeriodEarnings: number;
  /** YTD window the figure above covers, for display and audit. */
  currentPeriod: { fiscalYearStart: Date; asOf: Date; periodId: string | null };
  /**
   * The arithmetic residual `totalAssets + totalLiabilities + totalEquity -
   * currentPeriodEarnings`. Should be 0; a non-zero value means posted journal
   * lines reference accounts outside the report chart, and is surfaced rather
   * than absorbed into any other figure or hidden by a sign change.
   */
  imbalance: number;
}

export interface CashFlowLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  amount: number;
}

export interface CashFlowData {
  period: { from: Date; to: Date };
  operatingInflows: CashFlowLine[];
  totalOperatingInflows: number;
  operatingOutflows: CashFlowLine[];
  totalOperatingOutflows: number;
  netOperatingCashFlow: number;
  investingInflows: CashFlowLine[];
  totalInvestingInflows: number;
  investingOutflows: CashFlowLine[];
  totalInvestingOutflows: number;
  netInvestingCashFlow: number;
  financingInflows: CashFlowLine[];
  totalFinancingInflows: number;
  financingOutflows: CashFlowLine[];
  totalFinancingOutflows: number;
  netFinancingCashFlow: number;
  netCashChange: number;
}

export interface ArAgingRow {
  counterpartyId: string;
  counterpartyName: string;
  current: number;
  days1_30: number;
  days31_60: number;
  days61_90: number;
  days90_plus: number;
  total: number;
}

export interface ApAgingRow {
  counterpartyId: string;
  counterpartyName: string;
  current: number;
  days1_30: number;
  days31_60: number;
  days61_90: number;
  days90_plus: number;
  total: number;
}

export interface InventoryValuationRow {
  accountId: string;
  accountCode: string;
  accountName: string;
  /**
   * Valuation is derived from JOURNAL values, which carry no quantities or unit
   * costs. The misleading `quantity`/`unitCost` placeholders (always 0) were
   * removed rather than left looking like computed figures.
   */
  totalValue: number;
}

export interface FxExposureRow {
  kind: 'AR' | 'AP';
  invoiceId: string;
  invoiceNumber: string;
  counterpartyId: string;
  counterpartyName: string;
  currency: string;
  foreignBalance: number;
  /** Base-per-foreign rate booked on the invoice (defaults to 1). */
  bookedRate: number;
  /** Current base-per-foreign rate, or null when no FX rate covers asOf. */
  currentRate: number | null;
  bookedBase: number;
  currentBase: number | null;
  /**
   * The base amount this invoice's carrying value has ALREADY been uplifted (or
   * down) to by prior FX revaluation runs. The ledger holds
   * `bookedBase + revaluedBase`, so this is what stops a second run from
   * re-booking the movement the first one already recognised — without it,
   * every run would revalue from the transaction rate again and compound.
   */
  revaluedBase: number;
  /**
   * The invoice's current carrying value in base currency:
   * `bookedBase + revaluedBase`.
   */
  carryingBase: number;
  /**
   * `currentBase − carryingBase` — the SUBSEQUENT movement only. Positive on
   * AR = unrealized gain, on AP = unrealized loss (you owe more base currency
   * than currently carried). Because the original transaction is translated
   * exactly once, at posting, this can never contain a second full translation.
   */
  unrealized: number | null;
}

export interface DunningRow {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  dueDate: Date;
  daysOverdue: number;
  balance: number;
  currency: string;
  level: 1 | 2 | 3;
  noticesSent: number;
  lastNoticeAt?: Date;
}

/** One invoice behind the VAT summary totals. */
export interface VatDetailRow {
  invoiceId: string;
  invoiceNumber: string;
  /** Output tax comes from customer invoices, input tax from supplier ones. */
  kind: 'output' | 'input';
  date: Date | null;
  counterparty: string;
  taxAmount: number;
  total: number;
}

/**
 * The VAT return figures plus the invoice-level detail they were summed from.
 * `rows` always reconciles to `outputVat` / `inputVat` by construction: both
 * are accumulated in the same loop over the same in-range, non-cancelled
 * invoices.
 */
export interface VatSummaryData {
  outputVat: number;
  inputVat: number;
  netVat: number;
  outputInvoices: number;
  inputInvoices: number;
  rows: VatDetailRow[];
}
