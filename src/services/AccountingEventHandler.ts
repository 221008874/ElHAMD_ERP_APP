import { journalService } from './JournalService';
// Imported from the validator's own module, not from JournalService: suites that
// replace JournalService wholesale would otherwise leave this undefined here.
import { assertValidJournalLines } from './journalValidation';
import { accountingService, accountingSettingsService } from './AccountingService';
import { resolveConfiguredBaseCurrency, resolveCurrencyConversion } from '../lib/currency';
import type { AccountingEvent } from '../types/firebase/accounting_events';
import type { AccountingSettings } from '../types/firebase';
import type { Account } from '../types/firebase/accounts';

type SalesAccountingLine = {
  totalPrice?: unknown;
  grossAmount?: unknown;
  discountAmount?: unknown;
  netAmount?: unknown;
  totalCost?: unknown;
  taxAmount?: unknown;
};

function salesNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function salesLineNet(line: SalesAccountingLine): number {
  const explicitNet = salesNumber(line.netAmount);
  if (explicitNet != null) return explicitNet;
  const gross = salesNumber(line.grossAmount) ?? salesNumber(line.totalPrice) ?? 0;
  return gross - (salesNumber(line.discountAmount) ?? 0);
}

function salesLineTax(line: SalesAccountingLine): number {
  return salesNumber(line.taxAmount) ?? 0;
}

/**
 * M11: a zero-amount posting is a meaningless document — two lines of 0/0 that
 * passes the "is it balanced?" check while adding nothing to any account and
 * showing up in the ledger as real activity. Production events fire on every
 * completion, and a completion can legitimately cost nothing (all components
 * free, no routing), so the guard lives here: a production event whose amount
 * is zero resolves to `null` and nothing is posted.
 *
 * Rounding-safe: amounts below half a cent are treated as zero, matching the
 * `0.005` threshold used for VAT elsewhere in this handler.
 */
function zeroAmount(amount: unknown): boolean {
  const value = salesNumber(amount) ?? 0;
  return Math.abs(value) < 0.005;
}

/**
 * A payroll total that is absent, non-numeric, or non-finite reads as zero.
 *
 * Deliberately NOT clamped at zero: a negative total is a real input error and
 * is caught by the balance assertion in `resolveEntry` and by
 * `assertValidJournalLines`, whereas silently flooring it would let a bad
 * payslip post a plausible-looking entry.
 */
function numberOrZero(value: unknown): number {
  return salesNumber(value) ?? 0;
}

