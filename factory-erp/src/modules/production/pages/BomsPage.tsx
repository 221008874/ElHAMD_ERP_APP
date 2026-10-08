import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useBomList, useCreateBom, useUpdateBom, useActivateBom, useArchiveBom, useActiveBoms, useOpenOrdersByBom } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { BomForm } from '../components/BomForm';
import { BomRevisionsDialog } from '../components/BomRevisionsDialog';
import { BomCostSheetDialog } from '../components/BomCostSheetDialog';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { Bom } from '../../../types/firebase/boms';
import type { BomFormData } from '../../../schemas/bomSchema';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate, fmtNum, fmtTimestamp } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

const columnHelper = createColumnHelper<Bom>();

/**
 * Map a stored BOM onto the form's shape.
 *
 * `effectiveFrom`/`effectiveTo` are Firestore `Timestamp`s on the document but
 * `yyyy-mm-dd` strings in the form (what a native date input accepts), so they
 * are converted here rather than at the input, and `Timestamp | Date | string |
 * missing` are all tolerated — a missing window means "always valid".
 */
function bomToFormDefaults(bom: Bom): Partial<BomFormData> {
  const toDateInput = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    const d = value instanceof Date ? value : (value as { toDate?: () => Date }).toDate?.();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
  };
  return {
    productId: bom.productId,
    name: bom.name,
    version: bom.version,
    notes: bom.notes ?? '',
    plantId: bom.plantId ?? '',
    effectiveFrom: toDateInput(bom.effectiveFrom),
    effectiveTo: toDateInput(bom.effectiveTo),
    items: (bom.items ?? []).map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitCost: item.unitCost,
      wastePercentage: item.wastePercentage,
    })),
  };
}

