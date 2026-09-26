import { Timestamp, doc } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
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

    const entryNumber = await documentNumberService.next('JE');
    const runNumber = await documentNumberService.next('FV');
    const period = await fiscalPeriodService.requireOpenPeriod(asOfDate);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'FX_REVALUATION',
      sourceDocumentId: runNumber,
      sourceModule: 'manual',
      description: `FX revaluation as of ${asOfDate.toISOString().slice(0, 10)}`,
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

    return runBusinessTransaction({
      operation: async (ctx) => {
        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, asOfDate);

        await accountBalanceService.upsertBalances(period.id, lines, accounts, ctx);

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
          description: `FX revaluation as of ${asOfDate.toISOString().slice(0, 10)} (${valued.length} invoices)`,
          currency: resolved.currency,
          lines,
          totalDebit: lines.reduce((s, l) => s + l.debit, 0),
          totalCredit: lines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        const runRef = doc(ctx.collectionRef(COLLECTIONS.FX_REVALUATIONS));
        const runData = {
          runNumber,
          asOf: Timestamp.fromDate(asOfDate),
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
