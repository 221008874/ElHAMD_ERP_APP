import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { usePurchaseOrderList, useCreatePurchaseOrder, useApprovePurchaseOrder, useSendPurchaseOrder, useCancelPurchaseOrder, useGoodsReceiptList } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductList } from '../../../hooks/useProducts';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PurchaseOrderForm } from '../components/PurchaseOrderForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import type { PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';
import { supplierOption, productOption } from '../../../lib/selectLabels';

const columnHelper = createColumnHelper<PurchaseOrder>();

export default function PurchaseOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const navigate = useNavigate();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [sendId, setSendId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = usePurchaseOrderList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: grData } = useGoodsReceiptList({ pageSize: 200 });

  const supplierOptions = (suppliersData?.data ?? []).map((s) => supplierOption(s));

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

  const supplierMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of suppliersData?.data ?? []) {
      const o = supplierOption(s);
      m.set(s.id, o.code ? `${o.label} · ${o.code}` : o.label);
    }
    return m;
  }, [suppliersData?.data]);

  const grCountByPO = useMemo(() => {
    const m = new Map<string, number>();
    for (const gr of grData?.data ?? []) {
      m.set(gr.purchaseOrderId, (m.get(gr.purchaseOrderId) ?? 0) + 1);
    }
    return m;
  }, [grData?.data]);

  const findPO = (id: string | null) =>
    (listData?.data ?? []).find((po) => po.id === id) ?? null;
  const approvePO = findPO(approveId);
  const sendPO = findPO(sendId);
  const cancelPO = findPO(cancelId);

  const poSummary = (po: PurchaseOrder | null) =>
    po ? (
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <div><span className="text-muted-foreground">رقم الأمر: </span><span className="font-medium">{po.poNumber}</span></div>
        <div><span className="text-muted-foreground">المورد: </span>{supplierMap.get(po.supplierId) ?? po.supplierId}</div>
        <div><span className="text-muted-foreground">البنود: </span>{po.items?.length ?? 0}<span className="text-muted-foreground"> · الإجمالي: </span>{fmtCurrency(po.total)}</div>
        {po.expectedDelivery?.toDate ? (
          <div><span className="text-muted-foreground">التسليم المتوقع: </span>{po.expectedDelivery.toDate().toLocaleDateString()}</div>
        ) : null}
      </div>
    ) : null;

  const createMutation = useCreatePurchaseOrder();
  const approveMutation = useApprovePurchaseOrder();
  const sendMutation = useSendPurchaseOrder();
  const cancelMutation = useCancelPurchaseOrder();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleCreate = async (data: PurchaseOrderFormData) => {
    if (!user) return;
    const subtotal = data.items.reduce((s, i) => s + i.totalPrice, 0);
    try {
      await createMutation.mutateAsync({
        data: {
          supplierId: data.supplierId,
          costCenterId: data.costCenterId || undefined,
          requisitionId: data.requisitionId || undefined,
          items: data.items,
          subtotal,
          tax: 0,
          total: subtotal,
          expectedDelivery: data.expectedDelivery ? new Date(data.expectedDelivery) : undefined,
          notes: data.notes,
        },
        userId: user.id,
        userEmail: user.email,
      });
      toast({ type: 'success', title: 'تم إنشاء أمر الشراء', description: 'تم إنشاء أمر الشراء بنجاح.' });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء أمر الشراء.' });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تمت الموافقة', description: 'تمت الموافقة على أمر الشراء بنجاح.' });
      setApproveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت الموافقة.' });
    }
  };

  const handleSend = async () => {
    if (!user || !sendId) return;
    try {
      await sendMutation.mutateAsync({ id: sendId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإرسال', description: 'تم إرسال أمر الشراء للمورد بنجاح.' });
      setSendId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإرسال.' });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإلغاء', description: 'تم إلغاء أمر الشراء بنجاح.' });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإلغاء.' });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || sendMutation.isPending || cancelMutation.isPending;

  const columns = [
    columnHelper.accessor('poNumber', { header: 'رقم الأمر', enableSorting: true }),
    columnHelper.accessor('supplierId', {
      header: 'المورد',
      cell: (info) => {
        const id = info.getValue();
        const name = supplierMap.get(id) ?? id;
        return <Link to="/master-data/suppliers" className="text-primary hover:underline text-xs">{name}</Link>;
      },
    }),
    columnHelper.accessor('requisitionId', {
      header: 'طلب الشراء',
      cell: (info) => {
        const id = info.getValue();
        if (!id) return <span className="text-xs text-muted-foreground">-</span>;
        return <Link to="/procurement/requisitions" className="text-primary hover:underline text-xs" title={`طلب الشراء المرتبط ${id}`}>عرض الطلب ({id.slice(0, 8)})</Link>;
      },
    }),
    columnHelper.display({
      id: 'grCount',
      header: 'استلامات',
      cell: (info) => {
        const count = grCountByPO.get(info.row.original.id) ?? 0;
        return count > 0 ? (
          <Link to="/procurement/goods-receipts" className="text-xs text-primary hover:underline">{count}</Link>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('total', {
      header: 'الإجمالي',
      cell: (info) => fmtCurrency(info.getValue()),
    }),
    columnHelper.display({
      id: 'itemsSummary',
      header: 'البنود',
      cell: (info) => {
        const items = info.row.original.items ?? [];
        if (items.length === 0) return <span className="text-xs text-muted-foreground">لا بنود</span>;
        const first = items.slice(0, 2).map((it) => it.productName || it.productCode).join('، ');
        return (
          <div className="max-w-48 text-xs">
            <div>{items.length} بنود</div>
            <div className="truncate text-muted-foreground">{first}{items.length > 2 ? '…' : ''}</div>
          </div>
        );
      },
    }),
    columnHelper.accessor('expectedDelivery', {
      header: 'التسليم المتوقع',
      cell: (info) => {
        const val = info.getValue();
        return <span className="text-xs">{val?.toDate ? val.toDate().toLocaleDateString() : '—'}</span>;
      },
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
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [];
        if (row.status === 'draft' && canWrite) {
          items.push({ label: 'موافقة', onClick: () => setApproveId(row.id), disabled: !canApprove });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if (row.status === 'approved' && canWrite) {
          items.push({ label: 'إرسال', onClick: () => setSendId(row.id) });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if ((row.status === 'sent' || row.status === 'partially_received') && canWrite) {
          items.push({ label: 'إنشاء استلام', onClick: () => navigate(`/procurement/goods-receipts?purchaseOrderId=${row.id}`) });
        }
        if (items.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
        return <ActionsMenu items={items} />;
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
    getPaginationRowModel: getPaginationRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? -1 : 1,
  });

  const pageCount = listData?.hasMore ? -1 : 1;

  return (
    <PageTemplate<PurchaseOrder>
      title="أوامر الشراء"
      description="إنشاء وتتبع أوامر الشراء مع الموردين"
      createLabel="أمر شراء جديد"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      createLoading={isMutationLoading}
      createChildren={
        <PurchaseOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          supplierOptions={supplierOptions}
          productOptions={productOptions}
          products={productsData?.data ?? []}
        />
      }
      confirmations={[
        {
          open: !!approveId,
          title: 'موافقة على أمر الشراء',
          description: approvePO
            ? `الموافقة على الأمر ${approvePO.poNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إرساله للمورد.`
            : 'هل أنت متأكد من الموافقة على أمر الشراء هذا؟',
          onConfirm: handleApprove,
          onClose: () => setApproveId(null),
          isLoading: approveMutation.isPending,
          children: poSummary(approvePO),
        },
        {
          open: !!sendId,
          title: 'إرسال أمر الشراء',
          description: sendPO
            ? `سيتم تحديد الأمر ${sendPO.poNumber} كمُرسل إلى المورد (${supplierMap.get(sendPO.supplierId) ?? sendPO.supplierId}).`
            : 'تحديد أمر الشراء هذا كمُرسل إلى المورد؟',
          onConfirm: handleSend,
          onClose: () => setSendId(null),
          isLoading: sendMutation.isPending,
          children: poSummary(sendPO),
        },
        {
          open: !!cancelId,
          title: 'إلغاء أمر الشراء',
          description: cancelPO
            ? `سيتم إلغاء الأمر ${cancelPO.poNumber} نهائياً ولن يمكن إرساله أو الاستلام عليه بعد ذلك.`
            : 'هل أنت متأكد من إلغاء أمر الشراء هذا؟',
          variant: 'destructive',
          onConfirm: handleCancel,
          onClose: () => setCancelId(null),
          isLoading: cancelMutation.isPending,
          children: poSummary(cancelPO),
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      statusFilter={statusFilter}
      onStatusChange={(value) => { setStatusFilter(value); setPage(0); }}
      statusOptions={[
        { value: 'draft', label: 'مسودة' },
        { value: 'approved', label: 'موافق عليه' },
        { value: 'sent', label: 'مُرسل' },
        { value: 'partially_received', label: 'تم الاستلام جزئياً' },
        { value: 'completed', label: 'مكتمل' },
        { value: 'cancelled', label: 'ملغي' },
      ]}
      table={table}
      isLoading={isLoading}
      error={error as Error | null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={20}
      onPageChange={setPage}
    />
  );
}
