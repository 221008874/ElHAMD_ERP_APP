/**
 * Egypt e-invoicing (ETA) -- the pieces that can be produced and checked
 * locally, plus the submission client.
 *
 * The Egyptian Tax Authority's invoicing platform needs three things from a
 * seller: a QR payload printed on the invoice, a JSON document in its schema,
 * and a signed submission over an OAuth token.
 *
 * This module implements the first two in full and the transport of the third.
 * The digital SIGNATURE is deliberately not implemented: it needs the
 * taxpayer's RSA private key, which is a credential, and a half-implemented
 * signature is worse than none -- ETA rejects it, and the failure would look
 * like a rejected invoice rather than a missing feature.
 *
 * Everything here is pure except `EtaClient`, which takes an injected `fetch`
 * so it can be tested without touching the network.
 */
import type { CustomerInvoice } from '../types/firebase/customer_invoices';

// ── QR payload ────────────────────────────────────────────────────────────────

export interface EtaQrPayload {
  sellerName: string;
  /** The seller's VAT registration number (RIN). */
  vatNumber: string;
  /** ISO-8601 timestamp, as printed on the invoice. */
  timestamp: string;
  /** Invoice total INCLUDING VAT. */
  total: number;
  /** VAT total. */
  vatTotal: number;
}

/**
 * ETA defines the QR as base64 of tag-length-value records, tags 1..5 in that
 * order: seller name, VAT number, timestamp, total, VAT total. The length byte
 * counts UTF-8 BYTES, not characters -- an Arabic seller name is multi-byte, so
 * a character count would corrupt every record after it.
 */
export function encodeTlv(tag: number, value: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(value));
  if (bytes.length > 255) throw new Error(`ETA QR field ${tag} is longer than 255 bytes`);
  return [tag, bytes.length, ...bytes];
}

export function buildEtaQr(payload: EtaQrPayload): string {
  const fields = [
    encodeTlv(1, payload.sellerName),
    encodeTlv(2, payload.vatNumber),
    encodeTlv(3, payload.timestamp),
    encodeTlv(4, payload.total.toFixed(2)),
    encodeTlv(5, payload.vatTotal.toFixed(2)),
  ].flat();

  // Byte-safe base64: the payload is binary, not a string of code points.
  let binary = '';
  for (const byte of fields) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** The QR payload of a customer invoice, read from the document itself. */
export function qrPayloadForInvoice(
  invoice: Pick<CustomerInvoice, 'customerName' | 'invoiceDate' | 'total' | 'taxTotal'>,
  seller: { name: string; vatNumber: string },
): EtaQrPayload {
  const issued = invoice.invoiceDate as unknown as { toDate?: () => Date } | Date;
  const date = issued instanceof Date ? issued : (issued.toDate ? issued.toDate() : new Date());
  return {
    sellerName: seller.name,
    vatNumber: seller.vatNumber,
    timestamp: date.toISOString(),
    total: invoice.total,
    vatTotal: invoice.taxTotal,
  };
}

// ── Document JSON ────────────────────────────────────────────────────────────

export interface EtaAddress {
  country: string;
  governate: string;
  regionCity: string;
  street: string;
  buildingNumber?: string;
}

export interface EtaIssuer {
  /** Registration number (RIN) issued by ETA. */
  rin: string;
  name: string;
  /** Activity code from the taxpayer's ETA profile, e.g. "1041". */
  activityCode: string;
  address: EtaAddress;
}

export interface EtaReceiver {
  /** The customer's tax registration number. */
  id: string;
  name: string;
  address: EtaAddress;
}

export interface EtaInvoiceLine {
  description: string;
  itemType: 'GS1' | 'EGS';
  itemCode: string;
  unitType: string;
  quantity: number;
  unitValue: { amountEGP: number; currencySold: string };
  salesTotal: number;
  discount: { rate: number; amount: number };
  netTotal: number;
  total: number;
  taxableItems: Array<{ taxType: 'T1'; amount: number; subType: string; rate: number }>;
}

export interface EtaDocument {
  issuer: { type: 'B'; id: string; name: string; address: EtaAddress };
  receiver?: { type: 'B'; id: string; name: string; address: EtaAddress };
  documentType: 'I' | 'C' | 'D';
  documentTypeVersion: '1.0';
  dateTimeIssued: string;
  taxpayerActivityCode: string;
  internalID: string;
  invoiceLines: EtaInvoiceLine[];
  totalDiscountAmount: number;
  totalSalesAmount: number;
  netAmount: number;
  taxAmount: { T1: number };
  totalAmount: number;
}

/** ETA amounts carry five decimals. */
const round5 = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 1e5) / 1e5;

