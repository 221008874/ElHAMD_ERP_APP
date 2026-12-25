import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch, type TransactionContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingService, accountingSettingsService } from './AccountingService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { resolvePostingAccounts } from './postingAccounts';
import { assertValidJournalLines, assertHeaderTotalsMatchLines } from './journalValidation';
import { assertOnOrAfter } from './dateCompatibility';
// Re-exported so ssertValidJournalLines keeps one obvious entry point even
// though the validator itself lives in its own module.
export { assertValidJournalLines, assertHeaderTotalsMatchLines };
import { COLLECTIONS } from '../constants/collections';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import type {
  JournalEntry,
  JournalEntryCreate,
  JournalEntryUpdate,
  JournalEntryStatus,
  JournalLine,
  JournalEntryPostResult,
  OpeningEntryCreate,
} from '../types/firebase/journal_entries';
import type { Account } from '../types/firebase/accounts';
import { canCarryOpeningBalance } from '../lib/accountCategory';

/**
 * Rounding tolerance for money comparisons, matching the journal validator's
 * own tolerance so the opening-balance checks agree with it exactly.
 */
const OPENING_BALANCE_TOLERANCE = 0.005;

/**
 * Every `JournalEntryStatus`, listed explicitly so a new status fails loudly.
 * Module-private: nothing outside this file consumes it, so exporting it would
 * be dead public surface.
 */
const ALL_JOURNAL_ENTRY_STATUSES: readonly JournalEntryStatus[] = [
  'draft', 'posted', 'reversed',
];

/**
 * Normalise a requested status filter into the array for a `status in [...]`
 * query. No status means "all statuses". Module-private for the same reason.
 */
function journalStatusFilter(
  status?: JournalEntryStatus | JournalEntryStatus[],
): JournalEntryStatus[] {
  if (!status) return [...ALL_JOURNAL_ENTRY_STATUSES];
  return Array.isArray(status) ? [...status] : [status];
}

/**
 * One requested reversal.
 *
 * `reversalLines` is an ADDITIVE escape hatch for a reversal that is not the
 * mirror image of its original. The default (absent) path is unchanged: every
 * line is swapped debit<->credit at full value, and `totalDebit`/`totalCredit`
 * come from the original's totals.
 *
 * It exists for exactly one caller today: a supplier invoice settling a goods
 * receipt whose accrual was PARTLY released by posted purchase returns. Those
 * returns post their own `Dr AP / Cr Inventory`, so the invoice must reverse
 * only the accrual slice still outstanding, or AP control ends up short by the
 * returned amount. Supplying the lines keeps the reversal balanced by
 * construction and leaves every other reversal path untouched.
 */
export interface ReversalRequest {
  id: string;
  reversalDate: Date;
  reversalNumber: string;
  reason?: string;
  /** When present, used verbatim instead of the derived swapped lines. */
  reversalLines?: JournalLine[];
  /**
   * CUMULATIVE slice release (purchase-receipt accruals only).
   *
   * The default path is the historical one: one reversal, the full mirror, and
   * the original is closed out (`reversedByEntryId` + `status: 'reversed'`).
   *
   * `partial: true` instead releases ONE slice of a still-open accrual. The
   * original stays `posted`, `reversedAmount` accumulates, and the entry is
   * closed only once the cumulative reaches its total. That is what lets
   * several supplier invoices each settle their own share of ONE goods receipt
   * without double-crediting AP.
   */
  partial?: boolean;
  /**
   * New per-product release state to persist on the ORIGINAL entry, for a
   * purchase-receipt accrual. Written in the same transaction as the reversal,
   * so quantity and value can never disagree.
   */
  productRelease?: Record<string, {
    receivedQty: number;
    releasedQty: number;
    returnedQty?: number;
    accrualValue: number;
  }>;
}

/**
 * Value already offset against an entry.
 *
 * `reversedAmount` is the slice-reversal counter. When it is ABSENT the entry
 * predates slice reversal (or was never reversed): a set `reversedByEntryId`
 * then means FULLY reversed, and anything else means fully unreleased. Reading
 * a missing counter as 0 for an already-reversed entry would hand out a second
 * release of value that was already released.
 */
export function journalReversedAmount(entry: {
  totalDebit?: number;
  totalCredit?: number;
  lines?: JournalLine[];
  reversedAmount?: number;
  reversedByEntryId?: string;
}): number {
  if (typeof entry.reversedAmount === 'number') return entry.reversedAmount;
  if (!entry.reversedByEntryId) return 0;
  return journalEntryTotal(entry);
}

/** Value still releasable from an entry. Never negative. */
export function journalRemainingAmount(entry: {
  totalDebit?: number;
  totalCredit?: number;
  lines?: JournalLine[];
  reversedAmount?: number;
  reversedByEntryId?: string;
}): number {
  return Math.max(0, Math.round((journalEntryTotal(entry) - journalReversedAmount(entry)) * 100) / 100);
}

/**
 * An entry's monetary total, tolerating legacy rows with no denormalised
 * header.
 *
 * `Math.max(undefined, undefined)` is NaN, and every comparison against NaN is
 * false — so a naive `Math.max(header)` reads as "zero", silently skips a
 * required release, and leaves an accrual posted forever. Deriving from the
 * lines when the header is unusable removes that failure mode entirely.
 */
export function journalEntryTotal(entry: {
  totalDebit?: number;
  totalCredit?: number;
  lines?: JournalLine[];
}): number {
  const header = Math.max(entry.totalDebit ?? 0, entry.totalCredit ?? 0);
  if (header > 0) return header;
  const lines = entry.lines ?? [];
  return Math.max(
    lines.reduce((s, l) => s + (l.debit ?? 0), 0),
    lines.reduce((s, l) => s + (l.credit ?? 0), 0),
  );
}

