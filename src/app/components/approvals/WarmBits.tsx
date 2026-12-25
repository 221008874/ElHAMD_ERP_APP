import type { ReactNode } from 'react';
import { arDateTime, fmtNum } from '../../../lib/arLocale';
import { useCurrencySymbol } from '../../../hooks/useCurrencySymbol';

/** Shared number/date renderers for the warm Approval Centre.
 *
 * Every figure that sits inside an Arabic paragraph is bidi-isolated here so the
 * call sites cannot forget it: identifiers and digits are wrapped in `<bdi>`
 * (with `dir="ltr"` for Latin runs) and the Arabic currency symbol is kept
 * OUTSIDE the isolate, otherwise it would be pulled into the LTR run and read
 * before the amount.
 */

const MONEY_OPTS: Intl.NumberFormatOptions = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

/** A document number / code: Latin token, isolated LTR, tabular figures. */
export function DocNumber({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <bdi dir="ltr" className={`font-warm-mono text-warm-mono-md tabular-nums ${className}`}>
      {children}
    </bdi>
  );
}

/** Money amount: digits isolated LTR, Arabic currency symbol outside the isolate. */
export function Money({
  value,
  size = 'md',
  className = '',
}: {
  value: number;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const symbol = useCurrencySymbol();
  const sizeClass =
    size === 'lg' ? 'text-warm-mono-lg' : size === 'sm' ? 'text-warm-mono-sm' : 'text-warm-mono-md';
  return (
    <span
      className={`inline-flex items-baseline gap-1 whitespace-nowrap font-warm-mono tabular-nums ${sizeClass} ${className}`}
    >
      <bdi dir="ltr">{fmtNum(value, MONEY_OPTS)}</bdi>
      {symbol ? <span className="font-warm-label text-warm-label-sm">{symbol}</span> : null}
    </span>
  );
}

/** A stored date value (Timestamp / Date / ISO string), isolated and localised. */
export function WarmDate({
  value,
  fallback = '',
  className = '',
}: {
  value: unknown;
  fallback?: string;
  className?: string;
}) {
  const text = arDateTime(value, fallback);
  if (!text) return null;
  return <bdi className={`font-warm-mono text-warm-mono-sm tabular-nums ${className}`}>{text}</bdi>;
}

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** Lifecycle-stage marker. Shape differs per state, so the state is never
 *  conveyed by colour alone. */
export function StageIcon({ state }: { state: 'done' | 'current' | 'upcoming' }) {
  if (state === 'done') {
    return (
      <svg {...iconProps}>
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <path d="m22 4-10 10.01-3-3" />
      </svg>
    );
  }
  if (state === 'current') {
    return (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
    );
  }
  return (
    <svg {...iconProps}>
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

export function LockIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function RefreshIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function InboxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

export function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function CheckIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function CloseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}
