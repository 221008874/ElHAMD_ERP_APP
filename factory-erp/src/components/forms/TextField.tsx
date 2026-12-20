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
    const isNumeric = type === 'number';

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
          dir={isNumeric ? 'ltr' : undefined}
          className={cn(
            // `h-10` (40px), not `h-9` (36px): canonical touch-target minimum
            // for form controls, matching the `h-10` footer buttons of the same
            // FormDialog so a control and the button below it share a baseline.
            'flex h-10 w-full rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors',
            'placeholder:text-muted-foreground',
            'hover:border-ring/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:border-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            error ? 'border-destructive focus-visible:ring-destructive/40' : 'border-light-outline-variant dark:border-dark-outline-variant',
            /*
              Numeric fields inside an RTL document.

              Three separate defects, one block:

              1. `dir="ltr"` (set above on the element) — the digit run in
                 `9.143` is LTR, so under an inherited RTL direction the
                 integer and fractional halves get laid out as two separate
                 bidirectional runs and the value can read as `143.9`.
              2. `tabular-nums` — the default proportional figures make a
                 column of quantities jitter in width as the user types, and
                 digits visibly misalign against each other inside one field.
              3. The native spinner pair is what overlaps the digits. Browsers
                 place `::-webkit-inner-spin-button` / `outer-spin-button` at
                 the INLINE START, which under RTL is the right edge — the
                 arrows then sit on top of the digits inside a narrow (`w-20`)
                 column. `appearance-none` plus the two pseudo-element resets
                 removes them entirely; arrow-key stepping is unaffected, and
                 every one of these fields uses `step="any"` so the spinners
                 were never stepping by anything meaningful anyway.

              Same approach `SearchInput.tsx` already uses for
              `::-webkit-search-cancel-button`. */
            isNumeric && 'tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
            className,
          )}
          {...props}
        />
        {parsed && (
          <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
            {arDate(parsed)}
          </p>
        )}
        {hint && !error && (
          <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{hint}</p>
        )}
        {error && (
          <p role="alert" className="text-sm text-light-error dark:text-dark-error">{error}</p>
        )}
      </div>
    );
  },
);

TextField.displayName = 'TextField';
