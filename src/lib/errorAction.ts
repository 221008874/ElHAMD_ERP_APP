import { ActionRequiredError, type ErrorAction } from '../types/errors';

/**
 * "Next step" guidance for refusals.
 *
 * ## The problem
 *
 * The service layer refuses an action with a sentence that names the missing
 * prerequisite ("BOM "Widget" is draft, not active", "no open fiscal period for
 * this date", "auto-posting is disabled"). The user is told WHAT is missing but
 * not WHERE it lives, so they have to know the app's information architecture
 * to act on it — and the same refusal is a dead end on a screen they reached by
 * deep link.
 *
 * ## The approach
 *
 * Every refusal surface in the app funnels its text through `toUserMessage`
 * (see `errorMessages.ts`) and every toast through `ToastProvider`. So the
 * destination is resolved ONCE, centrally, and rendered as a link beside the
 * message:
 *
 *   - `ActionRequiredError` carries the destination STRUCTURALLY, for code that
 *     knows exactly which document is missing;
 *   - `actionForMessage` recognises the existing message families, for the
 *     hundreds of throw sites that only have a string.
 *
 * The rules are ordered: the most specific family wins, so "production order has
 * no warehouse" points at the order (where the warehouse is set), not at the
 * warehouse master.
 *
 * ## What this deliberately is not
 *
 * It never guesses a page from a single word. A message that does not clearly
 * name a prerequisite resolves to `null` and the toast renders exactly as
 * before. A wrong link is worse than no link.
 */

/** Every destination the guidance can point at, with its Arabic label. */
export const NEXT_STEP = {
  accountingSettings: { label: 'فتح إعدادات المحاسبة', to: '/accounting/settings' },
  fiscalPeriods: { label: 'فتح الفترات المحاسبية', to: '/accounting/fiscal-periods' },
  chartOfAccounts: { label: 'فتح دليل الحسابات', to: '/accounting/chart-of-accounts' },
  journalEntries: { label: 'فتح القيود المحاسبية', to: '/accounting/journal-entries' },
  stockLevels: { label: 'فتح مستويات المخزون', to: '/inventory/stock-levels' },
  stocktakes: { label: 'فتح الجرد', to: '/inventory/stocktakes' },
  lots: { label: 'فتح التشغيلات', to: '/inventory/lots' },
  transfers: { label: 'فتح التحويلات المخزنية', to: '/inventory/transfers' },
  boms: { label: 'فتح قوائم المواد', to: '/production/boms' },
  productionOrders: { label: 'فتح أوامر الإنتاج', to: '/production/orders' },
  routings: { label: 'فتح خرائط التشغيل', to: '/production/routings' },
  workCenters: { label: 'فتح مراكز العمل', to: '/production/work-centers' },
  mrp: { label: 'فتح تخطيط المواد', to: '/production/mrp' },
  products: { label: 'فتح المنتجات', to: '/master-data/products' },
  categories: { label: 'فتح الفئات', to: '/master-data/categories' },
  warehouses: { label: 'فتح المستودعات', to: '/master-data/warehouses' },
  suppliers: { label: 'فتح الموردين', to: '/master-data/suppliers' },
  customers: { label: 'فتح العملاء', to: '/master-data/customers' },
  purchaseOrders: { label: 'فتح أوامر الشراء', to: '/procurement/purchase-orders' },
  goodsReceipts: { label: 'فتح إيصالات الاستلام', to: '/procurement/goods-receipts' },
  requisitions: { label: 'فتح طلبات الشراء', to: '/procurement/requisitions' },
  salesOrders: { label: 'فتح أوامر البيع', to: '/sales/orders' },
  deliveries: { label: 'فتح التسليمات', to: '/sales/deliveries' },
  users: { label: 'فتح المستخدمين', to: '/users' },
  roles: { label: 'فتح الأدوار', to: '/roles' },
} as const satisfies Record<string, ErrorAction>;

/**
 * Ordered rules over a refusal message. English is the service layer's own
 * wording; Arabic entries cover descriptions that were localised before the
 * toast saw them (`toUserMessage` output).
 */