/** VAT line sub-type. V009 is the standard-rate Egyptian VAT. */
export const ETA_VAT_SUBTYPE = 'V009';
/** Tax type for VAT in the ETA schema. */
export const ETA_VAT_TYPE = 'T1';

/**
 * Map a customer invoice onto the ETA document schema.
 *
 * `receiver` is optional on purpose: a B2C sale has no customer tax number, and
 * ETA's schema expects the receiver block only for B2B. Supplying a made-up tax
 * number would be rejected, and supplying a placeholder address would be a lie
 * on a tax document.
 */
export function buildEtaInvoice(
  invoice: CustomerInvoice,
  issuer: EtaIssuer,
  options: { receiver?: EtaReceiver; documentType?: 'I' | 'C' | 'D' } = {},
): EtaDocument {
  const issued = invoice.invoiceDate as unknown as { toDate?: () => Date } | Date;
  const date = issued instanceof Date ? issued : (issued.toDate ? issued.toDate() : new Date());

  const lines: EtaInvoiceLine[] = invoice.lines.map((line) => {
    const gross = line.totalPrice;
    const discountAmount = line.discountAmount ?? 0;
    const taxAmount = line.taxAmount ?? 0;
    const net = gross - discountAmount;
    const unitPrice = line.unitPrice;

    return {
      description: line.description?.trim() || line.productName,
      itemType: 'GS1',
      itemCode: line.productCode,
      unitType: line.unit || 'EA',
      quantity: line.quantity,
      unitValue: { amountEGP: round5(unitPrice), currencySold: invoice.currency },
      salesTotal: round5(gross),
      discount: {
        rate: line.discountRate ?? (gross > 0 ? round5((discountAmount / gross) * 100) : 0),
        amount: round5(discountAmount),
      },
      netTotal: round5(net),
      total: round5(net + taxAmount),
      taxableItems: [{
        taxType: ETA_VAT_TYPE,
        amount: round5(taxAmount),
        subType: ETA_VAT_SUBTYPE,
        rate: line.taxRate ?? 0,
      }],
    };
  });

  const document: EtaDocument = {
    issuer: { type: 'B', id: issuer.rin, name: issuer.name, address: issuer.address },
    documentType: options.documentType ?? 'I',
    documentTypeVersion: '1.0',
    dateTimeIssued: date.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    taxpayerActivityCode: issuer.activityCode,
    internalID: invoice.invoiceNumber,
    invoiceLines: lines,
    totalDiscountAmount: round5(invoice.discountTotal),
    totalSalesAmount: round5(invoice.subtotal),
    netAmount: round5(invoice.subtotal - invoice.discountTotal),
    taxAmount: { T1: round5(invoice.taxTotal) },
    totalAmount: round5(invoice.total),
  };

  if (options.receiver) {
    document.receiver = {
      type: 'B',
      id: options.receiver.id,
      name: options.receiver.name,
      address: options.receiver.address,
    };
  }

  return document;
}

// ── Submission client ────────────────────────────────────────────────────────

export type EtaEnvironment = 'preproduction' | 'production';

export interface EtaConfig {
  clientId: string;
  clientSecret: string;
  environment: EtaEnvironment;
  /** Injectable for tests; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface EtaSubmissionResult {
  /** ETA's document uuid, when it accepted the document. */
  accepted: string[];
  /** One entry per rejected document, with ETA's own reason. */
  rejected: Array<{ internalId: string; errors: string[] }>;
}

