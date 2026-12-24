import type { ErrorContext } from '../types/error';
import { toUserMessage } from '../lib/errorMessages';

/**
 * Normalises anything a `catch` bound into the `ErrorContext` shape that
 * `ContextualError` renders.
 *
 * `message` is ARABIC, never English. This is the normaliser, not the throw
 * site: the service layer deliberately keeps English messages (they are
 * asserted on verbatim in unit tests and are what support reads in the
 * console), so the translation has to happen here — the last point before the
 * message becomes something a user can see. `toUserMessage` recognises the
 * service layer's message shapes and degrades to an honest Arabic `fallback`
 * otherwise, logging the original English for support.
 *
 * Nothing here renders today, which is precisely the trap: the first page to
 * render a `ContextualError` would otherwise inherit whatever
 * `error.message || 'خطأ غير معروف'` happened to be.
 *
 * The exported shape is unchanged: `code` / `message` / `details`.
 */
export function normalizeError(error: Error | ErrorContext | string | null): ErrorContext {
  if (!error) return { code: 'UNKNOWN', message: 'خطأ غير معروف' };
  if (typeof error === 'string') {
    return {
      code: 'UNKNOWN',
      message: toUserMessage(error, { fallback: 'خطأ غير معروف', context: 'normalizeError' }),
    };
  }
  if ('code' in error && 'message' in error) {
    // Already an `ErrorContext` — but its `message` was never localised, so
    // re-running it through `toUserMessage` is what keeps this branch safe too.
    return {
      ...error,
      message: toUserMessage(error.message, { fallback: 'خطأ غير معروف', context: 'normalizeError' }),
    };
  }
  return {
    code: 'EXCEPTION',
    message: toUserMessage(error, { fallback: 'خطأ غير معروف', context: 'normalizeError' }),
    details: { stack: error.stack },
  };
}

export function useErrorHandler() {
  return (error: unknown, context?: string) => {
    const normalized = normalizeError(error as Error | string);
    if (context) {
      normalized.details = { ...normalized.details, context };
    }
    return normalized;
  };
}