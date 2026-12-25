import { Permissions } from '../constants/permissions';
import { where, Timestamp, doc, deleteField } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import { notifyUsers } from './NotificationFanout';
import type { Account } from '../types/firebase/accounts';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import type {
  FiscalPeriod,
  FiscalPeriodCreate,
  FiscalPeriodUpdate,
  FiscalPeriodStatus,
} from '../types/firebase/fiscal_periods';
import type { JournalEntryStatus, JournalLine } from '../types/firebase/journal_entries';

/**
 * Millis for a Firestore Timestamp, a JS Date, or the Timestamp-like fakes
 * used in unit tests ({ toDate, valueOf } / { seconds, nanoseconds }).
 */
function tsMillis(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (v && typeof (v as { toDate?: unknown }).toDate === 'function') {
    return (v as { toDate(): Date }).toDate().getTime();
  }
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    return (v as { toMillis(): number }).toMillis();
  }
  const secs = (v as { seconds?: unknown }).seconds;
  if (typeof secs === 'number') {
    const nanos = (v as { nanoseconds?: unknown }).nanoseconds;
    return secs * 1000 + (typeof nanos === 'number' ? Math.floor(nanos / 1e6) : 0);
  }
  return new Date(v as string).getTime();
}

export class FiscalPeriodService extends BaseEntityService<FiscalPeriod> {
  private static instance: FiscalPeriodService;

  private static readonly CLOSING_SOURCE_DOCUMENT_TYPE = 'period_closing';
  /** The only granularities the domain accepts (mirrors FiscalPeriod.granularity). */
  private static readonly GRANULARITIES: ReadonlyArray<FiscalPeriodCreate['granularity']> = ['monthly', 'quarterly', 'yearly'];

  private constructor() {
    super(COLLECTIONS.FISCAL_PERIODS);
  }

  static getInstance(): FiscalPeriodService {
    if (!FiscalPeriodService.instance) {
      FiscalPeriodService.instance = new FiscalPeriodService();
    }
    return FiscalPeriodService.instance;
  }

  /** All non-deleted periods, ordered by startDate asc. */
  async getAll(): Promise<FiscalPeriod[]> {
    return this.query({
      orderByField: 'startDate',
      orderDirection: 'asc',
    });
  }

  /**
   * Find the open period that contains the given date.
   * Firestore allows a range filter on only ONE field per query, so we query
   * `status == 'open' + startDate <= ts` (covered by the
   * `fiscal_periods (status, startDate DESC)` composite index) and apply the
   * `endDate >= ts` bound client-side.
   */
  async getOpenPeriodForDate(date: Date): Promise<FiscalPeriod | null> {
    const ts = Timestamp.fromDate(date);
    const periods = await this.query({
      constraints: [
        where('status', '==', 'open'),
        where('startDate', '<=', ts),
      ],
      orderByField: 'startDate',
      orderDirection: 'desc',
    });
    const target = date.getTime();
    for (const p of periods) {
      if (tsMillis(p.endDate) >= target) return p;
    }
    return null;
  }

  /**
   * Find the period that contains the given date (any status).
   * Same single-range pattern: `startDate <= ts` ordered by `startDate desc`,
   * `endDate >= ts` filtered client-side.
   */
  async getPeriodForDate(date: Date): Promise<FiscalPeriod | null> {
    const ts = Timestamp.fromDate(date);
    const periods = await this.query({
      constraints: [where('startDate', '<=', ts)],
      orderByField: 'startDate',
      orderDirection: 'desc',
    });
    const target = date.getTime();
    for (const p of periods) {
      if (tsMillis(p.endDate) >= target) return p;
    }
    return null;
  }

