/**
 * Single source of truth for "is this CAPA open?".
 *
 * Approved decision: **`verifying` IS open.** A CAPA in `verifying` has finished
 * its corrective actions but has not yet been signed off, and the lifecycle in
 * `QualityService` (`capaTransitions`, `QualityService.ts:34-43`) allows it to go
 * straight back to `open` — so it is unresolved work, not a completed one.
 *
 * This module exists because the definition was previously written out twice and
 * the two copies disagreed: the Quality KPI allow-listed four statuses and
 * excluded `verifying`, while the CAPA page used a deny-list
 * (`closed` / `effective` / `cancelled`) and therefore included it. A `verifying`
 * CAPA past its target date was drawn **overdue** on the page while the dashboard
 * reported **0** open and **0** overdue, from the same documents. Both now read
 * from here, so they cannot drift again.
 *
 * It lives in `src/lib/` (like `postingGates.ts`) because it is consumed by both a
 * service (`QualityService`) and UI (`CapasPage`), and `src/services/*` must not
 * import from `src/modules/*`.
 *
 * Unchanged by this decision: `closed` and `cancelled` are terminal and are not
 * open; `effective` is treated as complete (it is one of the two states on which
 * `updateCapaStatus` stamps `completedDate`, and it can only move on to `closed` or
 * be reopened). Transition legality is untouched.
 */
import type { CapaStatus } from '../types/firebase/capa';

/**
 * The open CAPA statuses, in lifecycle order. Doubles as the `in [...]` list for
 * the dashboard queries so the predicate and the query can never disagree.
 */
export const OPEN_CAPA_STATUSES: readonly CapaStatus[] = [
  'open',
  'investigating',
  'action_planned',
  'implementing',
  'verifying',
];

/** True when a CAPA in `status` is still open. `verifying` counts as open. */
export function isOpenCapa(status: CapaStatus | string | null | undefined): boolean {
  if (!status) return false;
  return (OPEN_CAPA_STATUSES as readonly string[]).includes(status);
}

/**
 * Terminal / settled statuses. Kept as a named export because the CAPA page uses
 * the exact inverse of {@link isOpenCapa} for its "settled" badge and close
 * action; deriving it here keeps that consistent too.
 */
export function isSettledCapa(status: CapaStatus | string | null | undefined): boolean {
  return Boolean(status) && !isOpenCapa(status);
}
