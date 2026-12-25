/**
 * Client for the PUBLIC document-verification endpoint.
 *
 * Deliberately unauthenticated: the person holding a printed document may be a
 * customer or an auditor with no account. The server returns only what is
 * already printed on the paper plus the match verdict.
 */

export interface VerifiedDocumentResult {
  verified: true;
  auditId: string;
  exportId: string | null;
  reportName: string;
  generatedAt: string | null;
  companyName: string | null;
  exportFormat: string | null;
  rowCount: number | null;
}

export interface UnverifiedDocumentResult {
  verified: false;
  reason: 'not_found' | 'export_id_mismatch';
}

export type DocumentVerifyResult = VerifiedDocumentResult | UnverifiedDocumentResult;

/** A verification call that never reached a verdict. */
export class VerifyRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'VerifyRequestError';
    this.status = status;
  }
}

export async function verifyDocument(input: { exportId?: string; sha256: string }): Promise<DocumentVerifyResult> {
  let response: Response;
  try {
    response = await fetch('/api/verify/document', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exportId: input.exportId ?? null, sha256: input.sha256 }),
    });
  } catch {
    throw new VerifyRequestError('تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.', 0);
  }

  if (response.status === 429) {
    throw new VerifyRequestError('عدد محاولات التحقق كبير. انتظر دقيقة ثم أعد المحاولة.', 429);
  }
  if (!response.ok) {
    throw new VerifyRequestError('تعذّر التحقق من المستند حاليًا. أعد المحاولة لاحقًا.', response.status);
  }

  try {
    return (await response.json()) as DocumentVerifyResult;
  } catch {
    throw new VerifyRequestError('استجابة غير صالحة من الخادم.', response.status);
  }
}
