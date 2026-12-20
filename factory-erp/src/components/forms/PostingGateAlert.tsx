import type { ReadinessIssue } from '../../lib/postingGates';

/**
 * Warning list for a failed posting gate (WI-2). Renders nothing when the
 * gate passes (or while its message list is empty) so it can sit inside any
 * confirm dialog or form without layout shifts.
 *
 * `onRetry` is offered only for the `period-check-failed` issue, which is a
 * transient read fault rather than a business block. Offering "retry" for a
 * genuinely closed period would imply the user can talk the period open.
 */
export function PostingGateAlert({
  issues,
  loading,
  onRetry,
}: {
  issues: ReadinessIssue[];
  loading?: boolean;
  onRetry?: () => void;
}) {
  if (loading || issues.length === 0) return null;
  const retryable = issues.some((i) => i.code === 'period-check-failed') && onRetry;
  return (
    <div role="alert" className="rounded-warm border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="mb-1 font-medium text-amber-700 dark:text-amber-400">لا يمكن الإتمام قبل معالجة النقاط التالية:</p>
      <ul className="list-inside list-disc space-y-0.5 text-amber-700 dark:text-amber-400">
        {issues.map((i) => (
          <li key={i.code}>{i.message}</li>
        ))}
      </ul>
      {retryable && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 inline-flex h-8 items-center justify-center rounded-warm border border-amber-500/50 px-3 text-xs font-medium text-amber-700 hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400"
        >
          إعادة التحقق
        </button>
      )}
    </div>
  );
}
