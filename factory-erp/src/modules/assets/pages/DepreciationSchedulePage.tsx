import { useCallback, useState } from 'react';
import {
  useDepreciationRuns,
  useCreateDepreciationRun,
  usePostDepreciationRun,
  useReverseDepreciationRun,
} from '../hooks/useDepreciation';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { fmtCurrency, fmtDateShort } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';
import { useAuthStore } from '../../../stores/authStore';
import type { DepreciationRun, DepreciationRunLine } from '../../../types/firebase/assets';
import { toUserMessage } from '../../../lib/errorMessages';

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

// ── Warm design primitives ───────────────────────────────────────────────────

type RunStatus = DepreciationRun['status'];

const runStatusClasses: Record<RunStatus, string> = {
  draft: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  posted: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  reversed: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/** Status is never conveyed by colour alone: the Arabic label is always shown. */
function RunStatusPill({ status }: { status: RunStatus }) {
  const label = statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-0.5 font-warm-label text-warm-label-sm',
        runStatusClasses[status] ?? runStatusClasses.draft,
      )}
    >
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('h-4 w-4 shrink-0 text-light-on-surface-variant transition-transform dark:text-dark-on-surface-variant', expanded && 'rotate-180')}
    >
      <path d="M19 9l-7 7-7-7" />
    </svg>
  );
}