const MESSAGE_RULES: ReadonlyArray<{ test: RegExp; action: ErrorAction }> = [
  // ── Accounting configuration (must come before the account/period rules) ──
  { test: /auto-?posting is disabled|auto-?post(ing)? (is )?disabled|الترحيل التلقائي معطّل/i, action: NEXT_STEP.accountingSettings },
  {
    test: /failed to (post|create) (the )?accounting journal entry|accounting (is|was) not configured|account .*(must be configured|not configured)|no usable unit cost|exchange gain\/loss account is not configured|إعدادات المحاسبة|القيد المحاسبي/i,
    action: NEXT_STEP.accountingSettings,
  },

  // ── Fiscal period ────────────────────────────────────────────────────────
  {
    test: /no open (fiscal )?period|fiscal period .*(closed|locked|no longer|not open)|period .*was just closed|لا توجد فترة محاسبية|فترة محاسبية/i,
    action: NEXT_STEP.fiscalPeriods,
  },

  // ── Chart of accounts / journals ─────────────────────────────────────────
  { test: /chart of accounts|account not found|دليل الحسابات/i, action: NEXT_STEP.chartOfAccounts },
  { test: /journal entry not found|posting account|القيود المحاسبية|القيد المحاسبي/i, action: NEXT_STEP.journalEntries },

  // ── Production: the most specific phrase wins ───────────────────────────
  {
    test: /production order .*(no warehouse|warehouse)|set the warehouse on the order|أمر الإنتاج.*مستودع/i,
    action: NEXT_STEP.productionOrders,
  },
  // A BOM line can name a missing PRODUCT: the fix is the product master, not
  // the BOM, even though the message says "BOM".
  { test: /product master|invalid product reference|product not found/i, action: NEXT_STEP.products },
  { test: /\bbom\b|قوائم المواد|قائمة المواد|قائمة تجميع المواد/i, action: NEXT_STEP.boms },
  { test: /\brouting\b|خرائط التشغيل|خريطة التشغيل/i, action: NEXT_STEP.routings },
  { test: /work center|مركز العمل|مراكز العمل/i, action: NEXT_STEP.workCenters },
  { test: /planned order|mrp\b|تخطيط المواد/i, action: NEXT_STEP.mrp },
  { test: /production order|production stage|أوامر الإنتاج|أمر الإنتاج|مرحلة الإنتاج/i, action: NEXT_STEP.productionOrders },

  // ── Inventory ────────────────────────────────────────────────────────────
  {
    test: /insufficient (available |unreserved )?stock|stock quantity cannot be negative|reserved stock|no stock level|stock level not found|bin .*(capacity|stock)|الكمية المتاحة غير كافية|رصيد المخزون/i,
    action: NEXT_STEP.stockLevels,
  },
  { test: /stocktake|الجرد/i, action: NEXT_STEP.stocktakes },
  { test: /\blot\b|stock lot|التشغيلة/i, action: NEXT_STEP.lots },
  { test: /transfer|التحويل/i, action: NEXT_STEP.transfers },

  // ── Procurement / sales ─────────────────────────────────────────────────
  { test: /goods receipt|إيصال الاستلام/i, action: NEXT_STEP.goodsReceipts },
  { test: /purchase order|أوامر الشراء|أمر الشراء/i, action: NEXT_STEP.purchaseOrders },
  { test: /requisition|طلب الشراء/i, action: NEXT_STEP.requisitions },
  { test: /sales order|أوامر البيع|أمر البيع/i, action: NEXT_STEP.salesOrders },
  { test: /delivery|deliveries|التسليم/i, action: NEXT_STEP.deliveries },

  // ── Master data ─────────────────────────────────────────────────────────
  { test: /warehouse|المستودع/i, action: NEXT_STEP.warehouses },
  { test: /category|الفئة/i, action: NEXT_STEP.categories },
  { test: /supplier|المورد/i, action: NEXT_STEP.suppliers },
  { test: /customer|العميل/i, action: NEXT_STEP.customers },
  { test: /product|المنتج/i, action: NEXT_STEP.products },
  { test: /role|الأدوار/i, action: NEXT_STEP.roles },
  { test: /user|المستخدم/i, action: NEXT_STEP.users },
];

/** The destination for an already-rendered message, or `null` when unclear. */
export function actionForMessage(message: string | null | undefined): ErrorAction | null {
  if (!message) return null;
  for (const rule of MESSAGE_RULES) {
    if (rule.test.test(message)) return rule.action;
  }
  return null;
}

/** Walks an error's `cause` chain (depth-capped, like the message chain). */
function errorChain(error: unknown, depth = 0): unknown[] {
  if (depth > 4 || error === undefined || error === null) return [];
  const out: unknown[] = [error];
  if (typeof error === 'object' && 'cause' in error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause !== undefined && cause !== null) out.push(...errorChain(cause, depth + 1));
  }
  return out;
}

/**
 * Best destination for a caught error: a structural `ActionRequiredError`
 * anywhere in the cause chain wins, then the message rules.
 */
export function actionForError(error: unknown): ErrorAction | null {
  const chain = errorChain(error);
  for (const item of chain) {
    if (item instanceof ActionRequiredError) return item.action;
  }
  for (const item of chain) {
    const message = item instanceof Error
      ? item.message
      : typeof item === 'string'
        ? item
        : null;
    const action = actionForMessage(message);
    if (action) return action;
  }
  return null;
}
