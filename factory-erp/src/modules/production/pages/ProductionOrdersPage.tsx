import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import {
  useProductionOrderList, useCreateProductionOrder,
  useApproveProductionOrder, useStartProduction,
  useCompleteProduction, useCancelProductionOrder,
  useActiveBoms, useRoutingList,
} from '../hooks/useProduction';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { productOption, bomOption, warehouseOption } from '../../../lib/selectLabels';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ProductionOrderForm } from '../components/ProductionOrderForm';
import { TextField } from '../../../components/forms';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { ProductionOrder } from '../../../types/firebase/production_orders';
import type { ProductionOrderFormData } from '../../../schemas/productionOrderSchema';

const columnHelper = createColumnHelper<ProductionOrder>();

export default function ProductionOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const canWrite = hasPermission('production:write');
  const canApprove = hasPermission('production:approve');
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [approveId, setApproveId] = useState<string | null>(null);
  const [startId, setStartId] = useState<string | null>(null);
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [completeQty, setCompleteQty] = useState<number>(0);
  const [completeWarehouse, setCompleteWarehouse] = useState<string>('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useProductionOrderList({ cursor, pageSize, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });
  const { data: activeBoms } = useActiveBoms();
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: routingsData } = useRoutingList({ limit: 200 });
  const fmtCurrency = useFormatCurrency();

  const productNameById = new Map((productsData?.data ?? []).map((p) => [p.id, p.name] as const));
  const unitByProductId = new Map((productsData?.data ?? []).map((p) => [p.id, p.unit] as const));
  const bomById = new Map((activeBoms ?? []).map((b) => [b.id, b] as const));
  const routingNameById = new Map((routingsData?.data ?? []).map((r) => [r.id, r.name] as const));
  const costCenterNameById = new Map((costCentersData?.data ?? []).map((c) => [c.id, c.name] as const));
  const warehouseNameById = new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const));
  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

  const bomOptions = (activeBoms ?? []).map((b) => bomOption({ id: b.id, name: b.name, version: b.version }, productNameById.get(b.productId)));

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));

  const createMutation = useCreateProductionOrder();
  const approveMutation = useApproveProductionOrder();
  const startMutation = useStartProduction();
  const completeMutation = useCompleteProduction();
  const cancelMutation = useCancelProductionOrder();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: ProductionOrderFormData) => {
    if (!user) return;
    try {
      await createMutation.mutateAsync({
        data: {
          productId: data.productId,
          bomId: data.bomId,
          costCenterId: data.costCenterId || undefined,
          warehouseId: data.warehouseId || undefined,
          quantity: data.quantity,
          startDate: data.startDate ? new Date(data.startDate) : undefined,
          assignedTo: data.assignedTo || undefined,
          notes: data.notes,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء أمر الإنتاج.' });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      setApproveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الموافقة على أمر الإنتاج.' });
    }
  };

  const handleStart = async () => {
    if (!user || !startId) return;
    try {
      await startMutation.mutateAsync({ id: startId, userId: user.id, userEmail: user.email });
      setStartId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل بدء أمر الإنتاج.' });
    }
  };

  const handleComplete = async () => {
    if (!user || !completeId || completeQty <= 0 || !completeWarehouse) return;
    try {
      await completeMutation.mutateAsync({
        id: completeId,
        producedQuantity: completeQty,
        warehouseId: completeWarehouse,
        userId: user.id,
        userEmail: user.email,
      });
      setCompleteId(null);
      setCompleteQty(0);
      setCompleteWarehouse('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إكمال أمر الإنتاج.' });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إلغاء أمر الإنتاج.' });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || startMutation.isPending || completeMutation.isPending || cancelMutation.isPending;

  const orders = listData?.data ?? [];
  const approveOrder = approveId ? orders.find((o) => o.id === approveId) ?? null : null;
  const startOrder = startId ? orders.find((o) => o.id === startId) ?? null : null;
  const completeOrder = completeId ? orders.find((o) => o.id === completeId) ?? null : null;
  const cancelOrder = cancelId ? orders.find((o) => o.id === cancelId) ?? null : null;
  const qtyWithUnit = (qty: number, productId: string) => {
    const unit = unitByProductId.get(productId);
    return unit ? `${qty} ${unit}` : `${qty}`;
  };
  const bomLabel = (o: (typeof orders)[number]) => {
    const b = bomById.get(o.bomId);
    return b ? `${b.name} (إصدار ${b.version})` : '—';
  };
  const routingLabel = (o: (typeof orders)[number]) =>
    o.routingId ? (routingNameById.get(o.routingId) ?? '—') : '—';
  const dateStr = (t: { toDate?: () => Date } | undefined) =>
    t?.toDate ? t.toDate().toLocaleDateString('ar-EG') : '—';

  const columns = [
    columnHelper.accessor('orderNumber', { header: 'رقم الأمر', enableSorting: true }),
    columnHelper.accessor('productId', {
      header: 'المنتج',
      cell: (info) => {
        const pid = info.getValue();
        const name = productNameById.get(pid);
        return name ? <span title={pid}>{name}</span> : <span title={pid}>غير معروف</span>;
      },
    }),
    columnHelper.accessor('quantity', {
      header: 'الكمية المخططة',
      cell: (info) => qtyWithUnit(info.getValue(), info.row.original.productId),
    }),
    columnHelper.accessor('producedQuantity', {
      header: 'الكمية المنتجة',
      cell: (info) => qtyWithUnit(info.getValue(), info.row.original.productId),
    }),
    columnHelper.display({
      id: 'remaining',
      header: 'المتبقي',
      cell: (info) => {
        const row = info.row.original;
        return qtyWithUnit(Math.max(0, row.quantity - row.producedQuantity), row.productId);
      },
    }),
    columnHelper.display({
      id: 'progress',
      header: 'نسبة الإنجاز',
      cell: (info) => {
        const row = info.row.original;
        if (!row.quantity || row.quantity <= 0) return '-';
        const pct = Math.min(100, Math.round((row.producedQuantity / row.quantity) * 100));
        return `${pct}%`;
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('unitCost', {
      header: 'تكلفة الوحدة',
      cell: (info) => {
        const val = info.getValue();
        return val != null && val > 0 ? fmtCurrency(val) : '-';
      },
    }),
    columnHelper.accessor('productionVariance', {
      header: 'الانحراف',
      cell: (info) => {
        const val = info.getValue();
        if (val == null) return '-';
        const isFavorable = val < 0;
        return (
          <span className={`font-mono text-xs font-medium ${isFavorable ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
            {isFavorable ? '-' : '+'}{fmtCurrency(Math.abs(val))}
          </span>
        );
      },
    }),
    columnHelper.accessor('bomId', {
      header: 'قائمة المواد',
      cell: (info) => {
        const b = bomById.get(info.getValue());
        return b ? <span title={info.getValue()}>{b.name} (إصدار {b.version})</span> : <span title={info.getValue()}>—</span>;
      },
    }),
    columnHelper.display({
      id: 'routing',
      header: 'المسار',
      cell: (info) => {
        const row = info.row.original;
        if (!row.routingId) return '—';
        const name = routingNameById.get(row.routingId);
        return name ? <span title={row.routingId}>{name}</span> : <span title={row.routingId}>—</span>;
      },
    }),
    columnHelper.accessor('costCenterId', {
      header: 'مركز التكلفة',
      cell: (info) => {
        const id = info.getValue();
        if (!id) return '—';
        return <span title={id}>{costCenterNameById.get(id) ?? '—'}</span>;
      },
    }),
    columnHelper.accessor('warehouseId', {
      header: 'المستودع',
      cell: (info) => {
        const id = info.getValue();
        if (!id) return '—';
        return <span title={id}>{warehouseNameById.get(id) ?? '—'}</span>;
      },
    }),
    columnHelper.accessor('assignedTo', {
      header: 'المسؤول',
      cell: (info) => info.getValue() ?? '—',
    }),
    columnHelper.display({
      id: 'scrapped',
      header: 'الهالك',
      cell: (info) => info.row.original.scrappedQuantity ?? 0,
    }),
    columnHelper.accessor('startDate', {
      header: 'تاريخ البدء',
      cell: (info) => dateStr(info.getValue()),
    }),
    columnHelper.accessor('endDate', {
      header: 'تاريخ الانتهاء',
      cell: (info) => dateStr(info.getValue()),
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
            <button
              onClick={(e) => { e.stopPropagation(); navigate(`/production/orders/${row.id}`); }}
              className="text-xs text-blue-600 hover:underline"
            >
              تفاصيل
            </button>
            {row.status === 'pending' && canApprove && (
              <button onClick={(e) => { e.stopPropagation(); setApproveId(row.id); }} className="text-xs text-green-700 dark:text-green-400 hover:underline">موافقة</button>
            )}
            {row.status === 'approved' && canWrite && (
              <button onClick={(e) => { e.stopPropagation(); setStartId(row.id); }} className="text-xs text-blue-600 hover:underline">بدء</button>
            )}
            {row.status === 'processing' && canWrite && (
              <button
                onClick={(e) => { e.stopPropagation(); setCompleteId(row.id); setCompleteQty(row.quantity); setCompleteWarehouse(''); }}
                className="text-xs text-green-700 dark:text-green-400 hover:underline"
              >
                إكمال
              </button>
            )}
            {(row.status === 'pending' || row.status === 'approved' || row.status === 'processing') && canWrite && (
              <button onClick={(e) => { e.stopPropagation(); setCancelId(row.id); }} className="text-xs text-red-600 hover:underline">إلغاء</button>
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
      title="أوامر الإنتاج"
      description="إنشاء وتتبع أوامر التصنيع"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            أمر إنتاج جديد
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في أوامر الإنتاج..."
      >
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">جميع الحالات</option>
          <option value="pending">قيد الانتظار</option>
          <option value="approved">موافق عليه</option>
          <option value="processing">قيد التنفيذ</option>
          <option value="completed">مكتمل</option>
          <option value="cancelled">ملغي</option>
        </select>
        <button
          onClick={() => refetch()}
          className="rounded-md border bg-background px-3 py-1.5 text-sm hover:bg-accent"
        >
          تحديث
        </button>
      </TableToolbar>
      <DataTable table={table} isLoading={isLoading} error={error as Error | null} onRefresh={refetch} enableColumnResizing />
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
        title="إنشاء أمر إنتاج"
        isLoading={isMutationLoading}
      >
        <ProductionOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          productOptions={productOptions}
          bomOptions={bomOptions}
          boms={activeBoms ?? []}
          warehouseOptions={warehouseOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="موافقة على أمر الإنتاج"
        description={approveOrder ? `الموافقة على الأمر ${approveOrder.orderNumber} — المنتج ${productNameById.get(approveOrder.productId) ?? 'غير معروف'} — الكمية ${qtyWithUnit(approveOrder.quantity, approveOrder.productId)}؟ قائمة المواد: ${bomLabel(approveOrder)}. المسار: ${routingLabel(approveOrder)}. التواريخ: ${dateStr(approveOrder.startDate)} ← ${dateStr(approveOrder.endDate)}.${approveOrder.expectedProductionCost != null ? ` التكلفة المتوقعة: ${fmtCurrency(approveOrder.expectedProductionCost)}.` : ''} بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.` : 'هل أنت متأكد من الموافقة على أمر الإنتاج هذا?'}
        onConfirm={handleApprove}
      />

      <ConfirmDialog
        open={!!startId}
        onOpenChange={() => setStartId(null)}
        title="بدء الإنتاج"
        description={startOrder ? `بدء تنفيذ الأمر ${startOrder.orderNumber} — المنتج ${productNameById.get(startOrder.productId) ?? 'غير معروف'} — الكمية ${qtyWithUnit(startOrder.quantity, startOrder.productId)}؟ قائمة المواد: ${bomLabel(startOrder)}. المسار: ${routingLabel(startOrder)}. ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.` : 'هل أنت متأكد من بدء أمر الإنتاج هذا?'}
        onConfirm={handleStart}
      />

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={() => setCompleteId(null)}
        title="إكمال الإنتاج"
        description={completeOrder ? `إكمال الأمر ${completeOrder.orderNumber} — المنتج ${productNameById.get(completeOrder.productId) ?? 'غير معروف'}؟ المخطط ${qtyWithUnit(completeOrder.quantity, completeOrder.productId)} — المنتج حتى الآن ${qtyWithUnit(completeOrder.producedQuantity, completeOrder.productId)} — المتبقي ${qtyWithUnit(Math.max(0, completeOrder.quantity - completeOrder.producedQuantity), completeOrder.productId)}. قائمة المواد المستخدمة: ${bomLabel(completeOrder)}. عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.` : 'أدخل الكمية الفعلية المنتجة واختر المستودع لاستلام المنتجات النهائية.'}
        onConfirm={handleComplete}
      >
        <div className="mb-4 space-y-3">
          <TextField
            label="الكمية المنتجة"
            type="number"
            step="any"
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            className="flex h-9 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">اختر المستودع...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء أمر الإنتاج"
        description={cancelOrder ? `إلغاء الأمر ${cancelOrder.orderNumber} — المنتج ${productNameById.get(cancelOrder.productId) ?? 'غير معروف'}؟ المنتج حتى الآن ${qtyWithUnit(cancelOrder.producedQuantity, cancelOrder.productId)}. سيتم إيقاف الأمر نهائيًا ولن يمكن تنفيذه بعد الإلغاء، وستُعالج المواد المنصرفة والتكاليف الجارية (WIP) محاسبيًا وفق الإعدادات.` : 'هل أنت متأكد من إلغاء أمر الإنتاج هذا?'}
        onConfirm={handleCancel}
        variant="destructive"
      />
    </EntityPageLayout>
  );
}
