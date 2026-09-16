import type { ReadinessIssue } from '../../lib/postingGates';

/**
 * Warning list for a failed posting gate (WI-2). Renders nothing when the
 * gate passes (or while its message list is empty) so it can sit inside any
 * confirm dialog or form without layout shifts.
 */
export function PostingGateAlert({ issues, loading }: { issues: ReadinessIssue[]; loading?: boolean }) {
  if (loading || issues.length === 0) return null;
  return (
    <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <p className="mb-1 font-medium text-amber-700 dark:text-amber-400">تعذر الإتمام — تحقق مما يلي:</p>
      <ul className="list-inside list-disc space-y-0.5 text-amber-700 dark:text-amber-400">
        {issues.map((i) => (
          <li key={i.code}>{i.message}</li>
        ))}
      </ul>
    </div>
  );
}