export default function BomsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const fmtCurrency = useFormatCurrency();
  const { toast } = useToast();

  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  /** The BOM being edited; null means the dialog is in CREATE mode. */
  const [editingBom, setEditingBom] = useState<Bom | null>(null);
  const [activateId, setActivateId] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [revisionsBom, setRevisionsBom] = useState<Bom | null>(null);
  const [costSheetBom, setCostSheetBom] = useState<Bom | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useBomList({ cursor, pageSize, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });
  const { data: activeBomsData } = useActiveBoms();

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));
  const productNameById = new Map((productsData?.data ?? []).map((p) => [p.id, p.name] as const));
  const productCodeById = new Map((productsData?.data ?? []).map((p) => [p.id, p.code] as const));
  const { warehousesMap } = useReferenceData();
  const warehouseOptions = [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }));

  const createMutation = useCreateBom();
  const updateMutation = useUpdateBom();
  const activateMutation = useActivateBom();
  const archiveMutation = useArchiveBom();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: BomFormData) => {
    if (!user) return;
    // `unitCost` is optional in the FORM type so a fresh line can stay blank;
    // `bomFormSchema` refines it back to a number before this runs, so `?? 0`
    // is only a type narrowing and never changes a reachable value. (This total
    // is discarded by the service regardless — it re-derives it from `items`.)
    const totalCost = data.items.reduce(
      (s, i) => s + (i.unitCost ?? 0) * i.quantity * (1 + (i.wastePercentage || 0) / 100),
      0,
    );
    const prodById = new Map((productsData?.data ?? []).map((p) => [p.id, p]));
    try {
      await createMutation.mutateAsync({
        data: {
          productId: data.productId,
          name: data.name,
          version: data.version,
          items: data.items.map((i) => ({
            productId: i.productId,
            productCode: i.productCode || prodById.get(i.productId)?.code || '',
            productName: i.productName || prodById.get(i.productId)?.name || '',
            quantity: i.quantity,
            unit: i.unit,
            // Guaranteed numeric by the schema refinement above; `?? 0` only
            // narrows the optional form type. `ProductionService.normalizeBomItems`
            // re-validates and rejects a non-finite/negative cost regardless.
            unitCost: i.unitCost ?? 0,
            wastePercentage: i.wastePercentage,
          })),
          totalCost,
          notes: data.notes,
          plantId: data.plantId || undefined,
          effectiveFrom: data.effectiveFrom ? new Date(data.effectiveFrom) : undefined,
          effectiveTo: data.effectiveTo ? new Date(data.effectiveTo) : undefined,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
      setEditingBom(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء قائمة المواد.' }) });
    }
  };

  /**
   * Save an EDIT to an existing BOM.
   *
   * `totalCost` is deliberately NOT sent: `ProductionService.updateBom` derives
   * it from the lines through the same boundary `createBom` uses, so a
   * client-supplied figure could never be persisted.
   */
  const handleEdit = async (data: BomFormData) => {
    if (!editingBom) return;
    try {
      await updateMutation.mutateAsync({
        id: editingBom.id,
        data: {
          items: data.items.map((i) => ({
            productId: i.productId,
            productCode: i.productCode || productCodeById.get(i.productId) || '',
            productName: i.productName || productNameById.get(i.productId) || '',
            quantity: i.quantity,
            unit: i.unit,
            unitCost: i.unitCost ?? 0,
            wastePercentage: i.wastePercentage,
          })),
          name: data.name,
          version: data.version,
          notes: data.notes,
          plantId: data.plantId || undefined,
          effectiveFrom: data.effectiveFrom ? new Date(data.effectiveFrom) : null,
          effectiveTo: data.effectiveTo ? new Date(data.effectiveTo) : null,
        },
      });
      toast({
        type: 'success',
        title: 'تم التحديث',
        description: `تم تحديث بنود قائمة المواد "${editingBom.name}" (الإصدار ${data.version}).`,
      });
      setFormOpen(false);
      setEditingBom(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث قائمة المواد.' }) });
    }
  };

  const openEdit = (bom: Bom) => {
    setEditingBom(bom);
    setFormOpen(true);
  };

  const handleActivate = async () => {
    if (!user || !activateId) return;
    try {
      await activateMutation.mutateAsync({ id: activateId, userId: user.id, userEmail: user.email });
      setActivateId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تفعيل قائمة المواد.' }) });
    }
  };

  const handleArchive = async () => {
    if (!user || !archiveId) return;
    try {
      await archiveMutation.mutateAsync({ id: archiveId, userId: user.id, userEmail: user.email });
      setArchiveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل أرشفة قائمة المواد.' }) });
    }
  };

  const isMutationLoading = createMutation.isPending || updateMutation.isPending || activateMutation.isPending || archiveMutation.isPending;

  const activateBom = activateId ? (listData?.data ?? []).find((b) => b.id === activateId) ?? null : null;
  const archiveBom = archiveId ? (listData?.data ?? []).find((b) => b.id === archiveId) ?? null : null;
  const { data: archiveUsage } = useOpenOrdersByBom(archiveId);
  const archiveUsageLine = !archiveBom
    ? ''
    : archiveUsage === undefined
      ? ' جارٍ التحقق من الأوامر المفتوحة التي تستخدمها…'
      : archiveUsage.length === 0
        ? ' لا توجد أوامر إنتاج مفتوحة تستخدمها — الأرشفة آمنة.'
        : ` تحذير: ${archiveUsage.length} من أوامر الإنتاج المفتوحة تستخدمها (${archiveUsage.map((o) => o.orderNumber).join('، ')}) — ستُرفض الأرشفة حتى إكمالها أو إلغائها.`;
  const activeBomVersionByProduct = new Map((activeBomsData ?? []).map((b) => [b.productId, b.version] as const));

  const bomWindow = (bom: { effectiveFrom?: { toDate?: () => Date }; effectiveTo?: { toDate?: () => Date } }) => {
    // `fmtTimestamp` pins the locale to ar-EG (C15); the bare `toDate?.()
    // .toLocaleDateString()` it replaced followed the BROWSER locale, so the
    // same window printed Latin digits on one machine and Arabic-Indic on
    // another.
    const from = bom.effectiveFrom ? fmtTimestamp(bom.effectiveFrom) : '—';
    const to = bom.effectiveTo ? fmtTimestamp(bom.effectiveTo) : '—';
    return from === '—' && to === '—' ? 'دائم' : `${from} → ${to}`;
  };

  /**
   * A5: the confirm dialogs' long `description` strings used to live entirely in
   * the non-scrolling header. They now scroll, but a 250-character sentence in
   * the header is still poor structure — so the FACTS moved into the scrolling
   * `children` slot as a definition list and the header keeps one short
   * question. No information was removed: every clause of the old description
   * still appears, either in the summary line or in the list.
   */
  const bomDetails = (bom: NonNullable<typeof activateBom>) => (
    <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="text-muted-foreground">الاسم</dt>
      <dd className="min-w-0 break-words">{bom.name}</dd>
      <dt className="text-muted-foreground">الإصدار</dt>
      <dd className="min-w-0 break-words">
        <bdi dir="ltr">{bom.version}</bdi>
      </dd>
      <dt className="text-muted-foreground">المنتج</dt>
      <dd className="min-w-0 break-words">{productNameById.get(bom.productId) ?? 'غير معروف'}</dd>
      <dt className="text-muted-foreground">عدد البنود</dt>
      <dd className="min-w-0 break-words">
        <bdi dir="ltr">{fmtNum(bom.items.length)}</bdi>
      </dd>
      <dt className="text-muted-foreground">التكلفة</dt>
      <dd className="min-w-0 break-words">
        <bdi dir="ltr">{fmtCurrency(bom.totalCost)}</bdi>
      </dd>
      <dt className="text-muted-foreground">النافذة الزمنية</dt>
      <dd className="min-w-0 break-words">{bomWindow(bom)}</dd>
    </dl>
  );

  /** C12: a `→` between two Arabic-wrapped operands is bidi-neutral and gets
   *  reordered, so the range renders with the arrow on the wrong side. An
   *  explicit flex row pins the operand order in both directions. */
  const rangeCell = (from: string, to: string) => (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <bdi dir="ltr">{from}</bdi>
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
      <bdi dir="ltr">{to}</bdi>
    </span>
  );

  const columns = [
    columnHelper.accessor('name', { header: 'اسم القائمة', enableSorting: true }),
    columnHelper.accessor('productId', {
      header: 'المنتج',
      cell: (info) => {
        const pid = info.getValue();
        const name = productNameById.get(pid);
        return name ? <span title={pid}>{name}</span> : <span title={pid}>غير معروف</span>;
      },
    }),
    columnHelper.accessor('version', { header: 'الإصدار', cell: (info) => <bdi dir="ltr">{info.getValue()}</bdi>, meta: { className: 'hidden md:table-cell' } }),
    columnHelper.accessor('plantId', {
      header: 'المصنع',
      cell: (info) => {
        const pid = info.getValue();
        return pid ? (warehousesMap.get(pid)?.name ?? pid) : 'عام';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    columnHelper.display({
      id: 'window',
      header: 'النافذة الزمنية',
      cell: (info) => {
        const row = info.row.original;
        const from = row.effectiveFrom ? fmtTimestamp(row.effectiveFrom as unknown as { toDate?: () => Date }) : '—';
        const to = row.effectiveTo ? fmtTimestamp(row.effectiveTo as unknown as { toDate?: () => Date }) : '—';
        if (from === '—' && to === '—') return 'دائم';
        return rangeCell(from, to);
      },
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'itemCount',
      header: 'عدد البنود',
      cell: (info) => <bdi dir="ltr">{fmtNum(info.row.original.items.length)}</bdi>,
      meta: { className: 'hidden md:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('totalCost', {
      header: 'التكلفة الإجمالية',
      cell: (info) => <bdi dir="ltr">{fmtCurrency(info.getValue())}</bdi>,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      cell: (info) => {
        const val = info.getValue();
        // `arDate` normalises Timestamp | Date | string | missing to `ar-EG`
        // and never throws, so no presence pre-check is needed here.
        return <bdi dir="ltr">{arDate(val, '')}</bdi>;
      },
      meta: { className: 'hidden xl:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          /* E11: four inline `text-xs` buttons ≈334px in a single cell — wider
             than a 320px viewport, so the whole 10-column table was forced
             ~350px wider just to hold the actions. `flex-wrap` lets them reflow
             inside the cell, and each becomes a 44px touch target instead of
             ~14px of bare underlined text. */
          <div className="flex flex-wrap items-center gap-x-2">
            <button onClick={() => setCostSheetBom(row)} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 hover:underline dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8">ورقة التكلفة</button>
            <button onClick={() => setRevisionsBom(row)} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8">المراجعات</button>
            {row.status !== 'archived' && canWrite && (
              /* Editing the RECIPE. `updateBom` re-derives `totalCost` server-side
                 and the rules permit only the descriptive fields + items, so an
                 edit can never write a client-supplied total. Archived BOMs are
                 frozen and deliberately offer no edit action. */
              <button onClick={() => openEdit(row)} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-amber-700 hover:bg-amber-500/10 hover:underline dark:text-amber-400 dark:hover:bg-amber-500/20 sm:min-h-8">تعديل البنود</button>
            )}
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setActivateId(row.id)} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 hover:underline dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8">تفعيل</button>
            )}
            {row.status !== 'archived' && canWrite && (
              /* D: the only `text-red-600` in this cell with no `dark:` pair, so
                 in dark theme it stayed the light-theme red while the two
                 greens beside it switched. */
              <button onClick={() => setArchiveId(row.id)} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8">أرشفة</button>
            )}
          </div>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  return (
    <>
      <PageTemplate<Bom>
        title="قوائم المواد"
        description="إدارة قوائم المواد ومكونات المنتجات"
      createLabel="قائمة مواد جديدة"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      // The create button must open a BLANK create dialog: `openEdit` leaves
      // `editingBom` set, and without clearing it here "Add new" would reopen
      // the last-edited BOM in edit mode.
      onCreateOpen={() => setEditingBom(null)}
      createLoading={isMutationLoading}
      createChildren={
        <BomForm
          key={editingBom?.id ?? 'create'}
          onSave={editingBom ? handleEdit : handleCreate}
          isLoading={isMutationLoading}
          defaultValues={editingBom ? bomToFormDefaults(editingBom) : undefined}
          productOptions={productOptions}
          products={productsData?.data ?? []}
          warehouseOptions={warehouseOptions}
          activeBomVersionByProduct={activeBomVersionByProduct}
        />
      }
      confirmations={[
        {
          open: !!activateId,
          title: 'تفعيل قائمة المواد',
          description: activateBom
            ? `تفعيل قائمة المواد "${activateBom.name}" (الإصدار ${activateBom.version}) للمنتج ${productNameById.get(activateBom.productId) ?? 'غير معروف'}؟ ستصبح متاحة لأوامر الإنتاج الجديدة.`
            : 'هل أنت متأكد من تفعيل قائمة المواد هذه؟ ستكون متاحة لأوامر الإنتاج.',
          onConfirm: handleActivate,
          onClose: () => setActivateId(null),
          isLoading: activateMutation.isPending,
          children: activateBom ? (
            <>
              {bomDetails(activateBom)}
              <p className="mt-2 text-sm text-muted-foreground">يمكن أرشفتها لاحقاً لعكس التفعيل.</p>
            </>
          ) : undefined,
        },
        {
          open: !!archiveId,
          title: 'أرشفة قائمة المواد',
          description: archiveBom
            ? `أرشفة قائمة المواد "${archiveBom.name}" (الإصدار ${archiveBom.version}) للمنتج ${productNameById.get(archiveBom.productId) ?? 'غير معروف'}؟ لن تكون متاحة لأوامر الإنتاج الجديدة، وتبقى الأوامر القائمة على بنودها.`
            : 'هل أنت متأكد من أرشفة قائمة المواد هذه؟',
          variant: 'destructive',
          onConfirm: handleArchive,
          onClose: () => setArchiveId(null),
          isLoading: archiveMutation.isPending,
          children: archiveBom ? (
            <>
              {bomDetails(archiveBom)}
              {archiveUsageLine && (
                <p className="mt-2 text-sm text-muted-foreground">{archiveUsageLine.trim()}</p>
              )}
            </>
          ) : undefined,
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في قوائم المواد..."
      statusFilter={statusFilter}
      onStatusChange={(value) => { setStatusFilter(value); setPage(0); }}
      statusOptions={[
        { value: 'draft', label: 'مسودة' },
        { value: 'active', label: 'نشط' },
        { value: 'archived', label: 'مؤرشف' },
      ]}
      table={table}
      isLoading={isLoading}
      error={error as Error | null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={setPage}
      onPageSizeChange={setPageSize}
    />
    <BomRevisionsDialog
      bom={revisionsBom}
      onOpenChange={(open) => {
        if (!open) setRevisionsBom(null);
      }}
      canWrite={canWrite}
    />
    {costSheetBom && (
      <BomCostSheetDialog
        bom={costSheetBom}
        products={productsData?.data ?? []}
        onClose={() => setCostSheetBom(null)}
      />
    )}
    </>
  );
}
