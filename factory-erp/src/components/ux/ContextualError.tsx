import { AlertCircleIcon, InfoIcon, AlertTriangleIcon } from './icons';
import { cn } from '../../lib/utils';

export interface ErrorContext {
  code: string;
  message: string;
  details?: Record<string, any>;
  recoverable?: boolean;
  retryAction?: () => Promise<void>;
  helpUrl?: string;
}

interface ContextualErrorProps {
  error: Error | ErrorContext | string | null;
  onRetry?: () => void;
  onDismiss?: () => void;
  showDetails?: boolean;
  className?: string;
}

export function ContextualError({ error, onRetry, onDismiss, showDetails = true, className }: ContextualErrorProps) {
  if (!error) return null;

  const ctx = normalizeError(error);
  const isRecoverable = ctx.recoverable ?? true;

  return (
    <div
      className={cn(
        'rounded-lg border p-4 space-y-3',
        ctx.code?.startsWith('VALIDATION') && 'border-amber-200 bg-amber-50',
        ctx.code?.startsWith('PERMISSION') && 'border-red-200 bg-red-50',
        ctx.code?.startsWith('STATE') && 'border-blue-200 bg-blue-50',
        'border-red-200 bg-red-50',
        className
      )}
      role="alert"
    >
<div className="flex items-start gap-3">
          <div className="flex-shrink-0 mt-0.5">
            {ctx.code?.startsWith('VALIDATION') && <AlertTriangleIcon className="h-5 w-5 text-amber-600" />}
            {ctx.code?.startsWith('PERMISSION') && <AlertCircleIcon className="h-5 w-5 text-red-600" />}
            {ctx.code?.startsWith('STATE') && <InfoIcon className="h-5 w-5 text-blue-600" />}
            {!ctx.code?.startsWith('VALIDATION') && !ctx.code?.startsWith('PERMISSION') && !ctx.code?.startsWith('STATE') && <AlertCircleIcon className="h-5 w-5 text-red-600" />}
          </div>
        <div className="flex-1 space-y-2">
          <div className="flex items-center gap-2">
            <strong className="text-base font-medium text-foreground">{ctx.message}</strong>
            {ctx.code && <span className="text-xs px-2 py-0.5 rounded bg-muted text-muted-foreground font-mono">{ctx.code}</span>}
          </div>

          {ctx.details && showDetails && (
            <details className="group">
              <summary className="text-sm text-muted-foreground cursor-pointer flex items-center gap-1">
                تفاصيل الخطأ
                <svg className="h-4 w-4 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </summary>
              <pre className="mt-2 p-3 text-xs font-mono bg-muted rounded overflow-x-auto text-muted-foreground/80">
                {JSON.stringify(ctx.details, null, 2)}
              </pre>
            </details>
          )}

          {ctx.helpUrl && (
            <a href={ctx.helpUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-primary hover:underline flex items-center gap-1">
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="8"/></svg>
              دليل المساعدة
            </a>
          )}

          {isRecoverable && onRetry && (
            <button
              onClick={onRetry}
              className="mt-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              إعادة المحاولة
            </button>
          )}

          {onDismiss && (
            <button onClick={onDismiss} className="text-sm text-muted-foreground hover:underline">
              إغلاق
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function normalizeError(error: Error | ErrorContext | string | null): ErrorContext {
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

interface InlineErrorProps {
  message: string;
  code?: string;
}

export function InlineError({ message, code }: InlineErrorProps) {
  const codeDisplay = code ? <span className="text-xs px-1.5 py-0.5 rounded bg-red-100 font-mono">{code}</span> : null;
  return (
    <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700 flex items-center gap-2">
      <AlertCircleIcon className="h-4 w-4 flex-shrink-0" />
      <span className="flex-1">{message}</span>
      {codeDisplay}
    </div>
  );
}

interface FieldErrorProps {
  message: string;
  code?: string;
}

export function FieldError({ message }: FieldErrorProps) {
  return (
    <div className="text-sm text-red-600 flex items-center gap-1">
      <AlertCircleIcon className="h-3 w-3" />
      <span>{message}</span>
    </div>
  );
}

export function ValidationError({ errors }: { errors: Record<string, string[]> }) {
  return (
    <div className="space-y-1" role="alert">
      {Object.entries(errors).map(([field, messages]) => (
        <div key={field} className="text-sm text-red-600 flex items-center gap-1">
          <AlertCircleIcon className="h-3 w-3" />
          <span className="font-medium">{field}:</span>
          <span>{messages.join(', ')}</span>
        </div>
      ))}
    </div>
  );
}

export function SuccessMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700 flex items-center gap-2">
      <svg className="h-5 w-5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
      <span className="flex-1">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="text-sm text-green-600 hover:underline">إغلاق</button>}
    </div>
  );
}

export function InfoMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="rounded border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700 flex items-center gap-2">
      <svg className="h-5 w-5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="16" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="8" />
      </svg>
      <span className="flex-1">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="text-sm text-blue-600 hover:underline">إغلاق</button>}
    </div>
  );
}

export function WarningMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 flex items-center gap-2">
      <svg className="h-5 w-5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <span className="flex-1">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="text-sm text-amber-600 hover:underline">إغلاق</button>}
    </div>
  );
}