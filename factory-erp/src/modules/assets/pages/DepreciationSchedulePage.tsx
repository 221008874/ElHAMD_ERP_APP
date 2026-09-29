import { useCallback, useState } from 'react';
import {
  useDepreciationRuns,
  useCreateDepreciationRun,
  usePostDepreciationRun,
  useReverseDepreciationRun,
} from '../hooks/useDepreciation';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import type { DepreciationRunLine } from '../../../types/firebase/assets';

function currentPeriod(): string {
  const now = new Date();
  return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
}

function formatMoney(amount: number): string {
  return amount.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try { return ts.toDate().toLocaleDateString('ar-EG'); } catch { return '-'; }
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
      setError(e instanceof Error ? e.message : 'فشل إنشاء جرد الإهلاك');
    }
  }, [createMutation]);

  const handleConfirmPost = useCallback(async () => {
    if (!postRunId) return;
    try {
      await postMutation.mutateAsync(postRunId);
      setPostRunId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'فشل ترحيل جرد الإهلاك');
      setPostRunId(null);
    }
  }, [postRunId, postMutation]);

  const handleConfirmReverse = useCallback(async () => {
    if (!reverseRunId) return;
    try {
      await reverseMutation.mutateAsync(reverseRunId);
      setReverseRunId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'فشل عكس جرد الإهلاك');
      setReverseRunId(null);
    }
  }, [reverseRunId, reverseMutation]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">جدول الإهلاك</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            إنشاء وترحيل جرود الإهلاك الدورية للأصول الثابتة
          </p>
        </div>
        <button onClick={handleCreateRun} disabled={createMutation.isPending} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
          {createMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء جرد إهلاك جديد'}
        </button>
      </div>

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
                className="flex w-full cursor-pointer items-center justify-between p-4 text-start hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-4">
                  <span className="font-mono text-xs text-muted-foreground w-24">{run.runNumber}</span>
                  <span className="text-sm font-medium">{run.period}</span>
                  <span className="text-xs text-muted-foreground">{formatDate(run.runDate)}</span>
                  <span className="text-xs text-muted-foreground">{run.lines.length} أصل</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-sm font-mono">{formatMoney(run.totalAmount)}</span>
                  <StatusBadge status={run.status} />
                  <div className="flex gap-1" onClick={e => e.stopPropagation()}>
                    {run.status === 'draft' && (
                      <>
                        <button onClick={() => setPostRunId(run.id)} disabled={postMutation.isPending} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-green-600 hover:bg-green-50">ترحيل</button>
                      </>
                    )}
                    {run.status === 'posted' && (
                      <button onClick={() => setReverseRunId(run.id)} disabled={reverseMutation.isPending} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-orange-600 hover:bg-orange-50">عكس</button>
                    )}
                  </div>
                  <svg className={`h-4 w-4 text-muted-foreground transition-transform ${expandedId === run.id ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              {expandedId === run.id && (
                <div className="border-t px-4 pb-4">
                  {run.notes && <p className="mt-2 text-xs text-muted-foreground">{run.notes}</p>}
                  <table className="mt-2 w-full text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground border-b">
                        <th className="px-3 py-2 text-start font-medium">رقم الأصل</th>
                        <th className="px-3 py-2 text-start font-medium">الاسم</th>
                        <th className="px-3 py-2 text-start font-medium">التكلفة</th>
                        <th className="px-3 py-2 text-start font-medium">القيمة المتبقية</th>
                        <th className="px-3 py-2 text-start font-medium">الإهلاك قبل</th>
                        <th className="px-3 py-2 text-start font-medium">الإهلاك خلال الفترة</th>
                        <th className="px-3 py-2 text-start font-medium">الإهلاك بعد</th>
                        <th className="px-3 py-2 text-start font-medium">القيمة الدفترية</th>
                        <th className="px-3 py-2 text-start font-medium">مكتمل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {run.lines.map((line: DepreciationRunLine) => (
                        <tr key={line.assetId} className="border-b last:border-0">
                          <td className="px-3 py-2 font-mono text-xs">{line.assetTag}</td>
                          <td className="px-3 py-2">{line.assetName}</td>
                          <td className="px-3 py-2 font-mono text-xs">{formatMoney(line.cost)}</td>
                          <td className="px-3 py-2 font-mono text-xs">{formatMoney(line.cost - line.salvageValue)}</td>
                          <td className="px-3 py-2 font-mono text-xs">{formatMoney(line.accumulatedBefore)}</td>
                          <td className="px-3 py-2 font-mono text-xs text-green-600">{formatMoney(line.depreciationAmount)}</td>
                          <td className="px-3 py-2 font-mono text-xs">{formatMoney(line.accumulatedAfter)}</td>
                          <td className="px-3 py-2 font-mono text-xs">{formatMoney(line.bookValueAfter)}</td>
                          <td className="px-3 py-2 text-center">{line.fullyDepreciated ? '✓' : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-medium border-t">
                        <td colSpan={5} className="px-3 py-2 text-start">إجمالي الإهلاك</td>
                        <td className="px-3 py-2 font-mono text-xs text-green-600">{formatMoney(run.totalAmount)}</td>
                        <td colSpan={3}></td>
                      </tr>
                    </tfoot>
                  </table>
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
        description="سيتم ترحيل قيود الإهلاك وتحديث القيم الدفترية للأصول. لا يمكن التراجع عن هذا الإجراء بسهولة."
        confirmLabel="ترحيل"
        onConfirm={handleConfirmPost}
        isLoading={postMutation.isPending}
      />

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
