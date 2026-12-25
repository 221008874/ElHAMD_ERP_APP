import { describe, it, expect, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({
  db: {},
  auth: { onIdTokenChanged: () => () => {}, currentUser: null },
}));

import { customerInvoiceService } from '../CustomerInvoiceService';
import { invoiceService } from '../InvoiceService';
import { creditNoteService } from '../CreditNoteService';
import { journalService } from '../JournalService';

const cases = [
  ['CustomerInvoiceService', customerInvoiceService, 'createInvoice'],
  ['InvoiceService', invoiceService, 'createInvoice'],
  ['CreditNoteService', creditNoteService, 'createCreditNote'],
  ['JournalService', journalService, 'createDraft'],
] as const;

describe('financial services refuse inherited bare creation', () => {
  it.each(cases)('%s refuses creation before accessing Firestore', async (name, service, workflow) => {
    await expect(service.create({})).rejects.toThrow(`${name}.create() is disabled`);
    await expect(service.create({ status: 'draft', total: 100 })).rejects.toThrow(`${workflow}()`);
    expect(typeof (service as unknown as Record<string, unknown>)[workflow]).toBe('function');
  });
});