/**
 * Build reversal lines that offset `targetValue` of an original entry by scaling
 * every one of its lines by the same ratio.
 *
 * A UNIFORM scale is the only shape that preserves double-entry balance without
 * restructuring the entry: the goods-receipt accrual is N per-item Inventory
 * debits plus ONE aggregated AP credit, so a per-product ratio would have to
 * split that AP line. Scaling the whole entry keeps `sum(debit) === sum(credit)`
 * and preserves the original's line shape.
 *
 * 2dp rounding dust is swept onto the LAST line so the reversal's debit total is
 * exactly `targetValue`.
 */
export function buildProportionalReversalLines(
  originalLines: JournalLine[],
  originalTotal: number,
  targetValue: number,
): JournalLine[] {
  if (!(originalTotal > 0)) {
    throw new Error('Cannot build a proportional reversal for a zero-value journal entry');
  }
  if (!(targetValue > 0)) {
    throw new Error('Proportional reversal value must be positive');
  }
  if (targetValue > originalTotal + 0.005) {
    throw new Error(
      `Proportional reversal value ${targetValue} exceeds the original entry total ${originalTotal}`,
    );
  }
  const ratio = targetValue / originalTotal;
  const scaled = originalLines.map((l, idx) => ({
    ...l,
    id: `rev-line-${idx + 1}`,
    debit: Math.round(l.credit * ratio * 100) / 100,
    credit: Math.round(l.debit * ratio * 100) / 100,
  }));
  const dust = Math.round((targetValue - scaled.reduce((s, l) => s + l.debit, 0)) * 100) / 100;
  if (dust !== 0 && scaled.length > 0) {
    const last = scaled[scaled.length - 1]!;
    last.debit = Math.round((last.debit + dust) * 100) / 100;
  }
  return scaled;
}

/**
 * Per-product release state for a goods receipt's accrual, recovered from the
 * JOURNAL plus the receipt's items — never from an invoice's price.
 *
 * `postGoodsReceipt` builds the accrual's inventory lines one-per-receipt-item
 * in item order, so line j is the accrued value of `grItems[j]`: the actual
 * booked cost including landed allocation and rounding dust.
 *
 * `releasedQty` is derived, never assumed zero: a closed-out entry with no
 * `reversedAmount` reads as fully released, and a cumulative one releases in
 * proportion to value rounded UP, so a partially released legacy entry is never
 * re-granted quantity it already released. `returnedQty` is absent before
 * returns participated and then reads as 0.
 *
 * Lives here, beside the reversal primitives, so BOTH the invoice allocator and
 * the purchase-return path can reach it without importing each other.
 */
/**
 * Whether a stored `productRelease` ledger is internally coherent AND agrees with
 * the goods receipt it describes.
 *
 * `productRelease` is the accrual QUANTITY ledger, and it decides how much stock
 * a purchase return may still take back: `ProcurementService` computes its
 * headroom as `receivedQty - releasedQty`. The Firestore rules cannot validate
 * it -- the rules language has no way to iterate a map's VALUES, so an
 * arbitrary-`productId` map can only be gated, not shape-checked -- and the
 * posted->posted accrual branch was reachable with `accounting:write` alone.
 * A row that is not a map, whose entries are not finite non-negative numbers, or
 * that releases more than it received is therefore not evidence of anything.
 *
 * Coherence alone is NOT enough: a forged `receivedQty` of 1e9 with `releasedQty`
 * 0 is arithmetically self-consistent yet hands `ProcurementService` a return
 * headroom of a billion units. So each ledger product that the receipt actually
 * describes is cross-checked against the receipt's own quantity (within a
 * rounding epsilon). This is sound because every ledger this codebase writes sets
 * `receivedQty` straight from the receipt items. When the receipt is unavailable
 * (`grItems` empty) the cross-check is skipped and the shape guard stands alone.
 *
 * The fallback recomputes from the accrual's own LINES plus the receipt items and
 * the rules-validated monotonic `reversedAmount` -- i.e. it repairs a bad ledger
 * on next read rather than propagating it. Returns stay bounded by the value cap
 * (`accrualReversalValueForGr`), so a repair cannot over-release value.
 */
function storedProductReleaseIsUsable(
  state: unknown,
  grItems: Array<{ productId: string; quantity?: number }>,
): state is Record<string, { receivedQty: number; releasedQty: number; returnedQty?: number; accrualValue: number }> {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) return false;
  // What the receipt actually brought in, per product.
  const receivedByProduct = new Map<string, number>();
  for (const item of grItems) {
    receivedByProduct.set(item.productId, (receivedByProduct.get(item.productId) ?? 0) + (item.quantity ?? 0));
  }
  for (const [productId, entry] of Object.entries(state as Record<string, unknown>)) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const e = entry as Record<string, unknown>;
    const nums = [e.receivedQty, e.releasedQty, e.accrualValue];
    if (e.returnedQty !== undefined) nums.push(e.returnedQty);
    for (const n of nums) {
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
    }
    // Cannot have released more units than the receipt ever brought in.
    if ((e.releasedQty as number) > (e.receivedQty as number)) return false;
    // And cannot claim to have received more than the receipt says it did.
    const actual = receivedByProduct.get(productId);
    if (actual !== undefined && Math.abs((e.receivedQty as number) - actual) > 0.001) return false;
  }
  return true;
}

