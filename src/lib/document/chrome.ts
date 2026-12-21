/**
 * Shared document chrome.
 *
 * The three renderers must present the SAME information in the SAME order, or a
 * PDF and its printed twin stop being recognisably the same document. Rather
 * than let each renderer decide what a letterhead or a verification strip
 * contains, they all derive their blocks from here.
 *
 * The ordering is the formal corporate convention, and it is the thing the
 * first design pass got wrong by dumping everything at the same weight:
 *
 *   1. WHO  — the factory's identity (letterhead)
 *   2. WHAT — the document's own name
 *   3. WHEN / WHICH — the facts that scope it (period, filters, author, date)
 *   4. DATA — the table
 *   5. PROOF — a single discreet integrity reference
 *
 * Attribution moves UP into the facts block, where a formal document puts the
 * author and issue date. Integrity stays DOWN as one reference line, because a
 * reader verifies a document once, at the end -- not by reading seven lines of
 * `snake_case` machine keys.
 */

import { footerCopy, HASH_PREVIEW } from './theme';
import {
  factoryHeaderFields,
  verificationFields,
  type FactoryDocumentIdentity,
} from './identity';

export interface LetterheadBlock {
  /** Primary name, right-aligned in RTL. */
  name: string;
  /** Secondary identity lines, e.g. the tax/CR number. */
  details: string[];
  /** Contact block, one item per line, shown in the opposite corner. */
  contact: string[];
}

export interface FactBlock {
  label: string;
  value: string;
  /** `emphasis` renders larger; used for the period. */
  emphasis?: boolean;
}

export interface FooterBlock {
  /** e.g. "مُوثَّق في سجل التدقيق". */
  status: string;
  /** Machine reference line, split so each half is LTR-isolated by the renderer. */
  exportIdLabel: string;
  exportId: string;
  hashLabel: string;
  /** Full hash: the claim is only verifiable against the full value. */
  hash: string;
  /** Short form for contexts that cannot fit the full digest. */
  hashPreview: string;
  note: string;
}

/**
 * The full verification sentence, read from the single source rather than
 * restated, so there is exactly one copy of the claim in the codebase and every
 * format prints the same words.
 */
function verificationNote(identity: FactoryDocumentIdentity): string {
  return verificationFields(identity).find((f) => f.label === 'verify')?.value ?? '';
}

export function buildLetterhead(identity: FactoryDocumentIdentity): LetterheadBlock {
  const fields = factoryHeaderFields(identity.company);
  const name = identity.company?.name ?? '';
  const details: string[] = [];
  const contact: string[] = [];
  for (const f of fields) {
    if (f.label === 'اسم المصنع') continue;
    // The registration number keeps its label: a bare number under the company
    // name is ambiguous, and this line is the one place it is seen.
    if (f.label === 'السجل الضريبي') details.push(`${f.label}: ${f.value}`);
    else contact.push(f.value);
  }
  return { name, details, contact };
}

/**
 * Facts: the document's own metadata plus attribution.
 *
 * `model.meta` comes first (it scopes the data), then who produced it and when
 * -- which is where a formal document carries that, rather than burying it in a
 * machine-readable footer.
 */
export function buildFacts(
  model: { meta: Array<{ label: string; value: string }> },
  identity: FactoryDocumentIdentity,
): FactBlock[] {
  const facts: FactBlock[] = model.meta.map((m) => ({ label: m.label, value: m.value, emphasis: true }));
  if (identity.user) {
    facts.push({ label: footerCopy.issuedBy, value: identity.user.displayName });
  }
  facts.push({ label: footerCopy.issuedAt, value: identity.generatedAtLabel });
  return facts;
}

export function buildFooter(identity: FactoryDocumentIdentity): FooterBlock {
  return {
    status: footerCopy.verified,
    exportIdLabel: footerCopy.exportId,
    exportId: identity.exportId,
    hashLabel: footerCopy.hash,
    hash: identity.sha256,
    hashPreview: identity.sha256.slice(0, HASH_PREVIEW) + '…',
    note: verificationNote(identity),
  };
}
