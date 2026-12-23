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
    try {
      await createMutation.mutateAsync({
        bomId: bom.id,
        version: version.trim(),
        items: bom.items,
        totalCost: bom.totalCost,
        changeReason: reason.trim(),
      });
      resetForm();
    } catch {
      // The dialog renders `createMutation.error` through its `error` prop;
      // swallowing the rejection keeps it from becoming an unhandled one.
    }
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) {
            onOpenChange(false);
            resetForm();
            // Re-arm the version seed: reopening the SAME BOM must suggest its
            // next version again (the render-time adjustment only fires when the
            // BOM id changes).
            setLastBomId(null);
          }
        }}
        title="مراجعات قائمة المواد"
        description={bom ? `${bom.name} — الإصدار الحالي ${bom.version}` : undefined}
        size="lg"
        error={
          createMutation.isError
            ? toUserMessage(createMutation.error, { fallback: 'فشل إنشاء المراجعة.' })
            : undefined
        }
      >
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary" />
          </div>
        ) : (
          <div className="flex flex-col gap-gutter-md font-warm-body">
            <div className="rounded-warm-md border border-light-outline-variant dark:border-dark-outline-variant">
              {/* E2/E4: a 9-column table with `w-full` and no minimum — the
                  browser COMPRESSES the columns to fit the dialog body instead
                  of scrolling, so at 320px every cell wrapped mid-word. The
                  wrapper makes the horizontal scroll local to the table. */}
              <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <caption className="sr-only">مراجعات قائمة المواد</caption>
                <thead>
                  <tr className="border-b border-light-outline-variant bg-light-surface-container text-start font-warm-label text-warm-label-md text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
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
                <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  {revisions.length === 0 && (
                    <tr>
                      <td colSpan={canWrite ? 9 : 8} className="px-4 py-6 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        لا توجد مراجعات بعد.
                      </td>
                    </tr>
                  )}
                  {revisions.map((rev) => (
                    <tr key={rev.id} className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container">
                      <td className="px-4 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">v{rev.revisionNumber}</bdi></td>
                      <td className="px-4 py-2 font-warm-mono text-warm-mono-sm"><bdi dir="ltr">{rev.version}</bdi></td>
                      {/* E7/D5: free text with no width bound — one long change
                          reason set the width of the whole table. `truncate`
                          is paired with `title` so the full text stays
                          reachable. */}
                      <td className="max-w-[220px] truncate px-4 py-2" title={rev.changeReason}>{rev.changeReason}</td>
                      <td className="hidden max-w-[160px] truncate px-4 py-2 md:table-cell" title={rev.changedByName ?? undefined}>{rev.changedByName ?? '—'}</td>
                      <td className="hidden whitespace-nowrap px-4 py-2 font-warm-mono text-warm-mono-sm lg:table-cell"><bdi dir="ltr">{fmtTimestamp(rev.createdAt)}</bdi></td>
                      <td className="px-4 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums"><bdi dir="ltr">{fmtNum(rev.items.length)}</bdi></td>
                      <td className="px-4 py-2 text-end font-warm-mono text-warm-mono-sm tabular-nums whitespace-nowrap">
                        <bdi dir="ltr">{fmtCurrency(rev.totalCost)}</bdi>
                        {bom && (
                          /* D: the `text-red-600` branch had no `dark:` pair, so
                             in dark theme it kept the light-theme red while the
                             green branch beside it switched — two different
                             dark-mode behaviours in one cell. */
                          <span className={`me-2 text-xs ${costDiff(rev.totalCost) === 0 ? 'text-light-on-surface-variant dark:text-dark-on-surface-variant' : costDiff(rev.totalCost) > 0 ? 'text-light-error dark:text-dark-error' : 'text-light-success dark:text-dark-success'}`}>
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
                          <div className="flex flex-wrap items-center gap-1">
                            {rev.status === 'draft' && (
                              <>
                                <button
                                  onClick={() => setApproveId(rev.id)}
                                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-success transition-colors hover:bg-light-success-container/40 dark:text-dark-success dark:hover:bg-dark-success-container/40"
                                >
                                  اعتماد
                                </button>
                                <button
                                  onClick={() => setSupersedeId(rev.id)}
                                  className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-on-surface-variant transition-colors hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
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
              <div className="flex flex-col gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
                <p className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">إنشاء مراجعة جديدة</p>
                {bom && (
                  <div className="flex flex-col gap-1 rounded-warm bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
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
                <div className="grid gap-gutter-sm sm:grid-cols-[160px_1fr]">
                  <input
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="الإصدار (مثال: 2.0)"
                    aria-label="الإصدار الجديد"
                    className="flex min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-mono text-warm-mono-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
                  />
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="سبب التغيير"
                    aria-label="سبب التغيير"
                    className="flex min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    onClick={handleCreate}
                    disabled={createMutation.isPending || !version.trim() || !reason.trim()}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-md font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
                  >
                    {createMutation.isPending ? 'جاري الإنشاء...' : 'إنشاء المراجعة'}
                  </button>
                </div>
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
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المراجعة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">v{approveRev.revisionNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإصدار</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{approveRev.version}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">البنود</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(approveRev.items.length)}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التكلفة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtCurrency(approveRev.totalCost)}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المراجعة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">v{supersedeRev.revisionNumber}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإصدار</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{supersedeRev.version}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">سبب التغيير</dt>
            <dd className="min-w-0 break-words">{supersedeRev.changeReason}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإصدار الحالي</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{bom.version}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
              ستبقى مسودة ملغاة ولن تؤثر على القائمة الحالية أو أوامر الإنتاج.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </>
  );
}
