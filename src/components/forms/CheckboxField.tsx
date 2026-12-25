import { forwardRef, useId } from 'react';
import { cn } from '../../lib/utils';

interface CheckboxFieldProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  error?: string;
}

export const CheckboxField = forwardRef<HTMLInputElement, CheckboxFieldProps>(
  ({ label, error, className, id, ...props }, ref) => {
    const autoId = useId();
    // Same defect as TextField/TextAreaField/SelectField: a label-derived id
    // produced duplicate DOM ids when two checkboxes shared an Arabic label
    // (a "نشط" toggle repeated per line item), and both `<label htmlFor>`
    // pointed at the first control. `useId()` is per-instance; an explicit `id`
    // still wins.
    const checkboxId = id ?? `checkbox-${autoId}`;
    return (
      <div className="space-y-1">
        {/* `flex-wrap` + `min-w-0`: the label is a full sentence in several
            call sites and a long one used to push the row's other controls
            past the panel edge. */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={ref}
            id={checkboxId}
            type="checkbox"
            className={cn(
              'h-4 w-4 shrink-0 rounded border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary ring-offset-background',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              'disabled:cursor-not-allowed disabled:opacity-50',
              className,
            )}
            {...props}
          />
          {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
              descenders (ر، و، ي) and stacked diacritics. */}
          {label && (
            <label htmlFor={checkboxId} className="min-w-0 text-sm font-medium leading-snug">
              {label}
            </label>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-light-error dark:text-dark-error">{error}</p>
        )}
      </div>
    );
  },
);

CheckboxField.displayName = 'CheckboxField';
