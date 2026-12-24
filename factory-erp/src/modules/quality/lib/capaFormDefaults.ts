import type { Capa, Ncr } from '../../../types/firebase';

/**
 * CAPA create-form defaults + display resolvers (CapasPage).
 *
 * Pure helpers so the HIGH findings stay unit-testable without touching
 * the CAPA service contract or the NCR-launched flow:
 * - source defaults by entry point (ncrId present → 'ncr', manual → 'internal_review')
 * - assignee / action-responsible stored as user id, display-resolved via the
 *   already-loaded user list, backward compatible with legacy display-name values
 * - source-NCR severity/title enrichment is display-only ('—' fallback, never raw ids)
 */

/** Non-NCR default source for a manually created CAPA (valid Capa['source']). */
export const MANUAL_CAPA_SOURCE: Capa['source'] = 'internal_review';

/** Entry-point source default: NCR-launched → 'ncr', manual → MANUAL_CAPA_SOURCE. */
export function defaultCapaSource(ncrId: string): Capa['source'] {
  return ncrId ? 'ncr' : MANUAL_CAPA_SOURCE;
}

export interface CapaActionRow {
  description: string;
  /** User id (new) or legacy display name (old rows). */
  responsible: string;
  /** yyyy-mm-dd input value. */
  dueDate: string;
}

/** True when at least one action row has both a description and a responsible. */
export function hasCompleteActionRow(rows: CapaActionRow[]): boolean {
  return rows.some((r) => r.description.trim().length > 0 && r.responsible.trim().length > 0);
}

/**
 * Normalizes complete action rows into the CapaCreate actions shape
 * (minus id/status, which the service assigns). Incomplete rows are dropped.
 * Responsible stays the stored id; the name is resolved for display, falling
 * back to the raw value for legacy display-name entries.
 */
export function buildCapaActionPayload(
  rows: CapaActionRow[],
  userNameById: ReadonlyMap<string, string>,
): Array<{
  description: string;
  responsiblePerson: string;
  responsiblePersonName: string;
  dueDate: Date;
}> {
  return rows
    .filter((r) => r.description.trim().length > 0 && r.responsible.trim().length > 0)
    .map((r) => ({
      description: r.description.trim(),
      responsiblePerson: r.responsible,
      responsiblePersonName: userNameById.get(r.responsible) ?? r.responsible,
      dueDate: new Date(r.dueDate),
    }));
}

/**
 * Assignee display name: stored name first, then id → name lookup, then the
 * raw stored value (legacy display-name entries), '—' when nothing is stored.
 */
export function resolveUserDisplayName(
  assignedTo: string | undefined | null,
  assignedToName: string | undefined | null,
  userNameById: ReadonlyMap<string, string>,
): string {
  if (assignedToName && assignedToName.trim().length > 0) return assignedToName;
  if (assignedTo && assignedTo.trim().length > 0) return userNameById.get(assignedTo) ?? assignedTo;
  return '—';
}

/** Empty/blank strings → undefined so optional payload fields stay absent. */
export function trimToUndefined(value: string | undefined | null): string | undefined {
  if (value === undefined || value === null) return undefined;
  const t = value.trim();
  return t.length > 0 ? t : undefined;
}

/** Source-NCR lookup for the card header: prefer ncrId, fall back to ncrNumber. */
export function findSourceNcr(
  capa: { ncrId?: string; ncrNumber?: string },
  ncrById: ReadonlyMap<string, Ncr>,
  ncrByNumber: ReadonlyMap<string, Ncr>,
): Ncr | undefined {
  if (capa.ncrId && ncrById.has(capa.ncrId)) return ncrById.get(capa.ncrId);
  if (capa.ncrNumber && ncrByNumber.has(capa.ncrNumber)) return ncrByNumber.get(capa.ncrNumber);
  return undefined;
}

const NCR_SEVERITY_LABELS: Record<string, string> = {
  critical: 'حرج',
  major: 'رئيسي',
  minor: 'بسيط',
};

/** Arabic severity label for the card header; '—' when unknown/missing. */
export function ncrSeverityLabel(severity: string | undefined | null): string {
  if (!severity) return '—';
  return NCR_SEVERITY_LABELS[severity] ?? '—';
}
