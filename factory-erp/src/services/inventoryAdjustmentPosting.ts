import { doc, Timestamp } from 'firebase/firestore';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingService, accountingSettingsService } from './AccountingService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { accountBalanceService } from './AccountBalanceService';
import { documentNumberService } from './DocumentNumberService';
import { resolvePostingAccounts, accountIdsOfLines } from './postingAccounts';
import { AccountingPostingError } from '../types/errors';
import { COLLECTIONS } from '../constants/collections';
import type { TransactionContext } from './TransactionContext';
import type { Account } from '../types/firebase/accounts';
import type { FiscalPeriod } from '../types/firebase/fiscal_periods';
import type { JournalEntryStatus, JournalLine } from '../types/firebase/journal_entries';

/**
 * Inventory-adjustment posting.
 *
 * A stock count or a write-off changes the VALUE of inventory, so it has to
 * reach the general ledger, not only `stock_levels` / `stock_movements`. The
 * three phases mirror the other atomic posting flows (production completion,
 * goods receipt):
 *
 *   1. `prepareInventoryAdjustment` (outside the transaction) resolves accounts,
 *      period, entry number and lines from a KNOWN amount;
 *   2. `readInventoryAdjustmentState` runs in the transaction's READ phase and
 *      re-validates the period and accounts, pre-reading the balance documents;
 *   3. `writeInventoryAdjustment` runs in the WRITE phase: balance upsert plus
 *      the posted journal entry, in the caller's transaction.
 *
 * The amount is computed by the caller from a pre-transaction read; the caller
 * must assert inside its transaction that the underlying quantity did not move
 * (as production completion does for its cost basis), or the entry would book
 * a value that no longer matches the stock.
 */

export interface PreparedInventoryAdjustment {
  sourceDocumentId: string;
  description: string;
  amount: number;
  entryDate: Date;
  entryNumber: string;
  period: FiscalPeriod;
  lines: JournalLine[];
  accounts: Array<Account | null>;
  currency: string;
}

/**
 * Resolve the journal entry for a signed inventory value change.
 *
 * `amount` is the value change: positive = stock found/gained, negative = stock
 * lost/written off. Returns `null` when there is nothing to post (a
 * sub-half-cent amount) so callers can keep a zero-value adjustment working
 * without an empty journal entry.
 *
 * Throws when accounting is not usable (auto-post off, no open period, no
 * configured accounts): a stock value change that silently fails to post is
 * exactly the drift this exists to remove.
 */
export async function prepareInventoryAdjustment(params: {
  amount: number;
  reference: string;
  sourceDocumentId: string;
  productName?: string;
  reason?: string;
  costCenterId?: string;
}): Promise<PreparedInventoryAdjustment | null> {
  const amount = Math.round(params.amount * 100) / 100;
  if (Math.abs(amount) < 0.005) return null;

  const settings = await accountingSettingsService.getSettings();
  if (!settings?.autoPostEnabled) {
    throw new Error(
      'Auto-posting is disabled. Enable it in Accounting Settings before adjusting stock value, or post the adjustment journal manually.',
    );
  }

  const entryDate = new Date();
  const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
  const description = `تسوية مخزون ${params.reference}`;

  const resolved = await accountingEventHandler.resolveEntry({
    eventType: 'INVENTORY_ADJUSTMENT',
    sourceDocumentId: params.sourceDocumentId,
    sourceModule: 'inventory',
    description,
    entryDate,
    data: {
      reference: params.reference,
      productName: params.productName,
      reason: params.reason,
      amount,
      costCenterId: params.costCenterId,
    },
  });
  if (!resolved) {
    throw new AccountingPostingError(
      'Failed to post the accounting journal entry for this stock adjustment. Configure the inventory and inventory-adjustment accounts in Accounting Settings.',
      'autoPostDisabledOrAccountMissing',
    );
  }

  const lines: JournalLine[] = resolved.lines.map((line, index) => ({ ...line, id: `line-${index + 1}` }));
  const accounts = await Promise.all(
    accountIdsOfLines(lines).map((accountId) => accountingService.getById(accountId)),
  );
  const entryNumber = await documentNumberService.next('JE');

  return {
    sourceDocumentId: params.sourceDocumentId,
    description,
    amount,
    entryDate,
    entryNumber,
    period,
    lines,
    accounts,
    currency: resolved.currency,
  };
}

/**
 * READ phase of the caller's transaction: re-validate the period and the
 * posting accounts, and pre-read every account-balance document the write will
 * touch (the real client SDK forbids reads after the first write).
 */
export async function readInventoryAdjustmentState(
  ctx: TransactionContext,
  prepared: PreparedInventoryAdjustment,
): Promise<{ balanceSnapshots: Map<string, unknown> }> {
  await fiscalPeriodService.requireOpenPeriodInTxn(ctx, prepared.period, prepared.entryDate);

  const balanceKeys = [
    ...new Set(prepared.lines.map((line) => `${line.accountId}_${prepared.period.id}`)),
  ];
  const balanceSnapshots = new Map<string, unknown>(
    await Promise.all(
      balanceKeys.map(async (key) => [key, await ctx.get(ctx.docRef(COLLECTIONS.ACCOUNT_BALANCES, key))] as const),
    ),
  );

  await resolvePostingAccounts(
    accountIdsOfLines(prepared.lines),
    (id) => accountingService.getById(id),
    'inventory adjustment',
  );

  return { balanceSnapshots };
}

/**
 * WRITE phase: upsert the account balances and write the posted journal entry
 * in the caller's transaction. Returns the journal entry id.
 */
export async function writeInventoryAdjustment(
  ctx: TransactionContext,
  prepared: PreparedInventoryAdjustment,
  balanceSnapshots: Map<string, unknown>,
): Promise<string> {
  await accountBalanceService.upsertBalancesBatch(
    [{ periodId: prepared.period.id, lines: prepared.lines }],
    prepared.accounts,
    ctx,
    balanceSnapshots as Parameters<typeof accountBalanceService.upsertBalancesBatch>[3],
  );

  const totalDebit = prepared.lines.reduce((sum, line) => sum + line.debit, 0);
  const totalCredit = prepared.lines.reduce((sum, line) => sum + line.credit, 0);
  const postedAt = Timestamp.now();
  const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));

  ctx.set(jeRef, {
    entryNumber: prepared.entryNumber,
    entryDate: Timestamp.fromDate(prepared.entryDate),
    status: 'posted' as JournalEntryStatus,
    sourceModule: 'inventory',
    sourceDocumentId: prepared.sourceDocumentId,
    sourceDocumentType: 'inventory_adjustment',
    description: prepared.description,
    currency: prepared.currency,
    lines: prepared.lines,
    totalDebit,
    totalCredit,
    periodId: prepared.period.id,
    postedBy: ctx.userId,
    postedAt,
    createdAt: postedAt,
    updatedAt: postedAt,
    deletedAt: undefined,
  });

  return jeRef.id;
}
