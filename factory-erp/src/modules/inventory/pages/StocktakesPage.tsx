import { useMemo, useState } from 'react';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { toDateSafe } from '../../../lib/arLocale';
import {
  useStocktakeList,
  useCreateStocktake,
  useFreezeStocktake,
  useRecordStocktakeCounts,
  useApproveStocktake,
  useCancelStocktake,
} from '../hooks/useInventory';
import type { Stocktake, StocktakeStatus } from '../../../types/firebase/stocktakes';

const statusLabels: Record<StocktakeStatus, string> = {
  draft: 'مسودة',
  frozen: 'مجمّد',
  counted: 'مُحصى',
  approved: 'معتمد',
  cancelled: 'ملغي',
};

const statusFilterOptions: Array<{ value: StocktakeStatus | ''; label: string }> = [
  { value: '', label: 'جميع الحالات' },
  { value: 'draft', label: 'مسودة' },
  { value: 'frozen', label: 'مجمّد' },
  { value: 'counted', label: 'مُحصى' },
  { value: 'approved', label: 'معتمد' },
  { value: 'cancelled', label: 'ملغي' },
];

const takeColumnHelper = createColumnHelper<Stocktake>();

function fmtDate(ts: { toDate(): Date } | undefined): string {
  const d = toDateSafe(ts);
  return d ? d.toLocaleDateString('ar-EG') : '-';
}

function varianceColor(v: number): string {
  if (v > 0) return 'text-emerald-700 dark:text-emerald-400';
  if (v < 0) return 'text-red-600 dark:text-red-400';
  return 'text-muted-foreground';
}

