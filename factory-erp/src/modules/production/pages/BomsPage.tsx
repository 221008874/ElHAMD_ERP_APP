import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useBomList, useCreateBom, useActivateBom, useArchiveBom, useActiveBoms, useOpenOrdersByBom } from '../hooks/useProduction';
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
import { useToast } from '../../../components/feedback/toast/Toast';

const columnHelper = createColumnHelper<Bom>();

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
  const productById = new Map((productsData?.data ?? []).map((p) => [p.id, p] as const));
  const productNameById = new Map((productsData?.data ?? []).map((p) => [p.id, p.name] as const));
  const productCostById = new Map((productsData?.data ?? []).map((p) => [p.id, p.costPrice] as const));
  const { warehousesMap } = useReferenceData();
  const warehouseOptions = [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }));

  const createMutation = useCreateBom();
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
    const totalCost = data.items.reduce((s, i) => s + (i.unitCost * i.quantity), 0);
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
            unitCost: i.unitCost,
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
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء قائمة المواد.' });
    }
  };

  const handleActivate = async () => {
    if (!user || !activateId) return;
    try {
      await activateMutation.mutateAsync({ id: activateId, userId: user.id, userEmail: user.email });
      setActivateId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تفعيل قائمة المواد.' });
    }
  };

  const handleArchive = async () => {
    if (!user || !archiveId) return;
    try {
      await archiveMutation.mutateAsync({ id: archiveId, userId: user.id, userEmail: user.email });
      setArchiveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل أرشفة قائمة المواد.' });
    }
  };

  const isMutationLoading = createMutation.isPending || activateMutation.isPending || archiveMutation.isPending;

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
    const from = bom.effectiveFrom?.toDate?.()?.toLocaleDateString() ?? '—';
    const to = bom.effectiveTo?.toDate?.()?.toLocaleDateString() ?? '—';
    return from === '—' && to === '—' ? 'دائم' : `${from} → ${to}`;
  };
  const bomContext = (bom: NonNullable<typeof activateBom>) =>
    `البنود: ${bom.items.length} — التكلفة: ${fmtCurrency(bom.totalCost)} — النافذة: ${bomWindow(bom)}.`;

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
    columnHelper.accessor('version', { header: 'الإصدار' }),
    columnHelper.accessor('plantId', {
      header: 'المصنع',
      cell: (info) => {
        const pid = info.getValue();
        return pid ? (warehousesMap.get(pid)?.name ?? pid) : 'عام';
      },
    }),
    columnHelper.display({
      id: 'window',
      header: 'النافذة الزمنية',
      cell: (info) => {
        const row = info.row.original;
        const from = row.effectiveFrom ? (row.effectiveFrom as unknown as { toDate?: () => Date })?.toDate?.()?.toLocaleDateString() ?? '' : '—';
        const to = row.effectiveTo ? (row.effectiveTo as unknown as { toDate?: () => Date })?.toDate?.()?.toLocaleDateString() ?? '' : '—';
        if (from === '—' && to === '—') return 'دائم';
        return `${from} → ${to}`;
      },
    }),
    columnHelper.display({
      id: 'itemCount',
      header: 'عدد البنود',
      cell: (info) => info.row.original.items.length,
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('totalCost', {
      header: 'التكلفة الإجمالية',
      cell: (info) => fmtCurrency(info.getValue()),
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      cell: (info) => {
        const val = info.getValue();
        return val?.toDate ? val.toDate().toLocaleDateString() : '';
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          <div className="flex gap-2">
            <button onClick={() => setCostSheetBom(row)} className="text-xs text-green-700 hover:underline dark:text-green-400">ورقة التكلفة</button>
            <button onClick={() => setRevisionsBom(row)} className="text-xs text-blue-600 hover:underline dark:text-blue-400">المراجعات</button>
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setActivateId(row.id)} className="text-xs text-green-700 dark:text-green-400 hover:underline">تفعيل</button>
            )}
            {row.status !== 'archived' && canWrite && (
              <button onClick={() => setArchiveId(row.id)} className="text-xs text-red-600 hover:underline">أرشفة</button>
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
    pageCount: listData?.hasMore ? -1 : 1,
  });

  const pageCount = listData?.hasMore ? -1 : 1;

  return (
    <>
      <PageTemplate<Bom>
        title="قوائم المواد"
        description="إدارة قوائم المواد ومكونات المنتجات"
      createLabel="قائمة مواد جديدة"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      createLoading={isMutationLoading}
      createChildren={
        <BomForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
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
            ? `تفعيل قائمة المواد "${activateBom.name}" (الإصدار ${activateBom.version}) للمنتج ${productNameById.get(activateBom.productId) ?? 'غير معروف'}؟ ${bomContext(activateBom)} ستصبح متاحة لأوامر الإنتاج الجديدة. يمكن أرشفتها لاحقاً لعكس التفعيل.`
            : 'هل أنت متأكد من تفعيل قائمة المواد هذه؟ ستكون متاحة لأوامر الإنتاج.',
          onConfirm: handleActivate,
          onClose: () => setActivateId(null),
          isLoading: activateMutation.isPending,
        },
        {
          open: !!archiveId,
          title: 'أرشفة قائمة المواد',
          description: archiveBom
            ? `أرشفة قائمة المواد "${archiveBom.name}" (الإصدار ${archiveBom.version}) للمنتج ${productNameById.get(archiveBom.productId) ?? 'غير معروف'}؟ ${bomContext(archiveBom)} لن تكون متاحة لأوامر الإنتاج الجديدة، وتبقى الأوامر القائمة على بنودها.${archiveUsageLine}`
            : 'هل أنت متأكد من أرشفة قائمة المواد هذه؟',
          variant: 'destructive',
          onConfirm: handleArchive,
          onClose: () => setArchiveId(null),
          isLoading: archiveMutation.isPending,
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
