/**
 * ETA (Egypt e-invoicing).
 *
 * The QR payload and the document JSON are fully specified, so they are checked
 * field by field. The client is checked with an injected fetch: what matters is
 * that it sends the right token, reads ETA's own verdict, refreshes once on 401,
 * and never retries a submission blindly.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  encodeTlv, buildEtaQr, qrPayloadForInvoice, buildEtaInvoice, EtaClient, EtaError,
  type EtaIssuer,
} from '../EtaService';
import type { CustomerInvoice } from '../../types/firebase/customer_invoices';

const ISSUER: EtaIssuer = {
  rin: '310449821',
  name: 'شركة الحمد',
  activityCode: '1041',
  address: { country: 'EG', governate: 'شرقية', regionCity: 'العاشر من رمضان', street: 'المنطقة الصناعية' },
};

function invoice(over: Partial<CustomerInvoice> = {}): CustomerInvoice {
  return {
    id: 'inv-1',
    invoiceNumber: 'CIN-2026-0001',
    customerId: 'c1',
    customerName: 'مجموعة النيل',
    invoiceDate: { toDate: () => new Date('2026-12-21T12:00:00Z') } as never,
    dueDate: { toDate: () => new Date('2027-01-20T12:00:00Z') } as never,
    currency: 'EGP',
    lines: [
      { id: 'l1', productId: 'p1', productCode: 'PRD-1', productName: 'صامولة', unit: 'قطعة', quantity: 2, unitPrice: 100, totalPrice: 200, taxAmount: 28, taxRate: 14, discountAmount: 0 },
    ],
    subtotal: 200,
    discountTotal: 0,
    taxTotal: 28,
    total: 228,
    paidAmount: 0,
    balance: 228,
    status: 'posted',
    ...over,
  } as CustomerInvoice;
}

describe('encodeTlv', () => {
  it('writes the tag, the UTF-8 BYTE length and the bytes', () => {
    const tlv = encodeTlv(1, 'مصنع');
    expect(tlv[0]).toBe(1);
    // 4 Arabic letters = 8 UTF-8 bytes, not 4.
    expect(tlv[1]).toBe(8);
    expect(tlv).toHaveLength(2 + 8);
  });

  it('refuses a value longer than one length byte can describe', () => {
    expect(() => encodeTlv(1, 'x'.repeat(256))).toThrow(/255/);
  });
});

describe('buildEtaQr', () => {
  it('encodes tags 1..5 in order, base64, with 2-decimal amounts', () => {
    const qr = buildEtaQr({
      sellerName: 'شركة الحمد',
      vatNumber: '310449821',
      timestamp: '2026-12-21T12:00:00Z',
      total: 228.5,
      vatTotal: 28.05,
    });

    const bytes = Uint8Array.from(atob(qr), (c) => c.charCodeAt(0));
    const fields: Array<{ tag: number; value: string }> = [];
    let i = 0;
    while (i < bytes.length) {
      const tag = bytes[i]!;
      const length = bytes[i + 1]!;
      const value = new TextDecoder().decode(bytes.subarray(i + 2, i + 2 + length));
      fields.push({ tag, value });
      i += 2 + length;
    }

    expect(fields.map((f) => f.tag)).toEqual([1, 2, 3, 4, 5]);
    expect(fields[0]!.value).toBe('شركة الحمد');
    expect(fields[1]!.value).toBe('310449821');
    expect(fields[3]!.value).toBe('228.50');
    expect(fields[4]!.value).toBe('28.05');
  });
});

describe('qrPayloadForInvoice', () => {
  it('reads the total, the VAT and the issue timestamp from the invoice', () => {
    expect(qrPayloadForInvoice(invoice(), { name: 'شركة الحمد', vatNumber: '310449821' })).toEqual({
      sellerName: 'شركة الحمد',
      vatNumber: '310449821',
      timestamp: '2026-12-21T12:00:00.000Z',
      total: 228,
      vatTotal: 28,
    });
  });
});

describe('buildEtaInvoice', () => {
  it('maps the issuer and the header', () => {
    const doc = buildEtaInvoice(invoice(), ISSUER);
    expect(doc.issuer).toEqual({ type: 'B', id: '310449821', name: 'شركة الحمد', address: ISSUER.address });
    expect(doc.documentType).toBe('I');
    expect(doc.documentTypeVersion).toBe('1.0');
    expect(doc.internalID).toBe('CIN-2026-0001');
    expect(doc.dateTimeIssued).toBe('2026-12-21T12:00:00Z');
    expect(doc.taxpayerActivityCode).toBe('1041');
  });

  it('maps a line, computing net and total from the line itself', () => {
    const doc = buildEtaInvoice(invoice(), ISSUER);
    expect(doc.invoiceLines[0]).toMatchObject({
      description: 'صامولة',
      itemCode: 'PRD-1',
      quantity: 2,
      unitValue: { amountEGP: 100, currencySold: 'EGP' },
      salesTotal: 200,
      netTotal: 200,
      total: 228,
      taxableItems: [{ taxType: 'T1', amount: 28, subType: 'V009', rate: 14 }],
    });
  });

  it('subtracts a line discount before tax', () => {
    const doc = buildEtaInvoice(invoice({
      lines: [{ id: 'l1', productId: 'p1', productCode: 'PRD-1', productName: 'صامولة', unit: 'قطعة', quantity: 1, unitPrice: 100, totalPrice: 100, taxAmount: 14, taxRate: 14, discountAmount: 10 }],
    } as never), ISSUER);
    expect(doc.invoiceLines[0]!.netTotal).toBe(90);
    expect(doc.invoiceLines[0]!.total).toBe(104);
    expect(doc.invoiceLines[0]!.discount).toEqual({ rate: 10, amount: 10 });
  });

  it('carries the invoice totals', () => {
    const doc = buildEtaInvoice(invoice(), ISSUER);
    expect(doc.totalSalesAmount).toBe(200);
    expect(doc.totalDiscountAmount).toBe(0);
    expect(doc.netAmount).toBe(200);
    expect(doc.taxAmount).toEqual({ T1: 28 });
    expect(doc.totalAmount).toBe(228);
  });

  it('omits the receiver for a B2C sale and includes it for B2B', () => {
    expect(buildEtaInvoice(invoice(), ISSUER).receiver).toBeUndefined();
    const doc = buildEtaInvoice(invoice(), ISSUER, {
      receiver: { id: '509221774', name: 'مجموعة النيل', address: ISSUER.address },
    });
    expect(doc.receiver).toEqual({ type: 'B', id: '509221774', name: 'مجموعة النيل', address: ISSUER.address });
  });
});

describe('EtaClient', () => {
  function jsonResponse(body: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
  }

  it('posts the client-credentials form and caches the token', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ access_token: 'tok-1', expires_in: 3600 }));
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'preproduction', fetchImpl: fetchImpl as never });

    expect(await client.getToken()).toBe('tok-1');
    expect(await client.getToken()).toBe('tok-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('id.preprod.eta.gov.eg');
    expect(String(init.body)).toContain('grant_type=client_credentials');
  });

  it('submits documents and reads ETA\'s verdict', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok-1', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({
        submissionId: 'sub-1',
        acceptedDocuments: [{ uuid: 'uuid-1', internalId: 'CIN-1' }],
        rejectedDocuments: [{ internalId: 'CIN-2', error: { details: [{ message: 'Invalid tax number' }] } }],
      }));
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'production', fetchImpl: fetchImpl as never });

    const result = await client.submitDocuments([buildEtaInvoice(invoice(), ISSUER)]);

    expect(result.accepted).toEqual(['uuid-1']);
    expect(result.rejected).toEqual([{ internalId: 'CIN-2', errors: ['Invalid tax number'] }]);
    const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toContain('api.invoicing.eta.gov.eg');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
  });

  it('refreshes the token once on 401 and retries the submission', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok-1', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'tok-2', expires_in: 3600 }))
      .mockResolvedValueOnce(jsonResponse({ acceptedDocuments: [{ uuid: 'uuid-2' }] }));
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'preproduction', fetchImpl: fetchImpl as never });

    const result = await client.submitDocuments([buildEtaInvoice(invoice(), ISSUER)]);

    expect(result.accepted).toEqual(['uuid-2']);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    const retryInit = fetchImpl.mock.calls[3]![1] as RequestInit;
    expect((retryInit.headers as Record<string, string>).Authorization).toBe('Bearer tok-2');
  });

  it('surfaces a network failure as an Arabic error, not a retry', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'preproduction', fetchImpl: fetchImpl as never });

    await expect(client.getToken()).rejects.toThrow(EtaError);
    await expect(client.getToken(true)).rejects.toThrow(/تعذّر الاتصال/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('refuses more than 30 documents in one call', async () => {
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'preproduction', fetchImpl: vi.fn() as never });
    await expect(client.submitDocuments(Array.from({ length: 31 }, () => buildEtaInvoice(invoice(), ISSUER))))
      .rejects.toThrow(/30/);
  });

  it('sends nothing for an empty batch', async () => {
    const fetchImpl = vi.fn();
    const client = new EtaClient({ clientId: 'cid', clientSecret: 'sec', environment: 'preproduction', fetchImpl: fetchImpl as never });
    expect(await client.submitDocuments([])).toEqual({ accepted: [], rejected: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
