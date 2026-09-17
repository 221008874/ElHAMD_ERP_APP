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
import { useToast } from '../../../components/feedback/toast/Toast';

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
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/30 text-start text-muted-foreground">
                    <th className="px-4 py-2 text-start">المراجعة</th>
                    <th className="px-4 py-2 text-start">الإصدار</th>
                    <th className="px-4 py-2 text-start">سبب التغيير</th>
                    <th className="px-4 py-2 text-start">بواسطة</th>
                    <th className="px-4 py-2 text-start">تاريخ الإنشاء</th>
                    <th className="px-4 py-2 text-start">البنود</th>
                    <th className="px-4 py-2 text-start">التكلفة (الفرق عن الحالي)</th>
                    <th className="px-4 py-2 text-start">الحالة</th>
                    {canWrite && <th className="px-4 py-2 text-start">إجراءات</th>}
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
                      <td className="px-4 py-2">v{rev.revisionNumber}</td>
                      <td className="px-4 py-2">{rev.version}</td>
                      <td className="px-4 py-2">{rev.changeReason}</td>
                      <td className="px-4 py-2">{rev.changedByName ?? '—'}</td>
                      <td className="px-4 py-2">{rev.createdAt?.toDate().toLocaleDateString() ?? '—'}</td>
                      <td className="px-4 py-2">{rev.items.length}</td>
                      <td className="px-4 py-2">
                        <span className="font-mono">{rev.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        {bom && (
                          <span className={`me-2 text-xs ${costDiff(rev.totalCost) === 0 ? 'text-muted-foreground' : costDiff(rev.totalCost) > 0 ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>
                            ({costDiff(rev.totalCost) === 0 ? 'بلا فرق' : `${costDiff(rev.totalCost) > 0 ? '+' : ''}${costDiff(rev.totalCost).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} عن الحالي`})
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <StatusBadge status={rev.status} />
                      </td>
                      {canWrite && (
                        <td className="px-4 py-2">
                          <div className="flex gap-2">
                            {rev.status === 'draft' && (
                              <>
                                <button
                                  onClick={() => setApproveId(rev.id)}
                                  className="text-xs text-green-700 hover:underline dark:text-green-400"
                                >
                                  اعتماد
                                </button>
                                <button
                                  onClick={() => setSupersedeId(rev.id)}
                                  className="text-xs text-muted-foreground hover:underline"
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

            {canWrite && (
              <div className="space-y-3 rounded-md border border-dashed p-4">
                <p className="text-sm font-medium">إنشاء مراجعة جديدة</p>
                {bom && (
                  <div className="space-y-1 rounded-md bg-muted/30 p-3 text-sm text-muted-foreground">
                    <p>عدد البنود: {bom.items.length}</p>
                    <p>التكلفة الإجمالية المخزنة: {bom.totalCost}</p>
                    <p>
                      الإصدار: من {bom.version} إلى {version.trim() || suggestedVersion}
                    </p>
                    <p>ستنسخ هذه المراجعة البنود الحالية كما هي دون تعديل.</p>
                  </div>
                )}
                <div className="grid gap-3 sm:grid-cols-[120px_1fr]">
                  <input
                    value={version}
                    onChange={(e) => setVersion(e.target.value)}
                    placeholder="الإصدار (مثال: 2.0)"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="سبب التغيير"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          ? `اعتماد المراجعة v${approveRev.revisionNumber} (الإصدار ${approveRev.version}) لقائمة المواد "${bom.name}"؟ سيرحَّل الإصدار والبنود (${approveRev.items.length}) والتكلفة (${approveRev.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) إلى القائمة الحالية، وستُستبدل أي مراجعة معتمدة سابقة، وستستخدم أوامر الإنتاج الجديدة البنود الجديدة.`
          : 'هل أنت متأكد من اعتماد هذه المراجعة؟ ستكون معتمدة رسمياً.'}
        onConfirm={async () => {
          if (!approveId) return;
          try {
            await approveMutation.mutateAsync(approveId);
            setApproveId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل اعتماد المراجعة.' });
          }
        }}
        onOpenChange={(next) => {
          if (!next) setApproveId(null);
        }}
        isLoading={approveMutation.isPending}
      />
      <ConfirmDialog
        open={!!supersedeId}
        title="إلغاء المراجعة"
        description={supersedeRev && bom
          ? `إلغاء المراجعة v${supersedeRev.revisionNumber} (الإصدار ${supersedeRev.version} — "${supersedeRev.changeReason}") لقائمة المواد "${bom.name}"؟ ستبقى مسودة ملغاة ولن تؤثر على القائمة الحالية (الإصدار ${bom.version}) أو أوامر الإنتاج.`
          : 'هل أنت متأكد من إلغاء هذه المراجعة؟'}
        variant="destructive"
        onConfirm={async () => {
          if (!supersedeId) return;
          try {
            await supersedeMutation.mutateAsync(supersedeId);
            setSupersedeId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إلغاء المراجعة.' });
          }
        }}
        onOpenChange={(next) => {
          if (!next) setSupersedeId(null);
        }}
        isLoading={supersedeMutation.isPending}
      />
    </>
  );
}
