export interface SurfaceErrorDetail {
  title: string;
  description?: string;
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

import { toUserMessage } from './errorMessages';

export function surfaceError(detail: SurfaceErrorDetail): void {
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

  window.dispatchEvent(
    new CustomEvent<SurfaceErrorDetail>(SURFACE_ERROR_EVENT, {
      detail: { ...detail, description },
    }),
  );
}
