import { useMemo, useState } from 'react';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import {
  useRevisionsByBom,
  useCreateBomRevision,
  useApproveBomRevision,
  useSupersedeBomRevision,
} from '../hooks/useProduction';
import type { Bom } from '../../../types/firebase/boms';
import { fmtCurrency, fmtNum, fmtTimestamp } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

interface BomRevisionsDialogProps {
  bom: Bom | null;
  onOpenChange: (open: boolean) => void;
  canWrite?: boolean;
}

export function BomRevisionsDialog({ bom, onOpenChange, canWrite = false }: BomRevisionsDialogProps) {
  const open = !!bom;
  const { data: revisions = [], isLoading } = useRevisionsByBom(bom?.id ?? null);

  const [version, setVersion] = useState('');
  const [reason, setReason] = useState('');
  const [approveId, setApproveId] = useState<string | null>(null);
  const [supersedeId, setSupersedeId] = useState<string | null>(null);
  const { toast } = useToast();

  // Suggest the next minor version from the BOM's current version (1.0 → 1.1),
  // resetting whenever a different BOM is opened (render-time adjustment,
  // the endorsed pattern for derived form state).
  const suggestedVersion = useMemo(() => {
    const m = /^(\d+)\.(\d+)$/.exec((bom?.version ?? '').trim());
    if (!m) return '1.0';
    return `${m[1]}.${Number(m[2]) + 1}`;
  }, [bom?.version]);
  const [lastBomId, setLastBomId] = useState<string | null>(null);
  if (bom && bom.id !== lastBomId) {
    setLastBomId(bom.id);
    setVersion(suggestedVersion);
  }

  const createMutation = useCreateBomRevision();
  const approveMutation = useApproveBomRevision();
  const supersedeMutation = useSupersedeBomRevision();

  const approveRev = revisions.find((r) => r.id === approveId) ?? null;
  const supersedeRev = revisions.find((r) => r.id === supersedeId) ?? null;
  const costDiff = (revTotal: number) =>
    bom ? revTotal - bom.totalCost : 0;

  const resetForm = () => {
    setVersion('');
    setReason('');
  };

  const handleCreate = async () => {
    if (!bom) return;
    if (!version.trim() || !reason.trim()) return;
    await createMutation.mutateAsync({
      bomId: bom.id,
      version: version.trim(),
      items: bom.items,
      totalCost: bom.totalCost,
      changeReason: reason.trim(),
    });
    resetForm();
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            onOpenChange(false);
            resetForm();
          }
        }}
        title="مراجعات قائمة المواد"
        description={bom ? `${bom.name} — الإصدار الحالي ${bom.version}` : undefined}
        size="lg"
        error={
          createMutation.isError
            ? createMutation.error instanceof Error
              ? createMutation.error.message
              : 'فشل إنشاء المراجعة.'
            : undefined
        }
      >
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-md border">
              {/* E2/E4: a 9-column table with `w-full` and no minimum — the
                  browser COMPRESSES the columns to fit the dialog body instead
                  of scrolling, so at 320px every cell wrapped mid-word. The
                  wrapper makes the horizontal scroll local to the table. */}
              <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <caption className="sr-only">مراجعات قائمة المواد</caption>
                <thead>
                  <tr className="border-b bg-muted/30 text-start text-muted-foreground">
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-start">المراجعة</th>
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-start">الإصدار</th>
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-start">سبب التغيير</th>
                    <th scope="col" className="hidden md:table-cell px-4 py-2 whitespace-nowrap text-start">بواسطة</th>
                    <th scope="col" className="hidden lg:table-cell px-4 py-2 whitespace-nowrap text-start">تاريخ الإنشاء</th>
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-end">البنود</th>
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-end">التكلفة (الفرق عن الحالي)</th>
                    <th scope="col" className="px-4 py-2 whitespace-nowrap text-start">الحالة</th>
                    {canWrite && <th scope="col" className="px-4 py-2 whitespace-nowrap text-start">إجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {revisions.length === 0 && (
                    <tr>
                      <td colSpan={canWrite ? 9 : 8} className="px-4 py-6 text-center text-muted-foreground">
                        لا توجد مراجعات بعد.
                      </td>
                    </tr>
                  )}
                  {revisions.map((rev) => (
                    <tr key={rev.id} className="border-b last:border-0">
                      <td className="px-4 py-2 text-end tabular-nums"><bdi dir="ltr">v{rev.revisionNumber}</bdi></td>
                      <td className="px-4 py-2"><bdi dir="ltr">{rev.version}</bdi></td>
                      {/* E7/D5: free text with no width bound — one long change
                          reason set the width of the whole table. `truncate`
                          is paired with `title` so the full text stays
                          reachable. */}
                      <td className="max-w-[220px] truncate px-4 py-2" title={rev.changeReason}>{rev.changeReason}</td>
                      <td className="hidden max-w-[160px] truncate px-4 py-2 md:table-cell" title={rev.changedByName ?? undefined}>{rev.changedByName ?? '—'}</td>
                      <td className="hidden whitespace-nowrap px-4 py-2 lg:table-cell"><bdi dir="ltr">{fmtTimestamp(rev.createdAt)}</bdi></td>
                      <td className="px-4 py-2 text-end tabular-nums"><bdi dir="ltr">{fmtNum(rev.items.length)}</bdi></td>
                      <td className="px-4 py-2 text-end tabular-nums whitespace-nowrap">
                        <bdi dir="ltr" className="font-mono">{fmtCurrency(rev.totalCost)}</bdi>
                        {bom && (
                          /* D: the `text-red-600` branch had no `dark:` pair, so
                             in dark theme it kept the light-theme red while the
                             green branch beside it switched — two different
                             dark-mode behaviours in one cell. */
                          <span className={`me-2 text-xs ${costDiff(rev.totalCost) === 0 ? 'text-muted-foreground' : costDiff(rev.totalCost) > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
                            ({costDiff(rev.totalCost) === 0 ? 'بلا فرق' : <><bdi dir="ltr">{costDiff(rev.totalCost) > 0 ? '+' : ''}{fmtCurrency(costDiff(rev.totalCost))}</bdi> عن الحالي</>})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge status={rev.status} />
                      </td>
                      {canWrite && (
                        <td className="px-4 py-2">
                          {/* E11: `flex-wrap` so two inline text actions never
                              widen the cell; each is a 44px touch target. */}
                          <div className="flex flex-wrap items-center gap-2">
                            {rev.status === 'draft' && (
                              <>
                                <button
                                  onClick={() => setApproveId(rev.id)}
                                  className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 hover:underline dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8"
                                >
                                  اعتماد
                                </button>
                                <button
                                  onClick={() => setSupersedeId(rev.id)}
                                  className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:underline sm:min-h-8"
                                >
                                  إلغاء
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            {canWrite && (
              <div className="space-y-3 rounded-md border border-dashed p-4">
                <p className="text-sm font-medium">إنشاء مراجعة جديدة</p>
                {bom && (
                  <div className="space-y-1 rounded-md bg-muted/30 p-3 text-sm text-muted-foreground">
                    <p>عدد البنود: <bdi dir="ltr">{fmtNum(bom.items.length)}</bdi></p>
                    <p>التكلفة الإجمالية المخزنة: <bdi dir="ltr">{fmtCurrency(bom.totalCost)}</bdi></p>
                    <p>
                      {/* C12: an explicit flex row with a mirrored chevron — a
                          bare `→` is bidi-neutral and reorders in RTL, so
                          "من X إلى Y" rendered with the arrow on the wrong
                          side. */}
                      <span className="inline-flex items-center gap-1">
                        <span>الإصدار: من</span>
                        <bdi dir="ltr">{bom.version}</bdi>
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                          className="inline-block shrink-0 rtl:scale-x-[-1]"
                        >
                          <polyline points="9 18 15 12 9 6" />
                        </svg>
                        <span>إلى</span>
                        <bdi dir="ltr">{version.trim() || suggestedVersion}</bdi>
                      </span>
                    </p>
                    <p>ستنسخ هذه المراجعة البنود الحالية كما هي دون تعديل.</p>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
                  <input
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="الإصدار (مثال: 2.0)"
                    aria-label="الإصدار الجديد"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-snug ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="سبب التغيير"
                    aria-label="سبب التغيير"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm leading-snug ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
                <button
                  onClick={handleCreate}
                  disabled={createMutation.isPending || !version.trim() || !reason.trim()}
                  className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-md shadow-primary/25 ring-offset-background transition-all hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
                >
                  {createMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء المراجعة'}
                </button>
              </div>
            )}
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        title="اعتماد المراجعة"
        description={approveRev && bom
          ? `اعتماد المراجعة v${approveRev.revisionNumber} (الإصدار ${approveRev.version}) لقائمة المواد "${bom.name}"؟`
          : 'هل أنت متأكد من اعتماد هذه المراجعة؟ ستكون معتمدة رسمياً.'}
        onConfirm={async () => {
          if (!approveId) return;
          try {
            await approveMutation.mutateAsync(approveId);
            setApproveId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل اعتماد المراجعة.' }) });
          }
        }}
        onOpenChange={(next) => {
          if (!next) setApproveId(null);
        }}
        isLoading={approveMutation.isPending}
      >
        {/* A5: the consequences and figures moved out of the non-scrolling
            header into the scrolling body. No clause was dropped — every fact
            from the old sentence is below. */}
        {approveRev && bom && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المراجعة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">v{approveRev.revisionNumber}</bdi></dd>
            <dt className="text-muted-foreground">الإصدار</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{approveRev.version}</bdi></dd>
            <dt className="text-muted-foreground">البنود</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(approveRev.items.length)}</bdi></dd>
            <dt className="text-muted-foreground">التكلفة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtCurrency(approveRev.totalCost)}</bdi></dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              سيرحَّل الإصدار والبنود والتكلفة إلى القائمة الحالية، وستُستبدل أي مراجعة معتمدة سابقة، وستستخدم أوامر الإنتاج الجديدة البنود الجديدة.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!supersedeId}
        title="إلغاء المراجعة"
        description={supersedeRev && bom
          ? `إلغاء المراجعة v${supersedeRev.revisionNumber} (الإصدار ${supersedeRev.version} — "${supersedeRev.changeReason}") لقائمة المواد "${bom.name}"؟`
          : 'هل أنت متأكد من إلغاء هذه المراجعة؟'}
        variant="destructive"
        onConfirm={async () => {
          if (!supersedeId) return;
          try {
            await supersedeMutation.mutateAsync(supersedeId);
            setSupersedeId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء المراجعة.' }) });
          }
        }}
        onOpenChange={(next) => {
          if (!next) setSupersedeId(null);
        }}
        isLoading={supersedeMutation.isPending}
      >
        {supersedeRev && bom && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المراجعة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">v{supersedeRev.revisionNumber}</bdi></dd>
            <dt className="text-muted-foreground">الإصدار</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{supersedeRev.version}</bdi></dd>
            <dt className="text-muted-foreground">سبب التغيير</dt>
            <dd className="min-w-0 break-words">{supersedeRev.changeReason}</dd>
            <dt className="text-muted-foreground">الإصدار الحالي</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{bom.version}</bdi></dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              ستبقى مسودة ملغاة ولن تؤثر على القائمة الحالية أو أوامر الإنتاج.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </>
  );
}