  /** Create a new fiscal period. Validates no overlapping periods exist. */
  async createPeriod(data: FiscalPeriodCreate, userId: string, userEmail: string): Promise<FiscalPeriod> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    // PHASE 6: payload validation before any read or write.
    //
    // `firestore.rules` now carries `validFiscalPeriodSchema`, but the rules are
    // the DATABASE boundary; this is the SERVICE boundary, and it is what runs
    // for a caller that never goes near Firestore rules (a unit test, a script,
    // a future non-Firestore transport). The canonical shape is taken from the
    // production writer rather than invented: `FiscalPeriodCreate` carries only
    // name/startDate/endDate/granularity, and `periodNumber` + `status` are
    // server-controlled (DocumentNumberService and the forced 'open'), so a
    // caller cannot smuggle either in through the payload.
    const name = typeof data.name === 'string' ? data.name.trim() : '';
    if (name === '') {
      throw new Error('اسم الفترة المحاسبية مطلوب');
    }
    if (!FiscalPeriodService.GRANULARITIES.includes(data.granularity)) {
      throw new Error('نوع الفترة غير صالح');
    }
    if (!(data.startDate instanceof Date) || Number.isNaN(data.startDate.getTime())) {
      throw new Error('تاريخ بداية الفترة غير صالح');
    }
    if (!(data.endDate instanceof Date) || Number.isNaN(data.endDate.getTime())) {
      throw new Error('تاريخ نهاية الفترة غير صالح');
    }

    const existing = await this.getAll();

    // Check for overlapping periods
    const newStart = data.startDate.getTime();
    const newEnd = data.endDate.getTime();
    if (newEnd < newStart) {
      throw new Error('تاريخ النهاية يجب أن يكون بعد تاريخ البداية');
    }

    for (const p of existing) {
      const pStart = (p.startDate as Timestamp).toDate().getTime();
      const pEnd = (p.endDate as Timestamp).toDate().getTime();
      if (newStart <= pEnd && newEnd >= pStart) {
        throw new Error(
          `الفترة "${p.name}" تتداخل مع الفترة الجديدة`
        );
      }
    }

    const periodNumber = await documentNumberService.next('FP');
    const docData = {
      periodNumber,
      name,
      startDate: Timestamp.fromDate(data.startDate),
      endDate: Timestamp.fromDate(data.endDate),
      granularity: data.granularity,
      status: 'open' as FiscalPeriodStatus,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    // Audited like close/lock: a fiscal period defines the accounting calendar,
    // so its creation must be attributable, not just its state changes.
    return this.createWithAudit(docData as unknown as Partial<FiscalPeriod> & Record<string, unknown>, userId, userEmail);
  }

  async updatePeriod(id: string, data: FiscalPeriodUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('الفترة المحاسبية غير موجودة');

    if (data.status && data.status !== existing.status) {
      throw new Error(
        `لا يمكن تغيير حالة الفترة مباشرة. استخدم الإجراء المعتمد: إغلاق الفترة (closePeriod) أو قفلها (lockPeriod). الانتقال المسموح من "${existing.status}" هو: ${this.allowedTargets(existing.status).join('، ') || 'لا يوجد'}.`
      );
    }

    const payload: Record<string, unknown> = { updatedAt: Timestamp.now() };
    if (data.name) payload.name = data.name;
    if (data.status) payload.status = data.status;

    await this.update(id, payload);
  }

  async reopenPeriod(id: string, _userId: string, _userEmail: string): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const period = await this.getById(id);
    if (!period) throw new Error('الفترة المحاسبية غير موجودة');

    await this.assertNoPostedClosingEntry(period);
    await this.assertNoPostedClosingEntryInJournal(period);
    this.assertTransition(period.status, 'open');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.FISCAL_PERIODS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as FiscalPeriod | undefined;
        if (!fresh) throw new Error('الفترة المحاسبية غير موجودة');
        // Re-read the closing entry inside the transaction: the pre-check can
        // race a concurrent reversal (or a re-post).
        if (fresh.closingEntryId) {
          const closingSnap = await ctx.get(
            ctx.docRef(COLLECTIONS.JOURNAL_ENTRIES, fresh.closingEntryId),
          );
          const closing = closingSnap.data() as { status?: string } | undefined;
          if (closing?.status === 'posted') {
            throw new Error(
              `لا يمكن فتح الفترة "${fresh.name}" لوجود قيد إقفال منشور (${fresh.closingEntryId}). يجب عكس قيد الإقفال أولاً.`,
            );
          }
        }
        if (fresh.status === 'open') return { prevStatus: fresh.status, alreadyOpen: true };
        this.assertTransition(fresh.status, 'open');

