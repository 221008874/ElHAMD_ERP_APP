import type { AccountingSettings } from '../types/firebase';

/**
 * Shared posting-gate metadata (WI-2).
 *
 * Server posting fails loudly when auto-post is off, no open fiscal period
 * covers the entry date, or a required default account is unset / points at
 * a deleted account (`AccountingPostingError`, `Account not found`). This
 * module lets forms pre-validate the same conditions and explain the block
 * before submit instead of after a failed mutation.
 *
 * No business logic lives here: labels mirror AccountingSettingsPage, and
 * the required-field lists mirror AccountingEventHandler's line builders.
 */

/** Arabic label per default-account settings field. */
export const ACCOUNT_FIELD_LABELS: Record<string, string> = {
  defaultCashAccountId: 'حساب النقدية',
  defaultBankAccountId: 'حساب البنك',
  defaultReceivablesAccountId: 'حساب العملاء (قبض)',
  defaultPayablesAccountId: 'حساب الموردين (دفع)',
  defaultVatReceivableAccountId: 'حساب ضريبة المدخلات (مستردة)',
  defaultVatPayableAccountId: 'حساب ضريبة المخرجات (مستحقة)',
  defaultInventoryAccountId: 'حساب المخزون',
  defaultInventoryAdjustmentAccountId: 'حساب تسوية المخزون',
  defaultRetainedEarningsAccountId: 'حساب الأرباح المحتجزة',
  defaultRevenueAccountId: 'حساب الإيرادات (المبيعات)',
  defaultCostOfGoodsSoldAccountId: 'حساب تكلفة البضاعة المباعة',
  defaultWorkInProgressAccountId: 'حساب المخزون تحت التشغيل (WIP)',
  defaultFinishedGoodsAccountId: 'حساب البضائع التامة الصنع',
  defaultLaborClearingAccountId: 'حساب تسوية أجور التحويلات',
  defaultManufacturingOverheadAccountId: 'حساب مصروفات التصنيع',
  defaultScrapAccountId: 'حساب البواقي الإنتاجية',
  defaultProductionVarianceAccountId: 'حساب فروقات التكلفة الإنتاجية',
  defaultAccumulatedDepreciationAccountId: 'حساب الإهلاك التراكمي',
  defaultDepreciationExpenseAccountId: 'حساب مصروف الإهلاك',
  defaultDisposalGainLossAccountId: 'حساب ربح/خسارة التخلص',
  defaultExchangeGainLossAccountId: 'حساب فروقات أسعار الصرف',
  defaultPayrollExpenseAccountId: 'حساب مصروف الرواتب الافتراضي',
  defaultPayrollBenefitsExpenseAccountId: 'حساب مصروف مزايا الموظفين (الاشتراكات)',
  defaultPayrollPayableAccountId: 'حساب رواتب مستحقة (صافي المدفوع والاشتراكات)',
};

/** All settings fields that hold a default account id. */
export const ACCOUNT_SETTING_FIELDS = Object.keys(ACCOUNT_FIELD_LABELS);

export type PostingFlowKey =
  | 'goodsReceipt'
  | 'purchaseReturn'
  | 'supplierInvoice'
  | 'salesDelivery'
  | 'salesReturn'
  | 'payment'
  | 'creditNoteAp'
  | 'creditNoteAr'
  | 'payrollRun'
  | 'inventoryAdjustment';

export interface FlowRequirement {
  /** Settings fields that must hold an existing account id. */
  fields: string[];
  /** VAT settings field required when the document carries tax. */
  vatField?: string;
}

export const FLOW_REQUIREMENTS: Record<PostingFlowKey, FlowRequirement> = {
  goodsReceipt: { fields: ['defaultInventoryAccountId', 'defaultPayablesAccountId'] },
  purchaseReturn: { fields: ['defaultInventoryAccountId', 'defaultPayablesAccountId'] },
  supplierInvoice: {
    fields: ['defaultInventoryAccountId', 'defaultPayablesAccountId'],
    vatField: 'defaultVatReceivableAccountId',
  },
  salesDelivery: {
    fields: [
      'defaultReceivablesAccountId',
      'defaultRevenueAccountId',
      'defaultCostOfGoodsSoldAccountId',
      'defaultInventoryAccountId',
    ],
    vatField: 'defaultVatPayableAccountId',
  },
  salesReturn: {
    fields: [
      'defaultReceivablesAccountId',
      'defaultRevenueAccountId',
      'defaultCostOfGoodsSoldAccountId',
      'defaultInventoryAccountId',
    ],
    vatField: 'defaultVatPayableAccountId',
  },
  payment: { fields: [] },
  inventoryAdjustment: { fields: ['defaultInventoryAccountId', 'defaultInventoryAdjustmentAccountId'] },
  creditNoteAp: {
    fields: ['defaultPayablesAccountId', 'defaultInventoryAccountId'],
    vatField: 'defaultVatReceivableAccountId',
  },
  creditNoteAr: {
    fields: ['defaultReceivablesAccountId', 'defaultRevenueAccountId'],
    vatField: 'defaultVatPayableAccountId',
  },
  /**
   * A payroll run needs the payroll-payable account as a hard requirement: the
   * credit side of a gross-to-net entry cannot be written without it.
   *
   * The salary-expense account is deliberately NOT listed. It is no longer a
   * company-wide setting: each employee names the account their own gross is
   * charged to (`employees.payrollExpenseAccountId`), and the entry emits one
   * debit per distinct account. `PayrollService.approveRun` is what refuses a run
   * whose employees are unassigned, and it names them. Requiring the global
   * account here as well would block payroll for a company that has correctly
   * re-classified every employee and no longer needs a default.
   *
   * The employer-benefits account is also NOT listed: it is only needed when an
   * employer contribution rate is configured. Requiring it unconditionally
   * would block a company with no configured contribution from posting payroll,
   * which is the common case for an unconfigured deployment.
   */
  payrollRun: {
    fields: ['defaultPayrollPayableAccountId'],
  },
};

