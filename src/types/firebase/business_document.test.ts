import { describe, expect, it } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import {
  assertDocumentMutable,
  assertHardDeleteForbidden,
  isTerminalDocumentStatus,
  isTransactionalCollection,
} from './business_document';

describe('business_document core (S1)', () => {
  it('flags terminal lifecycle states', () => {
    for (const s of ['posted', 'completed', 'cancelled', 'reversed', 'paid', 'expired', 'converted']) {
      expect(isTerminalDocumentStatus(s)).toBe(true);
    }
  });

  it('treats working states as mutable', () => {
    for (const s of ['draft', 'submitted', 'approved', 'sent', 'matched', 'pending', undefined, null, '']) {
      expect(isTerminalDocumentStatus(s)).toBe(false);
    }
  });

  it('assertDocumentMutable throws on terminal states only', () => {
    expect(() => assertDocumentMutable('posted', 'Invoice')).toThrow(/already posted/);
    expect(() => assertDocumentMutable('draft', 'Invoice')).not.toThrow();
    expect(() => assertDocumentMutable(undefined)).not.toThrow();
  });

  it('marks transactional collections and forbids their hard delete', () => {
    expect(isTransactionalCollection(COLLECTIONS.PURCHASE_ORDERS)).toBe(true);
    expect(isTransactionalCollection(COLLECTIONS.JOURNAL_ENTRIES)).toBe(true);
    expect(isTransactionalCollection(COLLECTIONS.PRODUCTS)).toBe(false);
    expect(() => assertHardDeleteForbidden(COLLECTIONS.SUPPLIER_INVOICES, 'Invoice')).toThrow(
      /never be physically deleted/,
    );
    expect(() => assertHardDeleteForbidden(COLLECTIONS.PRODUCTS, 'Product')).not.toThrow();
  });
});
