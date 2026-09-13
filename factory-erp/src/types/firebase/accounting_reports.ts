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
  quantity: number;
  unitCost: number;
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
   * currentBase − bookedBase. Positive on AR = unrealized gain, on AP =
   * unrealized loss (you owe more base currency than booked).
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
