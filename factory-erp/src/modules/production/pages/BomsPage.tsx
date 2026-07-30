import { useState, useEffect } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useBomList, useCreateBom, useActivateBom, useArchiveBom } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { BomForm } from '../components/BomForm';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { Bom } from '../../../types/firebase/boms';
import type { BomFormData } from '../../../schemas/bomSchema';

const columnHelper = createColumnHelper<Bom>();

export default function BomsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [activateId, setActivateId] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useBomList({ cursor, pageSize, status: statusFilter || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });

  const productOptions = (productsData?.data ?? []).map((p) => ({
    value: p.id,
    label: `${p.name} (${p.code})`,
  }));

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
    await createMutation.mutateAsync({
      data: {
        productId: data.productId,
        name: data.name,
        version: data.version,
        items: data.items.map((i) => ({
          productId: i.productId,
          productCode: i.productCode || '',
          productName: i.productName || '',
          quantity: i.quantity,
          unit: i.unit,
          unitCost: i.unitCost,
          wastePercentage: i.wastePercentage,
        })),
        totalCost,
        notes: data.notes,
      },
      userId: user.id,
      userEmail: user.email,
    });
    setFormOpen(false);
  };

  const handleActivate = async () => {
    if (!user || !activateId) return;
    await activateMutation.mutateAsync({ id: activateId, userId: user.id, userEmail: user.email });
    setActivateId(null);
  };

  const handleArchive = async () => {
    if (!user || !archiveId) return;
    await archiveMutation.mutateAsync({ id: archiveId, userId: user.id, userEmail: user.email });
    setArchiveId(null);
  };

  const isMutationLoading = createMutation.isPending || activateMutation.isPending || archiveMutation.isPending;

  const columns = [
    columnHelper.accessor('name', { header: 'اسم القائمة', enableSorting: true }),
    columnHelper.accessor('version', { header: 'الإصدار' }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('totalCost', {
      header: 'التكلفة الإجمالية',
      cell: (info) => `$${info.getValue().toFixed(2)}`,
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
            {row.status === 'draft' && canWrite && (
              <button onClick={() => setActivateId(row.id)} className="text-xs text-green-600 hover:underline">تفعيل</button>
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
    <EntityPageLayout
      title="قوائم المواد"
      description="إدارة قوائم المواد ومكونات المنتجات"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            قائمة مواد جديدة
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في قوائم المواد..."
      >
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="active">نشط</option>
          <option value="archived">مؤرشف</option>
        </select>
        <button
          onClick={() => refetch()}
          className="rounded-md border bg-background px-3 py-1.5 text-sm hover:bg-accent"
        >
          تحديث
        </button>
      </TableToolbar>
      <DataTable table={table} isLoading={isLoading} error={error as Error | null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إنشاء قائمة مواد"
        size="lg"
        isLoading={isMutationLoading}
      >
        <BomForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          productOptions={productOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!activateId}
        onOpenChange={() => setActivateId(null)}
        title="تفعيل قائمة المواد"
        description="هل أنت متأكد من تفعيل قائمة المواد هذه؟ ستكون متاحة لأوامر الإنتاج."
        onConfirm={handleActivate}
      />

      <ConfirmDialog
        open={!!archiveId}
        onOpenChange={() => setArchiveId(null)}
        title="أرشفة قائمة المواد"
        description="هل أنت متأكد من أرشفة قائمة المواد هذه?"
        onConfirm={handleArchive}
      />
    </EntityPageLayout>
  );
}
