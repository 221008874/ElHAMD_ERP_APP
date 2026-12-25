/**
 * "Next step" guidance for refusals.
 *
 * The value of this module is that a refusal names WHERE to go, not only WHAT is
 * missing. The tests therefore pin the destination for the real message
 * families the service layer throws, in both languages the toast can receive
 * (the raw English, or an already-localised Arabic description), plus the two
 * properties that keep a wrong link from being worse than no link:
 *
 *   - an unknown message resolves to `null` (nothing is guessed);
 *   - a specific family wins over a generic one that also matches ("no product
 *     master record" mentions a BOM but the fix is on the products page).
 */
import { describe, it, expect } from 'vitest';
import { actionForError, actionForMessage, NEXT_STEP } from '../errorAction';
import { ActionRequiredError } from '../../types/errors';

describe('actionForMessage', () => {
  it('points a disabled auto-posting refusal at the accounting settings', () => {
    expect(actionForMessage('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.'))
      .toEqual(NEXT_STEP.accountingSettings);
    expect(actionForMessage('الترحيل التلقائي معطّل. فعّله من إعدادات المحاسبة، أو رحّل القيد المحاسبي يدوياً.'))
      .toEqual(NEXT_STEP.accountingSettings);
  });

  it('points a missing fiscal period at the periods page', () => {
    expect(actionForMessage('لا توجد فترة محاسبية مفتوحة لهذا التاريخ. يرجى إنشاء فترة أو فتح فترة موجودة.'))
      .toEqual(NEXT_STEP.fiscalPeriods);
    expect(actionForMessage('Fiscal period FP-1 was just closed/locked (status: closed) — posting aborted.'))
      .toEqual(NEXT_STEP.fiscalPeriods);
  });

  it('points an insufficient-stock refusal at the stock levels', () => {
    expect(actionForMessage('Insufficient available stock for Raw Material A: have 5 available, need 20'))
      .toEqual(NEXT_STEP.stockLevels);
    expect(actionForMessage('الكمية المتاحة غير كافية للـالمخزون. راجع الرصيد المتاح.'))
      .toEqual(NEXT_STEP.stockLevels);
  });

  it('points an inactive BOM at the BOM list', () => {
    expect(actionForMessage('BOM "Widget" (version 1.0) is draft, not active. Only an active BOM may drive a production order.'))
      .toEqual(NEXT_STEP.boms);
  });

  it('points an inactive routing at the routings page', () => {
    expect(actionForMessage('Routing "Main" (version 1.0) is draft, not active. Only an active routing may drive a production order.'))
      .toEqual(NEXT_STEP.routings);
  });

  it('prefers the specific fix over a generic word that also matches', () => {
    // Mentions BOM, but the missing document is the PRODUCT.
    expect(actionForMessage('MRP run: BOM component Steel (raw-1) has no product master record, so its stock unit is unknown'))
      .toEqual(NEXT_STEP.products);
    // Mentions warehouse, but the order is what has to be edited.
    expect(actionForMessage('Production order PO-1 has no warehouse, so its material cannot be held. Set the warehouse on the order before starting it.'))
      .toEqual(NEXT_STEP.productionOrders);
  });

  it('points a work-center cost refusal at the work centers', () => {
    expect(actionForMessage('Work center Cutting (WC-1) has no usable hourly cost (resolved: undefined)'))
      .toEqual(NEXT_STEP.workCenters);
  });

  it('points a category refusal at the categories', () => {
    expect(actionForMessage('Invalid Category reference: cat-9')).toEqual(NEXT_STEP.categories);
  });

  it('never guesses: an unrelated message resolves to nothing', () => {
    expect(actionForMessage('Produced quantity must be positive')).toBeNull();
    expect(actionForMessage('')).toBeNull();
    expect(actionForMessage(null)).toBeNull();
    expect(actionForMessage('Something completely unexpected happened')).toBeNull();
  });
});

describe('actionForError', () => {
  it('uses the action carried by an ActionRequiredError', () => {
    const error = new ActionRequiredError('Sub-assembly has no effective BOM', NEXT_STEP.boms);
    expect(actionForError(error)).toEqual(NEXT_STEP.boms);
  });

  it('finds a typed action nested in the cause chain', () => {
    const inner = new ActionRequiredError('No open period', NEXT_STEP.fiscalPeriods);
    const outer = new Error('Transaction failed', { cause: inner });
    expect(actionForError(outer)).toEqual(NEXT_STEP.fiscalPeriods);
  });

  it('falls back to the message rules', () => {
    expect(actionForError(new Error('Insufficient available stock for X: have 0, need 1')))
      .toEqual(NEXT_STEP.stockLevels);
  });

  it('returns null for a non-error value it cannot read', () => {
    expect(actionForError(undefined)).toBeNull();
    expect(actionForError({ some: 'object' })).toBeNull();
  });
});