        const reopenedAt = Timestamp.now();
        ctx.update(ref, {
          status: 'open' as FiscalPeriodStatus,
          // The reversed closing entry no longer blocks the period, so its link
          // is cleared -- otherwise `assertNoClosingEntry` would refuse every
          // future reopen even though the entry is reversed.
          ...(fresh.closingEntryId ? { closingEntryId: deleteField() } : {}),
          reopenedBy: ctx.userId,
          reopenedAt,
          updatedAt: reopenedAt,
        });
        ctx.addAuditEntry('FISCAL_PERIOD_REOPENED', COLLECTIONS.FISCAL_PERIODS, id, {
          periodNumber: fresh.periodNumber,
          name: fresh.name,
          before: { status: fresh.status },
          after: { status: 'open' as FiscalPeriodStatus },
        });
        return { prevStatus: fresh.status, alreadyOpen: false };
      },
      audit: {
        action: 'FISCAL_PERIOD_REOPENED',
        resource: COLLECTIONS.FISCAL_PERIODS,
        resourceId: id,
        metadata: (r) => ({
          before: { status: r.prevStatus },
          after: { status: 'open' as FiscalPeriodStatus },
          noop: r.alreadyOpen,
        }),
      },
    });
  }

  async closePeriod(id: string, userId: string, _userEmail: string): Promise<string> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    const period = await this.getById(id);
    if (!period) throw new Error('الفترة المحاسبية غير موجودة');
    if (period.status !== 'open') {
      if (period.status === 'closed' || period.status === 'locked') {
        return period.closingEntryId ?? '';
      }
      throw new Error('يمكن إغلاق الفترات المفتوحة فقط');
    }

    const settings = await accountingSettingsService.getSettings();
    const retainedEarningsAccountId = settings?.defaultRetainedEarningsAccountId?.trim() ?? '';
    const currency = resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';

    if (!retainedEarningsAccountId) {
      throw new Error('لم يتم تحديد حساب الأرباح المحتجزة في إعدادات المحاسبة');
    }

    const retainedEarningsAccount = await accountingService.getById(retainedEarningsAccountId);
    if (!retainedEarningsAccount) {
      throw new Error('حساب الأرباح المحتجزة المحدد غير موجود في شجرة الحسابات');
    }
    if (retainedEarningsAccount.isGroup || !retainedEarningsAccount.allowPosting) {
      throw new Error('حساب الأرباح المحتجزة يجب أن يكون حساب ترحيل وليس حساب مجموعة');
    }
    if (!retainedEarningsAccount.isActive) {
      throw new Error('حساب الأرباح المحتجزة غير نشط');
    }

    const from = (period.startDate as Timestamp).toDate();
    const to = (period.endDate as Timestamp).toDate();
    const { lines: closingLines, netIncome, movements } = await this.buildClosingLines(
      id,
      from,
      to,
      retainedEarningsAccount,
    );
    const entryNumber = await documentNumberService.next('JE');
    const totalDebit = closingLines.reduce((s, l) => s + l.debit, 0);
    const totalCredit = closingLines.reduce((s, l) => s + l.credit, 0);
    const closingAccounts = await Promise.all(
      [...new Set(closingLines.map((l) => l.accountId))].map((accountId) =>
        accountingService.getById(accountId),
      ),
    );

    const result = await runBusinessTransaction({
      operation: async (ctx) => {
        const periodRef = ctx.docRef(COLLECTIONS.FISCAL_PERIODS, id);
        const periodSnap = await ctx.get(periodRef);
        const freshPeriod = periodSnap.data() as FiscalPeriod | undefined;
        if (!freshPeriod) throw new Error('الفترة المحاسبية غير موجودة');
        if (freshPeriod.status !== 'open') {
          if (freshPeriod.status === 'closed' || freshPeriod.status === 'locked') {
            return {
              alreadyClosed: true,
              closingEntryId: freshPeriod.closingEntryId ?? '',
              netIncome: 0,
              prevStatus: freshPeriod.status,
            };
          }
          throw new Error('يمكن إغلاق الفترات المفتوحة فقط');
        }

        let closingEntryId = '';
        if (closingLines.length > 0) {
          // Race guard: the closing lines were computed from a QUERY taken before
          // this transaction opened, and a posting into this period could have
          // landed in between (its own transaction only checks that the period is
          // open, which it still is). The balance cache is written by every
          // posting in the SAME transaction as its journal entry, so reading the
          // affected balance docs here makes this transaction contend with any
          // concurrent posting: Firestore retries us against their committed
          // values, and a mismatch below aborts the close instead of closing a
          // period with unclosed profit-and-loss residue.
          //
          // Skipped for accounts with no balance document (a period/chart that
          // predates the cache): there is nothing to compare against, and the
          // journal-derived lines remain the source.
          const guardReads = await Promise.all(
            movements.map(async (movement) => {
              const balanceRef = ctx.docRef(
                COLLECTIONS.ACCOUNT_BALANCES,
                `${movement.accountId}_${id}`,
              );
              return { movement, snapshot: await ctx.get(balanceRef) };
            }),
          );
          for (const { movement, snapshot } of guardReads) {
            if (!snapshot.exists()) continue;
            const balance = snapshot.data() as { periodDebit?: number; periodCredit?: number };
            if (
              Math.abs((balance.periodDebit ?? 0) - movement.debit) > 0.005
              || Math.abs((balance.periodCredit ?? 0) - movement.credit) > 0.005
            ) {
              throw new Error(
                'تغيّرت حركة الفترة أثناء الإقفال (ترحيل متزامن أو أرصدة غير متزامنة مع القيود). '
                + 'أعد المحاولة بعد التحقق من مطابقة أرصدة الحسابات.',
              );
            }
          }

          await accountBalanceService.upsertBalances(id, closingLines, closingAccounts, ctx);

          const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
          ctx.set(jeRef, {
            entryNumber,
            entryDate: Timestamp.fromDate(to),
            status: 'posted' as JournalEntryStatus,
            periodId: id,
            postedBy: ctx.userId,
            postedAt: Timestamp.now(),
            sourceModule: 'manual',
            sourceDocumentId: `closing-${id}`,
            sourceDocumentType: FiscalPeriodService.CLOSING_SOURCE_DOCUMENT_TYPE,
            description: `إغلاق الفترة ${freshPeriod.name}`,
            currency,
            lines: closingLines,
            totalDebit,
            totalCredit,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
            deletedAt: undefined,
          });
          closingEntryId = jeRef.id;
          ctx.addAuditEntry('JOURNAL_ENTRY_POSTED', COLLECTIONS.JOURNAL_ENTRIES, jeRef.id, {
            entryNumber,
            periodId: id,
            sourceModule: 'manual',
            sourceDocumentType: FiscalPeriodService.CLOSING_SOURCE_DOCUMENT_TYPE,
            totalDebit,
            totalCredit,
            affectedAccounts: closingLines.map((l) => ({
              accountId: l.accountId,
              accountCode: l.accountCode,
              debit: l.debit,
              credit: l.credit,
            })),
          });
        }

        const closedAt = Timestamp.now();
        ctx.update(periodRef, {
          status: 'closed' as FiscalPeriodStatus,
          ...(closingEntryId ? { closingEntryId } : {}),
          closedBy: ctx.userId,
          closedAt,
          updatedAt: closedAt,
        });

        ctx.addAuditEntry('FISCAL_PERIOD_CLOSED', COLLECTIONS.FISCAL_PERIODS, id, {
          periodNumber: freshPeriod.periodNumber,
          name: freshPeriod.name,
          closingEntryId,
          netIncome,
          before: { status: freshPeriod.status },
          after: { status: 'closed' as FiscalPeriodStatus, closingEntryId },
        });

        return { alreadyClosed: false, closingEntryId, netIncome, prevStatus: freshPeriod.status };
      },
      audit: {
        action: 'FISCAL_PERIOD_CLOSED',
        resource: COLLECTIONS.FISCAL_PERIODS,
        resourceId: id,
        metadata: (r) => ({
          closingEntryId: r.closingEntryId,
          netIncome: r.netIncome,
          before: { status: r.prevStatus },
          after: { status: 'closed' as FiscalPeriodStatus },
          noop: r.alreadyClosed,
        }),
      },
    });

    if (result.alreadyClosed) return result.closingEntryId;

    await notifyUsers({
      permissions: [Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST],
      excludeUserIds: [userId],
      title: 'تم إقفال فترة محاسبية',
      message: `أُقفلت الفترة المحاسبية ${period.name ?? id} ونُشر قيد الإقفال. لن يُقبل ترحيل جديد عليها.`,
      type: 'warning',
      link: '/accounting/fiscal-periods',
    });

    return result.closingEntryId;
  }

  async lockPeriod(id: string, _userId: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    const period = await this.getById(id);
    if (!period) throw new Error('الفترة المحاسبية غير موجودة');
    if (period.status === 'locked') return;
    this.assertTransition(period.status, 'locked');

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.FISCAL_PERIODS, id);
        const snap = await ctx.get(ref);
        const fresh = snap.data() as FiscalPeriod | undefined;
        if (!fresh) throw new Error('الفترة المحاسبية غير موجودة');
        if (fresh.status === 'locked') return { prevStatus: fresh.status, alreadyLocked: true };
        this.assertTransition(fresh.status, 'locked');

        const lockedAt = Timestamp.now();
        ctx.update(ref, {
          status: 'locked' as FiscalPeriodStatus,
          lockedBy: ctx.userId,
          lockedAt,
          updatedAt: lockedAt,
        });
        ctx.addAuditEntry('FISCAL_PERIOD_LOCKED', COLLECTIONS.FISCAL_PERIODS, id, {
          periodNumber: fresh.periodNumber,
          name: fresh.name,
          before: { status: fresh.status },
          after: { status: 'locked' as FiscalPeriodStatus },
        });
        return { prevStatus: fresh.status, alreadyLocked: false };
      },
      audit: {
        action: 'FISCAL_PERIOD_LOCKED',
        resource: COLLECTIONS.FISCAL_PERIODS,
        resourceId: id,
        metadata: (r) => ({
          before: { status: r.prevStatus },
          after: { status: 'locked' as FiscalPeriodStatus },
          noop: r.alreadyLocked,
        }),
      },
    });
  }

  /** Validate that a given date falls within an open period. Throws if not. */
  async requireOpenPeriod(date: Date): Promise<FiscalPeriod> {
    const period = await this.getOpenPeriodForDate(date);
    if (!period) {
      throw new Error(
        'لا توجد فترة محاسبية مفتوحة لهذا التاريخ. يرجى إنشاء فترة أو فتح فترة موجودة.'
      );
    }
    return period;
  }

  /**
   * In-transaction re-validation of a posting gate. `requireOpenPeriod` runs
   * BEFORE the business transaction (queries can't run inside one), so a
   * period can be closed between that check and the journal write — most
   * plausible exactly at month-end when closing is happening. Callers pass
   * the ctx plus the period/date resolved earlier; this re-reads the period
   * doc inside the caller's transaction and throws if it is no longer open
   * for that date, rolling the whole business operation back.
   *
   * Read-before-write discipline: call this in the READ phase, before the
   * first write and before upsertBalances.
   */
  async requireOpenPeriodInTxn(
    ctx: TransactionContext,
    period: Pick<FiscalPeriod, 'id'>,
    date: Date,
  ): Promise<void> {
    const snap = await ctx.get(ctx.docRef(COLLECTIONS.FISCAL_PERIODS, period.id));
    const fresh = snap.data() as FiscalPeriod | undefined;
    if (!fresh) {
      throw new Error(`Fiscal period ${period.id} no longer exists — posting aborted`);
    }
    if (fresh.status !== 'open') {
      throw new Error(
        `Fiscal period ${fresh.name ?? period.id} was just closed/locked (status: ${fresh.status}) — posting aborted. Retry after the period is reopened.`
      );
    }
    const ts = Timestamp.fromDate(date);
    // Firestore Timestamps expose toMillis(); test doubles often only carry
    // toDate()/valueOf(). Resolve millis defensively so the range check
    // works against both.
    const ms = (x: unknown): number | null => {
      if (x && typeof x === 'object') {
        const o = x as { toMillis?: unknown; valueOf?: unknown };
        if (typeof o.toMillis === 'function') return (o.toMillis as () => number).call(x);
        if (typeof o.valueOf === 'function') return (o.valueOf as () => number).call(x);
      }
      return typeof x === 'number' ? x : null;
    };
    const tMs = ms(ts);
    const startMs = ms(fresh.startDate);
    const endMs = ms(fresh.endDate);
    if (tMs == null || startMs == null || endMs == null) {
      throw new Error(`Fiscal period ${fresh.name ?? period.id} has malformed start/end dates — posting aborted`);
    }
    if (tMs < startMs || tMs > endMs) {
      throw new Error(
        `Fiscal period ${fresh.name ?? period.id} no longer covers ${date.toISOString().slice(0, 10)} — posting aborted`
      );
    }
  }

  // ── Private helpers ────────────────────────────────────────

  private allowedTargets(current: FiscalPeriodStatus): FiscalPeriodStatus[] {
    const allowed: Record<FiscalPeriodStatus, FiscalPeriodStatus[]> = {
      open: ['closed'],
      closed: ['locked', 'open'],
      locked: [],
    };
    return allowed[current];
  }

  private assertTransition(current: FiscalPeriodStatus, next: FiscalPeriodStatus): void {
    if (!this.allowedTargets(current).includes(next)) {
      throw new Error(
        `لا يمكن تغيير الحالة من "${current}" إلى "${next}"`
      );
    }
  }

  /**
   * Refuse only a still-POSTED closing entry.
   *
   * A period whose closing entry has been reversed is legitimately reopenable:
   * the reversal has taken the closing figures out of the ledger. Checking the
   * mere presence of `closingEntryId` (as this did) made reopen impossible
   * forever, with an error message telling the user to reverse the entry first
   * -- which they could do, and which changed nothing.
   */
  private async assertNoPostedClosingEntry(period: FiscalPeriod): Promise<void> {
    if (!period.closingEntryId) return;
    const closing = await journalService.getById(period.closingEntryId);
    if (closing && closing.status === 'posted') {
      throw new Error(
        `لا يمكن فتح الفترة "${period.name}" لوجود قيد إقفال منشور (${period.closingEntryId}). يجب عكس قيد الإقفال أولاً.`
      );
    }
  }

  private async assertNoPostedClosingEntryInJournal(period: FiscalPeriod): Promise<void> {
    const closingEntries = await journalService.getEntriesBySource(`closing-${period.id}`);
    const postedClosing = closingEntries.find((entry) => entry.status === 'posted');
    if (postedClosing) {
      throw new Error(
        `لا يمكن فتح الفترة "${period.name}" لوجود قيد إقفال منشور (${postedClosing.entryNumber}). يجب عكس قيد الإقفال أولاً.`
      );
    }
  }

  private async buildClosingLines(
    periodId: string,
    from: Date,
    to: Date,
    retainedEarningsAccount: Account,
  ): Promise<{
    lines: JournalLine[];
    netIncome: number;
    /** Journal-derived period debit/credit per P&L account, for the race guard. */
    movements: Array<{ accountId: string; debit: number; credit: number }>;
  }> {
    const entries = await journalService.getPostedEntriesByDateRangeSimple(from, to);
    const pnlEntries = entries.filter(
      (entry) => entry.sourceDocumentType !== FiscalPeriodService.CLOSING_SOURCE_DOCUMENT_TYPE,
    );

    const accountIds = [...new Set(pnlEntries.flatMap((entry) => entry.lines.map((l) => l.accountId)))];
    const accounts = await Promise.all(accountIds.map((accountId) => accountingService.getById(accountId)));
    const accountById = new Map<string, Account>();
    for (const account of accounts) {
      if (account) accountById.set(account.id, account);
    }

    const nets = new Map<string, { net: number; line: JournalLine; side: 'revenue' | 'expense' }>();
    const movementByAccount = new Map<string, { debit: number; credit: number }>();
    const unclassified: string[] = [];
    let totalRevenue = 0;
    let totalExpense = 0;

    for (const entry of pnlEntries) {
      for (const line of entry.lines) {
        const account = accountById.get(line.accountId);
        if (!account) {
          if (line.debit !== 0 || line.credit !== 0) unclassified.push(line.accountId);
          continue;
        }
        if (account.accountType !== 'revenue' && account.accountType !== 'expense') continue;
        const movement = movementByAccount.get(line.accountId) ?? { debit: 0, credit: 0 };
        movement.debit += line.debit;
        movement.credit += line.credit;
        movementByAccount.set(line.accountId, movement);
        const side = account.accountType === 'revenue' ? 'revenue' : 'expense';
        const net = side === 'revenue' ? line.credit - line.debit : line.debit - line.credit;
        if (side === 'revenue') totalRevenue += net;
        else totalExpense += net;
        const current = nets.get(line.accountId);
        if (current) current.net += net;
        else nets.set(line.accountId, { net, line, side });
      }
    }

    if (unclassified.length > 0) {
      throw new Error(
        `تعذر تصنيف حسابات في قيد إقفال الفترة ${periodId}: ${[...new Set(unclassified)].join('، ')}. تأكد من وجودها في شجرة الحسابات قبل الإقفال.`
      );
    }

    const lines: JournalLine[] = [];
    let lineIdx = 1;
    for (const [accountId, { net, line, side }] of nets) {
      if (net === 0) continue;
      lines.push({
        id: `close-${lineIdx++}`,
        accountId,
        accountCode: line.accountCode,
        accountName: line.accountName,
        debit: side === 'revenue' ? Math.max(0, net) : Math.max(0, -net),
        credit: side === 'revenue' ? Math.max(0, -net) : Math.max(0, net),
        description: side === 'revenue' ? 'إغلاق إيرادات' : 'إغلاق مصروفات',
      });
    }

    const netIncome = totalRevenue - totalExpense;

    if (netIncome > 0) {
      lines.push({
        id: `close-${lineIdx}`,
        accountId: retainedEarningsAccount.id,
        accountCode: retainedEarningsAccount.code,
        accountName: retainedEarningsAccount.name,
        debit: 0,
        credit: netIncome,
        description: 'تحويل صافي الدخل',
      });
    } else if (netIncome < 0) {
      lines.push({
        id: `close-${lineIdx}`,
        accountId: retainedEarningsAccount.id,
        accountCode: retainedEarningsAccount.code,
        accountName: retainedEarningsAccount.name,
        debit: Math.abs(netIncome),
        credit: 0,
        description: 'تحويل الخسارة الصافية',
      });
    }

    return {
      lines,
      netIncome,
      movements: [...movementByAccount.entries()].map(([accountId, m]) => ({ accountId, ...m })),
    };
  }
}

export const fiscalPeriodService = FiscalPeriodService.getInstance();
