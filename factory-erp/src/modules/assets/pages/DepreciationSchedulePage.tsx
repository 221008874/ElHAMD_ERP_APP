import { useCallback, useState } from 'react';
import {
  useDepreciationRuns,
  useCreateDepreciationRun,
  usePostDepreciationRun,
  useReverseDepreciationRun,
} from '../hooks/useDepreciation';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { fmtCurrency, fmtDateShort } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import type { DepreciationRunLine } from '../../../types/firebase/assets';

function currentPeriod(): string {
  const now = new Date();
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

/**
 * C15 — the shared `ar-EG` formatter. Both local formatters already pinned
 * `'ar-EG'` explicitly, so the locale is unchanged; routing through
 * `src/lib/arLocale.ts` keeps one definition of the app's number/date format
 * instead of a third private copy.
 */
function formatMoney(amount: number): string {
  return fmtCurrency(amount);
}

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try { return fmtDateShort(ts.toDate()); } catch { return '-'; }
}

export default function DepreciationSchedulePage() {
  const [postRunId, setPostRunId] = useState<string | null>(null);
  const [reverseRunId, setReverseRunId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: runs, isLoading } = useDepreciationRuns();
  const createMutation = useCreateDepreciationRun();
  const postMutation = usePostDepreciationRun();
  const reverseMutation = useReverseDepreciationRun();

  const handleCreateRun = useCallback(async () => {
    setError(null);
    try {
      await createMutation.mutateAsync({
        period: currentPeriod(),
        runDate: new Date(),
        notes: 'Auto-generated depreciation run',
      });
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'فشل إنشاء جرد الإهلاك' }));
    }
  }, [createMutation]);

  const handleConfirmPost = useCallback(async () => {
    if (!postRunId) return;
    try {
      await postMutation.mutateAsync(postRunId);
      setPostRunId(null);
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'فشل ترحيل جرد الإهلاك' }));
      setPostRunId(null);
    }
  }, [postRunId, postMutation]);

  const handleConfirmReverse = useCallback(async () => {
    if (!reverseRunId) return;
    try {
      await reverseMutation.mutateAsync(reverseRunId);
      setReverseRunId(null);
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'فشل عكس جرد الإهلاك' }));
      setReverseRunId(null);
    }
  }, [reverseRunId, reverseMutation]);

  return (
    /* B40: this page used to hand-roll its own `space-y-6` + `<h1>` header,
       bypassing `EntityPageLayout`/`PageHeader` entirely. The header row was
       `flex items-center justify-between` with no `flex-col sm:flex-row` and no
       `flex-wrap`, so at 320px the heading collided with the ~200px
       "إنشاء جرد إهلاك جديد" button and the create action was unreachable.
       Routing through the shared layout gives the header its own
       `flex-wrap` action slot for free. */
    <EntityPageLayout
      title="جدول الإهلاك"
      description="إنشاء وترحيل جرود الإهلاك الدورية للأصول الثابتة"
      actions={
        <button onClick={handleCreateRun} disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {createMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء جرد إهلاك جديد'}
        </button>
      }
    >
      <div className="space-y-6">
      {error && (
        <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">{error}</div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : !runs || runs.length === 0 ? (
        <div className="rounded-lg border bg-card px-6 py-12 text-center">
          <p className="text-lg font-semibold">لا توجد جرود إهلاك</p>
          <p className="mt-1 text-sm text-muted-foreground">أنشئ جرداً جديداً لبدء حساب الإهلاك.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {runs.map((run) => (
            <div key={run.id} className="rounded-lg border bg-card">
              {/* div, not button: the row contains action buttons and button
              nesting is invalid HTML (React hydration warning). */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpandedId(expandedId === run.id ? null : run.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpandedId(expandedId === run.id ? null : run.id); } }}
                /* B40: `flex-col sm:flex-row` + `flex-wrap`. The row held TWO
                   `flex items-center gap-4` groups with no wrapping, so the
                   run number, period, dates, total and the action buttons were
                   ~500px of non-negotiable content in a 272px card — a
                   guaranteed horizontal overflow at 320/360/390. `min-w-0` on
                   the first group lets it shrink, and the run number is
                   `truncate` + `title` + `<bdi>` so a long Latin run number
                   cannot widen the row. */
                className="flex w-full cursor-pointer flex-col items-start gap-3 p-4 text-start transition-colors hover:bg-muted/30 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                  <bdi dir="ltr" className="min-w-[6ch] max-w-[10ch] truncate font-mono text-xs text-muted-foreground" title={run.runNumber}>{run.runNumber}</bdi>
                  <span className="text-sm font-medium"><bdi dir="ltr">{run.period}</bdi></span>
                  <bdi dir="ltr" className="text-xs whitespace-nowrap text-muted-foreground">{formatDate(run.runDate)}</bdi>
                  <span className="text-xs whitespace-nowrap text-muted-foreground">{run.lines.length} أصل</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <bdi dir="ltr" className="text-sm font-mono tabular-nums whitespace-nowrap">{formatMoney(run.totalAmount)}</bdi>
                  <StatusBadge status={run.status} />
                  <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                    {run.status === 'draft' && (
                      /* D: `hover:bg-green-50` is a LIGHT-MODE-ONLY background.
                         In dark theme it painted a near-white block behind
                         dark-green text — an unreadable hover state. The
                         translucent token scales with the theme instead. */
                      <>
                        <button onClick={() => setPostRunId(run.id)} disabled={postMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 dark:text-green-400 dark:hover:bg-green-500/20">ترحيل</button>
                      </>
                    )}
                    {run.status === 'posted' && (
                      <button onClick={() => setReverseRunId(run.id)} disabled={reverseMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-orange-700 hover:bg-orange-500/10 dark:text-orange-400 dark:hover:bg-orange-500/20">عكس</button>
                    )}
                  </div>
                  <svg className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expandedId === run.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              {expandedId === run.id && (
                <div className="border-t px-4 pb-4">
                  {run.notes && <p className="mt-2 text-xs text-muted-foreground">{run.notes}</p>}
                  {/* B39: a 9-column table with NO `overflow-x-auto` wrapper — the
                      nearest scroll container was `#main-content`, so the WHOLE
                      PAGE scrolled sideways instead of the table. The wrapper
                      plus a `min-w` below it make the table the only element
                      that scrolls, and stops the browser compressing nine
                      columns into ~30px each. */}
                  <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[860px] text-sm">
                    <caption className="sr-only">بنود جرد الإهلاك {run.runNumber}</caption>
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">رقم الأصل</th>
                        <th scope="col" className="px-3 py-2 text-start font-medium whitespace-nowrap">الاسم</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">التكلفة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">القيمة المتبقية</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">الإهلاك قبل</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">الإهلاك خلال الفترة</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">الإهلاك بعد</th>
                        <th scope="col" className="px-3 py-2 text-end font-medium whitespace-nowrap">القيمة الدفترية</th>
                        <th scope="col" className="px-3 py-2 text-center font-medium whitespace-nowrap">مكتمل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.lines.map((line: DepreciationRunLine) => (
                        <tr key={line.assetId} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{line.assetTag}</bdi></td>
                          <td className="px-3 py-2">{line.assetName}</td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatMoney(line.cost)}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatMoney(line.cost - line.salvageValue)}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatMoney(line.accumulatedBefore)}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs text-green-700 tabular-nums whitespace-nowrap dark:text-green-400"><bdi dir="ltr">{formatMoney(line.depreciationAmount)}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatMoney(line.accumulatedAfter)}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap"><bdi dir="ltr">{formatMoney(line.bookValueAfter)}</bdi></td>
                          <td className="px-3 py-2 text-center">{line.fullyDepreciated ? '✓' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t font-medium">
                        <td colSpan={5} className="px-3 py-2 text-start">إجمالي الإهلاك</td>
                        <td className="px-3 py-2 text-end font-mono text-xs text-green-700 tabular-nums whitespace-nowrap dark:text-green-400"><bdi dir="ltr">{formatMoney(run.totalAmount)}</bdi></td>
                        <td colSpan={3}></td>
                      </tr>
                    </tfoot>
                  </table>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={!!postRunId}
        onOpenChange={() => setPostRunId(null)}
        title="ترحيل جرد الإهلاك"
        description="سيتم ترحيل قيود الإهلاك وتحديث القيم الدفترية للأصول."
        confirmLabel="ترحيل"
        onConfirm={handleConfirmPost}
        isLoading={postMutation.isPending}
      >
        <p className="text-sm text-muted-foreground">لا يمكن التراجع عن هذا الإجراء بسهولة.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!reverseRunId}
        onOpenChange={() => setReverseRunId(null)}
        title="عكس جرد الإهلاك"
        description="سيتم عكس قيود الإهلاك واستعادة القيم الدفترية السابقة."
        confirmLabel="عكس"
        variant="destructive"
        onConfirm={handleConfirmReverse}
        isLoading={reverseMutation.isPending}
      />
      </div>
    </EntityPageLayout>
  );
}