/**
 * The application's rounding policy, used verbatim so FX conversion does not
 * introduce a second, different notion of a cent: round to 2 decimal places.
 */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * How a business event's monetary amounts relate to the base currency.
 *
 * `rate` is base-per-foreign, matching how `SupplierInvoice.exchangeRate` and
 * `CustomerInvoice.exchangeRate` are already defined and how
 * `AccountingReportService.getFxExposure` reads them ("FxRate stores
 * target-per-base; invoices book base-per-foreign").
 *
 * The rule itself now lives in `../lib/currency`, so document CREATION can
 * enforce the same invariant with `assertDocumentCurrency` instead of the two
 * disagreeing.
 */
export type { CurrencyConversion } from '../lib/currency';

/**
 * Convert resolved lines from their transaction currency into the base
 * currency the ledger is kept in.
 *
 * Amounts are converted, never re-derived: the original foreign amount stays on
 * the source document and the transaction-time rate is carried alongside the
 * entry for provenance, which is what lets `getFxExposure` compute the
 * subsequent, incremental revaluation instead of a second full translation.
 *
 * Rounding: each amount is rounded to 2dp using the same policy the rest of
 * this handler already uses. Because the two sides of a balanced entry are
 * rounded independently, a sub-cent residual can appear that did not exist in
 * the foreign currency. `firestore.rules` requires `totalDebit == totalCredit`
 * exactly, so the residual is absorbed on the largest line of the short side
 * (never by negating an amount) — a documented, deterministic adjustment rather
 * than a silent one.
 */
function convertLinesToBase<T extends { debit: number; credit: number }>(
  lines: T[],
  rate: number,
): T[] {
  if (rate === 1) return lines;
  const converted = lines.map((l) => ({
    ...l,
    debit: round2(l.debit * rate),
    credit: round2(l.credit * rate),
  }));

  const totalDebit = converted.reduce((s, l) => s + l.debit, 0);
  const totalCredit = converted.reduce((s, l) => s + l.credit, 0);
  const residual = totalDebit - totalCredit;
  if (residual === 0) return converted;

  // Absorb on the largest line of the SHORT side, which is why the adjustment
  // is added to (never subtracted from) an amount: no leg can be driven
  // negative by a rounding residual. The exact float difference is used and only
  // the result is rounded, so a pure float-epsilon residual (10.05 x 3 summing
  // to 30.150000000000002 against a 30.15 credit) is cleaned up to 30.15 rather
  // than being rounded away to zero and leaving the entry unbalanced.
  const key: 'debit' | 'credit' = residual > 0 ? 'credit' : 'debit';
  let target = 0;
  for (let i = 1; i < converted.length; i += 1) {
    if (Math.abs(converted[i]![key]) > Math.abs(converted[target]![key])) target = i;
  }
  return converted.map((l, i) => (
    i === target ? { ...l, [key]: round2(l[key] + residual) } : l
  ));
}

/**
 * AccountingEventHandler — processes AccountingEvents and posts Journal Entries.
 *
 * Business modules emit events; this handler resolves accounts from
 * AccountingSettings and builds the journal entry lines. Account mappings
 * can be changed in Accounting Settings without modifying any business
 * module code.
 */
class AccountingEventHandler {
  private static instance: AccountingEventHandler;
  private constructor() {}
  static getInstance(): AccountingEventHandler {
    if (!AccountingEventHandler.instance) AccountingEventHandler.instance = new AccountingEventHandler();
    return AccountingEventHandler.instance;
  }

  /**
   * Process an accounting event and post a journal entry.
   *
   * Returns `null` only when no posting is expected:
   * - auto-posting is disabled, or
   * - the line builder determines no accounting applies (no-lines).
   *
   * Any posting failure (closed/locked period, account resolution, balance
   * update, etc.) is thrown so the business operation fails loudly instead of
   * silently marking a document posted without a journal entry.
   */
  async emit(event: AccountingEvent): Promise<string | null> {
    // Idempotency guard: `emit` is createDraft + postEntry in two transactions,
    // so a retry after a partial failure (or a crash between them) would post
    // the same source document a second time. An existing POSTED entry for this
    // source + event type is returned instead. This narrows the retry window; it
    // cannot serialise two first-time callers running concurrently -- callers
    // that must be fully atomic post inside their own transaction (postInvoice,
    // postPayment, ...) rather than through emit.
    const existingEntries = await journalService.getEntriesBySource(event.sourceDocumentId);
    const alreadyPosted = existingEntries.find(
      (entry) => entry.status === 'posted'
        && entry.sourceDocumentType === event.eventType.toLowerCase(),
    );
    if (alreadyPosted) return alreadyPosted.id;

    const resolved = await this.resolveEntry(event);
    if (!resolved) return null;

    const entry = await journalService.createDraft({
      entryDate: event.entryDate,
      sourceModule: event.sourceModule,
      sourceDocumentId: event.sourceDocumentId,
      sourceDocumentType: event.eventType.toLowerCase(),
      description: event.description,
      lines: resolved.lines,
    });

    await journalService.postEntry(entry.id);
    return entry.id;
  }

  /**
   * Resolve an accounting event into journal lines + currency — the same
   * resolution `emit` performs, without creating/posting anything.
   *
   * Returns `null` when no posting is expected (auto-posting disabled or the
   * line builder determines no accounting applies). The resolved lines do NOT
   * carry ids — callers that post inside their own transaction assign them
   * (e.g. `line-N`) so they can embed the journal entry atomically.
   *
   * Concurrent-safe: settings and accounts are read non-transactionally
   * (configuration data), matching `emit`'s previous behavior exactly.
   */
  private applyCostCenter(
    lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>,
    costCenterId: unknown,
  ): typeof lines {
    const cc = typeof costCenterId === 'string' && costCenterId.trim() ? costCenterId.trim() : null;
    if (!cc) return lines;
    return lines.map((l) => ({
      ...l,
      dimensions: { ...(l.dimensions ?? {}), costCenterId: cc },
    }));
  }

  async resolveEntry(event: AccountingEvent): Promise<{
    lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>;
    currency: string;
    /**
     * Provenance for a converted entry, so the journal records what it was
     * converted FROM and AT rather than only the base result. Undefined for a
     * base-currency event, in which case the entry needs no FX annotation.
     */
    foreignCurrency?: string;
    exchangeRate?: number;
  } | null> {
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) return null;

    const accountCache = new Map<string, Account>();
    const resolveAccount = async (id: string): Promise<Account> => {
      if (accountCache.has(id)) return accountCache.get(id)!;
      const acc = await accountingService.getById(id);
      if (!acc) throw new Error(`Account not found: ${id}`);
      accountCache.set(id, acc);
      return acc;
    };

    const rawLines = await this.buildLines(event, settings, resolveAccount);
    if (!rawLines) return null;
    const costCentred = this.applyCostCenter(rawLines as unknown as Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string; dimensions?: Record<string, string> }>, (event.data as Record<string, unknown>).costCenterId);

    // The ledger is single-currency. Every posting is expressed in the base
    // currency from accounting settings, so the entry's `currency` is the base
    // currency -- and a foreign-currency source document is converted HERE,
    // once, at its transaction-time rate, before anything is written. Doing it
    // at this single choke point (rather than inside each of the ~20 line
    // builders) is what makes it impossible for a new event type to forget.
    // Resolved through the shared accessor rather than `settings.currency ?? 'SAR'`:
    // the fallback stamped every journal entry in an unconfigured ledger with the
    // Saudi Riyal. An empty base here is not papered over — `resolveCurrencyConversion`
    // then treats any DECLARED currency as foreign and demands a rate, which is the
    // safe direction to fail in.
    const baseCurrency = resolveConfiguredBaseCurrency(settings) ?? '';
    const conversion = resolveCurrencyConversion(event.data, baseCurrency);
    const lines = convertLinesToBase(costCentred, conversion.rate);

    // PHASE 4: the auto-posted inline entries (postInvoice, postPayment,
    // postGoodsReceipt, completeDelivery) write their journal document directly
    // and never pass through JournalService.createDraft, so this is the ONLY point
    // where their lines can be structurally validated. Routing them through the
    // same exported validator as the manual paths means an automatic posting
    // cannot produce a malformed or unbalanced entry that a manual one is
    // refused. The balance check is therefore enforced at the single funnel every
    // posting passes through, not only on the two draft methods.
    assertValidJournalLines(
      lines as unknown as Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number }>,
      `resolveEntry:${event.eventType}`,
    );

    if (conversion.rate === 1) {
      return { lines, currency: baseCurrency };
    }
    return {
      lines,
      currency: baseCurrency,
      foreignCurrency: conversion.foreignCurrency!,
      exchangeRate: conversion.rate,
    };
  }

  private async buildLines(
    event: AccountingEvent,
    settings: AccountingSettings,
    resolveAccount: (id: string) => Promise<Account>,
  ): Promise<Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string }> | null> {
    const d = event.data;

    switch (event.eventType) {
      case 'PURCHASE_RECEIPT':
        return this.purchaseReceipt(d, settings, resolveAccount);
      case 'PURCHASE_RETURN':
        return this.purchaseReturn(d, settings, resolveAccount);
      case 'SUPPLIER_INVOICE':
        return this.supplierInvoice(d, settings, resolveAccount);
      case 'CUSTOMER_INVOICE':
        return this.customerInvoice(d, settings, resolveAccount);
      case 'CREDIT_NOTE_AP':
        return this.creditNoteAp(d, settings, resolveAccount);
      case 'CREDIT_NOTE_AR':
        return this.creditNoteAr(d, settings, resolveAccount);
      case 'FX_REVALUATION':
        return this.fxRevaluation(d, settings, resolveAccount);
      case 'PAYMENT_PAYABLE':
        return this.paymentPayable(d, settings, resolveAccount);
      case 'PAYMENT_RECEIVABLE':
        return this.paymentReceivable(d, settings, resolveAccount);
      case 'PAYMENT_REVERSAL':
        return this.paymentReversal(d, settings, resolveAccount);
      case 'SALES_DELIVERY':
        return this.salesDelivery(d, settings, resolveAccount);
      case 'SALES_RETURN':
        return this.salesReturn(d, settings, resolveAccount);
      case 'MATERIAL_ISSUE':
        return this.materialIssue(d, settings, resolveAccount);
      case 'LABOR_ABSORPTION':
        return this.laborAbsorption(d, settings, resolveAccount);
      case 'OVERHEAD_ABSORPTION':
        return this.overheadAbsorption(d, settings, resolveAccount);
      case 'FINISHED_GOODS_RECEIPT':
        return this.finishedGoodsReceipt(d, settings, resolveAccount);
      case 'PRODUCTION_VARIANCE':
        return this.productionVariance(d, settings, resolveAccount);
      case 'PRODUCTION_SCRAP':
        return this.productionScrap(d, settings, resolveAccount);
      case 'ASSET_ACQUISITION':
        return this.assetAcquisition(d, settings, resolveAccount);
      case 'ASSET_DISPOSAL':
        return this.assetDisposal(d, settings, resolveAccount);
      case 'DEPRECIATION':
        return this.depreciation(d, settings, resolveAccount);
      case 'PAYROLL_RUN':
        return this.payrollRun(d, settings, resolveAccount);
      case 'INVENTORY_ADJUSTMENT':
        return this.inventoryAdjustment(d, settings, resolveAccount);
      default:
        return null;
    }
  }

  // ── Inventory Adjustment: value change from a count or write-off ───
  //
  // A stock adjustment changes the VALUE of inventory, so it belongs in the
  // ledger exactly like a receipt or an issue:
  //   gain (amount > 0):  Dr Inventory / Cr Inventory Adjustment
  //   loss (amount < 0):  Dr Inventory Adjustment / Cr Inventory
  //
  // Before this existed, approving a stocktake or writing stock off moved
  // `stock_levels` and `stock_movements` only: the inventory account in the GL
  // kept its old balance forever and the inventory valuation report drifted from
  // the physical count with nothing to reconcile it.
  private async inventoryAdjustment(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const invId = s.defaultInventoryAccountId;
    const adjId = s.defaultInventoryAdjustmentAccountId;
    if (!invId || !adjId) return null;

    const amount = typeof d.amount === 'number' && Number.isFinite(d.amount) ? d.amount : 0;
    if (zeroAmount(amount)) return null;

    const invAcc = await r(invId);
    const adjAcc = await r(adjId);
    const reference = String(d.reference ?? '');
    const productName = String(d.productName ?? '');
    const reason = String(d.reason ?? '');
    const label = [reference, productName].filter(Boolean).join(' - ');
    const suffix = reason ? ` (${reason})` : '';

    if (amount > 0) {
      return [
        { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: amount, credit: 0, description: `زيادة مخزون ${label}` },
        { accountId: adjId, accountCode: adjAcc.code, accountName: adjAcc.name, debit: 0, credit: amount, description: `تسوية مخزنية ${label}${suffix}` },
      ];
    }
    const abs = Math.abs(amount);
    return [
      { accountId: adjId, accountCode: adjAcc.code, accountName: adjAcc.name, debit: abs, credit: 0, description: `تسوية مخزنية ${label}${suffix}` },
      { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: 0, credit: abs, description: `نقص مخزون ${label}` },
    ];
  }

  // ── Purchase Receipt: Dr Inventory / Cr Accounts Payable ──────────
  private async purchaseReceipt(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {    const invId = s.defaultInventoryAccountId;
    const apId = s.defaultPayablesAccountId;
    if (!invId || !apId) return null;

    const items = d.items as Array<{ productName: string; quantity: number; unitCost: number; totalCost: number }>;
    const invAcc = await r(invId);
    const apAcc = await r(apId);

    const lines = items.map((item) => ({
      accountId: invId, accountCode: invAcc.code, accountName: invAcc.name,
      debit: item.totalCost, credit: 0,
      description: `${d.grNumber} - ${item.productName} (${item.quantity} × ${item.unitCost})`,
    }));

    const apTotal = items.reduce((sum, i) => sum + i.totalCost, 0);
    lines.push({
      accountId: apId, accountCode: apAcc.code, accountName: apAcc.name,
      debit: 0, credit: apTotal,
      description: `استلام بضائع ${d.grNumber} - ${d.supplierName}`,
    });
    return lines;
  }

  // ── Purchase Return (supplier debit memo): Dr Accounts Payable / Cr Inventory ──
  private async purchaseReturn(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const invId = s.defaultInventoryAccountId;
    const apId = s.defaultPayablesAccountId;
    if (!invId || !apId) return null;

    const items = d.items as Array<{ productName: string; quantity: number; unitCost: number; totalCost: number }>;
    const invAcc = await r(invId);
    const apAcc = await r(apId);

    const total = items.reduce((sum, i) => sum + i.totalCost, 0);
    const returnNo = d.returnNumber as string;
    const supplierName = d.supplierName as string;
    return [
      {
        accountId: apId, accountCode: apAcc.code, accountName: apAcc.name,
        debit: total, credit: 0,
        description: `إرجاع مشتريات ${returnNo} - ${supplierName}`,
      },
      ...items.map((item) => ({
        accountId: invId, accountCode: invAcc.code, accountName: invAcc.name,
        debit: 0, credit: item.totalCost,
        description: `${returnNo} - ${item.productName} (${item.quantity} × ${item.unitCost})`,
      })),
    ];
  }

  // ── Credit Note AP (supplier): Dr AP / Cr Inventory + Cr VAT receivable ──
  private async creditNoteAp(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const apId = s.defaultPayablesAccountId;
    const invId = s.defaultInventoryAccountId;
    if (!apId || !invId) return null;
    const amount = (d.total as number) ?? (d.amount as number) ?? 0;
    const tax = (d.taxAmount as number) ?? 0;
    const vatId = s.defaultVatReceivableAccountId;
    if (tax > 0.005 && !vatId) return null;
    const apAcc = await r(apId);
    const invAcc = await r(invId);
    const vatAcc = vatId && tax > 0.005 ? await r(vatId) : null;
    const creditNo = d.creditNoteNumber as string;
    const counterpartyName = d.counterpartyName as string;
    const lines = [
      { accountId: apId, accountCode: apAcc.code, accountName: apAcc.name, debit: amount, credit: 0, description: `إشعار دائن ${creditNo} - ${counterpartyName}` },
      { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: 0, credit: amount - tax, description: `عكس إشعار دائن ${creditNo}` },
    ];
    if (vatAcc && vatId) {
      lines.push({ accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name, debit: 0, credit: tax, description: `عكس ضريبة القيمة المضافة على إشعار دائن ${creditNo}` });
    }
    return lines;
  }

  // ── Credit Note AR (customer): Dr Revenue + Dr VAT payable / Cr AR ──
  private async creditNoteAr(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const arId = s.defaultReceivablesAccountId;
    const revId = s.defaultRevenueAccountId;
    if (!arId || !revId) return null;
    const amount = (d.total as number) ?? (d.amount as number) ?? 0;
    const tax = (d.taxAmount as number) ?? 0;
    const vatId = s.defaultVatPayableAccountId;
    if (tax > 0.005 && !vatId) return null;
    const arAcc = await r(arId);
    const revAcc = await r(revId);
    const vatAcc = vatId && tax > 0.005 ? await r(vatId) : null;
    const creditNo = d.creditNoteNumber as string;
    const counterpartyName = d.counterpartyName as string;
    const lines = [
      { accountId: revId, accountCode: revAcc.code, accountName: revAcc.name, debit: amount - tax, credit: 0, description: `إشعار دائن ${creditNo} - ${counterpartyName}` },
      { accountId: arId, accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: amount, description: `عكس إشعار دائن ${creditNo}` },
    ];
    if (vatAcc && vatId) {
      lines.splice(1, 0, { accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name, debit: tax, credit: 0, description: `عكس ضريبة القيمة المضافة على إشعار دائن ${creditNo}` });
    }
    return lines;
  }

  // ── FX Revaluation: aggregate unrealized gain/loss vs AR/AP/FX accounts ──
  private async fxRevaluation(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const arId = s.defaultReceivablesAccountId;
    const apId = s.defaultPayablesAccountId;
    const fxId = s.defaultExchangeGainLossAccountId;
    if (!arId || !apId || !fxId) return null;
    const arAcc = await r(arId);
    const apAcc = await r(apId);
    const fxAcc = await r(fxId);
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const asOf = d.asOf as string;
    const lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description: string }> = [];
    const push = (accountId: string, accountCode: string, accountName: string, debit: number, credit: number, description: string) => {
      if (debit > 0.005 || credit > 0.005) lines.push({ accountId, accountCode, accountName, debit, credit, description });
    };
    push(arId, arAcc.code, arAcc.name, num(d.arDebit), num(d.arCredit), `FX revaluation AR ${asOf}`);
    push(apId, apAcc.code, apAcc.name, num(d.apDebit), num(d.apCredit), `FX revaluation AP ${asOf}`);
    push(fxId, fxAcc.code, fxAcc.name, num(d.fxDebit), num(d.fxCredit), `FX revaluation gain/loss ${asOf}`);
    if (lines.length === 0) return null;
    return lines;
  }

  // ── Supplier Invoice: Dr Inventory (net) + Dr VAT receivable / Cr AP (gross) ──
  private async supplierInvoice(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const invId = s.defaultInventoryAccountId;
    const apId = s.defaultPayablesAccountId;
    if (!invId || !apId) return null;

    const lines = d.lines as Array<{ productName: string; quantity: number; unitPrice: number; totalPrice: number; taxAmount?: number }>;
    const taxTotal = lines.reduce((sum, l) => sum + (l.taxAmount ?? 0), 0);
    const vatId = s.defaultVatReceivableAccountId;
    if (taxTotal > 0.005 && !vatId) return null;
    const invAcc = await r(invId);
    const apAcc = await r(apId);
    const vatAcc = vatId && taxTotal > 0.005 ? await r(vatId) : null;

    const invLines = lines.map((line) => ({
      accountId: invId, accountCode: invAcc.code, accountName: invAcc.name,
      debit: line.totalPrice, credit: 0,
      description: `${d.invoiceNumber} - ${line.productName} (${line.quantity} × ${line.unitPrice})`,
    }));
    if (vatAcc && vatId) {
      invLines.push({
        accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name,
        debit: Math.round(taxTotal * 100) / 100, credit: 0,
        description: `فاتورة مورد ${d.invoiceNumber} - ضريبة القيمة المضافة على المشتريات`,
      });
    }

    const total = d.total as number;
    invLines.push({
      accountId: apId, accountCode: apAcc.code, accountName: apAcc.name,
      debit: 0, credit: total,
      description: `فاتورة مورد ${d.invoiceNumber} - ${d.supplierName}`,
    });
    return invLines;
  }

  // ── Customer Invoice: Dr AR / Cr Revenue / Cr VAT Output ─────────────────
  //
  // The AR-side counterpart of `supplierInvoice`, and the event that makes a
  // DELIVERY-LESS customer invoice a real accounting document.
  //
  // Recognising AR used to be delegated entirely to `SALES_DELIVERY`: a delivery
  // posted `Dr AR / Cr Revenue`, and `CustomerInvoiceService.postInvoice` merely
  // LINKED the invoice to that entry. A customer invoice created without a
  // delivery therefore had no way to reach the ledger at all — it flipped
  // `draft -> posted` with `postedEntryId` undefined, so revenue, VAT and AR
  // were never recognised, while AR aging and `assertInvoiceSettleable` both
  // treated the balance as a real receivable that cash could be banked against.
  // Trial Balance and AR Aging then disagreed permanently, and the only symptom
  // was the absence of a "journal entry" link in the details drawer.
  //
  // Amounts come from the invoice's OWN computed totals rather than being
  // re-derived from lines, because `CustomerInvoiceService` is the authority for
  // `total = subtotal - discount + tax` — it also owns discount handling, which
  // a line-level copy would have to duplicate, and duplicate wrongly:
  //
  //   Dr AR         total    = subtotal - discount + tax
  //   Cr Revenue    netSales = subtotal - discount
  //   Cr VAT Output taxTotal
  //
  // which balances by construction. A DELIVERY-linked invoice still resolves to
  // the delivery's entry instead, so revenue is recognised once and only once.
  private async customerInvoice(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const arId = s.defaultReceivablesAccountId;
    const revId = s.defaultRevenueAccountId;
    if (!arId || !revId) return null;

    const subtotal = salesNumber(d.subtotal);
    const discountTotal = salesNumber(d.discountTotal) ?? 0;
    const taxTotal = salesNumber(d.taxTotal) ?? 0;
    const total = salesNumber(d.total);
    if (subtotal === null || total === null) return null;

    // A discount reduces revenue; it is neither a negative expense nor a contra
    // receivable. Deriving net sales from the two stored totals makes the entry
    // balance by construction rather than by trusting a third figure.
    const netSales = Math.round((subtotal - discountTotal) * 100) / 100;
    // The VAT account is only required when there IS tax. A VAT-bearing invoice
    // with no VAT account configured returns null, and the caller throws — the
    // tax must not be silently dropped from the ledger.
    const vatId = s.defaultVatPayableAccountId;
    if (taxTotal > 0.005 && !vatId) return null;

    const arAcc = await r(arId);
    const revAcc = await r(revId);
    const vatAcc = vatId && taxTotal > 0.005 ? await r(vatId) : null;

    const invoiceNumber = (d.invoiceNumber as string) ?? '';
    const customerName = (d.customerName as string) ?? '';
    const lines = [
      { accountId: arId, accountCode: arAcc.code, accountName: arAcc.name, debit: total, credit: 0, description: `ذمم مدينة - فاتورة ${invoiceNumber} - ${customerName}` },
      { accountId: revId, accountCode: revAcc.code, accountName: revAcc.name, debit: 0, credit: netSales, description: `إيراد مبيعات - فاتورة ${invoiceNumber}` },
    ];
    if (vatAcc && vatId) {
      lines.push({
        accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name,
        debit: 0, credit: Math.round(taxTotal * 100) / 100,
        description: `ضريبة القيمة المضافة على المبيعات - فاتورة ${invoiceNumber}`,
      });
    }
    return lines;
  }

  // ── Payment Payable: Dr Accounts Payable / Cr Cash-Bank ──────────
  private async paymentPayable(d: Record<string, unknown>, _s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const accountId = d.accountId as string;
    const counterpartyAccountId = d.counterpartyAccountId as string;
    if (!accountId || !counterpartyAccountId) return null;

    const cashAcc = await r(accountId);
    const apAcc = await r(counterpartyAccountId);
    const amount = d.amount as number;

    return [
      { accountId: counterpartyAccountId, accountCode: apAcc.code, accountName: apAcc.name, debit: amount, credit: 0, description: `دفعة إلى ${d.counterpartyName}` },
      { accountId, accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: amount, description: `دفعة إلى ${d.counterpartyName}` },
    ];
  }

  // ── Payment Receivable: Dr Cash-Bank / Cr Accounts Receivable ──────
  private async paymentReceivable(d: Record<string, unknown>, _s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const accountId = d.accountId as string;
    const counterpartyAccountId = d.counterpartyAccountId as string;
    if (!accountId || !counterpartyAccountId) return null;

    const cashAcc = await r(accountId);
    const arAcc = await r(counterpartyAccountId);
    const amount = d.amount as number;

    return [
      { accountId, accountCode: cashAcc.code, accountName: cashAcc.name, debit: amount, credit: 0, description: `دفعة من ${d.counterpartyName}` },
      { accountId: counterpartyAccountId, accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: amount, description: `دفعة من ${d.counterpartyName}` },
    ];
  }

  // ── Payment Reversal: swaps debit/credit of the original payment ──
  private async paymentReversal(d: Record<string, unknown>, _s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const accountId = d.accountId as string;
    const counterpartyAccountId = d.counterpartyAccountId as string;
    if (!accountId || !counterpartyAccountId) return null;

    const cashAcc = await r(accountId);
    const counterAcc = await r(counterpartyAccountId);
    const amount = d.amount as number;
    const direction = d.direction as string;
    const counterpartyName = d.counterpartyName as string;

    if (direction === 'payable') {
      // Reversing a payable payment: original was Dr AP / Cr Cash → reversal is Dr Cash / Cr AP
      return [
        { accountId, accountCode: cashAcc.code, accountName: cashAcc.name, debit: amount, credit: 0, description: `عكس دفعة إلى ${counterpartyName}` },
        { accountId: counterpartyAccountId, accountCode: counterAcc.code, accountName: counterAcc.name, debit: 0, credit: amount, description: `عكس دفعة إلى ${counterpartyName}` },
      ];
    }
    // Reversing a receivable payment: original was Dr Cash / Cr AR → reversal is Dr AR / Cr Cash
    return [
      { accountId: counterpartyAccountId, accountCode: counterAcc.code, accountName: counterAcc.name, debit: amount, credit: 0, description: `عكس دفعة من ${counterpartyName}` },
      { accountId, accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: amount, description: `عكس دفعة من ${counterpartyName}` },
    ];
  }

  // ── Sales Delivery: Dr AR (net + VAT) / Cr Revenue (net) + Cr VAT payable + Dr COGS / Cr Inventory ──
  private async salesDelivery(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const arId = s.defaultReceivablesAccountId;
    const revId = s.defaultRevenueAccountId;
    const cogsId = s.defaultCostOfGoodsSoldAccountId;
    const invId = s.defaultInventoryAccountId;
    if (!arId || !revId || !cogsId || !invId) return null;

    const items = d.items as SalesAccountingLine[];
    const taxTotal = salesNumber(d.taxTotal) ?? items.reduce((sum, line) => sum + salesLineTax(line), 0);
    const vatId = s.defaultVatPayableAccountId;
    if (taxTotal > 0.005 && !vatId) return null;
    const arAcc = await r(arId);
    const revAcc = await r(revId);
    const cogsAcc = await r(cogsId);
    const invAcc = await r(invId);
    const vatAcc = vatId && taxTotal > 0.005 ? await r(vatId) : null;

    const receivablesTotal = items.reduce((sum, line) => sum + salesLineNet(line), 0);
    const cogsTotal = items.reduce((sum, line) => sum + (salesNumber(line.totalCost) ?? 0), 0);

    const lines = [
      { accountId: arId, accountCode: arAcc.code, accountName: arAcc.name, debit: Math.round((receivablesTotal + taxTotal) * 100) / 100, credit: 0, description: `تسليم ${d.deliveryNumber} - ${d.customerName}` },
      { accountId: revId, accountCode: revAcc.code, accountName: revAcc.name, debit: 0, credit: receivablesTotal, description: `إيراد مبيعات من ${d.soNumber}` },
    ];
    if (vatAcc && vatId) {
      lines.push({ accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name, debit: 0, credit: taxTotal, description: `تسليم ${d.deliveryNumber} - ضريبة القيمة المضافة على المبيعات` });
    }
    if (cogsTotal > 0.005) {
      // Only relieve inventory when there is a cost to relieve. A declared
      // zero-cost product legitimately produces no COGS/Inventory pair; writing
      // `Dr COGS 0 / Cr Inventory 0` instead put two meaningless lines in every
      // such entry and made a zero look like a computed figure.
      lines.push(
        { accountId: cogsId, accountCode: cogsAcc.code, accountName: cogsAcc.name, debit: cogsTotal, credit: 0, description: `تكلفة البضاعة المباعة لأمر ${d.soNumber}` },
        { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: 0, credit: cogsTotal, description: `تخفيض المخزون لأمر ${d.soNumber}` },
      );
    }
    return lines;
  }

  private async salesReturn(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const arId = s.defaultReceivablesAccountId;
    const revId = s.defaultRevenueAccountId;
    const cogsId = s.defaultCostOfGoodsSoldAccountId;
    const invId = s.defaultInventoryAccountId;
    if (!arId || !revId || !cogsId || !invId) return null;

    const items = d.items as SalesAccountingLine[];
    const taxTotal = salesNumber(d.taxTotal) ?? items.reduce((sum, line) => sum + salesLineTax(line), 0);
    const vatId = s.defaultVatPayableAccountId;
    if (taxTotal > 0.005 && !vatId) return null;
    const arAcc = await r(arId);
    const revAcc = await r(revId);
    const cogsAcc = await r(cogsId);
    const invAcc = await r(invId);
    const vatAcc = vatId && taxTotal > 0.005 ? await r(vatId) : null;

    const revenueTotal = items.reduce((sum, line) => sum + salesLineNet(line), 0);
    const grossTotal = Math.round((revenueTotal + taxTotal) * 100) / 100;
    const cogsTotal = items.reduce((sum, line) => sum + (salesNumber(line.totalCost) ?? 0), 0);
    const returnNo = d.returnNumber as string;
    const lines = [
      { accountId: revId, accountCode: revAcc.code, accountName: revAcc.name, debit: revenueTotal, credit: 0, description: `عكس إيراد إرجاع مبيعات ${returnNo}` },
      { accountId: arId, accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: grossTotal, description: `إرجاع مبيعات ${returnNo} - ${d.customerName}` },
    ];
    if (vatAcc && vatId) {
      lines.splice(1, 0, { accountId: vatId, accountCode: vatAcc.code, accountName: vatAcc.name, debit: taxTotal, credit: 0, description: `عكس ضريبة القيمة المضافة على إرجاع مبيعات ${returnNo}` });
    }
    if (cogsTotal > 0.005) {
      // Symmetric with the delivery path: no cost to reverse means no
      // inventory/COGS pair at all.
      lines.push(
        { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: cogsTotal, credit: 0, description: `إعادة مخزون إرجاع مبيعات ${returnNo} إلى المخزون` },
        { accountId: cogsId, accountCode: cogsAcc.code, accountName: cogsAcc.name, debit: 0, credit: cogsTotal, description: `عكس تكلفة البضاعة المباعة لإرجاع مبيعات ${returnNo}` },
      );
    }
    return lines;
  }

  // ── Material Issue: Dr WIP / Cr Inventory ─────────────────────────
  private async materialIssue(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const wipId = s.defaultWorkInProgressAccountId;
    const invId = s.defaultInventoryAccountId;
    if (!wipId || !invId) return null;
    if (zeroAmount(d.amount)) return null;

    const wipAcc = await r(wipId);
    const invAcc = await r(invId);
    const amount = d.amount as number;

    return [
      { accountId: wipId, accountCode: wipAcc.code, accountName: wipAcc.name, debit: amount, credit: 0, description: `صرف مواد - ${d.orderNumber}` },
      { accountId: invId, accountCode: invAcc.code, accountName: invAcc.name, debit: 0, credit: amount, description: `صرف مواد - ${d.orderNumber}` },
    ];
  }

  // ── Payroll Run: Dr Salary Expense / Cr Payroll Payable (+ employer share)
  //
  // One entry per approved run. The expense side is SPLIT BY ACCOUNT: each
  // employee names the salary-expense account their gross is charged to, so a
  // factory running both direct labour and administrative staff posts two
  // expense debits in the SAME entry rather than picking one company-wide
  // account and mis-booking whichever group did not match it.
  //
  // The run carries three totals the caller has already computed:
  //
  //   netPayable        the cash the company owes employees   -> Cr payable
  //   employeeInsurance withheld from the employee           -> Cr payable
  //   employerInsurance the employer's own share            -> Dr benefits
  //
  // The employee deduction is a CREDIT to the same payable account, not a
  // separate expense: the money was never part of the company's cost, it is
  // being held on the employee's behalf until it is remitted. Only the employer
  // share is an additional cost, and only that one is debited to an expense.
  //
  //   Dr  Salary expense (per account)  gross (netPayable + employeeInsurance)
  //   Dr  Employee benefits             employerInsurance
  //   Cr  Payroll payable               netPayable + employeeInsurance
  //
  // `expenseByAccount` is the pre-grouped split; the caller has already summed
  // `netPay + employeeInsurance` per account, so the debits sum to the same
  // gross the single-account version posted. This builder therefore validates
  // the split against `netPayable + employeeInsurance` rather than recomputing
  // it — if the two ever disagree, the entry is refused instead of posted with
  // debits that do not match the credits.
  //
  // The employer line is OMITTED ENTIRELY (not written as zero) when no
  // employer rate is configured, so an unconfigured deployment posts a clean
  // gross-to-net entry instead of a meaningless zero row.
  private async payrollRun(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const payableId = s.defaultPayrollPayableAccountId;
    const benefitsId = s.defaultPayrollBenefitsExpenseAccountId;
    if (!payableId) return null;

    const netPayable = numberOrZero(d.netPayable);
    const employeeInsurance = numberOrZero(d.employeeInsurance);
    const employerInsurance = numberOrZero(d.employerInsurance);
    const gross = netPayable + employeeInsurance;
    if (gross <= 0) return null;

    // Normalise + validate the split BEFORE any write. Accepting only the
    // documented shape means a malformed `data` payload cannot produce a partial
    // entry that silently debits less than the payable it credits.
    const splits: Array<{ accountId: string; costCenterId?: string; amount: number }> = [];
    const rawSplits = d.expenseByAccount;
    if (Array.isArray(rawSplits)) {
      for (const raw of rawSplits) {
        if (!raw || typeof raw !== 'object') continue;
        const rec = raw as Record<string, unknown>;
        const accountId = typeof rec.accountId === 'string' ? rec.accountId.trim() : '';
        const costCenterId = typeof rec.costCenterId === 'string' ? rec.costCenterId.trim() : '';
        const amount = numberOrZero(rec.amount);
        if (!accountId || amount <= 0) continue;
        splits.push({ accountId, ...(costCenterId ? { costCenterId } : {}), amount });
      }
    }
    if (splits.length === 0) {
      // No per-account split supplied. Fall back to the company-wide payroll
      // expense account so a caller that has not adopted per-employee accounts
      // keeps posting exactly as it did before this field existed — the
      // failure mode stays "settings not configured", never "silently the wrong
      // employee".
      const fallbackId = s.defaultPayrollExpenseAccountId;
      if (!fallbackId) return null;
      splits.push({ accountId: fallbackId, amount: gross });
    }

    const runNumber = typeof d.runNumber === 'string' ? d.runNumber : '';

    const lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string }> = [];
    let splitTotal = 0;
    for (const split of splits) {
      const acc = await r(split.accountId);
      const amount = round2(split.amount);
      splitTotal = round2(splitTotal + amount);
      lines.push({
        accountId: split.accountId,
        accountCode: acc.code,
        accountName: acc.name,
        debit: amount,
        credit: 0,
        description: `كشف رواتب ${runNumber} — الرواتب الإجمالية`,
        // Per-employee cost centre, aggregated by the caller into one split per
        // (account, centre). Without this dimension the payroll never appears in
        // a cost-centre-filtered report, even though the employee carries one.
        ...(split.costCenterId ? { dimensions: { costCenterId: split.costCenterId } } : {}),
      });
    }

    // The credit side is authoritative, so the debit side must add up to it. A
    // mismatch here means the caller's per-account grouping disagrees with the
    // run totals — an unbalanced entry is refused by `assertValidJournalLines`
    // anyway, but failing here names the actual cause.
    if (Math.abs(splitTotal - gross) > 0.005) {
      throw new Error(
        `Payroll run ${runNumber}: per-account salary expense (${splitTotal}) does not match `
        + `gross payroll (${gross}). The split is out of sync with the run totals.`,
      );
    }

    const payableAcc = await r(payableId);

    // The employer share needs BOTH its rate AND an expense account to debit.
    // When the rate is non-zero but the account is unset, crediting it anyway
    // would build an entry whose credits exceed its debits by the employer
    // share — unbalanced. `PayrollService.approveRun` refuses that configuration
    // up front, so this is belt to those braces: credit only what was actually
    // debited, so the lines balance by construction on every reachable path.
    let employerShareOnEntry = 0;
    if (employerInsurance > 0 && benefitsId) {
      const benefitsAcc = await r(benefitsId);
      employerShareOnEntry = employerInsurance;
      lines.push({
        accountId: benefitsId,
        accountCode: benefitsAcc.code,
        accountName: benefitsAcc.name,
        debit: employerInsurance,
        credit: 0,
        description: `كشف رواتب ${runNumber} — حصة صاحب العمل من الاشتراكات`,
      });
    }

    lines.push({
      accountId: payableId,
      accountCode: payableAcc.code,
      accountName: payableAcc.name,
      debit: 0,
      credit: gross + employerShareOnEntry,
      description: employeeInsurance > 0
        ? `Payroll ${runNumber} net pay and withheld contributions`
        : `Payroll ${runNumber} net pay`,
    });

    return lines;
  }

  // ── Labor Absorption: Dr WIP / Cr Labor Clearing ──────────────────
  private async laborAbsorption(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const wipId = s.defaultWorkInProgressAccountId;
    const lcId = s.defaultLaborClearingAccountId;
    if (!wipId || !lcId) return null;
    if (zeroAmount(d.amount)) return null;

    const wipAcc = await r(wipId);
    const lcAcc = await r(lcId);
    const amount = d.amount as number;

    return [
      { accountId: wipId, accountCode: wipAcc.code, accountName: wipAcc.name, debit: amount, credit: 0, description: `تحميل أجور العمالة - ${d.orderNumber}` },
      { accountId: lcId, accountCode: lcAcc.code, accountName: lcAcc.name, debit: 0, credit: amount, description: `تحميل أجور العمالة - ${d.orderNumber}` },
    ];
  }

  // ── Overhead Absorption: Dr WIP / Cr Manufacturing Overhead ───────
  private async overheadAbsorption(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const wipId = s.defaultWorkInProgressAccountId;
    const ohId = s.defaultManufacturingOverheadAccountId;
    if (!wipId || !ohId) return null;
    if (zeroAmount(d.amount)) return null;

    const wipAcc = await r(wipId);
    const ohAcc = await r(ohId);
    const amount = d.amount as number;

    return [
      { accountId: wipId, accountCode: wipAcc.code, accountName: wipAcc.name, debit: amount, credit: 0, description: `تحميل المصروفات الصناعية - ${d.orderNumber}` },
      { accountId: ohId, accountCode: ohAcc.code, accountName: ohAcc.name, debit: 0, credit: amount, description: `تحميل المصروفات الصناعية - ${d.orderNumber}` },
    ];
  }

  // ── Finished Goods Receipt: Dr FG Inventory / Cr WIP ──────────────
  private async finishedGoodsReceipt(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const fgId = s.defaultFinishedGoodsAccountId;
    const wipId = s.defaultWorkInProgressAccountId;
    if (!fgId || !wipId) return null;
    if (zeroAmount(d.amount)) return null;

    const fgAcc = await r(fgId);
    const wipAcc = await r(wipId);
    const amount = d.amount as number;
    const producedQuantity = d.producedQuantity as number;

    return [
      { accountId: fgId, accountCode: fgAcc.code, accountName: fgAcc.name, debit: amount, credit: 0, description: `استلام تام الصنع - ${d.orderNumber} (${producedQuantity} وحدة)` },
      { accountId: wipId, accountCode: wipAcc.code, accountName: wipAcc.name, debit: 0, credit: amount, description: `استلام تام الصنع - ${d.orderNumber}` },
    ];
  }

  // ── Production Variance: adjusts FG from actual to standard cost ──
  // Positive variance (unfavorable, actual > expected): Dr Variance / Cr FG
  // Negative variance (favorable, actual < expected):  Dr FG / Cr Variance
  private async productionVariance(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const varianceAccountId = s.defaultProductionVarianceAccountId;
    const fgId = s.defaultFinishedGoodsAccountId;
    if (!varianceAccountId || !fgId) return null;
    if (zeroAmount(d.amount)) return null;

    const varianceAcc = await r(varianceAccountId);
    const fgAcc = await r(fgId);
    const amount = Math.abs(d.amount as number);
    const isUnfavorable = (d.amount as number) > 0;

    if (isUnfavorable) {
      return [
        { accountId: varianceAccountId, accountCode: varianceAcc.code, accountName: varianceAcc.name, debit: amount, credit: 0, description: `انحراف إنتاج - ${d.orderNumber} (غير في صالح)` },
        { accountId: fgId, accountCode: fgAcc.code, accountName: fgAcc.name, debit: 0, credit: amount, description: `انحراف إنتاج - ${d.orderNumber} (غير في صالح)` },
      ];
    }
    return [
      { accountId: fgId, accountCode: fgAcc.code, accountName: fgAcc.name, debit: amount, credit: 0, description: `انحراف إنتاج - ${d.orderNumber} (في صالح)` },
      { accountId: varianceAccountId, accountCode: varianceAcc.code, accountName: varianceAcc.name, debit: 0, credit: amount, description: `انحراف إنتاج - ${d.orderNumber} (في صالح)` },
    ];
  }

  // ── Production Scrap: Dr Scrap Expense / Cr WIP ────────────────────
  // The material consumed on units that did not survive production.
  //
  // F1 (material issue) debits WIP for material consumed on good output AND on
  // scrap, and F4 (finished goods) capitalises it into inventory alongside the
  // good units. Without this entry the scrap share stays in FG forever and is
  // only released to COGS whenever those goods happen to sell — possibly a
  // quarter after the material was physically destroyed — so a factory's scrap
  // loss never appeared in the period it happened.
  //
  // Posting it here (rather than reducing F1) keeps the F1 amount equal to the
  // material actually relieved from the warehouse, which is the figure the stock
  // movement and the BOM roll-up both report.
  private async productionScrap(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const scrapId = s.defaultScrapAccountId;
    const wipId = s.defaultWorkInProgressAccountId;
    if (!scrapId || !wipId) return null;
    if (zeroAmount(d.amount)) return null;

    const scrapAcc = await r(scrapId);
    const wipAcc = await r(wipId);
    const amount = d.amount as number;
    const scrapQuantity = d.scrapQuantity as number | undefined;

    const suffix = scrapQuantity != null ? ` (${scrapQuantity} وحدة هالك)` : '';
    return [
      { accountId: scrapId, accountCode: scrapAcc.code, accountName: scrapAcc.name, debit: amount, credit: 0, description: `هالك إنتاج - ${d.orderNumber}${suffix}` },
      { accountId: wipId, accountCode: wipAcc.code, accountName: wipAcc.name, debit: 0, credit: amount, description: `هالك إنتاج - ${d.orderNumber}${suffix}` },
    ];
  }

  // ── Asset Acquisition: Dr Fixed Asset / Cr AP or Cash ─────────────
  private async assetAcquisition(d: Record<string, unknown>, _s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const linkedAccountId = d.linkedAccountId as string;
    const counterpartyAccountId = d.counterpartyAccountId as string;
    if (!linkedAccountId || !counterpartyAccountId) return null;

    const fixedAcc = await r(linkedAccountId);
    const counterAcc = await r(counterpartyAccountId);
    const amount = d.amount as number;
    const assetTag = d.assetTag as string;

    return [
      { accountId: linkedAccountId, accountCode: fixedAcc.code, accountName: fixedAcc.name, debit: amount, credit: 0, description: `اقتناء أصل - ${assetTag}` },
      { accountId: counterpartyAccountId, accountCode: counterAcc.code, accountName: counterAcc.name, debit: 0, credit: amount, description: `اقتناء أصل - ${assetTag}` },
    ];
  }

  // ── Asset Disposal: Dr Accum Dep + Dr Cash + Dr Loss / Cr Fixed Asset + Cr Gain ──
  private async assetDisposal(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const linkedAccountId = d.linkedAccountId as string;
    const counterpartyAccountId = d.counterpartyAccountId as string;
    const accumDepAccountId = (d.accumDepAccountId as string) || s.defaultAccumulatedDepreciationAccountId;
    const disposalAccountId = (d.disposalAccountId as string) || s.defaultDisposalGainLossAccountId;
    if (!linkedAccountId || !counterpartyAccountId || !accumDepAccountId) return null;

    const fixedAcc = await r(linkedAccountId);
    const accumAcc = await r(accumDepAccountId);
    const counterAcc = await r(counterpartyAccountId);
    const disposalAcc = disposalAccountId ? await r(disposalAccountId) : null;

    const cost = d.cost as number;
    const accumDep = d.accumulatedDepreciation as number;
    const proceeds = d.proceeds as number;
    const gainLoss = d.gainLoss as number;
    const assetTag = d.assetTag as string;

    const lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description: string }> = [];

    if (accumDep > 0.005) {
      lines.push({ accountId: accumDepAccountId, accountCode: accumAcc.code, accountName: accumAcc.name, debit: accumDep, credit: 0, description: `إزالة مجمّع الإهلاك - ${assetTag}` });
    }
    if (proceeds > 0.005) {
      lines.push({ accountId: counterpartyAccountId, accountCode: counterAcc.code, accountName: counterAcc.name, debit: proceeds, credit: 0, description: `متحصلات استبعاد الأصل - ${assetTag}` });
    }
    if (gainLoss < -0.005 && disposalAcc) {
      lines.push({ accountId: disposalAccountId!, accountCode: disposalAcc.code, accountName: disposalAcc.name, debit: Math.abs(gainLoss), credit: 0, description: `خسارة استبعاد الأصل - ${assetTag}` });
    }
    lines.push({ accountId: linkedAccountId, accountCode: fixedAcc.code, accountName: fixedAcc.name, debit: 0, credit: cost, description: `إزالة تكلفة الأصل - ${assetTag}` });
    if (gainLoss > 0.005 && disposalAcc) {
      lines.push({ accountId: disposalAccountId!, accountCode: disposalAcc.code, accountName: disposalAcc.name, debit: 0, credit: gainLoss, description: `ربح استبعاد الأصل - ${assetTag}` });
    }

    return lines;
  }

  // ── Depreciation: Dr Depreciation Expense / Cr Accumulated Depreciation ──
  private async depreciation(d: Record<string, unknown>, s: AccountingSettings, r: (id: string) => Promise<Account>) {
    const expenseId = s.defaultDepreciationExpenseAccountId;
    const accumId = s.defaultAccumulatedDepreciationAccountId;
    if (!expenseId || !accumId) return null;

    const expAcc = await r(expenseId);
    const accumAcc = await r(accumId);
    const period = d.period as string;

    // Accept either a single asset (legacy/test shape) or an aggregated array
    // of lines from a depreciation run.
    const rawLines = Array.isArray(d.lines) && (d.lines as unknown[]).length > 0
      ? (d.lines as Array<{ assetTag?: string; depreciationAmount?: number }>)
      : [{ assetTag: d.assetTag as string, depreciationAmount: d.depreciationAmount as number }];

    const lines: Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description?: string }> = [];
    for (const item of rawLines) {
      const amount = item.depreciationAmount ?? 0;
      const assetTag = item.assetTag ?? '';
      lines.push(
        { accountId: expenseId, accountCode: expAcc.code, accountName: expAcc.name, debit: amount, credit: 0, description: `إهلاك ${period} - ${assetTag}` },
        { accountId: accumId, accountCode: accumAcc.code, accountName: accumAcc.name, debit: 0, credit: amount, description: `إهلاك ${period} - ${assetTag}` },
      );
    }
    return lines;
  }
}

export const accountingEventHandler = AccountingEventHandler.getInstance();
