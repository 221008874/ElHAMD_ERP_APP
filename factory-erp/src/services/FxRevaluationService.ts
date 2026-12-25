import { Timestamp, doc, where } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { accountingReportService } from './AccountingReportService';
import { AccountingPostingError } from '../types/errors';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import type { FxRevaluation } from '../types/firebase/fx_revaluations';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';

/**
 * Period-end FX revaluation: posts ONE aggregate JE for unrealized
 * gain/loss on open foreign-currency invoices (report-only exposure →
 * real ledger). Invoices keep their foreign balances; only the base
 * equivalent moves (AR/AP control vs exchange gain/loss).
 */
export class FxRevaluationService extends BaseService<FxRevaluation> {
  constructor() {
    super(COLLECTIONS.FX_REVALUATIONS);
  }

  async run(asOfDate: Date = new Date()): Promise<FxRevaluation> {
    await AuthorizationService.requireAllPermissions([Permissions.ACCOUNTING_WRITE, Permissions.ACCOUNTING_POST]);

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }
    if (!settings.defaultExchangeGainLossAccountId) {
      throw new Error('Exchange gain/loss account is not configured in Accounting Settings.');
    }

    // Revaluation is a one-shot adjustment per reporting date. The service
    // computes the difference between the invoice's BOOKED carrying value
    // (foreign balance x its transaction-time rate, which is what the ledger
    // now actually holds) and its value at the current rate, so re-running it
    // for a date already revalued would post that same difference a second
    // time and overstate the exchange gain/loss. `fx_revaluations` is
    // append-only in firestore.rules, so nothing would catch it downstream.
    //
    // Matched on the `asOfDate` calendar key rather than a range over the
    // `asOf` timestamp: an equality on one field uses Firestore's automatic
    // index, while a range would need a deployed composite.
    const asOfDateKey = asOfDate.toISOString().slice(0, 10);
    const priorRuns = await this.query({
      constraints: [where('asOfDate', '==', asOfDateKey)],
    });
    if (priorRuns.length > 0) {
      throw new Error(
        `FX revaluation for ${asOfDateKey} has already been posted `
        + `(run ${priorRuns[0]!.runNumber}). Revaluing the same date again would double-book the adjustment.`,
      );
    }

    const rows = await accountingReportService.getFxExposure(asOfDate);
    const valued = rows.filter((r) => r.unrealized != null && Math.abs(r.unrealized) > 0.005);
    if (valued.length === 0) {
      const skipped = [...new Set(rows.map((r) => r.currency))];
      if (skipped.length > 0) throw new Error(`Nothing to revalue: no FX rates for ${skipped.join(', ')}`);
      throw new Error('Nothing to revalue: no open foreign-currency balances');
    }
    const skippedCurrencies = [...new Set(rows.filter((r) => r.unrealized == null).map((r) => r.currency))];

    let arGain = 0, arLoss = 0, apGain = 0, apLoss = 0;
    for (const r of valued) {
      const u = r.unrealized!;
      if (r.kind === 'AR') {
        // AR up in base terms = gain (Dr AR / Cr FX); down = loss.
        if (u > 0) arGain += u; else arLoss += -u;
      } else {
        // Owing more base = loss (Dr FX / Cr AP); owing less = gain.
        if (u > 0) apLoss += u; else apGain += -u;
      }
    }
    const round = (v: number) => Math.round(v * 100) / 100;
    arGain = round(arGain); arLoss = round(arLoss); apGain = round(apGain); apLoss = round(apLoss);
    // AR debit side: AR up (gain) + AP down (gain); AR/AP credit side mirrors.
    const arDebit = round(arGain), arCredit = round(arLoss);
    const apDebit = round(apGain), apCredit = round(apLoss);
    const fxDebit = round(arLoss + apLoss), fxCredit = round(arGain + apGain);
    const netUnrealized = round(arGain - arLoss - apLoss + apGain);

    // Per-invoice cumulative uplift to persist alongside the aggregate entry.
    // `unrealized` is the movement since the invoice's previous carrying value,
    // so ADDING it to what has already been recognised gives the new carrying
    // value. This is what makes a second run incremental: it will measure from
    // the new carrying value rather than re-translating from the transaction
    // rate, so the original conversion is never booked twice.
    const revaluationByInvoice = valued.map((r) => ({
      kind: r.kind,
      invoiceId: r.invoiceId,
      // carryingBase is the value the ledger holds for this invoice today.
      nextCarryingBase: round(r.carryingBase + (r.unrealized ?? 0)),
      unrealized: round(r.unrealized ?? 0),
    }));

