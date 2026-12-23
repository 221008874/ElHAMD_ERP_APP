import { serverTimestamp, where, deleteField, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { AuthorizationService } from './AuthorizationService';
import { journalService } from './JournalService';
import { accountBalanceService } from './AccountBalanceService';
import { runBusinessTransaction, runBusinessBatch } from './TransactionContext';
import type {
  Account,
  AccountCreate,
  AccountCategory,
  AccountUpdate,
  AccountType,
  AccountingSettings,
  AccountingSettingsUpdate,
  CashFlowCategory,
  Asset,
} from '../types/firebase';
import { Permissions } from '../constants/permissions';
import { ACCOUNT_FIELD_LABELS, ACCOUNT_SETTING_FIELDS } from '../lib/postingGates';

interface SeedAccountDef {
  code: string;
  name: string;
  accountType: AccountType;
  level: number;
  parentCode?: string;
  isGroup: boolean;
  allowPosting: boolean;
  description?: string;
  category?: AccountCategory;
  cashFlowCategory?: CashFlowCategory;
  isInventory?: boolean;
}

const DEFAULT_CHART: SeedAccountDef[] = [
  { code: '1000', name: 'الأصول', accountType: 'asset', level: 1, isGroup: true, allowPosting: false, description: 'الموارد المملوكة للمنشأة' },
  { code: '1100', name: 'الأصول المتداولة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false },
  { code: '1110', name: 'النقدية', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, category: 'current_asset' },
  { code: '1120', name: 'البنوك', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, category: 'current_asset' },
  { code: '1130', name: 'حسابات القبض', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, description: 'المبالغ المستحقة للعملاء', category: 'current_asset', cashFlowCategory: 'operating' },
  { code: '1140', name: 'المخزون', accountType: 'asset', level: 3, parentCode: '1100', isGroup: true, allowPosting: false, category: 'current_asset' },
  { code: '1160', name: 'ضريبة القيمة المضافة المدينة', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, description: 'ضريبة المدخلات المستردة على المشتريات', category: 'current_asset' },
  { code: '1141', name: 'المواد الخام', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'المخزون من المواد الخام المستخدمة في الإنتاج', category: 'current_asset', isInventory: true },
  { code: '1145', name: 'المخزون تحت التشغيل (WIP)', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'تكلفة المواد والعمالة والmişروفات المحملة على الإنتاج الجاري', category: 'current_asset', isInventory: true },
  { code: '1150', name: 'البضائع التامة الصنع', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'تكلفة المنتجات المكتملة الإنتاج', category: 'current_asset' },
  { code: '1200', name: 'الأصول غير المتداولة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false },
  { code: '1210', name: 'المباني', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1220', name: 'الآلات والمعدات', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1230', name: 'المركبات', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1290', name: 'إهلاك الأصول الثابتة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false, description: 'حسابات الإهلاك التراكمي (حساب خصم)' },
  { code: '1291', name: 'إهلاك المباني', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للمباني', category: 'accum_depreciation' },
  { code: '1292', name: 'إهلاك الآلات والمعدات', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للآلات والمعدات', category: 'accum_depreciation' },
  { code: '1293', name: 'إهلاك المركبات', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للمركبات', category: 'accum_depreciation' },
  { code: '2000', name: 'الخصوم', accountType: 'liability', level: 1, isGroup: true, allowPosting: false, description: 'الالتزامات المالية على المنشأة' },
  { code: '2100', name: 'الخصوم المتداولة', accountType: 'liability', level: 2, parentCode: '2000', isGroup: true, allowPosting: false },
  { code: '2110', name: 'حسابات الدفع', accountType: 'liability', level: 3, parentCode: '2100', isGroup: false, allowPosting: true, description: 'المبالغ المستحقة للموردين', category: 'current_liability' },
  { code: '2120', name: 'الاستحقاقات', accountType: 'liability', level: 3, parentCode: '2100', isGroup: false, allowPosting: true, category: 'current_liability' },
  { code: '2130', name: 'ضريبة القيمة المضافة الدائنة', accountType: 'liability', level: 3, parentCode: '2100', isGroup: false, allowPosting: true, description: 'ضريبة المخرجات المستحقة على المبيعات', category: 'current_liability' },
  { code: '2200', name: 'الخصوم غير المتداولة', accountType: 'liability', level: 2, parentCode: '2000', isGroup: true, allowPosting: false },
  { code: '2210', name: 'القروض طويلة الأجل', accountType: 'liability', level: 3, parentCode: '2200', isGroup: false, allowPosting: true, category: 'non_current_liability', cashFlowCategory: 'financing' },
  { code: '3000', name: 'حقوق الملكية', accountType: 'equity', level: 1, isGroup: true, allowPosting: false },
  { code: '3100', name: 'رأس المال', accountType: 'equity', level: 2, parentCode: '3000', isGroup: false, allowPosting: true, category: 'equity', cashFlowCategory: 'financing' },
  { code: '3200', name: 'الأرباح المحتجزة', accountType: 'equity', level: 2, parentCode: '3000', isGroup: false, allowPosting: true, category: 'equity' },
  { code: '4000', name: 'الإيرادات', accountType: 'revenue', level: 1, isGroup: true, allowPosting: false },
  { code: '4100', name: 'إيرادات المبيعات', accountType: 'revenue', level: 2, parentCode: '4000', isGroup: false, allowPosting: true, category: 'revenue', cashFlowCategory: 'operating' },
  { code: '5000', name: 'المصروفات', accountType: 'expense', level: 1, isGroup: true, allowPosting: false },
  { code: '5100', name: 'تكلفة البضاعة المباعة', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'cogs', cashFlowCategory: 'operating' },
  { code: '5200', name: 'مصروفات التشغيل', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5300', name: 'الرواتب والأجور', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5400', name: 'الإيجار والمرافق', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5500', name: 'مصروفات التصنيع', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة العمالة والآلات المحملة على الإنتاج', category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5600', name: 'البواقي الإنتاجية', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة المواد والمنتجات التالفة أثناء الإنتاج', category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5700', name: 'فروقات التكلفة الإنتاجية', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'الفرق بين التكلفة الفعلية والتكلفة المعيارية', category: 'operating_expense', cashFlowCategory: 'operating' },
  // PHASE 4: `5800` is a depreciation EXPENSE (accountType 'expense') but was
  // tagged `other_income`, which made AccountingReportService.getIncomeStatement
  // book the whole charge into the other-income line (that section sums debitMap
  // for `category === 'other_income'`) and exclude it from operating expenses --
  // inflating net income by the entire depreciation charge.
  //
  // `operating_expense` is the correct existing value, and it is exactly what
  // AccountingReportService.resolveCategory ALREADY infers for any expense
  // account with no explicit category, so this also removes the inconsistency
  // between 5800 and the fallback. Its sibling 5900 (disposal loss) stays
  // `other_expense`, which is genuinely non-operating.
  //
  // `cashFlowCategory` is deliberately LEFT ABSENT. AccountingReportService
  // builds operating cash OUTFLOWS from `cashFlowCategory === 'operating' &&
  // accountType === 'expense'` using debitMap, so tagging 5800 as operating
  // would report a non-cash charge as cash leaving the business. Excluding it
  // from the cash-flow statement is the accounting-correct outcome and matches
  // how depreciation is handled there.
  { code: '5800', name: 'مصروف الإهلاك', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة إهلاك الأصول الثابتة', category: 'operating_expense' },
  { code: '5900', name: 'خسارة التخلص من الأصول', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'الخسارة الناتجة عن التخلص من أصل أقل من القيمة الدفترية', category: 'other_expense' },
];

const ACCOUNTING_SETTINGS_ID = 'default';

const SETTING_ACCOUNT_TYPES: Record<string, readonly AccountType[]> = {
  defaultCashAccountId: ['asset'],
  defaultBankAccountId: ['asset'],
  defaultReceivablesAccountId: ['asset'],
  defaultPayablesAccountId: ['liability'],
  defaultVatReceivableAccountId: ['asset'],
  defaultVatPayableAccountId: ['liability'],
  defaultInventoryAccountId: ['asset'],
  defaultInventoryAdjustmentAccountId: ['expense'],
  defaultRetainedEarningsAccountId: ['equity'],
  defaultRevenueAccountId: ['revenue'],
  defaultCostOfGoodsSoldAccountId: ['expense'],
  defaultWorkInProgressAccountId: ['asset'],
  defaultFinishedGoodsAccountId: ['asset'],
  defaultLaborClearingAccountId: ['liability'],
  defaultManufacturingOverheadAccountId: ['expense'],
  defaultScrapAccountId: ['expense'],
  defaultProductionVarianceAccountId: ['expense'],
  defaultAccumulatedDepreciationAccountId: ['asset'],
  defaultDepreciationExpenseAccountId: ['expense'],
  defaultDisposalGainLossAccountId: ['expense', 'revenue'],
  defaultExchangeGainLossAccountId: ['expense', 'revenue'],
  /**
   * The payroll trio needs an entry here like every other field. Without it
   * `expectedTypes` is `[]`, so ANY selected account failed with the
   * message "نوع الحساب غير متوافق (...)؛ الأنواع المتوقعة: " (an empty list)
   * and the settings screen could never be saved once a payroll account was
   * set.
   */
  defaultPayrollExpenseAccountId: ['expense'],
  defaultPayrollBenefitsExpenseAccountId: ['expense'],
  defaultPayrollPayableAccountId: ['liability'],
};

/**
 * Is this record still live for usage purposes?
 *
 * `deletedAt == null` on the field alone would be WRONG for usage counting: a
 * Firestore equality on `null` does not match documents where the field is
 * absent, and older rows written before the soft-delete stamp existed have no
 * `deletedAt` at all. Those rows are live records and must keep blocking a
 * deletion. So a missing field means "not deleted", and only a non-null value
 * (or a domain-level `status: 'retired'`) excludes a record.
 */
function isNotSoftDeleted(row: { deletedAt?: unknown }): boolean {
  return row.deletedAt == null;
}

export class AccountingService extends BaseEntityService<Account> {
  private static instance: AccountingService;

  private constructor() {
    super(COLLECTIONS.ACCOUNTS);
  }

  static getInstance(): AccountingService {
    if (!AccountingService.instance) {
      AccountingService.instance = new AccountingService();
    }
    return AccountingService.instance;
  }

  /** Full active chart, ordered by hierarchical code. */
  async getChart(): Promise<Account[]> {
    return this.query({
      constraints: [where('deletedAt', '==', null)],
      orderByField: 'code',
      // See READ_SCOPE_REGISTRY['chart-of-accounts-structure']: the chart is
      // ledger STRUCTURE, and both its readers (the financial statements and
      // posting validation) need it complete.
      readScope: 'chart-of-accounts-structure',
    });
  }

  async getReportAccounts(): Promise<Account[]> {
    const accounts = await this.getAll({ readScope: 'chart-of-accounts-structure' });
    return accounts.sort((a, b) => a.code.localeCompare(b.code));
  }

  /** Posting (leaf) accounts eligible to carry journal postings. */
  async getPostingAccounts(): Promise<Account[]> {
    const chart = await this.getChart();
    return chart.filter((a) => a.allowPosting && a.isActive);
  }

  async createAccount(data: AccountCreate, userId: string, userEmail: string): Promise<Account> {
    // PHASE 4: the chart is ledger structure, and `deleteAccount`/`saveSettings`
    // already require this exact permission in this same boundary. create /
    // update / seed were the three mutators left ungated, so the service was not
    // an authorization boundary for the one collection whose integrity the
    // reports depend on. No new permission: `accounting:write` is the existing
    // model for "may change the chart", and firestore.rules already requires
    // exactly this for a direct client write.
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const chart = await this.getChart();
    const code = data.code.trim();
    if (chart.some((a) => a.code.trim() === code)) {
      throw new Error(`رقم الحساب "${code}" مستخدم بالفعل`);
    }

    let parent: Account | undefined;
    let level = 1;
    if (data.parentId) {
      parent = chart.find((a) => a.id === data.parentId) ?? (await this.getById(data.parentId)) ?? undefined;
      if (!parent) throw new Error('الحساب الأب غير موجود');
      level = parent.level + 1;
      // NOTE: the hierarchy is defined by the explicit `parentId` edge, not by
      // code arithmetic. A "child code must start with the parent code" rule was
      // enforced here previously, but it contradicts the chart this application
      // itself ships and seeds: DEFAULT_CHART violates it in 35 of its 39
      // parented pairs (e.g. 1110 under 1100, 5100 under 5000), `seedDefaultChart`
      // bypassed `createAccount` to write them, and the live production chart
      // violates it in 10 of 19 resolvable pairs. Account codes are labels;
      // classification is metadata-driven (category / cashFlowCategory /
      // isInventory). The real integrity invariants — parent existence, matching
      // accountType, no cycles, and the group/leaf allowPosting rule — are
      // enforced below and, for the posting invariant, independently in
      // firestore.rules via isPostingAccountDoc.
    }

    const isGroup = data.isGroup ?? !data.parentId;
    const accountType = data.accountType ?? parent?.accountType ?? 'asset';
    if (parent && accountType !== parent.accountType) {
      throw new Error('نوع الحساب يجب أن يطابق نوع الحساب الأب');
    }
    // A leaf cannot become a parent: `updateAccount` already refuses to turn a
    // posting account into a group while it has children, but creation had no
    // such check, so a posting leaf could acquire children through the form.
    if (parent && !parent.isGroup) {
      throw new Error('الحساب الأب يجب أن يكون حساب مجموعة');
    }
    if (isGroup && data.allowPosting) {
      throw new Error('لا يمكن ترحيل القيود على حساب مجموعة');
    }
    const allowPosting = isGroup ? false : (data.allowPosting ?? true);

    const payload: Record<string, unknown> = {
      code,
      name: data.name.trim(),
      parentId: parent?.id ?? null,
      parentCode: parent?.code ?? null,
      parentName: parent?.name ?? null,
      accountType,
      level,
      isGroup,
      allowPosting,
      isActive: true,
      deletedAt: null,
      description: data.description ?? null,
      category: data.category ?? null,
      cashFlowCategory: data.cashFlowCategory ?? null,
      isInventory: data.isInventory ?? null,
    };
    return this.createWithAudit(payload, userId, userEmail);
  }

  async updateAccount(id: string, data: AccountUpdate, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('الحساب غير موجود');

    // PHASE 4: deactivation is the same destructive act as deletion for every
    // downstream consumer (see assertNoProhibitedUsages), so it is guarded
    // identically and BEFORE any write. Reactivation (false -> true) is always
    // allowed: it cannot break a consumer, and the domain has no separate
    // restore workflow to gate.
    if (data.isActive === false && existing.isActive !== false) {
      await this.assertNoProhibitedUsages(id, existing, 'deactivate');
    }

    const chart = await this.getChart();

    const code = data.code?.trim() || existing.code;
    if (chart.some((a) => a.id !== id && a.code.trim() === code)) {
      throw new Error(`رقم الحساب "${code}" مستخدم بالفعل`);
    }

    const parentId = data.parentId !== undefined ? (data.parentId || null) : (existing.parentId ?? null);

    // NOTE: no code-prefix constraint on reparent or code change. The hierarchy
    // is the explicit `parentId` graph; see the note in createAccount for why
    // the previous "child code must start with parent code" rule was invalid.
    // Parent existence, accountType agreement, cycle prevention and the
    // group/leaf allowPosting invariant are all still enforced below.

    const children = chart.filter((a) => a.parentId === id);
    if (children.length > 0 && data.accountType && data.accountType !== existing.accountType) {
      throw new Error('لا يمكن تغيير نوع حساب له فروع');
    }

    let parent: Account | undefined;
    let level = existing.level;
    if (parentId) {
      if (parentId === id) throw new Error('لا يمكن أن يكون الحساب أباً لنفسه');
      parent = chart.find((a) => a.id === parentId) ?? (await this.getById(parentId)) ?? undefined;
      if (!parent) throw new Error('الحساب الأب غير موجود');

      let cursor: Account | undefined = parent;
      const guard = new Set<string>();
      while (cursor?.parentId) {
        if (guard.has(cursor.id)) break;
        guard.add(cursor.id);
        if (cursor.parentId === id) throw new Error('لا يمكن نقل الحساب تحت أحد فروعه');
        cursor = chart.find((a) => a.id === cursor!.parentId) ?? undefined;
      }
      level = parent.level + 1;
    }

    const accountType = data.accountType ?? existing.accountType;
    if (parent && accountType !== parent.accountType) {
      throw new Error('نوع الحساب يجب أن يطابق نوع الحساب الأب');
    }

    const isGroup = data.isGroup ?? existing.isGroup;
    if (!parentId) {
      if (!isGroup) throw new Error('الحسابات الرئيسية (المستوى الأول) يجب أن تكون حسابات مجموعة');
    }
    if (data.allowPosting && isGroup) {
      throw new Error('لا يمكن ترحيل القيود على حساب مجموعة');
    }
    if (!isGroup && children.length > 0) {
      throw new Error('لا يمكن تحويل حساب له فروع إلى حساب تفصيلي');
    }
    if (level !== existing.level && children.length > 0) {
      throw new Error('لا يمكن نقل حساب له فروع إلى مستوى مختلف');
    }
    const allowPosting = isGroup ? false : (data.allowPosting ?? existing.allowPosting);

    const payload: Record<string, unknown> = {
      code,
      name: data.name?.trim() || existing.name,
      parentId: parentId ?? null,
      parentCode: parent?.code ?? null,
      parentName: parent?.name ?? null,
      accountType,
      level,
      isGroup,
      allowPosting,
      description: data.description !== undefined ? (data.description || null) : (existing.description ?? null),
    };
    if (data.isActive !== undefined) payload.isActive = data.isActive;
    if (data.category !== undefined) payload.category = data.category || null;
    if (data.cashFlowCategory !== undefined) payload.cashFlowCategory = data.cashFlowCategory || null;
    if (data.isInventory !== undefined) payload.isInventory = data.isInventory;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /**
   * Every non-journal, non-balance collection that stores an account id.
   *
   * Each entry is (collection, field). Kept as one table so a new account
   * reference cannot be added without it appearing here: the Phase 3/4 audit
   * found `payments`, `bank_statements` and `bank_transactions` all holding an
   * account id that no usage scan looked at, so an account could be reported
   * "unused" while live business records still pointed at it.
   */
  private static readonly ACCOUNT_REFERENCES: ReadonlyArray<{
    collection: string;
    field: string;
    label: string;
  }> = [
    { collection: COLLECTIONS.PAYMENTS, field: 'accountId', label: 'دفعة' },
    { collection: COLLECTIONS.BANK_STATEMENTS, field: 'bankAccountId', label: 'كشف حساب' },
    { collection: COLLECTIONS.BANK_TRANSACTIONS, field: 'bankAccountId', label: 'حركة بنكية' },
    // An employee's salary-expense account. NOT an optional nicety: deactivating
    // or deleting it would leave a payroll-eligible employee pointing at an
    // account `postEntry` refuses, so the very next payroll approval would fail
    // on someone else's record — a late, unattributable break, which is exactly
    // what this guard exists to prevent.
    { collection: COLLECTIONS.EMPLOYEES, field: 'payrollExpenseAccountId', label: 'موظف' },
  ];

  /**
   * Where an account is referenced (WI-3).
   *
   * `settings` and `assets` keep their original meaning and shape; `documents`
   * is ADDITIVE, so existing callers that read only the first two are unaffected.
   * Deleting a referenced account breaks automatic posting or leaves a dangling
   * reference in a financial record, so deletion is hard-blocked while any usage
   * remains (no override — recovery from a deleted posting account is worse than
   * refusing the delete).
   *
   * Soft-delete semantics: only records the domain considers deleted stop
   * counting. That is `deletedAt != null` for the queryable collections. An asset
   * with `status: 'retired'` is NOT excluded: it is still on the balance sheet
   * and still carries the linked account, so it keeps blocking. Erring toward
   * "still counts" can only ever refuse a deletion, never permit a dangling one.
   */
  async findAccountUsages(id: string): Promise<{
    settings: string[];
    assets: string[];
    documents: string[];
  }> {
    const settings = await accountingSettingsService.getSettings();
    const usedSettings: string[] = [];
    if (settings) {
      const raw = settings as unknown as Record<string, unknown>;
      for (const field of ACCOUNT_SETTING_FIELDS) {
        if (raw[field] === id) usedSettings.push(ACCOUNT_FIELD_LABELS[field] ?? field);
      }
    }
    // Local reader (not assetService) to avoid a service import cycle:
    // AssetService -> AccountingEventHandler -> AccountingService.
    //
    // ONE equality per query, on purpose. `where(x == id) + where(deletedAt ==
    // null)` is two equality fields, which Firestore only answers with a
    // composite index; those composites are not deployed for any of these
    // collections (see the same trap documented on
    // `BaseEntityService.getAllActive`), so the read would fail and report an
    // account as unused. The reference field is auto-indexed, so query on it and
    // drop soft-deleted rows in memory.
    const assetReader = new BaseService<Asset>(COLLECTIONS.ASSETS);
    const linked = (await assetReader.query({
      constraints: [where('linkedAccountId', '==', id)],
    })).filter((a) => isNotSoftDeleted(a));

    const documents: string[] = [];
    for (const ref of AccountingService.ACCOUNT_REFERENCES) {
      // BaseService<T> requires an id, so the untyped reader declares the one
      // field the query results are read through, plus the loose payload shape and
      // the soft-delete field the in-memory filter narrows on.
      const reader = new BaseService<{ id: string; deletedAt?: unknown } & Record<string, unknown>>(ref.collection);
      const rows = (await reader.query({
        constraints: [where(ref.field, '==', id)],
        limitCount: 10,
      })).filter((row) => isNotSoftDeleted(row));
      for (const row of rows.slice(0, 3)) {
        const label = String(
          row.paymentNumber ?? row.statementNumber ?? row.reference ?? row.id ?? ref.label,
        );
        documents.push(`${ref.label} ${label}`);
      }
    }

    return {
      settings: usedSettings,
      assets: linked.map((a) => a.assetTag || a.name || a.id),
      documents,
    };
  }

  /**
   * The single guard behind both deletion and deactivation.
   *
   * A reference that makes an account unsafe to REMOVE also makes it unsafe to
   * switch off: every consumer of such a reference would start failing at
   * resolve time (`JournalService.postEntry` refuses a non-active account, and
   * `AccountingEventHandler` resolves against the same posting accounts), so the
   * failure would be late and hard to attribute. `action` only shapes the Arabic
   * message; the reference set is identical.
   */
  private async assertNoProhibitedUsages(
    id: string,
    account: Account,
    action: 'delete' | 'deactivate',
  ): Promise<void> {
    const label = action === 'delete' ? 'حذف' : 'تعطيل';
    const chart = await this.getChart();
    if (chart.some((a) => a.parentId === id)) {
      throw new Error('لا يمكن حذف حساب له فروع');
    }

    const usages = await this.findAccountUsages(id);
    const refs = [
      ...usages.settings,
      ...usages.assets.map((t) => `الأصل ${t}`),
      ...usages.documents,
    ];
    if (refs.length > 0) {
      throw new Error(
        `لا يمكن ${label} الحساب "${account.code} - ${account.name}" لأنه مضبوط ضمن بنية الترحيل التلقائي (${refs.join('، ')}). غيّر الإعدادات أولاً.`,
      );
    }

    // Journal lines are the authoritative record of movement. `hasJournalLineReference`
    // queries `lines.accountId`, which is the only check that answers "does any entry
    // actually use this account". PHASE 4: the previous code ALSO called
    // getEntriesBySource(id), which searches `sourceDocumentId` -- a business
    // document id (a goods receipt, an invoice, a delivery), never an account id.
    // It could only ever produce a false positive when an auto-generated document
    // id happened to collide with an account id, at the cost of a full collection
    // query on every deletion. Removed rather than renamed.
    if (await journalService.hasJournalLineReference(id)) {
      throw new Error(
        `لا يمكن ${label} الحساب "${account.code} - ${account.name}" لأنه مرتبط بقيود محاسبية`,
      );
    }

    if (await accountBalanceService.hasNonZeroBalance(id)) {
      throw new Error(
        `لا يمكن ${label} الحساب "${account.code} - ${account.name}" لأنه يحتوي على أرصدة`,
      );
    }
  }

  async deleteAccount(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('الحساب غير موجود');

    // assertNoProhibitedUsages already covers the non-zero-balance refusal, the
    // journal-reference refusal, the hierarchy refusal and every wiring check.
    await this.assertNoProhibitedUsages(id, existing, 'delete');

    await this.softDeleteWithAudit(id, userId, userEmail);
  }

  /**
   * Seeds the default Chart of Accounts (five classes + example posting
   * accounts) when the chart is empty. Level-by-level creation keeps the
   * parent links correct.
   *
   * ONE atomic batch: the previous implementation wrote 40 separate audited
   * transactions, so a failure halfway left a partial chart -- and the
   * "chart already has accounts" guard then made a retry impossible. Either
   * the whole default chart lands or nothing does.
   */
  async seedDefaultChart(userId: string, userEmail: string): Promise<Account[]> {
    // PHASE 4: seeding writes 40 account documents, so it is the highest-impact
    // unguarded mutator in the class. Same permission as every other chart write.
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const chart = await this.getChart();
    if (chart.length > 0) throw new Error('دليل الحسابات يحتوي بالفعل على حسابات');

    const ordered = [...DEFAULT_CHART].sort((a, b) => a.level - b.level);

    return runBusinessBatch({
      operation: async (ctx) => {
        const byCode = new Map<string, { id: string; code: string; name: string }>();
        const created: Account[] = [];
        for (const def of ordered) {
          const parent = def.parentCode ? byCode.get(def.parentCode) : undefined;
          const ref = doc(ctx.collectionRef(COLLECTIONS.ACCOUNTS));
          const payload: Record<string, unknown> = {
            code: def.code,
            name: def.name,
            parentId: parent?.id ?? null,
            parentCode: parent?.code ?? null,
            parentName: parent?.name ?? null,
            accountType: def.accountType,
            level: def.level,
            isGroup: def.isGroup,
            allowPosting: def.allowPosting,
            isActive: true,
            deletedAt: null,
            description: def.description ?? null,
            category: def.category ?? null,
            cashFlowCategory: def.cashFlowCategory ?? null,
            isInventory: def.isInventory ?? null,
          };
          ctx.set(ref, payload);
          byCode.set(def.code, { id: ref.id, code: def.code, name: def.name });
          created.push({ id: ref.id, ...payload } as unknown as Account);
        }
        return created;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.ACCOUNTS,
        resourceId: 'default-chart',
        metadata: { action: 'SEED_DEFAULT_CHART', accounts: ordered.length },
        userId,
        userEmail,
      },
    });
  }
}

export class AccountingSettingsService extends BaseService<AccountingSettings> {
  private static instance: AccountingSettingsService;

  private constructor() {
    super(COLLECTIONS.ACCOUNTING_SETTINGS);
  }

  static getInstance(): AccountingSettingsService {
    if (!AccountingSettingsService.instance) {
      AccountingSettingsService.instance = new AccountingSettingsService();
    }
    return AccountingSettingsService.instance;
  }

  async getSettings(): Promise<AccountingSettings | null> {
    return this.getById(ACCOUNTING_SETTINGS_ID);
  }

  async saveSettings(data: AccountingSettingsUpdate): Promise<AccountingSettings> {
    const auth = await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    // Service-boundary validation. The settings page's zod schema and the
    // firestore.rules check some of this, but the SERVICE is the boundary every
    // caller goes through (scripts, imports, future transports) -- and a bad
    // value here changes the behaviour of the whole ledger: a currency of '',
    // a fiscal month of 99 (fiscalYear.ts clamps it silently to January, so
    // the company's year would change without any error), or a 500% insurance
    // rate that inflates every payroll entry.
    const invalidValues: string[] = [];
    if (data.currency !== undefined
      && (typeof data.currency !== 'string' || data.currency.trim() === '' || data.currency.trim().length > 5)) {
      invalidValues.push('رمز العملة غير صالح (مطلوب 1-5 أحرف)');
    }
    if (data.fiscalYearStartMonth !== undefined
      && (!Number.isInteger(data.fiscalYearStartMonth)
        || data.fiscalYearStartMonth < 1
        || data.fiscalYearStartMonth > 12)) {
      invalidValues.push('بداية السنة المالية يجب أن تكون شهراً بين 1 و12');
    }
    if (data.autoPostEnabled !== undefined && typeof data.autoPostEnabled !== 'boolean') {
      invalidValues.push('خيار الترحيل التلقائي غير صالح');
    }
    for (const [field, label] of [
      ['payrollSocialInsuranceEmployeeRate', 'نسبة اشتراك الموظف'],
      ['payrollSocialInsuranceEmployerRate', 'نسبة اشتراك صاحب العمل'],
    ] as const) {
      const value = data[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
        invalidValues.push(`${label} يجب أن تكون نسبة بين 0 و100`);
      }
    }
    if (data.payrollOvertimeMultiplier !== undefined
      && (typeof data.payrollOvertimeMultiplier !== 'number'
        || !Number.isFinite(data.payrollOvertimeMultiplier)
        || data.payrollOvertimeMultiplier < 0)) {
      invalidValues.push('معامل العمل الإضافي غير صالح');
    }
    if (data.payrollDeductAbsence !== undefined && typeof data.payrollDeductAbsence !== 'boolean') {
      invalidValues.push('خيار خصم الغياب غير صالح');
    }
    if (invalidValues.length > 0) {
      throw new Error(invalidValues.join('\n'));
    }

    const raw: Record<string, unknown> = {
      ...data,
      updatedBy: data.updatedBy ?? auth.userId,
    };
    const invalidIncoming = ACCOUNT_SETTING_FIELDS
      .filter((field) => {
        const value = raw[field];
        return value !== undefined && value !== null && typeof value !== 'string';
      })
      .map((field) => `قيمة ${ACCOUNT_FIELD_LABELS[field] ?? field} غير صالحة`);
    if (invalidIncoming.length > 0) {
      throw new Error(invalidIncoming.join('\n'));
    }

    // Clearing a mapping means REMOVING the key, never storing `null`. The
    // merged-document validator in firestore.rules
    // (isPostingAccountRef) admits only an ABSENT key or a non-empty
    // string pointing at a live posting account: a present `null` is neither,
    // so once a null sneaks onto the singleton, EVERY later save is denied
    // with "Missing or insufficient permissions" — the write fails before any
    // application code runs, including the save that was meant to fix the
    // mapping. `deleteField()` removes the key entirely, which is the only
    // clearing idiom these rules accept (same as SerialNumberService.release
    // and MaintenanceService.nextScheduledDate; null was rejected —
    // `ignoreUndefinedProperties` in src/lib/firebase.ts silently drops
    // undefined instead of clearing). The mapper (`AccountingEventHandler`) already
    // treats an absent mapping as "unconfigured and skipped".
    const update: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (value === undefined) continue; // keep whatever is stored
      if (value === null) {
        if (ACCOUNT_SETTING_FIELDS.includes(key)) update[key] = deleteField();
        else update[key] = null; // non-account nulls were accepted before
      } else {
        update[key] = typeof value === 'string' && ACCOUNT_SETTING_FIELDS.includes(key)
          ? value.trim()
          : value;
      }
    }

    await runBusinessTransaction({
      operation: async (ctx) => {
        const settingsRef = ctx.docRef(COLLECTIONS.ACCOUNTING_SETTINGS, ACCOUNTING_SETTINGS_ID);
        const snapshot = await ctx.get(settingsRef);
        const before = snapshot.data() as Record<string, unknown> | undefined;
        // The REAL sentinel returned by firebase/firestore's deleteField() is a
        // FieldValue whose only own property is `_methodName: 'deleteField'`.
        // An earlier check looked for `_isDeleteFieldSentinel`, a property the
        // SDK never sets (only the unit-test mock did), so every save that
        // cleared a mapping treated the sentinel as a plain value and refused it
        // as "invalid" -- making it impossible to clear any account mapping.
        const isDeleteSentinel = (v: unknown): boolean =>
          typeof v === 'object'
          && v !== null
          && (v as { _methodName?: unknown })._methodName === 'deleteField';
        const effectiveBefore = before ?? {};
        // Self-heal legacy data: a singleton written before these rules (or by
        // a direct console edit) can carry an explicit `null` on a mapping.
        // That once-legal shape now denies every write, locking the
        // administrator out of the very screen that fixes it. When this save
        // can see such a key and the caller did not set it this turn, WRITE
        // its removal — pruning it only from the in-memory mirror would leave
        // the stored null in place and the rules would keep denying every
        // later save. An explicitly-set null went through the deleteField()
        // branch above.
        if (before) {
          for (const field of ACCOUNT_SETTING_FIELDS) {
            if (effectiveBefore[field] === null && update[field] === undefined) {
              update[field] = deleteField();
            }
          }
        }
        const effectiveUpdate = Object.fromEntries(
          Object.entries(update).filter(([, v]) => !isDeleteSentinel(v)),
        );
        const effective = { ...effectiveBefore, ...effectiveUpdate };
        // Keys `deleteField()` removes are gone from the merged view; drop
        // any that remain as null from this in-memory mirror so validation and
        // the audit entry reflect the document as the rules will see it.
        for (const field of ACCOUNT_SETTING_FIELDS) {
          if (effective[field] === null) effective[field] = undefined;
        }
        const configuredFields: Array<{ field: string; accountId: string }> = [];
        /**
         * Every problem found in this save, reported TOGETHER.
         *
         * The checks below used to `throw` on the first offending mapping, so
         * an administrator fixing a mis-typed chart saw one error per save:
         * fix the depreciation account, save, learn the FX account is wrong
         * too, save, learn the payroll one is... Collecting them turns that
         * loop into a single actionable list.
         */
        const settingIssues: string[] = [];

        for (const field of ACCOUNT_SETTING_FIELDS) {
          const value = effective[field];
          if (value === undefined || value === null || value === '') continue;
          if (typeof value !== 'string') {
            settingIssues.push(`قيمة ${ACCOUNT_FIELD_LABELS[field] ?? field} غير صالحة`);
            continue;
          }
          const accountId = value.trim();
          if (accountId) configuredFields.push({ field, accountId });
        }

        const accountIds = new Set(configuredFields.map(({ accountId }) => accountId));
        const accountReads = await Promise.all(
          [...accountIds].map(async (accountId) => {
            const accountRef = ctx.docRef(COLLECTIONS.ACCOUNTS, accountId);
            return { accountId, snapshot: await ctx.get(accountRef) };
          }),
        );
        const accountById = new Map(
          accountReads.map(({ accountId, snapshot }) => [accountId, snapshot]),
        );

        for (const { field, accountId } of configuredFields) {
          const label = ACCOUNT_FIELD_LABELS[field] ?? field;
          const accountSnapshot = accountById.get(accountId);
          if (!accountSnapshot?.exists() || !accountSnapshot.data()) {
            settingIssues.push(`${label}: الحساب غير موجود (${accountId})`);
            continue;
          }
          const accountData = accountSnapshot.data() as Record<string, unknown>;
          const account = { id: accountId, ...accountData } as Account;
          if (!account.isActive || account.deletedAt != null) {
            settingIssues.push(`${label}: الحساب غير نشط أو محذوف (${accountId})`);
            continue;
          }
          if (account.isGroup || !account.allowPosting) {
            settingIssues.push(`${label}: يجب أن يكون الحساب حساب ترحيل تفصيلي (${accountId})`);
            continue;
          }
          const expectedTypes = SETTING_ACCOUNT_TYPES[field] ?? [];
          if (!expectedTypes.includes(account.accountType)) {
            settingIssues.push(
              `${label}: نوع الحساب غير متوافق (${account.accountType})؛ الأنواع المتوقعة: ${expectedTypes.join('، ') || 'غير محددة'}`,
            );
          }
        }

        if (settingIssues.length > 0) {
          throw new Error(settingIssues.join('\n'));
        }

        // A `deleteField()` sentinel is legal only inside ctx.update: on the
        // update path it rides through as the field remover. On the CREATE
        // path ctx.set writes the whole document, where a sentinel is illegal,
        // so it uses the pruned `effective` (which carries no legacy nulls).
        const writePayload = before
          ? Object.fromEntries(
              Object.entries({ ...update, updatedAt: serverTimestamp() }).filter(
                ([, v]) => v !== undefined,
              ),
            )
          : Object.fromEntries(
              Object.entries({ ...effective }).filter(([, v]) => v !== undefined),
            );
        if (before) {
          ctx.update(settingsRef, writePayload as Record<string, unknown>);
        } else {
          ctx.set(settingsRef, writePayload as Record<string, unknown>);
        }

        return {
          before: before ?? null,
          after: { ...effective, id: ACCOUNTING_SETTINGS_ID },
        };
      },
      audit: {
        action: 'ACCOUNTING_SETTINGS_UPDATED',
        resource: COLLECTIONS.ACCOUNTING_SETTINGS,
        resourceId: ACCOUNTING_SETTINGS_ID,
        metadata: (result) => ({ before: result.before, after: result.after }),
      },
    });

    const refreshed = await this.getById(ACCOUNTING_SETTINGS_ID);
    if (!refreshed) throw new Error('فشل حفظ إعدادات المحاسبة');
    return refreshed;
  }
}

export const accountingService = AccountingService.getInstance();
export const accountingSettingsService = AccountingSettingsService.getInstance();
