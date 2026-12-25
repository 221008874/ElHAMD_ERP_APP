/**
 * `FactoryDocumentIdentity` — the single identity block every produced document
 * carries: the factory's configured legal identity, who generated it, when, the
 * export id used for audit cross-reference, and the integrity hash.
 *
 * It is built ON TOP of `documentVerification`, which remains the one place where
 * company identity, the signed-in user, the export id, the SHA-256 and the audit
 * round trip are defined. This module adds no second source of truth; it only
 * derives the model and the per-format header/footer blocks from it, so XLSX,
 * PDF, print and CSV cannot disagree about who produced a document or what it
 * hashes to.
 *
 * No factory identity field is ever invented here. `GeneralSettings` has no logo
 * field, so a document renders a text-based header until an operator configures
 * one; adding a schema field is out of scope for the export redesign.
 */

import {
  buildDocumentVerification,
  verificationFooterRows,
  VERIFICATION_NOTE,
  type DocumentCompany,
  type DocumentUser,
  type DocumentVerification,
} from '../documentVerification';
import { canonicalHashInput, type CanonicalDocumentModel } from './model';
import { buildVerificationUrl } from './verificationLink';

export type { DocumentCompany, DocumentUser, DocumentVerification };

/** The identity block, as attached to a produced document. */
export type FactoryDocumentIdentity = DocumentVerification;

/**
 * Build the identity for a canonical model.
 *
 * The hash is taken over `canonicalHashInput(model)` — business data only — so
 * it is reproducible for identical data and unaffected by the export id, the
 * timestamp, the company block, or any renderer. `rowCount` is the number of
 * business rows, so a document with 2 rows reports `rows: 2` and can never
 * disagree with its own audit row.
 */
export async function buildFactoryDocumentIdentity(
  model: CanonicalDocumentModel,
): Promise<FactoryDocumentIdentity> {
  return buildDocumentVerification({
    reportName: model.title,
    ...(model.reportCode ? { reportCode: model.reportCode } : {}),
    // One canonical line per business row plus the header line. The header line
    // is part of the hashed input: a column set is part of what the document
    // asserts, and a re-ordered report is a different document. `rowCount` is
    // passed explicitly so the published count is the number of DATA rows, not
    // the number of hashed lines.
    payloadLines: canonicalHashInput(model).split('\n'),
    rowCount: model.rowCount,
  });
}

// ── Header / footer blocks ───────────────────────────────────────────────────

export interface IdentityField {
  label: string;
  value: string;
}

/** Left-hand header block: factory identity, or nothing when unconfigured. */
export function factoryHeaderFields(company?: DocumentCompany): IdentityField[] {
  if (!company) return [];
  const fields: IdentityField[] = [{ label: 'اسم المصنع', value: company.name }];
  if (company.nameEn) fields.push({ label: 'اسم المصنع (بالإنجليزية)', value: company.nameEn });
  if (company.taxId) fields.push({ label: 'السجل الضريبي', value: company.taxId });
  if (company.address) fields.push({ label: 'العنوان', value: company.address });
  const contact = [company.phone, company.email].filter(Boolean).join(' · ');
  if (contact) fields.push({ label: 'للتواصل', value: contact });
  return fields;
}

/** Right-hand header block: who produced it and when. */
export function generatorHeaderFields(identity: FactoryDocumentIdentity): IdentityField[] {
  return [
    { label: 'رقم التصدير', value: identity.exportId },
    { label: 'تاريخ الإنشاء', value: identity.generatedAtLabel },
    {
      label: 'أصدره',
      value: identity.user ? identity.user.displayName : 'النظام',
    },
  ];
}

export interface VerificationField {
  label: string;
  value: string;
  /** Render LTR + monospace: these are machine tokens, not prose. */
  machine?: boolean;
}

/**
 * The verification block, in one order, for every renderer.
 *
 * `VERIFICATION_NOTE` is the single source of that sentence (in
 * `documentVerification`). It is only ever printed on a document that actually
 * went through `recordExportAudit` first, which is what makes the claim true.
 */
export function verificationFields(identity: FactoryDocumentIdentity): VerificationField[] {
  const fromRows = verificationFooterRows(identity);
  return fromRows.map(([label, value]) => ({
    label: label ?? '',
    value: value ?? '',
    machine: label !== 'verify',
  }));
}

/** The exact verification sentence, exported for reuse in tests. */
export { VERIFICATION_NOTE };

/**
 * QR payload for a produced document.
 *
 * It is the verification URL, not free text: a phone camera then opens
 * `/verify` with the export id and hash already filled in. Anything that can
 * only show text still displays both values, and the page accepts them pasted
 * back (see `parseVerificationPayload`).
 */
export function buildVerificationQrValue(
  identity: Pick<DocumentVerification, 'exportId' | 'sha256'>,
  origin?: string,
): string {
  return buildVerificationUrl({ exportId: identity.exportId, sha256: identity.sha256 }, origin);
}