const ENDPOINTS: Record<EtaEnvironment, { identity: string; invoicing: string }> = {
  preproduction: {
    identity: 'https://id.preprod.eta.gov.eg/connect/token',
    invoicing: 'https://api.preprod.invoicing.eta.gov.eg/api/v1/documentsubmissions',
  },
  production: {
    identity: 'https://id.eta.gov.eg/connect/token',
    invoicing: 'https://api.invoicing.eta.gov.eg/api/v1/documentsubmissions',
  },
};

export class EtaError extends Error {
  constructor(message: string, readonly status?: number, readonly detail?: unknown) {
    super(message);
    this.name = 'EtaError';
  }
}

/**
 * Minimal ETA client: an OAuth token for the taxpayer, then a document
 * submission.
 *
 * It never retries blindly: a submission that timed out may well have been
 * accepted, and ETA rejects a duplicate `internalID`. The caller decides, using
 * the reported reason.
 */
export class EtaClient {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(private readonly config: EtaConfig) {}

  private get fetchImpl(): typeof fetch {
    return this.config.fetchImpl ?? fetch;
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs ?? 20_000);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      throw new EtaError(
        error instanceof Error && error.name === 'AbortError'
          ? 'انتهت مهلة الاتصال بمصلحة الضرائب. تحقق من الاتصال قبل إعادة المحاولة.'
          : 'تعذّر الاتصال بمصلحة الضرائب المصرية.',
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  /** Client-credentials token, cached until shortly before it expires. */
  async getToken(force = false): Promise<string> {
    if (!force && this.token && this.token.expiresAt > Date.now() + 30_000) return this.token.value;

    const response = await this.request(ENDPOINTS[this.config.environment].identity, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        scope: 'InvoicingAPI',
      }).toString(),
    });
    if (!response.ok) {
      throw new EtaError('تعذّر الحصول على تصريح من مصلحة الضرائب (بيانات الاعتماد غير صحيحة؟)', response.status);
    }
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new EtaError('لم تُرجع مصلحة الضرائب رمز وصول.', response.status, body);
    this.token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  /**
   * Submit documents (max 30 per call, per ETA) and read ETA's own verdict out
   * of the response.
   */
  async submitDocuments(documents: EtaDocument[]): Promise<EtaSubmissionResult> {
    if (documents.length === 0) return { accepted: [], rejected: [] };
    if (documents.length > 30) throw new EtaError('لا يمكن إرسال أكثر من 30 مستنداً في الطلب الواحد');

    const token = await this.getToken();
    const response = await this.request(ENDPOINTS[this.config.environment].invoicing, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ documents }),
    });

    if (response.status === 401) {
      // Expired token: refresh once, retry once.
      this.token = null;
      const fresh = await this.getToken(true);
      const retry = await this.request(ENDPOINTS[this.config.environment].invoicing, {
        method: 'POST',
        headers: { Authorization: `Bearer ${fresh}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ documents }),
      });
      return this.readVerdict(retry);
    }

    return this.readVerdict(response);
  }

  private async readVerdict(response: Response): Promise<EtaSubmissionResult> {
    if (!response.ok) {
      const detail = await response.json().catch(() => undefined);
      throw new EtaError(`رفضت مصلحة الضرائب الطلب (${response.status})`, response.status, detail);
    }
    const body = (await response.json()) as {
      submissionId?: string;
      acceptedDocuments?: Array<{ uuid?: string; internalId?: string }>;
      rejectedDocuments?: Array<{ internalId?: string; error?: { details?: Array<{ message?: string }>; message?: string } }>;
    };
    return {
      accepted: (body.acceptedDocuments ?? []).map((d) => d.uuid ?? d.internalId ?? '').filter(Boolean),
      rejected: (body.rejectedDocuments ?? []).map((d) => ({
        internalId: d.internalId ?? '',
        errors: (d.error?.details ?? []).map((x) => x.message ?? '').filter(Boolean).length
          ? (d.error?.details ?? []).map((x) => x.message ?? '').filter(Boolean)
          : [d.error?.message ?? 'سبب غير معروف'],
      })),
    };
  }
}