export default function DepreciationSchedulePage() {
  const [postRunId, setPostRunId] = useState<string | null>(null);
  const [reverseRunId, setReverseRunId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Mirrors the service gates: creating a run needs assets:write; posting and
  // reversing also need accounting write+post. The page previously offered all
  // three to any reader of the route.
  const { hasPermission } = useAuthStore();
  const canCreateRun = hasPermission('assets:write');
  const canPostRun = canCreateRun && hasPermission('accounting:write') && hasPermission('accounting:post');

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
        notes: 'جلسة إهلاك مُولَّدة تلقائياً',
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

  const toggleRun = (id: string) => setExpandedId((prev) => (prev === id ? null : id));

  return (
    /* B40: the header row used to be `flex items-center justify-between` with no
       `flex-col sm:flex-row` and no `flex-wrap`, so at 320px the heading collided
       with the ~200px create button. The warm header below wraps, and the title
       column is `min-w-0`. */
    <div
      dir="rtl"
      className="stitch-warm flex flex-1 flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">جدول الإهلاك</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            احتساب وترحيل قيود الإهلاك الشهرية للأصول الثابتة ومراجعة القيمة الدفترية
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreateRun}
          disabled={createMutation.isPending || !canCreateRun}
          title={canCreateRun ? undefined : 'يتطلب صلاحية تعديل الأصول'}
          className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
        >
          <PlusIcon />
          <span>{createMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء جرد إهلاك جديد'}</span>
        </button>
      </div>

      <div className="flex flex-col gap-gutter-md">
        {error && (
          <div role="alert" className="rounded-warm-md border border-light-error-container bg-light-error-container/40 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container/30 dark:text-dark-on-error-container">
            {error}
          </div>
        )}

        {isLoading ? (
          <div role="status" className="flex items-center justify-center py-section">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary dark:border-t-transparent" />
            <span className="sr-only">جارٍ تحميل جرود الإهلاك</span>
          </div>
        ) : !runs || runs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <path d="M3 3v18h18" />
              <path d="m19 9-5 5-4-4-3 3" />
            </svg>
            <div>
              <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لا توجد جرود إهلاك</h2>
              <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">أنشئ جرداً جديداً لبدء حساب الإهلاك.</p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-gutter-md">
            {runs.map((run) => {
              const expanded = expandedId === run.id;
              return (
                <div key={run.id} className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                  {/* div, not button: the row contains action buttons and button
                  nesting is invalid HTML (React hydration warning). */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={expanded}
                    onClick={() => toggleRun(run.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleRun(run.id); } }}
                    /* B40: `flex-col sm:flex-row` + `flex-wrap`. `min-w-0` on the
                       first group lets it shrink, and the run number is
                       `truncate` + `title` + `<bdi>` so a long Latin run number
                       cannot widen the row. */
                    className="flex w-full cursor-pointer flex-col items-start gap-3 p-4 text-start transition-colors hover:bg-light-surface-container dark:hover:bg-dark-surface-container sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                      <bdi dir="ltr" className="min-w-[6ch] max-w-[10ch] truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={run.runNumber}>{run.runNumber}</bdi>
                      <span className="font-warm-label text-warm-label-md"><bdi dir="ltr">{run.period}</bdi></span>
                      <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{formatDate(run.runDate)}</bdi>
                      <span className="whitespace-nowrap font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{run.lines.length} أصل</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-md tabular-nums text-light-primary dark:text-dark-primary">{formatMoney(run.totalAmount)}</bdi>
                      <RunStatusPill status={run.status} />
                      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                        {run.status === 'draft' && canPostRun && (
                          /* D: translucent hover token so the state is readable in
                             both themes (a light-mode-only background painted a
                             near-white block behind dark-green text in dark mode). */
                          <button
                            type="button"
                            onClick={() => setPostRunId(run.id)}
                            disabled={postMutation.isPending}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm-sm px-2 font-warm-label text-warm-label-sm text-green-700 transition-colors hover:bg-green-500/10 disabled:opacity-50 dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8"
                          >
                            ترحيل
                          </button>
                        )}
                        {run.status === 'posted' && canPostRun && (
                          <button
                            type="button"
                            onClick={() => setReverseRunId(run.id)}
                            disabled={reverseMutation.isPending}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm-sm px-2 font-warm-label text-warm-label-sm text-orange-700 transition-colors hover:bg-orange-500/10 disabled:opacity-50 dark:text-orange-400 dark:hover:bg-orange-500/20 sm:min-h-8"
                          >
                            عكس
                          </button>
                        )}
                      </div>
                      <ChevronIcon expanded={expanded} />
                    </div>
                  </div>

                  {expanded && (
                    <div className="border-t border-light-outline-variant px-gutter-md pb-gutter-md dark:border-dark-outline-variant">
                      {run.notes && <p className="mt-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{run.notes}</p>}
                      {/* B39: a 9-column table with NO `overflow-x-auto` wrapper — the
                          nearest scroll container was `#main-content`, so the WHOLE
                          PAGE scrolled sideways instead of the table. */}
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full min-w-[860px] text-sm">
                          <caption className="sr-only">بنود جرد الإهلاك {run.runNumber}</caption>
                          <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                            <tr className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-start font-medium">رقم الأصل</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-start font-medium">الاسم</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">التكلفة</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">القيمة المتبقية</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">الإهلاك قبل</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">الإهلاك خلال الفترة</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">الإهلاك بعد</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-end font-medium">القيمة الدفترية</th>
                              <th scope="col" className="whitespace-nowrap px-3 py-2 text-center font-medium">مكتمل</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                            {run.lines.map((line: DepreciationRunLine) => (
                              <tr key={line.assetId} className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container">
                                <td className="whitespace-nowrap px-3 py-2 font-warm-mono text-warm-mono-sm"><bdi dir="ltr">{line.assetTag}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 font-warm-body text-warm-body-sm">{line.assetName}</td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{formatMoney(line.cost)}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{formatMoney(line.cost - line.salvageValue)}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{formatMoney(line.accumulatedBefore)}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums text-light-primary dark:text-dark-primary"><bdi dir="ltr">{formatMoney(line.depreciationAmount)}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{formatMoney(line.accumulatedAfter)}</bdi></td>
                                <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{formatMoney(line.bookValueAfter)}</bdi></td>
                                <td className="px-3 py-2 text-center font-warm-label text-warm-label-sm">
                                  {line.fullyDepreciated ? (
                                    <span className="text-light-success dark:text-dark-success" aria-label="مكتمل">✓</span>
                                  ) : (
                                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t border-light-outline-variant font-warm-label text-warm-label-md dark:border-dark-outline-variant">
                              <td colSpan={5} className="px-3 py-2 text-start">إجمالي الإهلاك</td>
                              <td className="whitespace-nowrap px-3 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums text-light-primary dark:text-dark-primary"><bdi dir="ltr">{formatMoney(run.totalAmount)}</bdi></td>
                              <td colSpan={3}></td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!postRunId}
        onOpenChange={() => setPostRunId(null)}
        title="ترحيل جرد الإهلاك"
        description="سيتم ترحيل قيود الإهلاك وتحديث القيم الدفترية للأصول."
        confirmLabel="ترحيل"
        onConfirm={handleConfirmPost}
        isLoading={postMutation.isPending}
      >
        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا يمكن التراجع عن هذا الإجراء بسهولة.</p>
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
  );
}
