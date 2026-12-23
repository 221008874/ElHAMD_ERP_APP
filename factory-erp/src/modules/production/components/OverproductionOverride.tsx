import { TextField } from '../../../components/forms';
import { fmtNum } from '../../../lib/arLocale';

/**
 * True when a completion would account for more units (good output + scrap)
 * than the order still has left.
 *
 * Shared by the two completion dialogs so their confirm-button gate and the
 * service's own bound are the same arithmetic. `1e-9` absorbs float noise from
 * fractional quantities.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function exceedsPlannedQuantity(accounted: number, planned: number, entering: number): boolean {
  return entering > planned - accounted + 1e-9;
}

interface OverproductionOverrideProps {
  /** Units already accounted for on the order (produced + scrapped). */
  accounted: number;
  /** Units planned for the order. */
  planned: number;
  /** Units entered in THIS completion (good output + scrap). */
  entering: number;
  /** The user holds `production:approve`, the permission the service requires. */
  canOverride: boolean;
  enabled: boolean;
  onEnabledChange: (value: boolean) => void;
  reason: string;
  onReasonChange: (value: string) => void;
  /** Styling for the reason input, to match the hosting dialog. */
  fieldClassName?: string;
}

/**
 * Shown only when a completion exceeds the order's remaining quantity.
 *
 * The service refuses that by default (decision C: good output + scrap ≤
 * planned quantity); an authorized user may override it with a reason, which
 * is written to the completion's audit entry. This component only collects
 * that decision in the UI — it never decides it.
 */
export function OverproductionOverride({
  accounted,
  planned,
  entering,
  canOverride,
  enabled,
  onEnabledChange,
  reason,
  onReasonChange,
  fieldClassName,
}: OverproductionOverrideProps) {
  if (!exceedsPlannedQuantity(accounted, planned, entering)) return null;
  const remaining = Math.max(0, planned - accounted);

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-warm border border-light-warning/40 bg-light-warning-container p-3 font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
    >
      <p className="leading-snug">
        الكمية المدخلة (إنتاج سليم + هالك = <bdi dir="ltr">{fmtNum(entering)}</bdi>) تتجاوز المتبقي من الأمر (
        <bdi dir="ltr">{fmtNum(remaining)}</bdi> من <bdi dir="ltr">{fmtNum(planned)}</bdi>).
        {canOverride
          ? ' يمكن التجاوز بصلاحية اعتماد الإنتاج مع تسجيل السبب.'
          : ' التجاوز يتطلب صلاحية اعتماد الإنتاج (production:approve) — راجع مشرف الإنتاج.'}
      </p>
      {canOverride && (
        <>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onEnabledChange(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <span>تجاوز الحد المسموح (يُسجَّل السبب في سجل التدقيق)</span>
          </label>
          {enabled && (
            <TextField
              label="سبب التجاوز (مطلوب)"
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
              className={fieldClassName}
            />
          )}
        </>
      )}
    </div>
  );
}
