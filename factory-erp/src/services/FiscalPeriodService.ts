import { Permissions } from '../constants/permissions';
import { where, Timestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { AuthorizationService } from './AuthorizationService';
import { documentNumberService } from './DocumentNumberService';
import { journalService } from './JournalService';
import { accountingService, accountingSettingsService } from './AccountingService';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import { notifyUsers } from './NotificationFanout';
import type {
  FiscalPeriod,
  FiscalPeriodCreate,
  FiscalPeriodUpdate,
  FiscalPeriodStatus,
} from '../types/firebase/fiscal_periods';
import type { JournalLine } from '../types/firebase/journal_entries';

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
  async createPeriod(data: FiscalPeriodCreate, _userId: string, _userEmail: string): Promise<FiscalPeriod> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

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
      name: data.name,
      startDate: Timestamp.fromDate(data.startDate),
      endDate: Timestamp.fromDate(data.endDate),
      granularity: data.granularity,
      status: 'open' as FiscalPeriodStatus,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };

    return this.create(docData as unknown as Partial<FiscalPeriod> & Record<string, unknown>);
  }

  /** Update period name or status. Status transitions are validated. */
  async updatePeriod(id: string, data: FiscalPeriodUpdate): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_WRITE);

    const existing = await this.getById(id);
    if (!existing) throw new Error('الفترة المحاسبية غير موجودة');

    if (data.status && data.status !== existing.status) {
      this.validateStatusTransition(existing.status, data.status);
    }

    const payload: Record<string, unknown> = { updatedAt: Timestamp.now() };
    if (data.name) payload.name = data.name;
    if (data.status) payload.status = data.status;

    await this.update(id, payload);
  }

  /**
   * Close a fiscal period:
   * 1. Create a closing journal entry transferring net income/loss to retained earnings
   * 2. Lock all accounts — period status → 'closed'
   *
   * The closing entry sums all revenue and expense account balances for the period
   * and transfers the net to the configured Retained Earnings account.
   */
  async closePeriod(id: string, userId: string, _userEmail: string): Promise<string> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    const period = await this.getById(id);
    if (!period) throw new Error('الفترة المحاسبية غير موجودة');
    if (period.status !== 'open') throw new Error('يمكن إغلاق الفترات المفتوحة فقط');

    // Fetch accounting settings to resolve the configured retained-earnings account
    const settings = await accountingSettingsService.getSettings();
    const retainedEarningsAccountId = settings?.defaultRetainedEarningsAccountId?.trim() ?? '';

    if (!retainedEarningsAccountId) {
      throw new Error('لم يتم تحديد حساب الأرباح المحتجزة في إعدادات المحاسبة');
    }

    // Resolve the actual account document so the closing entry carries the
    // configured account's real id/code/name instead of a hardcoded value.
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

    // Gather all posted journal entries for this period
    const from = (period.startDate as Timestamp).toDate();
    const to = (period.endDate as Timestamp).toDate();
    const entries = await journalService.getPostedEntriesByDateRangeSimple(from, to);

    // Sum revenue and expense lines
    let totalRevenue = 0;
    let totalExpense = 0;
    const revenueLines: JournalLine[] = [];
    const expenseLines: JournalLine[] = [];

    for (const entry of entries) {
      for (const line of entry.lines) {
        // Revenue accounts: credit balance is income
        if (line.accountCode.startsWith('4')) {
          totalRevenue += line.credit - line.debit;
          revenueLines.push(line);
        }
        // Expense accounts: debit balance is expense
        if (line.accountCode.startsWith('5')) {
          totalExpense += line.debit - line.credit;
          expenseLines.push(line);
        }
      }
    }

    const netIncome = totalRevenue - totalExpense;

    // Build closing entry lines
    const closingLines: JournalLine[] = [];
    let lineIdx = 1;

    // Close revenue accounts: debit them to zero out
    const revenueByAccount = this.aggregateByAccount(revenueLines, 'revenue');
    for (const [accountId, amount] of revenueByAccount) {
      if (amount !== 0) {
        closingLines.push({
          id: `close-${lineIdx++}`,
          accountId,
          accountCode: revenueLines.find(l => l.accountId === accountId)?.accountCode ?? '',
          accountName: revenueLines.find(l => l.accountId === accountId)?.accountName ?? '',
          debit: amount < 0 ? Math.abs(amount) : 0,
          credit: amount > 0 ? amount : 0,
          description: 'إغلاق إيرادات',
        });
      }
    }

    // Close expense accounts: credit them to zero out
    const expenseByAccount = this.aggregateByAccount(expenseLines, 'expense');
    for (const [accountId, amount] of expenseByAccount) {
      if (amount !== 0) {
        closingLines.push({
          id: `close-${lineIdx++}`,
          accountId,
          accountCode: expenseLines.find(l => l.accountId === accountId)?.accountCode ?? '',
          accountName: expenseLines.find(l => l.accountId === accountId)?.accountName ?? '',
          debit: amount > 0 ? 0 : Math.abs(amount),
          credit: amount > 0 ? amount : 0,
          description: 'إغلاق مصروفات',
        });
      }
    }

    // Transfer net income/loss to Retained Earnings
    if (netIncome > 0) {
      closingLines.push({
        id: `close-${lineIdx}`,
        accountId: retainedEarningsAccount.id,
        accountCode: retainedEarningsAccount.code,
        accountName: retainedEarningsAccount.name,
        debit: 0,
        credit: netIncome,
        description: 'تحويل صافي الدخل',
      });
    } else if (netIncome < 0) {
      closingLines.push({
        id: `close-${lineIdx}`,
        accountId: retainedEarningsAccount.id,
        accountCode: retainedEarningsAccount.code,
        accountName: retainedEarningsAccount.name,
        debit: Math.abs(netIncome),
        credit: 0,
        description: 'تحويل الخسارة الصافية',
      });
    }

    if (closingLines.length === 0) {
      // No revenue or expense — just close the period
      await this.update(id, {
        status: 'closed',
        closedBy: userId,
        closedAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      return '';
    }

    // Post the closing entry directly
    const result = await journalService.createDraft({
      entryDate: to,
      sourceModule: 'manual',
      sourceDocumentId: `closing-${id}`,
      sourceDocumentType: 'period_closing',
      description: `إغلاق الفترة ${period.name}`,
      lines: closingLines.map(l => ({
        accountId: l.accountId,
        accountCode: l.accountCode,
        accountName: l.accountName,
        debit: l.debit,
        credit: l.credit,
        description: l.description,
      })),
    });

    const posted = await journalService.postEntry(result.id);

    // Close the period
    await this.update(id, {
      status: 'closed',
      closingEntryId: posted.entry.id,
      closedBy: userId,
      closedAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    });

    // Fan out: accountants must know postings to this period are now blocked.
    await notifyUsers({
      permissions: [Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST],
      excludeUserIds: [userId],
      title: 'تم إقفال فترة محاسبية',
      message: `أُقفلت الفترة المحاسبية ${period.name ?? id} ونُشر قيد الإقفال. لن يُقبل ترحيل جديد عليها.`,
      type: 'warning',
      link: '/accounting/fiscal-periods',
    });

    return posted.entry.id;
  }

  /**
   * Lock a closed period permanently (year-end). Locked periods cannot be reopened.
   */
  async lockPeriod(id: string, userId: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.ACCOUNTING_POST);

    const period = await this.getById(id);
    if (!period) throw new Error('الفترة المحاسبية غير موجودة');
    if (period.status !== 'closed') {
      throw new Error('يمكن قفل الفترات المغلقة فقط');
    }

    await this.update(id, {
      status: 'locked',
      closedBy: userId,
      updatedAt: Timestamp.now(),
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

  private validateStatusTransition(current: FiscalPeriodStatus, next: FiscalPeriodStatus): void {
    const allowed: Record<FiscalPeriodStatus, FiscalPeriodStatus[]> = {
      open: ['closed'],
      closed: ['locked', 'open'],
      locked: [],
    };
    if (!allowed[current].includes(next)) {
      throw new Error(
        `لا يمكن تغيير الحالة من "${current}" إلى "${next}"`
      );
    }
  }

  private aggregateByAccount(lines: JournalLine[], _side: 'revenue' | 'expense'): Map<string, number> {
    const map = new Map<string, number>();
    for (const line of lines) {
      const amount = line.debit - line.credit; // net debit
      map.set(line.accountId, (map.get(line.accountId) ?? 0) + amount);
    }
    return map;
  }
}

export const fiscalPeriodService = FiscalPeriodService.getInstance();