export default function StocktakesPage() {
const { hasPermission, firebaseUser } = useAuthStore();
const canWrite = hasPermission('inventory:write');
// Separation of duties, mirrored from InventoryService.approveStocktake:
// a stocktake cannot be approved by the user who created it. Surfacing it on
// the button means the (expected) rejection is not discovered by clicking and
// waiting for a list that never changes.
const currentUserId = firebaseUser?.uid ?? null;
const isOwnStocktake = (t: Stocktake) =>
  Boolean(currentUserId) && Boolean(t.createdBy) && t.createdBy === currentUserId;
  const warehousesMap = useWarehousesMap();

  const [statusFilter, setStatusFilter] = useState<StocktakeStatus | ''>('');
  const { data: listData, isLoading, refetch } = useStocktakeList(statusFilter ? { status: statusFilter } : {});
  const takes = listData?.data ?? [];

  const createTake = useCreateStocktake();
  const freezeTake = useFreezeStocktake();
  const recordCounts = useRecordStocktakeCounts();
  const approveTake = useApproveStocktake();
  const cancelTake = useCancelStocktake();

  const [createOpen, setCreateOpen] = useState(false);
  const [createWarehouseId, setCreateWarehouseId] = useState('');
  const [createNotes, setCreateNotes] = useState('');
  const defaultWarehouseId = useDefaultWarehouseId();

  // Prefill the configured default warehouse (General Settings) on every open.
  const openCreate = () => {
    setCreateWarehouseId(defaultWarehouseId ?? '');
    setCreateNotes('');
    setCreateOpen(true);
  };

  const [countTarget, setCountTarget] = useState<Stocktake | null>(null);
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [cancelTarget, setCancelTarget] = useState<Stocktake | null>(null);

  const warehouseOptions = useMemo(
    () => [...warehousesMap.entries()].map(([id, w]) => ({ value: id, label: w.code ? `${w.name} (${w.code})` : w.name })),
    [warehousesMap],
  );

  const handleCreate = () => {
    if (!createWarehouseId) return;
    createTake.mutate(
      { data: { warehouseId: createWarehouseId, notes: createNotes.trim() || undefined } },
      { onSuccess: () => { setCreateOpen(false); setCreateNotes(''); setCreateWarehouseId(''); } },
    );
  };

  const openCount = (take: Stocktake) => {
    setCountTarget(take);
    const seeded: Record<string, string> = {};
    for (const line of take.lines) {
      seeded[line.productId] = line.countedQty !== undefined ? String(line.countedQty) : '';
    }
    setCountInputs(seeded);
  };

  const handleSubmitCounts = () => {
    if (!countTarget) return;
    const counts = Object.entries(countInputs)
      .filter(([, v]) => v !== '')
      .map(([productId, v]) => ({ productId, countedQty: Number(v) }));
    recordCounts.mutate(
      { id: countTarget.id, counts },
      { onSuccess: () => { setCountTarget(null); setCountInputs({}); } },
    );
  };

  const countSummary = useMemo(() => {
    if (!countTarget) return null;
    let lines = 0;
    let variance = 0;
    for (const line of countTarget.lines) {
      const raw = countInputs[line.productId] ?? '';
      if (raw === '') continue;
      const counted = Number(raw);
      if (!Number.isFinite(counted) || counted < 0) continue;
      lines += 1;
      variance += counted - line.frozenQty;
    }
    return { lines, variance };
  }, [countTarget, countInputs]);

  const columns = useMemo(
    () => [
      takeColumnHelper.accessor('takeNumber', { header: 'رقم الجرد' }),
      takeColumnHelper.accessor((t) => warehousesMap.get(t.warehouseId)?.name ?? t.warehouseId, {
        id: 'warehouse',
        header: 'المستودع',
      }),
      takeColumnHelper.accessor((t) => t.lines.length, {
        id: 'lines',
        header: 'الأصناف',
        // D21: count columns are figures, not prose.
        meta: { className: 'text-end tabular-nums whitespace-nowrap' },
        cell: (info) => info.row.original.lines.length,
      }),
      takeColumnHelper.accessor((t) => t.lines.filter((l) => (l.variance ?? 0) !== 0).length, {
        id: 'varianceLines',
        header: 'فروقات',
        meta: { className: 'text-end tabular-nums whitespace-nowrap' },
        cell: (info) => {
          const n = info.row.original.lines.filter((l) => (l.variance ?? 0) !== 0).length;
          return n > 0 ? <span className="font-medium text-amber-700 dark:text-amber-400">{n}</span> : '0';
        },
      }),
      takeColumnHelper.accessor('status', {
        header: 'الحالة',
        cell: (info) => <StatusBadge status={statusLabels[info.row.original.status]} />,
      }),
      takeColumnHelper.accessor((t) => toDateSafe(t.createdAt)?.getTime() ?? 0, {
        id: 'createdAt',
        header: 'أُنشئ',
        meta: { className: 'whitespace-nowrap tabular-nums' },
        cell: (info) => <span className="whitespace-nowrap tabular-nums">{fmtDate(info.row.original.createdAt)}</span>,
      }),
      takeColumnHelper.display({
        id: 'actions',
        header: 'إجراءات',
        cell: (info) => {
          const t = info.row.original;
          if (!canWrite) return null;
          return (
            <div className="flex flex-wrap items-center gap-2">
              {t.status === 'draft' && (
                <>
                  <button
                    onClick={() => freezeTake.mutate(t.id)}
                    disabled={freezeTake.isPending}
                    className="text-xs text-sky-700 hover:underline disabled:opacity-50"
                  >
                    تجميد
                  </button>
                  <button
                    onClick={() => setCancelTarget(t)}
                    disabled={cancelTake.isPending}
                    className="text-xs text-red-600 hover:underline disabled:opacity-50"
                  >
                    إلغاء
                  </button>
                </>
              )}
              {t.status === 'frozen' && (
                <button onClick={() => openCount(t)} className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline">
                  تسجيل عدّ
                </button>
              )}
              {t.status === 'counted' && (
                <>
                  <button
                    onClick={() => approveTake.mutate(t.id)}
                    disabled={approveTake.isPending || isOwnStocktake(t)}
                    title={isOwnStocktake(t)
                      ? 'لا يمكنك اعتماد جرد أنشأته بنفسك — اطلب من مستخدم آخر اعتماده'
                      : 'اعتماد الجرد'}
                    className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    اعتماد
                  </button>
                  <button onClick={() => openCount(t)} className="text-xs text-muted-foreground hover:underline">
                    تعديل العد
                  </button>
                </>
              )}
              {t.status === 'approved' && <span className="text-xs text-muted-foreground">مقفل</span>}
            </div>
          );
        },
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canWrite, warehousesMap, freezeTake.isPending, approveTake.isPending, cancelTake.isPending],
  );

  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data: takes,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <EntityPageLayout
      title="الجرد الفعلي"
      description="جلسات الجرد: تجميد الكميات، تسجيل العدّ، واعتماد الفروقات كتسويات مخزون"
      actions={
        canWrite ? (
          <button
            onClick={openCreate}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            جرد جديد
          </button>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="تصفية بالحالة"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StocktakeStatus | '')}
          className="h-9 rounded-md border bg-background px-3 py-2 text-sm"
        >
          {statusFilterOptions.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      <DataTable
        table={table}
        isLoading={isLoading}
        emptyMessage="لا توجد جلسات جرد بعد — ابدأ بجرد جديد."
        onRefresh={refetch}
        ariaLabel="قائمة الجرد"
      />

      {/* Create dialog */}
      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="جرد جديد"
        description="يُنشأ الجرد بكل الأصناف ذات الرصيد في المستودع المحدد. تُثبَّت الكميات عند التجميد."
        isLoading={createTake.isPending}
        onSave={handleCreate}
        saveLabel="إنشاء"
      >
        <div className="space-y-3">
          <SelectField
            label="المستودع"
            value={createWarehouseId}
            onChange={(e) => setCreateWarehouseId(e.target.value)}
            options={[{ value: '', label: 'اختر مستودعاً…' }, ...warehouseOptions]}
          />
          <TextAreaField
            label="ملاحظات"
            rows={3}
            value={createNotes}
            onChange={(e) => setCreateNotes(e.target.value)}
            placeholder="سبب الجرد / نطاق خاص…"
          />
        </div>
      </FormDialog>

      {/* Count dialog */}
      <FormDialog
        open={!!countTarget}
        onOpenChange={(open) => { if (!open) { setCountTarget(null); setCountInputs({}); } }}
        title={`تسجيل العدّ — ${countTarget?.takeNumber ?? ''}`}
        description="أدخل الكميات الفعلية. الفراغ يعني بند لم يُعدّ بعد ولن يُحسب."
        isLoading={recordCounts.isPending}
        onSave={handleSubmitCounts}
        saveLabel={countSummary ? `حفظ (${countSummary.lines} بند)` : 'حفظ'}
        size="lg"
      >
        <div className="max-h-[50vh] space-y-1.5 overflow-y-auto pe-1">
          {(countTarget?.lines ?? []).map((line) => {
            const v = countInputs[line.productId] ?? '';
            const counted = Number(v);
            const showVar = v !== '' && Number.isFinite(counted) && counted >= 0;
            const lineName = line.productName ?? line.productId;
            return (
              // B36: `w-24` (96px) + `w-20` (80px) + gaps = 192px of
              // NON-NEGOTIABLE width in a 240px dialog body at 320px, so the
              // product name collapsed to ~24px. The row stacks below `sm` and
              // the two controls only take their fixed widths from `sm` up.
              <div key={line.productId} className="flex flex-col gap-2 rounded-md border px-3 py-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  {/* D5: `truncate` is always paired with a `title`, or a long
                      product name is permanently unreadable. */}
                  <p className="truncate text-sm font-medium" title={lineName}>{lineName}</p>
                  <p className="text-xs text-muted-foreground">
                    {line.productCode ? <><bdi dir="ltr">{line.productCode}</bdi>{' — '}</> : null}
                    رصيد مجمّد: <bdi dir="ltr" className="tabular-nums">{line.frozenQty}</bdi>
                  </p>
                </div>
                <input
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  aria-label={`العدّ الفعلي لـ ${lineName}`}
                  value={v}
                  onChange={(e) => setCountInputs((prev) => ({ ...prev, [line.productId]: e.target.value }))}
                  className="h-10 w-full rounded-md border bg-background px-2 text-sm tabular-nums sm:w-24"
                />
                {/* C3: the `+` sign is INSIDE the `dir="ltr"` isolate with the
                    digits. Written before the number inside this RTL dialog it
                    was placed on the wrong side, so a −3 shortfall read as +3. */}
                <span className={`w-full text-end text-xs font-medium tabular-nums sm:w-20 ${showVar ? varianceColor(counted - line.frozenQty) : 'text-muted-foreground'}`}>
                  {showVar ? (
                    <>فرق: <bdi dir="ltr" className="whitespace-nowrap">{counted - line.frozenQty > 0 ? '+' : ''}{counted - line.frozenQty}</bdi></>
                  ) : '—'}
                </span>
              </div>
            );
          })}
        </div>
        {countSummary && countSummary.lines > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {countSummary.lines} بند مُدخل — صافي الفرق{' '}
            <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{countSummary.variance > 0 ? '+' : ''}{countSummary.variance}</bdi>
          </p>
        )}
      </FormDialog>

      {/* Cancel confirm */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء الجرد"
        description={cancelTarget ? `إلغاء جلسة الجرد ${cancelTarget.takeNumber}؟ لا يمكن التراجع.` : ''}
        onConfirm={() => {
          if (cancelTarget) cancelTake.mutate(cancelTarget.id);
          setCancelTarget(null);
        }}
        confirmLabel="إلغاء الجرد"
        variant="destructive"
        isLoading={cancelTake.isPending}
      />
    </EntityPageLayout>
  );
}