export function accrualProductRelease(
  accrual: {
    lines?: JournalLine[];
    totalDebit?: number;
    totalCredit?: number;
    productRelease?: Record<string, { receivedQty: number; releasedQty: number; returnedQty?: number; accrualValue: number }>;
    reversedAmount?: number;
    reversedByEntryId?: string;
  },
  grItems: Array<{ productId: string; quantity?: number }>,
): Record<string, { receivedQty: number; releasedQty: number; returnedQty?: number; accrualValue: number }> {
  // A stored ledger is authoritative -- but only once it proves coherent.
  // `returnedQty` may be absent on entries written before returns participated;
  // readers treat that as 0.
  if (storedProductReleaseIsUsable(accrual.productRelease, grItems)) return accrual.productRelease;

  const receivedByProduct = new Map<string, number>();
  for (const item of grItems) {
    receivedByProduct.set(item.productId, (receivedByProduct.get(item.productId) ?? 0) + (item.quantity ?? 0));
  }
  // The trailing AP credit line carries no product; the leading debits are the
  // per-item accruals, in `grItems` order.
  const valueByProduct = new Map<string, number>();
  let idx = 0;
  for (const item of grItems) {
    const line = accrual.lines?.[idx];
    if (!line) break;
    valueByProduct.set(item.productId, (valueByProduct.get(item.productId) ?? 0) + (line.debit ?? 0));
    idx += 1;
  }

  const totalValue = journalEntryTotal(accrual);
  const releasedValue = journalReversedAmount(accrual);
  const fraction = totalValue > 0 ? Math.min(1, releasedValue / totalValue) : 0;

  const state: Record<string, { receivedQty: number; releasedQty: number; returnedQty: number; accrualValue: number }> = {};
  for (const [productId, receivedQty] of receivedByProduct) {
    state[productId] = {
      receivedQty,
      releasedQty: Math.round(receivedQty * fraction * 1000) / 1000,
      returnedQty: 0,
      accrualValue: Math.round((valueByProduct.get(productId) ?? 0) * 100) / 100,
    };
  }
  return state;
}

export class JournalService extends BaseEntityService<JournalEntry> {
  private static instance: JournalService;

  private constructor() {
    super(COLLECTIONS.JOURNAL_ENTRIES);
  }

  static getInstance(): JournalService {
    if (!JournalService.instance) {
      JournalService.instance = new JournalService();
    }
    return JournalService.instance;
  }

  private static readonly MAX_POSTED_ENTRY_PAGE_SIZE = 1000;
  private static readonly MAX_POSTED_ENTRY_PAGES = 100;

  /**
   * Marks a journal entry as an opening-balance entry. Together with a fixed
   * `sourceDocumentId` this makes every opening entry retrievable with a single
   * indexed query (`sourceDocumentId == 'opening'`, ordered by entryDate) — the
   * same query shape the period-closing entry already relies on.
   */
  static readonly OPENING_SOURCE_DOCUMENT_TYPE = 'opening';
  static readonly OPENING_SOURCE_DOCUMENT_ID = 'opening';

  private async collectPostedEntries(
    fetchPage: (params: { cursor?: unknown; pageSize: number }) => Promise<{
      data: JournalEntry[];
      hasMore: boolean;
      nextCursor?: unknown;
      lastCursor?: unknown;
    }>,
    params: { pageSize?: number; maxPages?: number } = {},
  ): Promise<JournalEntry[]> {
    const requestedPageSize = params.pageSize ?? JournalService.MAX_POSTED_ENTRY_PAGE_SIZE;
    const pageSize = Number.isFinite(requestedPageSize)
      ? Math.min(Math.max(Math.floor(requestedPageSize), 1), JournalService.MAX_POSTED_ENTRY_PAGE_SIZE)
      : JournalService.MAX_POSTED_ENTRY_PAGE_SIZE;
    const requestedMaxPages = params.maxPages ?? JournalService.MAX_POSTED_ENTRY_PAGES;
    const maxPages = Number.isFinite(requestedMaxPages)
      ? Math.max(Math.floor(requestedMaxPages), 1)
      : JournalService.MAX_POSTED_ENTRY_PAGES;
    const entries: JournalEntry[] = [];
    let cursor: unknown;

    for (let page = 0; page < maxPages; page += 1) {
      const result = await fetchPage({ cursor, pageSize });
      entries.push(...result.data);
      if (!result.hasMore) return entries;

      const nextCursor = result.nextCursor ?? result.lastCursor;
      if (nextCursor == null || result.data.length === 0) {
        throw new Error('Posted journal entry pagination cannot continue without a cursor');
      }
      cursor = nextCursor;
    }

    throw new Error(`Posted journal entries exceeded the safe read limit of ${maxPages * pageSize} entries`);
  }

