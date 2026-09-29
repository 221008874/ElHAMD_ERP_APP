import { forwardRef, useId } from 'react';
import { cn } from '../../lib/utils';

interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(
  ({ label, error, className, id, ...props }, ref) => {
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
        {error && (
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}
      </div>
    );
  },
);

TextField.displayName = 'TextField';
