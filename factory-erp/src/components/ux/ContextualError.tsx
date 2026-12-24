import { AlertCircleIcon, InfoIcon, AlertTriangleIcon } from './icons';
import { cn } from '../../lib/utils';
import { normalizeError } from '../../hooks/useErrorHandler';
import type { ErrorContext } from '../../types/error';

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

  /*
    One variant → one set of classes.

    This used to be a chain of independent `cn()` arguments ending in an
    UNCONDITIONAL `'border-red-200 bg-red-50'`. `twMerge` keeps the last one
    that conflicts, so the red always won: a VALIDATION error rendered a red
    panel with an amber icon, and a STATE error a red panel with a blue one —
    the panel and its own icon contradicted each other, and severity
    information was lost. Each variant now owns its classes outright, with
    `dark:` pairs (D9) because the rest of the app is dark-aware and these
    light-only palettes were near-white cards on a near-black page.
  */
  const variantClasses = ctx.code?.startsWith('VALIDATION')
    ? 'border-amber-200 bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/40'
    : ctx.code?.startsWith('STATE')
      ? 'border-blue-200 bg-blue-50 dark:border-blue-800/60 dark:bg-blue-950/40'
      : 'border-red-200 bg-red-50 dark:border-red-800/60 dark:bg-red-950/40';

  return (
    <div
      className={cn('space-y-3 rounded-warm-lg border p-4', variantClasses, className)}
      role="alert"
    >
      {/* `flex-wrap` + `min-w-0` + `break-words`: this header row held a
          two-line message next to a `font-mono` code chip with no wrap, so the
          combined run overflowed a 272px container. */}
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0">
          {ctx.code?.startsWith('VALIDATION') && <AlertTriangleIcon className="h-5 w-5 text-amber-600 dark:text-amber-400" />}
          {ctx.code?.startsWith('PERMISSION') && <AlertCircleIcon className="h-5 w-5 text-red-600 dark:text-red-400" />}
          {ctx.code?.startsWith('STATE') && <InfoIcon className="h-5 w-5 text-blue-600 dark:text-blue-400" />}
          {!ctx.code?.startsWith('VALIDATION') && !ctx.code?.startsWith('PERMISSION') && !ctx.code?.startsWith('STATE') && <AlertCircleIcon className="h-5 w-5 text-red-600 dark:text-red-400" />}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong className="min-w-0 break-words text-base font-medium text-light-on-surface dark:text-dark-on-surface">{ctx.message}</strong>
            {ctx.code && <span className="shrink-0 rounded bg-light-surface-container dark:bg-dark-surface-container-high px-2 py-0.5 font-mono text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{ctx.code}</span>}
          </div>

          {ctx.details && showDetails && (
            <details className="group">
              <summary className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant cursor-pointer flex items-center gap-1">
                تفاصيل الخطأ
                <svg className="h-4 w-4 transition-transform group-open:rotate-180" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
              </summary>
              <pre className="mt-2 p-3 text-xs font-mono bg-light-surface-container dark:bg-dark-surface-container-high rounded overflow-x-auto text-muted-foreground/80">
                {JSON.stringify(ctx.details, null, 2)}
              </pre>
            </details>
          )}

          {ctx.helpUrl && (
            <a href={ctx.helpUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-light-primary dark:text-dark-primary hover:underline flex items-center gap-1">
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="8"/></svg>
              دليل المساعدة
            </a>
          )}

          {isRecoverable && onRetry && (
            <button
              onClick={onRetry}
              className="mt-2 whitespace-nowrap rounded-warm bg-light-primary dark:bg-dark-primary px-3 py-1.5 text-sm font-medium text-light-on-primary dark:text-dark-on-primary hover:bg-light-primary-container dark:hover:bg-dark-primary-container"
            >
              إعادة المحاولة
            </button>
          )}

          {onDismiss && (
            <button onClick={onDismiss} className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:underline">
              إغلاق
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface InlineErrorProps {
  message: string;
  code?: string;
}

/*
  The five leaf messages below all hard-coded a light-only palette
  (`bg-red-50 text-red-700` and friends). The app is dark-aware, so in dark
  mode these rendered as near-white cards with near-black body text on a
  near-black page. Each now carries a `dark:` pair, matching the pattern
  `PostingGateAlert.tsx` already uses.
*/
export function InlineError({ message, code }: InlineErrorProps) {
  const codeDisplay = code ? <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-xs dark:bg-red-950/60 dark:text-red-300">{code}</span> : null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300">
      <AlertCircleIcon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 break-words">{message}</span>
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
    <div className="flex items-center gap-1 text-sm text-red-600 dark:text-red-400">
      <AlertCircleIcon className="h-3 w-3 shrink-0" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  );
}

export function ValidationError({ errors }: { errors: Record<string, string[]> }) {
  return (
    <div className="space-y-1" role="alert">
      {Object.entries(errors).map(([field, messages]) => (
        <div key={field} className="flex flex-wrap items-center gap-1 text-sm text-red-600 dark:text-red-400">
          <AlertCircleIcon className="h-3 w-3 shrink-0" />
          {/*
            `<bdi dir="ltr">` with the colon INSIDE it. The field name is a
            camelCase token (`userEmail`, `unitPrice`); in an RTL paragraph a
            neutral colon following it is resolved by the surrounding run, so
            the colon landed on the wrong side and the row read `:userEmail`.
            Isolating the whole `field:` pair fixes the ordering without
            changing any copy.

            `join('، ')` — the ARABIC comma, not ASCII `, `. An ASCII comma
            between two Arabic sentences is bidi-neutral and migrates to the
            wrong edge, gluing the list together at the wrong place. Same
            joiner `DocumentChain.tsx` already uses.
          */}
          <span className="font-medium">
            <bdi dir="ltr">{field}:</bdi>
          </span>
          <span>{messages.join('، ')}</span>
        </div>
      ))}
    </div>
  );
}

export function SuccessMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-green-200 bg-green-50 p-3 text-sm text-green-700 dark:border-green-800/60 dark:bg-green-950/40 dark:text-green-300">
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="whitespace-nowrap text-sm text-green-600 hover:underline dark:text-green-400">إغلاق</button>}
    </div>
  );
}

export function InfoMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-300">
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="16" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="8" />
      </svg>
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="whitespace-nowrap text-sm text-blue-600 hover:underline dark:text-blue-400">إغلاق</button>}
    </div>
  );
}

export function WarningMessage({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
      <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onDismiss && <button onClick={onDismiss} className="whitespace-nowrap text-sm text-amber-600 hover:underline dark:text-amber-400">إغلاق</button>}
    </div>
  );
}