  /** Get all posted journal entries, ordered by entryDate desc. Supports cursor-based pagination. */
  async getPostedEntries(params: { cursor?: unknown; pageSize?: number } = {}): Promise<{
    data: JournalEntry[];
    hasMore: boolean;
    nextCursor?: unknown;
    lastCursor?: unknown;
  }> {
    const result = await this.queryPaginated({
      constraints: [where('status', '==', 'posted')],
      orderByField: 'entryDate',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
    return { ...result, nextCursor: result.lastCursor };
  }

  async getAllPostedEntries(params: { pageSize?: number; maxPages?: number } = {}): Promise<JournalEntry[]> {
    return this.collectPostedEntries(
      (page) => this.getPostedEntries({ cursor: page.cursor, pageSize: page.pageSize }),
      params,
    );
  }

  /** Get all posted journal entries (backward compatible - returns array directly). */
  async getPostedEntriesSimple(): Promise<JournalEntry[]> {
    return this.getAllPostedEntries();
  }

  /** Get draft journal entries. */
  async getDraftEntries(): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('status', '==', 'draft')],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  /**
   * Get entries by lifecycle status, or across all statuses when none is given.
   *
   * Exists because the Journal Entries screen offers a `reversed` filter and an
   * "all" filter, but the list hook only special-cased `draft` and sent every
   * other value to `getPostedEntries` — so `reversed` and "all" both returned
   * posted entries and a reversed entry was unreachable from the UI. Same
   * `status` constraint shape as `getDraftEntries`, widened to an `in` list.
   *
   * The status set is listed explicitly (rather than "no constraint") so a new
   * status added to `JournalEntryStatus` fails these filters loudly instead of
   * silently appearing under "all".
   */
  async getEntriesByStatus(
    status?: JournalEntryStatus | JournalEntryStatus[],
  ): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('status', 'in', journalStatusFilter(status))],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  /** Get entries by source document (e.g., all entries for a given GR). */
  async getEntriesBySource(sourceDocumentId: string): Promise<JournalEntry[]> {
    return this.query({
      constraints: [where('sourceDocumentId', '==', sourceDocumentId)],
      orderByField: 'entryDate',
      orderDirection: 'desc',
    });
  }

  async hasJournalLineReference(accountId: string): Promise<boolean> {
    const matches = await this.query({
      constraints: [where('lines.accountId', 'array-contains', accountId)],
      limitCount: 1,
    });
    return matches.length > 0;
  }

  /** Get all posted entries within a date range (inclusive). Supports cursor-based pagination. */
  async getPostedEntriesByDateRange(from: Date, to: Date, params: { cursor?: unknown; pageSize?: number } = {}): Promise<{
    data: JournalEntry[];
    hasMore: boolean;
    nextCursor?: unknown;
    lastCursor?: unknown;
  }> {
    const result = await this.queryPaginated({
      constraints: [
        where('status', '==', 'posted'),
        where('entryDate', '>=', Timestamp.fromDate(from)),
        where('entryDate', '<=', Timestamp.fromDate(to)),
      ],
      orderByField: 'entryDate',
      orderDirection: 'asc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
    return { ...result, nextCursor: result.lastCursor };
  }

  async getAllPostedEntriesByDateRange(
    from: Date,
    to: Date,
    params: { pageSize?: number; maxPages?: number } = {},
  ): Promise<JournalEntry[]> {
    return this.collectPostedEntries(
      (page) => this.getPostedEntriesByDateRange(from, to, { cursor: page.cursor, pageSize: page.pageSize }),
      params,
    );
  }

  /** Get all posted entries within a date range (backward compatible - returns array directly). */
  async getPostedEntriesByDateRangeSimple(from: Date, to: Date): Promise<JournalEntry[]> {
    return this.getAllPostedEntriesByDateRange(from, to);
  }

  /** Create a draft journal entry. */
  /**
   * Bare-create bypass guard.
   *
   * $(System.Collections.Hashtable.ent) has domain invariants that ONLY `createDraft()` enforces, because
   * it recomputes the balanced totals and period that every posting path depends on. BaseService.create() is a plain ddDoc with no such check, so
   * reaching for it produces a document that silently violates those invariants.
   *
   * Deliberately a runtime THROW rather than protected: create() is public on
   * the base class and is the idiomatic path for entities with no extra rules, so
   * narrowing the base would break ~6 legitimate master-data call sites for no
   * benefit. This throws instead, so an untyped or s any caller fails loudly
   * rather than writing a bad document.
   *
   * NOT a security boundary - any client with SDK access can ddDoc this
   * collection directly. irestore.rules is the actual enforcement; see the
   * delivery_invoice_locks work for the uniqueness this cannot provide.
   */
  override async create(
    _data: Partial<JournalEntry> & Record<string, unknown>,
  ): Promise<JournalEntry> {
    throw new Error(
      'JournalService.create() is disabled: it bypasses createDraft() and the invariants it enforces. ' +
        'Call createDraft() instead.',
    );
  }
  async createDraft(data: JournalEntryCreate): Promise<JournalEntry> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const entryNumber = await documentNumberService.next('JE');

    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));

        const linesWithId: JournalLine[] = data.lines.map((l, idx) => ({
          ...l,
          id: `line-${idx + 1}`,
        }));

        // PHASE 4: full structural validation of EVERY line, plus the balance
        // check, before anything is written.
        const { totalDebit, totalCredit } = assertValidJournalLines(
          linesWithId,
          'createDraft',
        );

        const currency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';