    const entryNumber = await documentNumberService.next('JE');
    const runNumber = await documentNumberService.next('FV');
    const period = await fiscalPeriodService.requireOpenPeriod(asOfDate);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'FX_REVALUATION',
      sourceDocumentId: runNumber,
      sourceModule: 'manual',
      description: `إعادة تقييم أسعار الصرف كما في ${asOfDate.toISOString().slice(0, 10)}`,
      entryDate: asOfDate,
      data: {
        asOf: asOfDate.toISOString().slice(0, 10),
        arDebit, arCredit, apDebit, apCredit, fxDebit, fxCredit,
      },
    });
    if (!resolved) {
      throw new AccountingPostingError('Failed to post the FX revaluation journal entry.', 'autoPostDisabledOrAccountMissing');
    }
    const lines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
    const accountIds = [...new Set(lines.map((l) => l.accountId))];
    const accounts = await Promise.all(accountIds.map((aId) => accountingService.getById(aId)));
    await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'fx revaluation posting');

    return runBusinessTransaction({
      operation: async (ctx) => {
        // ── READ phase ──────────────────────────────────────────────────────
        // Every read this transaction performs must precede every write: the
        // real Firestore SDK throws on a `Transaction.get()` issued after a
        // write has been staged. The invoice reads therefore happen here,
        // alongside the period re-validation, and `upsertBalances` — which owns
        // its own read-then-write phase — comes last among the reads.
        //
        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, asOfDate);

        // Duplicate-run guard, INSIDE the transaction. The pre-transaction
        // query above can race a concurrent run; this read is on the run
        // document itself (deterministic id = the as-of date), so two runs for
        // the same date contend and the loser is refused instead of posting the
        // same difference twice.
        const runRef = ctx.docRef(COLLECTIONS.FX_REVALUATIONS, asOfDateKey);
        const existingRun = await ctx.get(runRef);
        if (existingRun.exists()) {
          throw new Error(
            `FX revaluation for ${asOfDateKey} has already been posted. `
            + 'Revaluing the same date again would double-book the adjustment.',
          );
        }

        const invoiceReads = await Promise.all(
          // `nextCarryingBase` rides along with the ref/snapshot rather than
          // being looked up in a Map keyed by `invoiceId`: an AR invoice and an
          // AP invoice are different documents in different collections, so
          // keying only by id would silently drop one of them if the two ids ever
          // collided. Carrying the value per-entry makes that impossible.
          revaluationByInvoice.map(async ({ kind, invoiceId, nextCarryingBase }) => {
            const ref = ctx.docRef(
              kind === 'AR' ? COLLECTIONS.CUSTOMER_INVOICES : COLLECTIONS.SUPPLIER_INVOICES,
              invoiceId,
            );
            return { kind, invoiceId, ref, snapshot: await ctx.get(ref), nextCarryingBase };
          }),
        );

        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

        // ── WRITE phase ─────────────────────────────────────────────────────
        // No ctx.get beyond this point.
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(asOfDate),
          status: 'posted' as JournalEntryStatus,
          periodId: period.id,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'manual',
          sourceDocumentId: runNumber,
          sourceDocumentType: 'fx_revaluation',
          description: `إعادة تقييم أسعار الصرف كما في ${asOfDate.toISOString().slice(0, 10)} (${valued.length} فاتورة)`,
          currency: resolved.currency,
          lines,
          totalDebit: lines.reduce((s, l) => s + l.debit, 0),
          totalCredit: lines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        // Persist each invoice's new carrying value in the SAME transaction as
        // the revaluation journal entry, so the two can never diverge: if the
        // entry rolls back, the invoices are untouched, and the next run
        // measures from the same value this one did.
        //
        // `revaluedBaseAmount` stores the UPLIFT only (carrying value minus the
        // transaction's own base amount), because that is the quantity
        // `getFxExposure` adds back to `balance x exchangeRate` to reconstruct
        // the carrying value on the next run.
        for (const { ref, snapshot, nextCarryingBase } of invoiceReads) {
          // `nextCarryingBase` came from this very entry, so it cannot be
          // `undefined`; guarded so the arithmetic below is never `NaN` if the
          // shape of `revaluationByInvoice` ever changes.
          if (!snapshot.exists() || nextCarryingBase === undefined) continue;
          const invoice = snapshot.data() as { balance: number; exchangeRate?: number };
          const bookedBase = round(invoice.balance * (invoice.exchangeRate ?? 1));
          ctx.update(ref, {
            revaluedBaseAmount: round(nextCarryingBase - bookedBase),
            // The balance this uplift belongs to. Without it the uplift is an
            // absolute figure that outlives the balance it was computed for: a
            // later partial payment shrinks `balance x rate` but not the uplift,
            // so the carrying value would be overstated on the next run.
            revaluedBalance: invoice.balance,
            updatedAt: Timestamp.now(),
          });
        }
        const runData = {
          runNumber,
          asOf: Timestamp.fromDate(asOfDate),
          asOfDate: asOfDateKey,
          revaluedInvoices: valued.length,
          skippedCurrencies,
          arGain, arLoss, apGain, apLoss,
          netUnrealized,
          postedEntryId: jeRef.id,
          createdBy: ctx.userId,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
        };
        ctx.set(runRef, runData);
        ctx.addAuditEntry('FX_REVALUATION_POSTED', COLLECTIONS.FX_REVALUATIONS, runRef.id, {
          runNumber, asOf: asOfDate.toISOString(), revaluedInvoices: valued.length, netUnrealized,
        });
        return { id: runRef.id, ...runData } as FxRevaluation;
      },
      audit: {
        action: 'FX_REVALUATION_POSTED',
        resource: COLLECTIONS.FX_REVALUATIONS,
        resourceId: (r) => r.id,
        metadata: { runNumber, netUnrealized, revaluedInvoices: valued.length },
      },
    });
  }
}

export const fxRevaluationService = new FxRevaluationService();
