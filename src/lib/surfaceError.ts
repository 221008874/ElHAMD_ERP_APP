import { toUserMessage } from './errorMessages';
import { actionForMessage } from './errorAction';
import type { ErrorAction } from '../types/errors';
export interface SurfaceErrorDetail {
  title: string;
  description?: string;
  /**
   * Optional "next step": the page that unblocks the refused action. When
   * omitted, it is resolved from the description (see `errorAction.ts`).
   */
  action?: ErrorAction;
  /**
   * Severity of the notification. Defaults to `'error'`.
   *
   * A write that COMMITTED but had a follow-on failure (the goods receipt
   * posted, but one of its inspections could not be drafted) must NOT be
   * announced as an error: the page raises its own success toast immediately
   * after, so the user received "تم الترحيل بنجاح" and a red error toast for one
   * action — with the error announced assertively, which is the priority a
   * screen reader reserves for "your write did not happen".
   */
  type?: 'error' | 'warning';
}

export const SURFACE_ERROR_EVENT = 'app:surface-error';

/**
 * Errors thrown by the service layer are written in English because they are
 * also read in logs and in tests, and several are asserted on verbatim (e.g.
 * `AuthorizationService` throws "Role document 'X' not found" and
 * `BaseService` throws "create refused: the acting user could not be
 * resolved…"). Those raw strings were being rendered straight into the Arabic
 * UI by the global MutationCache/QueryCache handlers, which leaked internal
 * identifiers and told an Arabic-speaking clerk nothing actionable.
 *
 * The mapping lives in `src/lib/errorMessages.ts` — at the single point where
 * an internal error becomes user-visible — rather than at each throw site, so:
 *   - the English message is preserved for `console.error` and for tests;
 *   - the rules that decide when to throw are untouched;
 *   - adding a new known failure is one entry in one file.
 *
 * `toUserMessage` is the fallback: it is honest rather than pretending to know
 * the cause. An unmapped error still surfaces as Arabic (and logs the English),
 * which is the important part.
 */
export { translateError, toUserMessage } from './errorMessages';


function dispatch(detail: SurfaceErrorDetail): void {
  if (typeof window === 'undefined') return;
  if (!detail?.title) return;

  // The original English is still useful for support, so it goes to the console;
  // what the user sees is Arabic only.
  if (detail.description) {
    console.error(`[surfaceError] ${detail.title}:`, detail.description);
  }

  const description = detail.description
    ? toUserMessage(detail.description, { context: 'surfaceError' })
    : undefined;
  // Resolved from the RAW description (English), before it is localised.
  const action = detail.action ?? actionForMessage(detail.description) ?? undefined;

  window.dispatchEvent(
    new CustomEvent<SurfaceErrorDetail>(SURFACE_ERROR_EVENT, {
      detail: { ...detail, ...(description ? { description } : {}), ...(action ? { action } : {}) },
    }),
  );
}

/** Announces a failure. The operation did not complete. */
export function surfaceError(detail: SurfaceErrorDetail): void {
  dispatch({ type: 'error', ...detail });
}

/**
 * Announces a partial failure or a caveat on an operation that DID succeed.
 *
 * Use this, not `surfaceError`, whenever the write committed. The difference is
 * not cosmetic: `surfaceError` raises `role="alert"` / `aria-live="assertive"`,
 * so a screen reader interrupts with it — announcing a failure where the user's
 * data was in fact saved.
 */
export function surfaceWarning(detail: SurfaceErrorDetail): void {
  dispatch({ type: 'warning', ...detail });
}
