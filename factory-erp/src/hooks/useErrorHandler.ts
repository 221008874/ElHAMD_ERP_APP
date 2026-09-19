import type { ErrorContext } from '../types/error';

export function normalizeError(error: Error | ErrorContext | string | null): ErrorContext {
  if (!error) return { code: 'UNKNOWN', message: 'خطأ غير معروف' };
  if (typeof error === 'string') return { code: 'UNKNOWN', message: error };
  if ('code' in error && 'message' in error) return error as ErrorContext;
  return { code: 'EXCEPTION', message: error.message || 'خطأ غير معروف', details: { stack: error.stack } };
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