        const docData = {
          entryNumber,
          entryDate: Timestamp.fromDate(data.entryDate),
          status: 'draft' as JournalEntryStatus,
          sourceModule: data.sourceModule,
          sourceDocumentId: data.sourceDocumentId,
          sourceDocumentType: data.sourceDocumentType,
          description: data.description,
          currency,
          lines: linesWithId,
          totalDebit,
          totalCredit,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        };

        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as JournalEntry;
      },
      audit: {
        action: 'JOURNAL_ENTRY_CREATED',
        resource: COLLECTIONS.JOURNAL_ENTRIES,
        resourceId: (r) => r.id,
        metadata: { entryNumber, sourceModule: data.sourceModule, sourceDocumentId: data.sourceDocumentId },
      },
    });
  }

  /**
   * Open the books: create a DRAFT opening-balance entry.
   *
   * An opening entry states what the company already owns and owes on its very
   * first day, so it is stored as an ordinary journal entry tagged
   * `sourceDocumentType: 'opening'`. That is deliberate: the reports derive from
   * posted journal lines, so a POSTED opening entry flows straight into the
   * Balance Sheet and Trial Balance with no report-layer special case, and it
   * can be corrected with the same reverse flow as any other entry.
   *
   * Deliberately NOT a separate collection and NOT a write to
   * `account_balances`: that collection is a denormalised cache whose
   * `openingDebit/openingCredit` columns are write-once in firestore.rules, so
   * writing them would neither reach the reports nor be correctable.
   *
   * `amount` per row is signed (positive = debit, negative = credit) and expands
   * to exactly one journal line. Only Balance Sheet accounts may appear — an
   * opening balance on revenue or expense is always a mistake, since those
   * balances start at zero and are earned during the year.
   */
  async createOpeningDraft(data: OpeningEntryCreate): Promise<JournalEntry> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    // Discard rows the user left at zero, and reject anything non-finite up
    // front so the message names the grid row rather than the journal line.
    const rows = data.lines.map((line, index) => {
      if (typeof line.amount !== 'number' || !Number.isFinite(line.amount)) {
        throw new Error(`قيمة الرصيد في السطر ${index + 1} غير صحيحة`);
      }
      return { accountId: line.accountId, amount: line.amount };
    }).filter((line) => Math.abs(line.amount) > OPENING_BALANCE_TOLERANCE);

    if (rows.length === 0) {
      throw new Error('يجب إدخال رصيد واحد على الأقل');
    }

    // Resolve + validate every account up front: an opening entry is the only
    // ledger entry whose accounts cannot be picked freely, so it must fail with
    // a precise reason rather than at posting time.
    const accountsById = new Map<string, Account>();
    for (const line of rows) {
      if (accountsById.has(line.accountId)) continue;
      const account = await accountingService.getById(line.accountId);
      if (!account) {
        throw new Error(`الحساب غير موجود: ${line.accountId}`);
      }
      if (account.isGroup || !account.allowPosting) {
        throw new Error(`الحساب ${account.code} - ${account.name} لا يقبل الترحيل`);
      }
      if (!account.isActive) {
        throw new Error(`الحساب ${account.code} - ${account.name} غير نشط`);
      }
      if (!canCarryOpeningBalance(account)) {
        throw new Error(
          `الحساب ${account.code} - ${account.name} لا يقبل رصيداً افتتاحياً `
          + 'لأنه يُعد في قائمة الدخل وليس في قائمة المركز المالي',
        );
      }
      accountsById.set(line.accountId, account);
    }

    // One account may appear only once: the grid states a single signed figure
    // per account, so a second row for the same account is a slip, and silently
    // netting it would hide a sign mistake.
    const seen = new Set<string>();
    for (const line of rows) {
      if (seen.has(line.accountId)) {
        const account = accountsById.get(line.accountId);
        throw new Error(
          `الحساب ${account?.code ?? ''} مكرر في القيد — أدخل رصيداً واحداً لهذا الحساب`,
        );
      }
      seen.add(line.accountId);
    }

    const journalLines: Omit<JournalLine, 'id'>[] = rows.map((line) => {
      const account = accountsById.get(line.accountId);
      if (!account) throw new Error(`الحساب غير موجود: ${line.accountId}`);
      return {
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        debit: line.amount > 0 ? line.amount : 0,
        credit: line.amount < 0 ? -line.amount : 0,
      };
    });

    // Fail with an opening-specific message; createDraft re-runs the
    // authoritative validator, so this is clarity, not the safety net.
    const totalDebit = journalLines.reduce((sum, l) => sum + l.debit, 0);
    const totalCredit = journalLines.reduce((sum, l) => sum + l.credit, 0);
    if (Math.abs(totalDebit - totalCredit) > OPENING_BALANCE_TOLERANCE) {
      throw new Error(
        `القيد الافتتاحي غير متوازن: إجمالي المدين ${totalDebit.toFixed(2)} `
        + `وإجمالي الدائن ${totalCredit.toFixed(2)}`,
      );
    }

    return this.createDraft({
      entryDate: data.entryDate,
      sourceModule: 'manual',
      sourceDocumentId: JournalService.OPENING_SOURCE_DOCUMENT_ID,
      sourceDocumentType: JournalService.OPENING_SOURCE_DOCUMENT_TYPE,
      description: data.description,
      lines: journalLines,
    });
  }

  /** Update a draft journal entry (only draft entries can be updated). */
  async updateDraft(id: string, data: JournalEntryUpdate, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('Journal entry not found');
    if (existing.status !== 'draft') throw new Error('Only draft journal entries can be updated');

    const linesWithId: JournalLine[] = (data.lines ?? existing.lines).map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));

    // PHASE 4: same validator as createDraft, so a draft cannot be edited into a
    // shape that createDraft would have refused.
    const { totalDebit, totalCredit } = assertValidJournalLines(
      linesWithId,
      'updateDraft',
    );

    const payload: Record<string, unknown> = {
      lines: linesWithId,
      totalDebit,
      totalCredit,
      updatedAt: Timestamp.now(),
    };
    if (data.entryDate) payload.entryDate = Timestamp.fromDate(data.entryDate);
    if (data.description) payload.description = data.description;

    await this.updateWithAudit(id, payload, userId, userEmail);
  }

  /** Post (finalize) a draft journal entry. Immutable after posting. */
  async postEntry(id: string): Promise<JournalEntryPostResult> {
    const existing = await this.getById(id);
    if (!existing) throw new Error('Journal entry not found');
    if (existing.status !== 'draft') throw new Error('Only draft entries can be posted');

    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    // PHASE 4: re-validate the persisted document immediately before posting.
    // createDraft/updateDraft compute the totals themselves, but a direct client
    // write can alter a draft in between, and a posted entry whose lines are
    // malformed, unbalanced, or disagree with its header would misstate every
    // report and every derived balance. Refused here rather than repaired.
    assertHeaderTotalsMatchLines(existing, 'postEntry');

    // Validate fiscal period is open
    const entryDate = (existing.entryDate as Timestamp).toDate();
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);

    // Validate all lines reference valid posting accounts
    const accountIds = [...new Set(existing.lines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    for (const [idx, acc] of accounts.entries()) {
      if (!acc) throw new Error(`Account not found: ${accountIds[idx]}`);
      if (acc.isGroup || !acc.allowPosting) {
        throw new Error(`Account ${acc.code} - ${acc.name} is not a posting account`);
      }
      if (!acc.isActive) {
        throw new Error(`Account ${acc.code} - ${acc.name} is not active`);
      }
    }

    // Build affected accounts list for audit
    const affectedAccounts = existing.lines.map((l) => {
      const acc = accounts.find((acct): acct is Account => acct !== null && acct.id === l.accountId);
      return {
        accountId: l.accountId,
        accountCode: acc?.code ?? l.accountCode,
        debit: l.debit,
        credit: l.credit,
      };
    });

    const posted = await runBusinessTransaction({
      operation: async (ctx) => {
        // Re-read inside the transaction: concurrent post calls both see
        // 'draft' outside, but only the first commits 'posted'. The second
        // transaction fails here and is rolled back, preventing a double-post.
        const ref = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as JournalEntry | undefined;
        if (!fresh) throw new Error('Journal entry not found');
        if (fresh.status !== 'draft') throw new Error('Only draft entries can be posted');

        // The header validation and the account resolution above ran on the
        // PRE-transaction read. A concurrent draft edit (allowed by the rules
        // while the entry is a draft) could change the lines between then and
        // this commit: balances would be upserted from the new lines while the
        // accounts were validated for the old ones, and the entry's header could
        // stop matching its own lines. Compare the exact figures and refuse
        // instead of posting a document nobody validated.
        const lineSignature = (lines: readonly { accountId: string; debit: number; credit: number }[]) =>
          lines.map((l) => `${l.accountId}:${l.debit}:${l.credit}`).join('|');
        if (lineSignature(fresh.lines) !== lineSignature(existing.lines)) {
          throw new Error('Journal entry changed while it was being posted; retry the post');
        }
        assertHeaderTotalsMatchLines(fresh, 'postEntry (in transaction)');

        // Period race: re-validate the period doc inside this transaction
        // before any write, so a period closed between the pre-check and now
        // rolls the posting back instead of landing in a closed period.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        // Upsert account balances within the same transaction FIRST — the
        // balance docs are read via ctx.get then written. All transaction
        // reads must precede all transaction writes, so the balance update
        // has to come before the status write below (which is write-only).
        await accountBalanceService.upsertBalances(
          period.id,
          fresh.lines,
          accounts,
          ctx,
        );

        // Mark entry as posted — include periodId so Firestore rules can verify open period
        const postedAt = Timestamp.now();
        ctx.update(ref, {
          status: 'posted',
          periodId: period.id,
          postedBy: ctx.userId,
          postedAt,
          updatedAt: Timestamp.now(),
        });

        // G10: in-transaction before value for the drawer diff.
        return { prevStatus: fresh.status, postedBy: ctx.userId, postedAt };
      },
      audit: {
        action: 'JOURNAL_ENTRY_POSTED',
        resource: COLLECTIONS.JOURNAL_ENTRIES,
        resourceId: id,
        metadata: (r) => ({
          entryNumber: existing.entryNumber,
          totalDebit: existing.totalDebit,
          periodId: period.id,
          affectedAccounts: affectedAccounts.map((a) => ({
            accountId: a.accountId,
            accountCode: a.accountCode,
            debit: a.debit,
            credit: a.credit,
          })),
          before: { status: r.prevStatus },
          after: { status: 'posted', periodId: period.id },
        }),
      },
    });

    return {
      entry: {
        ...existing,
        status: 'posted',
        postedBy: posted.postedBy,
        postedAt: posted.postedAt,
      },
      affectedAccounts,
    };
  }

  /**
   * Reverse a posted entry by creating a new reversing entry, in this
   * method's own transaction.
   *
   * A caller that must reverse inside ITS OWN business transaction uses
   * `reverseEntries` instead, which takes a reversal number the caller
   * pre-fetched. Passing a `ctx` here is rejected: allocating the reversal
   * number needs `documentNumberService.next`, which runs its own
   * `runTransaction`, and nesting that inside an open transaction deadlocks
   * the outer one and aborts it on deadline with nothing committed.
   */
  async reverseEntry(
    id: string,
    reversalDate: Date,
    ctx?: TransactionContext,
    reason?: string,
  ): Promise<JournalEntry> {
    if (ctx) {
      throw new Error(
        'reverseEntry cannot allocate a reversal number inside a caller transaction. '
        + 'Pre-fetch it with documentNumberService.next("JE") outside the transaction and call '
        + 'reverseEntries([{ id, reversalDate, reversalNumber }], ctx) instead.',
      );
    }

    const original = await this.getById(id);
    if (!original) throw new Error('Journal entry not found');
    if (original.status !== 'posted') throw new Error('Only posted entries can be reversed');
    if (original.reversedByEntryId) throw new Error('Entry already reversed');

    // A reversal dated BEFORE the entry it reverses would credit an earlier
    // period than the one that was debited: the original period keeps its
    // expense while the earlier one takes a negative balance it never earned.
    // The fiscal-period check below does not catch this -- it only asks whether
    // SOME open period covers the date.
    //
    // Enforced here, at the MANUAL reversal entry point, and deliberately not
    // in doReverseEntries: automatic reversals (accrual release while posting a
    // supplier invoice, depreciation reversal) are driven by document dates the
    // caller already validated, and a back-dated supplier invoice must not turn
    // into a hard failure of invoice posting.
    //
    // Ordered AFTER the period check: a reversal aimed at a closed period is
    // first reported as exactly that, which is the more actionable message.

    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    // Validate reversal date falls within an open period
    await fiscalPeriodService.requireOpenPeriod(reversalDate);

    assertOnOrAfter(reversalDate, original.entryDate, 'Reversal date', 'original entry date');

    const reversalNumber = await documentNumberService.next('JE');

    const items = [{ id, reversalDate, reversalNumber, reason }];
    const created = await runBusinessTransaction({
      operation: (tx) => this.doReverseEntries(items, tx),
    });
    const result = created[0];
    if (!result) throw new Error('Reversal could not be created');
    return result;
  }

  /**
   * Reverse one or more posted entries AND upsert balances for additional
   * journal groups, all inside the CALLER's transaction.
   *
   * Designed for callers that must atomically reverse linked accruals while
   * posting their own journal entry (`postInvoice`): it reverses each item
   * and stores balances for `extraBalanceGroups` in a single read-then-write
   * phase, so the entire batch — reversals, original marks, balance deltas,
   * and the caller's own entry — commits as one unit.
   *
   * Reversal numbers MUST be pre-fetched by the caller (outside its
   * transaction) via `documentNumberService.next('JE')`; the counter runs
   * in its own transaction, so it cannot be called inside an open business
   * transaction.
   *
   * @param items - `{ id, reversalDate, reversalNumber }` per entry to reverse
   * @param ctx - the caller's active Firestore transaction context (read-capable)
   * @param extraBalanceGroups - additional `{ periodId, lines }` whose
   *   balances are upserted in the same phase (e.g. the caller's own entry)
   * @returns the created reversing journal entries
   */
  async reverseEntries(
    items: ReversalRequest[],
    ctx: TransactionContext,
    extraBalanceGroups: Array<{ periodId: string; lines: JournalLine[] }> = [],
  ): Promise<JournalEntry[]> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    // Validate each reversal date falls within an open period, BEFORE the
    // transaction reads, so a closed-period error aborts cleanly.
    for (const item of items) {
      await fiscalPeriodService.requireOpenPeriod(item.reversalDate);
    }

    return this.doReverseEntries(items, ctx, extraBalanceGroups);
  }

  /**
   * Core reversal engine. All transaction reads (originals + all balance
   * docs) happen before any transaction write, satisfying Firestore's
   * read-before-write requirement; balances for the reversals AND the extra
   * groups are updated in a single upsertBalancesBatch call.
   */
  private async doReverseEntries(
    items: ReversalRequest[],
    ctx: TransactionContext,
    extraBalanceGroups: Array<{ periodId: string; lines: JournalLine[] }> = [],
  ): Promise<JournalEntry[]> {
    // Resolve fiscal periods before the transaction (collection query, not
    // part of the txn snapshot).
    const periods = await Promise.all(
      items.map((item) => fiscalPeriodService.requireOpenPeriod(item.reversalDate)),
    );

    // READ phase: all originals first, before any write. Re-reading inside
    // the transaction prevents concurrent double-reversal (both callers see
    // 'posted' outside; only the first commits 'reversed'). Each item is
    // paired with its period + reversal metadata so later phases need no
    // cross-indexing.
    // Period race: re-validate every reversal's period inside the caller's
    // transaction before any write — covers reverseEntry/reverseEntries and
    // every business flow that reverses accruals while posting.
    await Promise.all(
      items.map((item, i) =>
        fiscalPeriodService.requireOpenPeriodInTxn(ctx, periods[i]!, item.reversalDate)
      ),
    );
    const reversals = await Promise.all(
      items.map(async (item, i) => {
        const ref = ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, item.id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as JournalEntry | undefined;
        if (!fresh) throw new Error('Journal entry not found');
        if (fresh.status !== 'posted') throw new Error('Only posted entries can be reversed');
        if (fresh.reversedByEntryId && !item.partial) throw new Error('Entry already reversed');
        // A slice-reversed accrual stays `posted` (with `reversedAmount` set and
        // no `reversedByEntryId`), so the guard above does NOT catch it. A full
        // mirror reversal on top of the slices already released would release
        // the same value twice -- and it would also leave `reversedAmount` at
        // its old value, so the entry would still look partially releasable to
        // the invoice allocator. Refused; the remaining slice goes through the
        // partial flow, which accumulates on this same document.
        if (!item.partial) {
          const alreadyReleased = journalReversedAmount(fresh);
          if (alreadyReleased > 0.005) {
            throw new Error(
              `Entry has already been partially released (${alreadyReleased}). `
              + 'Reverse the remaining slices through the partial release flow instead of a full reversal.',
            );
          }
        }
        const period = periods[i];
        if (!period) throw new Error('No open fiscal period for reversal');
        // Cumulative release state, read INSIDE the transaction. Two invoices
        // racing for the same accrual both read THIS document, so Firestore
        // forces one to retry against the other's committed `reversedAmount` —
        // the cap cannot be exceeded by a stale pre-transaction read.
        const reversedSoFar = item.partial ? journalReversedAmount(fresh) : 0;
        // Caller-supplied lines (proportional/partial reversal) win; otherwise
        // the historical full mirror of the original.
        const lines: JournalLine[] = item.reversalLines ?? fresh.lines.map((l, idx) => ({
          ...l,
          id: `rev-line-${idx + 1}`,
          debit: l.credit,
          credit: l.debit,
          description: `عكس القيد ${fresh.entryNumber}: ${(l.description ?? '').trim()}`,
        }));
        // A caller-supplied set must still be a balanced, positive-amount entry.
        // `assertValidJournalLines` is the same validator every manual path uses,
        // so an automatic posting cannot produce a malformed reversal.
        assertValidJournalLines(
          lines as unknown as Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number }>,
          `reverseEntries:${item.id}`,
        );
        return {
          ref,
          // snap.data() carries no doc id — reattach it so the reversal JE
          // links back via reversesEntryId (else orphaned, unlinkable).
          original: { ...fresh, id: item.id },
          lines,
          periodId: period.id,
          reversalDate: item.reversalDate,
          reversalNumber: item.reversalNumber,
          reason: item.reason,
          partial: item.partial === true,
          reversedSoFar,
          productRelease: item.productRelease,
        };
      }),
    );

    // Build the balance groups: reversal lines for each original, plus any
    // additional groups the caller supplied (e.g. its own journal entry).
    const groups: Array<{ periodId: string; lines: JournalLine[] }> = reversals.map((r) => ({
      periodId: r.periodId,
      lines: r.lines,
    }));
    for (const group of extraBalanceGroups) groups.push(group);

    // Resolve accounts for all affected balances (union of line accountIds).
    const accountIds = [...new Set(groups.flatMap((g) => g.lines.map((l) => l.accountId)))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));

    // Validate all accounts are valid posting accounts before balance upsert.
    await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'journal reversal');

    // Single balance upsert — reads every balance doc, then writes all of
    // them. All txn reads are now complete.
    await accountBalanceService.upsertBalancesBatch(groups, accounts, ctx);

    // WRITE phase: reversal docs, original marks, audit entries.
    const created: JournalEntry[] = [];
    for (const r of reversals) {
      const ref = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
      const docData = {
        entryNumber: r.reversalNumber,
        entryDate: Timestamp.fromDate(r.reversalDate),
        status: 'posted' as JournalEntryStatus,
        periodId: r.periodId,
        postedBy: ctx.userId,
        postedAt: Timestamp.now(),
        reversalOfId: r.original.id,
        sourceModule: r.original.sourceModule,
        sourceDocumentId: r.original.sourceDocumentId,
        sourceDocumentType: r.original.sourceDocumentType,
        description: `عكس القيد ${r.original.entryNumber}: ${r.original.description}`,
        ...(r.reason !== undefined ? { reversalReason: r.reason } : {}),
        currency: r.original.currency,
        lines: r.lines,
        totalDebit: r.lines.reduce((s, l) => s + l.debit, 0),
        totalCredit: r.lines.reduce((s, l) => s + l.credit, 0),
        reversesEntryId: r.original.id,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
        deletedAt: undefined,
      };
      ctx.set(ref, docData);

      let afterState: Record<string, unknown> = { status: 'reversed', reversedByEntryId: ref.id };
      if (r.partial) {
        // Slice release: accumulate, and close the original ONLY once the
        // cumulative reaches its total. `reversedByEntryId` therefore keeps its
        // original meaning for every other caller (set exactly when an entry is
        // FULLY reversed), while a partially released accrual stays `posted`
        // and remains discoverable as still holding a releasable slice.
        const sliceValue = docData.totalDebit;
        const cumulative = Math.round((r.reversedSoFar + sliceValue) * 100) / 100;
        const fullyReversed = cumulative >= journalEntryTotal(r.original) - 0.005;
        afterState = fullyReversed
          ? { status: 'reversed', reversedByEntryId: ref.id, reversedAmount: cumulative }
          : { status: 'posted', reversedAmount: cumulative };
        ctx.update(r.ref, {
          reversedAmount: cumulative,
          ...(r.productRelease ? { productRelease: r.productRelease } : {}),
          ...(fullyReversed
            ? {
                reversedByEntryId: ref.id,
                reversedById: ref.id,
                reversedBy: ctx.userId,
                reversedAt: Timestamp.now(),
                status: 'reversed' as JournalEntryStatus,
              }
            : {}),
          ...(r.reason !== undefined ? { reversalReason: r.reason } : {}),
          updatedBy: ctx.userId,
          updatedAt: Timestamp.now(),
        });
      } else {
        // Mark original as reversed
        ctx.update(r.ref, {
          reversedByEntryId: ref.id,
          reversedById: ref.id,
          reversedBy: ctx.userId,
          reversedAt: Timestamp.now(),
          ...(r.reason !== undefined ? { reversalReason: r.reason } : {}),
          status: 'reversed',
          updatedBy: ctx.userId,
          updatedAt: Timestamp.now(),
        });
      }

      ctx.addAuditEntry('JOURNAL_ENTRY_REVERSED', COLLECTIONS.JOURNAL_ENTRIES, ref.id, {
        originalEntryNumber: r.original.entryNumber,
        reversalEntryNumber: r.reversalNumber,
        reason: r.reason,
        // G10: before = original status read in-transaction; after = values
        // written to the original (additive only).
        before: { status: r.original.status },
        after: afterState,
      });

      created.push({ id: ref.id, ...docData } as JournalEntry);
    }

    return created;
  }

}

export const journalService = JournalService.getInstance();