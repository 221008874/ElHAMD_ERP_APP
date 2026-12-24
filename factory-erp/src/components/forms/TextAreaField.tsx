import { forwardRef, useId } from 'react';
import { cn } from '../../lib/utils';

interface TextAreaFieldProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const TextAreaField = forwardRef<HTMLTextAreaElement, TextAreaFieldProps>(
  ({ label, error, className, id, ...props }, ref) => {
    const autoId = useId();
    // See TextField.tsx: a label-derived id produced duplicate DOM ids whenever
    // two fields shared an Arabic label, and both `<label htmlFor>` then pointed
    // at the same control. `useId()` is per-instance and stable; an explicit
    // `id` prop still wins.
    const textareaId = id ?? `textarea-${autoId}`;
    return (
      <div className="space-y-1">
        {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
            descenders (ر، و، ي) and stacked diacritics. */}
        {label && (
          <label htmlFor={textareaId} className="text-sm font-medium leading-snug">
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={textareaId}
          className={cn(
            // `min-h-[80px]` unchanged, and deliberately NOT lowered to the
            // `h-10` the audit's B15 line suggests. B15 exists to raise
            // UNDER-sized controls to the 40px touch target; a textarea is
            // already 80px, which satisfies that floor, and forcing `h-10`
            // would collapse it to a two-line 40px box and make long notes
            // unreadable. `leading-snug` on the box keeps Arabic line
            // breathing room, matching the label.
            'flex min-h-[80px] w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm leading-snug ring-offset-background shadow-xs transition-colors',
            'placeholder:text-muted-foreground',
            'hover:border-ring/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:border-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            error ? 'border-destructive focus-visible:ring-destructive/40' : 'border-light-outline-variant dark:border-dark-outline-variant',
            className,
          )}
          {...props}
        />
        {error && (
          <p role="alert" className="text-sm text-light-error dark:text-dark-error">{error}</p>
        )}
      </div>
    );
  },
);

TextAreaField.displayName = 'TextAreaField';
