import { PERIOD_PRESETS, matchesPeriodPreset, resolvePeriodPreset } from '../services/reportPeriod';

/**
 * Small shared report widgets.
 *
 * They live beside the module rather than inside `AccountingReportComponents`
 * so the warm operational tabs can use them without importing the accounting
 * bundle (and without dragging its hooks into a test that mocks that module).
 */

export type StatTone = 'primary' | 'success' | 'warning' | 'error' | 'neutral';

const TONE_CLASS: Record<StatTone, string> = {
  primary: 'text-light-primary dark:text-dark-primary',
  success: 'text-light-success dark:text-dark-success',
  warning: 'text-light-warning dark:text-dark-warning',
  error: 'text-light-error dark:text-dark-error',
  neutral: 'text-light-on-surface dark:text-dark-on-surface',
};

/**
 * One KPI figure with a label and a one-line hint.
 *
 * The figure is wrapped in `<bdi dir="ltr">` so a signed or grouped number
 * keeps its digits together inside the RTL paragraph.
 */
export function SummaryTile({
  label,
  value,
  hint,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: StatTone;
}) {
  return (
    <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
      <p className="mb-gutter-xs font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</p>
      <p className={`font-warm-mono text-warm-headline-md tabular-nums ${TONE_CLASS[tone]}`}>
        <bdi dir="ltr">{value}</bdi>
      </p>
      {hint && <p className="mt-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{hint}</p>}
    </div>
  );
}

/**
 * Text filter for a loaded report table.
 *
 * `type="search"` gives the browser's own clear affordance and the right
 * mobile keyboard; the accessible name comes from the visible placeholder via
 * `aria-label`, because a `<label>` wrapped around a search box in a toolbar
 * would add visual noise to every tab.
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  label,
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}) {
  return (
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className={`h-9 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary sm:w-64 ${className}`}
    />
  );
}

/**
 * Preset chips for a from/to range. The active chip is derived by comparing
 * the current range against the resolved presets, so editing the date inputs
 * directly simply leaves every chip inactive (a custom range) with no state to
 * synchronise.
 */
export function PeriodPresetBar({
  from,
  to,
  onChange,
  now,
}: {
  from: Date;
  to: Date;
  onChange: (from: Date, to: Date) => void;
  /** Injectable clock for tests. */
  now?: Date;
}) {
  const clock = now ?? new Date();
  return (
    <div role="group" aria-label="فترات جاهزة" className="flex flex-wrap items-center gap-1">
      {PERIOD_PRESETS.map((preset) => {
        const active = matchesPeriodPreset({ from, to }, preset.key, clock);
        return (
          <button
            key={preset.key}
            type="button"
            aria-pressed={active}
            onClick={() => {
              const period = resolvePeriodPreset(preset.key, clock);
              onChange(period.from, period.to);
            }}
            className={`min-h-[32px] rounded-warm border px-2.5 font-warm-label text-warm-label-sm transition-colors duration-100 ${
              active
                ? 'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary'
                : 'border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high'
            }`}
          >
            {preset.label}
          </button>
        );
      })}
    </div>
  );
}
