import { forwardRef, useId } from 'react';
import { cn } from '../../lib/utils';
import { arDate } from '../../lib/arLocale';

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  /**
   * Quiet guidance shown under the control. Deliberately NOT an error: it
   * describes the expected shape of a value (e.g. "no rate is needed when the
   * currency matches the company's") and must never be styled or announced as a
   * validation failure.
   */
  hint?: string;
}

/** `yyyy-mm-dd`, the only shape a native date input accepts. */
function parseDateValue(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, error, hint, className, id, type, value, ...props }, ref) => {
    const autoId = useId();
    /*
      The id used to be derived from the LABEL TEXT
      (`label?.toLowerCase().replace(/\s+/g,'-')`). Any form with two fields
      sharing an Arabic label — two "الكمية" inputs in a line-item grid, a
      label repeated inside a map — then produced DUPLICATE DOM ids, and both
      `<label htmlFor>` elements pointed at whichever control happened to be
      registered first, so the second field was unlabelled. `useId()` is
      unique per instance and stable across renders; an explicit `id` prop
      still wins, which keeps every call site that passes one working.
    */
    const inputId = id ?? `textfield-${autoId}`;

    /*
      A native `<input type="date">` renders its day/month/year SEGMENTS in the
      BROWSER's UI locale — `2026 / 11 / 02` with Latin digits on an
      Arabic-configured Windows machine. Nothing in CSS, `lang`, or `dir` can
      change that: the segments belong to the OS control, not to our DOM. That
      left one Latin-numeral field sitting in an otherwise Arabic-Indic form,
      which is the same class of inconsistency as the `toLocaleString('en-US')`
      calls this codebase already fixed.

      Replacing the control would cost the native calendar, the numeric
      keyboard, and the accessibility semantics that make a date entry usable
      at all. So the control stays and the SELECTED date is echoed underneath
      in Arabic — `arDate` already pins ar-EG, so the user reads
      `٠٢/١١/٢٠٢٦` and the digits match every other figure in the app, while
      typing, the picker and the submitted `yyyy-mm-dd` value are unchanged.
    */
    const parsed = type === 'date' ? parseDateValue(value) : null;

    return (
      <div className="space-y-1">
        {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
            descenders (ر، و، ي) and stacked diacritics. */}
        {label && (
          <label htmlFor={inputId} className="text-sm font-medium leading-snug">
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          type={type}
          value={value}
          className={cn(
            // `h-10` (40px), not `h-9` (36px): canonical touch-target minimum
            // for form controls, matching the `h-10` footer buttons of the same
            // FormDialog so a control and the button below it share a baseline.
            'flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors',
            'placeholder:text-muted-foreground',
            'hover:border-ring/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:border-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            error ? 'border-destructive focus-visible:ring-destructive/40' : 'border-input',
            className,
          )}
          {...props}
        />
        {parsed && (
          <p className="text-xs text-muted-foreground" dir="ltr">
            {arDate(parsed)}
          </p>
        )}
        {hint && !error && (
          <p className="text-xs text-muted-foreground">{hint}</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}
      </div>
    );
  },
);

TextField.displayName = 'TextField';