export interface ReadinessInput {
  settings: AccountingSettings | null | undefined;
  /** True when the account id exists in the chart. */
  accountExists: (id: string) => boolean;
  requiredFields: string[];
  vatField?: string;
  /** Whether the document carries tax (drives the VAT requirement). */
  hasTax?: boolean;
  /** Extra form-selected accounts (e.g. payment cash + counterparty). */
  extraAccounts?: Array<{ id: string | undefined | null; label: string }>;
  /** False when no open fiscal period covers the entry date; null while loading. */
  openPeriodFound: boolean | null;
  /**
   * True when the open-period query itself failed, so `openPeriodFound` is
   * meaningless. Without this the hook cannot tell "no open period covers this
   * date" (a real business block the user can fix by opening a period) apart
   * from "the read failed" (a transient fault, and there is nothing to fix).
   * The previous behaviour collapsed both into the period-closed message.
   */
  periodCheckFailed?: boolean;
  entryDate: Date | null;
}

export interface ReadinessIssue {
  code: string;
  message: string;
}

const fmtDate = (d: Date) => d.toLocaleDateString('ar-EG');

/** Pure pre-submit check mirroring the server's fail-loud posting gates. */
export function checkPostingReadiness(input: ReadinessInput): ReadinessIssue[] {
  const issues: ReadinessIssue[] = [];
  const { settings } = input;

  if (!settings) {
    issues.push({ code: 'settings-missing', message: 'تعذر تحميل إعدادات المحاسبة — تحقق من الاتصال ثم أعد المحاولة.' });
    return issues;
  }
  if (!settings.autoPostEnabled) {
    issues.push({
      code: 'autopost-disabled',
      message: 'الترحيل التلقائي متوقف في إعدادات المحاسبة — فعّله أو رحّل القيد يدوياً قبل إتمام العملية.',
    });
  }

  const checkField = (field: string) => {
    const id = (settings as unknown as Record<string, unknown>)[field];
    const label = ACCOUNT_FIELD_LABELS[field] ?? field;
    if (typeof id !== 'string' || !id) {
      issues.push({ code: `missing:${field}`, message: `الحساب الافتراضي غير مضبوط: ${label} — اضبطه في إعدادات المحاسبة.` });
    } else if (!input.accountExists(id)) {
      issues.push({ code: `gone:${field}`, message: `${label} يشير إلى حساب محذوف — حدّث إعدادات المحاسبة قبل الإتمام.` });
    }
  };
  for (const f of input.requiredFields) checkField(f);
  if (input.hasTax && input.vatField) checkField(input.vatField);
  for (const extra of input.extraAccounts ?? []) {
    if (extra.id && !input.accountExists(extra.id)) {
      issues.push({ code: `gone:extra:${extra.label}`, message: `${extra.label} يشير إلى حساب محذوف — أعد اختياره قبل الإتمام.` });
    }
  }

  // A failed lookup is reported as its own condition, checked first. Telling a
  // user their fiscal period is closed when the truth is that the read failed
  // sends them to open a period that may already be open, and hides the real
  // fault. `openPeriodFound` is explicitly ignored in this case.
  if (input.periodCheckFailed) {
    issues.push({
      code: 'period-check-failed',
      message: 'تعذر التحقق من الفترة المحاسبية المفتوحة — تحقق من الاتصال ثم أعد المحاولة.',
    });
  } else if (input.openPeriodFound === false) {
    const when = input.entryDate ? ` بتاريخ ${fmtDate(input.entryDate)}` : '';
    issues.push({
      code: 'no-open-period',
      message: `لا توجد فترة محاسبية مفتوحة تغطي تاريخ العملية${when} — افتح الفترة أولاً.`,
    });
  }
  return issues;
}
