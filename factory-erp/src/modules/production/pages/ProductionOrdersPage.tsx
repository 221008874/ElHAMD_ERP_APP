import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import {
  useProductionOrderList, useCreateProductionOrder,
  useApproveProductionOrder, useStartProduction,
  useCompleteProduction, useCancelProductionOrder, useShortCloseProductionOrder,
  useActiveBoms, useRoutingList,
} from '../hooks/useProduction';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { productOption, bomOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate, fmtNum } from '../../../lib/arLocale';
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
import { toUserMessage } from '../../../lib/errorMessages';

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
  const [completeScrap, setCompleteScrap] = useState<string>('');
  const [completeScrapReason, setCompleteScrapReason] = useState<string>('');
  const [completeRework, setCompleteRework] = useState<string>('');
  const [completeReworkNotes, setCompleteReworkNotes] = useState<string>('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [shortCloseId, setShortCloseId] = useState<string | null>(null);
  const [shortCloseReason, setShortCloseReason] = useState<string>('');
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
  const shortCloseMutation = useShortCloseProductionOrder();

  const resetCompleteForm = () => {
    setCompleteQty(0);
    setCompleteWarehouse('');
    setCompleteScrap('');
    setCompleteScrapReason('');
    setCompleteRework('');
    setCompleteReworkNotes('');
  };

  const openComplete = (order: ProductionOrder) => {
    setCompleteId(order.id);
    setCompleteQty(Math.max(0, order.quantity - order.producedQuantity));
    // Pre-select the order's own production warehouse. That is where its
    // material is HELD — `startProduction` reserved the whole recipe there — so
    // completing anywhere else voids the hold and draws from stock the order was
    // never promised.
    setCompleteWarehouse(order.warehouseId ?? '');
    setCompleteScrap('');
    setCompleteScrapReason('');
    setCompleteRework('');
    setCompleteReworkNotes('');
  };

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  // Names the order in a toast. The confirmed order object is derived further
  // down, so the lookup goes to the loaded list directly — the handler runs
  // against the same page of rows the user clicked.
  const orderNo = (id: string | null) =>
    (id ? (listData?.data ?? []).find((o) => o.id === id)?.orderNumber : undefined) ?? '';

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
      toast({ type: 'success', title: 'تم', description: 'تم إنشاء أمر الإنتاج.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء أمر الإنتاج.' }) });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      setApproveId(null);
      toast({ type: 'success', title: 'تمت الموافقة', description: `تمت الموافقة على الأمر ${orderNo(approveId)}. يستطيع البدء الآن.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الموافقة على أمر الإنتاج.' }) });
    }
  };

  const handleStart = async () => {
    if (!user || !startId) return;
    try {
      await startMutation.mutateAsync({ id: startId, userId: user.id, userEmail: user.email });
      setStartId(null);
      toast({ type: 'success', title: 'بدأ التنفيذ', description: `بدأ تنفيذ الأمر ${orderNo(startId)}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل بدء أمر الإنتاج.' }) });
    }
  };

  const handleComplete = async () => {
    // The gate now REPORTS itself. It used to `return` silently, outside the try,
    // so an operator who clicked تأكيد with nothing in the warehouse select saw
    // the dialog simply not react — indistinguishable from a frozen app. The
    // dialog disables its confirm button on the same condition, so this is the
    // belt to that braces.
    if (!completeId) return;
    if (!(completeQty > 0)) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل الكمية الفعلية المنتجة — يجب أن تكون أكبر من صفر.' });
      return;
    }
    if (!completeWarehouse) {
      toast({ type: 'error', title: 'خطأ', description: 'اختر المستودع الذي سيستلم المنتجات النهائية.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    const scrapQuantity = Number(completeScrap) || 0;
    const reworkQuantity = Number(completeRework) || 0;
    if (scrapQuantity < 0 || reworkQuantity < 0) {
      toast({ type: 'error', title: 'خطأ', description: 'كميات الهالك وإعادة التشغيل لا يمكن أن تكون سالبة.' });
      return;
    }
    try {
      await completeMutation.mutateAsync({
        id: completeId,
        producedQuantity: completeQty,
        warehouseId: completeWarehouse,
        scrapQuantity: scrapQuantity > 0 ? scrapQuantity : undefined,
        scrapReason: scrapQuantity > 0 ? completeScrapReason : undefined,
        reworkQuantity: reworkQuantity > 0 ? reworkQuantity : undefined,
        reworkNotes: reworkQuantity > 0 ? completeReworkNotes : undefined,
        userId: user.id,
        userEmail: user.email,
      });
      setCompleteId(null);
      resetCompleteForm();
      toast({ type: 'success', title: 'تم الإكمال', description: `تم إكمال الأمر ${orderNo(completeId)} واحتُسبت التكاليف.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إكمال أمر الإنتاج.' }) });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseId) return;
    if (!shortCloseReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإغلاق المبكر مطلوب — يُحفظ مع الأمر كسجله.' });
      return;
    }
    if (!user) {
      toast({ type: 'error', title: 'خطأ', description: 'تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.' });
      return;
    }
    try {
      await shortCloseMutation.mutateAsync({ id: shortCloseId, reason: shortCloseReason.trim(), userId: user.id, userEmail: user.email });
      setShortCloseId(null);
      setShortCloseReason('');
      toast({ type: 'success', title: 'تم الإغلاق المبكر', description: `تم إغلاق الأمر ${orderNo(shortCloseId)} مبكراً مع ترك الكمية غير المنتجة.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إغلاق أمر الإنتاج مبكراً.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      setCancelId(null);
      toast({ type: 'success', title: 'تم الإلغاء', description: `تم إلغاء الأمر ${orderNo(cancelId)}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إلغاء أمر الإنتاج.' }) });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || startMutation.isPending || completeMutation.isPending || cancelMutation.isPending || shortCloseMutation.isPending;

  const orders = listData?.data ?? [];
  const approveOrder = approveId ? orders.find((o) => o.id === approveId) ?? null : null;
  const startOrder = startId ? orders.find((o) => o.id === startId) ?? null : null;
  const completeOrder = completeId ? orders.find((o) => o.id === completeId) ?? null : null;
  const cancelOrder = cancelId ? orders.find((o) => o.id === cancelId) ?? null : null;
  const shortCloseOrder = shortCloseId ? orders.find((o) => o.id === shortCloseId) ?? null : null;
  const qtyWithUnit = (qty: number, productId: string) => {
    const unit = unitByProductId.get(productId);
    return unit
      ? (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
          <bdi dir="ltr">{fmtNum(qty)}</bdi>
          <span className="text-xs text-muted-foreground">{unit}</span>
        </span>
      )
      : <bdi dir="ltr">{fmtNum(qty)}</bdi>;
  };
  const bomLabel = (o: (typeof orders)[number]) => {
    const b = bomById.get(o.bomId);
    return b ? `${b.name} (إصدار ${b.version})` : '—';
  };
  const routingLabel = (o: (typeof orders)[number]) =>
    o.routingId ? (routingNameById.get(o.routingId) ?? '—') : '—';
  /** Plain-text counterpart of `qtyWithUnit` for the dialog `description`
   *  strings, which are template literals and cannot hold JSX. */
  const qtyText = (qty: number, productId: string) => {
    const unit = unitByProductId.get(productId);
    return unit ? `${fmtNum(qty)} ${unit}` : fmtNum(qty);
  };
  // Already carries an explicit locale ('ar-EG') — left as-is per C15, which
  // only targets the locale-less `toLocale*` calls.
  const dateStr = (t: { toDate?: () => Date } | undefined) =>
    t?.toDate ? t.toDate().toLocaleDateString('ar-EG') : '—';

  const columns = [
    columnHelper.accessor('orderNumber', {
      header: 'رقم الأمر',
      enableSorting: true,
      cell: (info) => <bdi dir="ltr">{info.getValue()}</bdi>,
    }),
    columnHelper.accessor('productId', {
      header: 'المنتج',
      cell: (info) => {
        const pid = info.getValue();
        const name = productNameById.get(pid);
        return name ? <span title={pid}>{name}</span> : <span title={pid}>غير معروف</span>;
      },
    }),
    // E2: a 20-column table with nothing hidden — at 390px the identity and the
    // actions were the only legible cells and the rest squeezed. Secondary
    // columns now drop out on a `sm` / `md` / `lg` / `xl` ladder; the order
    // number, product, status and the (pinned) actions always stay.
    columnHelper.accessor('quantity', {
      header: 'الكمية المخططة',
      cell: (info) => qtyWithUnit(info.getValue(), info.row.original.productId),
      meta: { className: 'hidden sm:table-cell text-end' },
    }),
    columnHelper.accessor('producedQuantity', {
      header: 'الكمية المنتجة',
      cell: (info) => qtyWithUnit(info.getValue(), info.row.original.productId),
      meta: { className: 'hidden md:table-cell text-end' },
    }),
    columnHelper.display({
      id: 'remaining',
      header: 'المتبقي',
      cell: (info) => {
        const row = info.row.original;
        return qtyWithUnit(Math.max(0, row.quantity - row.producedQuantity), row.productId);
      },
      meta: { className: 'hidden md:table-cell text-end' },
    }),
    columnHelper.display({
      id: 'progress',
      header: 'نسبة الإنجاز',
      cell: (info) => {
        const row = info.row.original;
        if (!row.quantity || row.quantity <= 0) return '-';
        const pct = Math.min(100, Math.round((row.producedQuantity / row.quantity) * 100));
        return <bdi dir="ltr">{fmtNum(pct, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}%</bdi>;
      },
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => {
        const row = info.row.original;
        return (
          <span className="flex items-center gap-1.5">
            <StatusBadge status={info.getValue()} />
            {/* A short-closed order reaches the SAME terminal `completed` status as
                a fully produced one, so without this mark the two are visually
                identical — even though the short-close confirm dialog explicitly
                promises "مع علامة إغلاق مبكر". The sales module already renders the
                same flag; production stored it and displayed it nowhere. */}
            {row.shortClosed && (
              <span
                title={row.shortCloseReason ? `سبب الإغلاق المبكر: ${row.shortCloseReason}` : 'أُغلق الأمر مبكراً قبل اكتمال الكمية'}
                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
              >
                إغلاق مبكر
              </span>
            )}
          </span>
        );
      },
    }),
    columnHelper.accessor('unitCost', {
      header: 'تكلفة الوحدة',
      cell: (info) => {
        const val = info.getValue();
        return val != null && val > 0 ? <bdi dir="ltr">{fmtCurrency(val)}</bdi> : '-';
      },
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('productionVariance', {
      header: 'الانحراف',
      cell: (info) => {
        const val = info.getValue();
        if (val == null) return '-';
        const isFavorable = val < 0;
        return (
          // C3: the sign was a plain text node BEFORE the number inside an RTL
          // run, so the UBA moved it to the far side and a negative variance
          // read as positive. The sign now lives inside the `<bdi>`. The `+` /
          // `-` characters themselves are unchanged.
          // D: the unfavourable branch was the only `text-red-600` in this cell
          // with no `dark:` pair, so it stayed light-theme red beside a green
          // that switched.
          <bdi dir="ltr" className={`font-mono text-xs font-medium ${isFavorable ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
            {isFavorable ? '-' : '+'}{fmtCurrency(Math.abs(val))}
          </bdi>
        );
      },
      meta: { className: 'hidden xl:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('bomId', {
      header: 'قائمة المواد',
      cell: (info) => {
        const b = bomById.get(info.getValue());
        return b ? <span className="max-w-[180px] truncate" title={`${b.name} (إصدار ${b.version})`}>{b.name} (إصدار {b.version})</span> : <span title={info.getValue()}>—</span>;
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    columnHelper.display({
      id: 'routing',
      header: 'المسار',
      cell: (info) => {
        const row = info.row.original;
        if (!row.routingId) return '—';
        const name = routingNameById.get(row.routingId);
        return name ? <span className="max-w-[160px] truncate" title={name}>{name}</span> : <span title={row.routingId}>—</span>;
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    columnHelper.accessor('costCenterId', {
      header: 'مركز التكلفة',
      cell: (info) => {
        const id = info.getValue();
        if (!id) return '—';
        return <span className="max-w-[160px] truncate" title={id}>{costCenterNameById.get(id) ?? '—'}</span>;
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    columnHelper.accessor('warehouseId', {
      header: 'المستودع',
      cell: (info) => {
        const id = info.getValue();
        if (!id) return '—';
        return <span className="max-w-[160px] truncate" title={id}>{warehouseNameById.get(id) ?? '—'}</span>;
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    columnHelper.accessor('assignedTo', {
      header: 'المسؤول',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="max-w-[160px] truncate" title={v}>{v}</span> : '—';
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    columnHelper.display({
      id: 'scrapped',
      header: 'الهالك',
      cell: (info) => <bdi dir="ltr">{fmtNum(info.row.original.scrappedQuantity ?? 0)}</bdi>,
      meta: { className: 'hidden xl:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    columnHelper.accessor('startDate', {
      header: 'تاريخ البدء',
      cell: (info) => <bdi dir="ltr">{dateStr(info.getValue())}</bdi>,
      meta: { className: 'hidden sm:table-cell whitespace-nowrap' },
    }),
    columnHelper.accessor('endDate', {
      header: 'تاريخ الانتهاء',
      cell: (info) => <bdi dir="ltr">{dateStr(info.getValue())}</bdi>,
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      cell: (info) => {
        // C15: this was the module's only locale-less `toLocaleDateString()`,
        // so the same creation date printed Latin digits here and Arabic-Indic
        // in every sibling column. `arDate` pins 'ar-EG' and never throws.
        return <bdi dir="ltr">{arDate(info.getValue(), '')}</bdi>;
      },
      meta: { className: 'hidden xl:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          /* E11: up to five inline `text-xs` buttons in one non-wrapping cell.
             `flex-wrap` lets them reflow inside the cell instead of forcing the
             whole 20-column table wider, and each becomes a 44px touch target. */
          <div className="flex flex-wrap items-center gap-x-2">
            <button
              onClick={(e) => { e.stopPropagation(); navigate(`/production/orders/${row.id}`); }}
              className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
            >
              تفاصيل
            </button>
            {row.status === 'pending' && canApprove && (
              <button onClick={(e) => { e.stopPropagation(); setApproveId(row.id); }} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 hover:underline dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8">موافقة</button>
            )}
            {row.status === 'approved' && canWrite && (
              <button onClick={(e) => { e.stopPropagation(); setStartId(row.id); }} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8">بدء</button>
            )}
            {(row.status === 'processing' || row.status === 'partially_completed') && canWrite && (
              <button
                onClick={(e) => { e.stopPropagation(); openComplete(row); }}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-green-700 hover:bg-green-500/10 hover:underline dark:text-green-400 dark:hover:bg-green-500/20 sm:min-h-8"
              >
                إكمال
              </button>
            )}
            {(row.status === 'processing' || row.status === 'partially_completed') && canWrite && (
              <button
                onClick={(e) => { e.stopPropagation(); setShortCloseId(row.id); setShortCloseReason(''); }}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-amber-700 hover:bg-amber-500/10 hover:underline dark:text-amber-400 dark:hover:bg-amber-500/20 sm:min-h-8"
              >
                إغلاق مبكر
              </button>
            )}
            {(row.status === 'pending' || row.status === 'approved' || row.status === 'processing' || row.status === 'partially_completed') && canWrite && (
              <button onClick={(e) => { e.stopPropagation(); setCancelId(row.id); }} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8">إلغاء</button>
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
          aria-label="تصفية حسب الحالة"
          className="h-9 min-w-[8rem] whitespace-nowrap rounded-md border bg-background px-3 text-sm"
        >
          <option value="">جميع الحالات</option>
          <option value="pending">قيد الانتظار</option>
          <option value="approved">موافق عليه</option>
          <option value="processing">قيد التنفيذ</option>
          <option value="partially_completed">إتمام جزئي</option>
          <option value="completed">مكتمل</option>
          <option value="cancelled">ملغي</option>
        </select>
        <button
          onClick={() => refetch()}
          className="h-9 whitespace-nowrap rounded-md border bg-background px-3 text-sm hover:bg-accent"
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
          products={productsData?.data ?? []}
          bomOptions={bomOptions}
          boms={activeBoms ?? []}
          warehouseOptions={warehouseOptions}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="موافقة على أمر الإنتاج"
        description={approveOrder ? `الموافقة على الأمر ${approveOrder.orderNumber} — المنتج ${productNameById.get(approveOrder.productId) ?? 'غير معروف'} — الكمية ${qtyText(approveOrder.quantity, approveOrder.productId)}؟` : 'هل أنت متأكد من الموافقة على أمر الإنتاج هذا?'}
        onConfirm={handleApprove}
        isLoading={approveMutation.isPending}
      >
        {/* A5: the facts and the consequence moved out of the non-scrolling
            header into the scrolling body. Nothing was dropped — every clause of
            the old description is below. */}
        {approveOrder && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">قائمة المواد</dt>
            <dd className="min-w-0 break-words">{bomLabel(approveOrder)}</dd>
            <dt className="text-muted-foreground">المسار</dt>
            <dd className="min-w-0 break-words">{routingLabel(approveOrder)}</dd>
            <dt className="text-muted-foreground">التواريخ</dt>
            <dd className="min-w-0">
              {/* C12: `←` is bidi-neutral and pointed the wrong way in RTL; an
                  explicit flex row with a mirrored chevron fixes it. */}
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <bdi dir="ltr">{dateStr(approveOrder.startDate)}</bdi>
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
                <bdi dir="ltr">{dateStr(approveOrder.endDate)}</bdi>
              </span>
            </dd>
            {approveOrder.expectedProductionCost != null && (
              <>
                <dt className="text-muted-foreground">التكلفة المتوقعة</dt>
                <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtCurrency(approveOrder.expectedProductionCost)}</bdi></dd>
              </>
            )}
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.
            </dd>
          </dl>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!startId}
        onOpenChange={() => setStartId(null)}
        title="بدء الإنتاج"
        description={startOrder ? `بدء تنفيذ الأمر ${startOrder.orderNumber} — المنتج ${productNameById.get(startOrder.productId) ?? 'غير معروف'} — الكمية ${qtyText(startOrder.quantity, startOrder.productId)}؟` : 'هل أنت متأكد من بدء أمر الإنتاج هذا?'}
        onConfirm={handleStart}
        isLoading={startMutation.isPending}
      >
        {startOrder && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">قائمة المواد</dt>
            <dd className="min-w-0 break-words">{bomLabel(startOrder)}</dd>
            <dt className="text-muted-foreground">المسار</dt>
            <dd className="min-w-0 break-words">{routingLabel(startOrder)}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.
            </dd>
          </dl>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!completeId}
        onOpenChange={() => setCompleteId(null)}
        title="إكمال الإنتاج"
        description={completeOrder ? `إكمال الأمر ${completeOrder.orderNumber} — المنتج ${productNameById.get(completeOrder.productId) ?? 'غير معروف'}؟` : 'أدخل الكمية الفعلية المنتجة واختر المستودع لاستلام المنتجات النهائية.'}
        onConfirm={handleComplete}
        isLoading={completeMutation.isPending}
        confirmDisabled={!(completeQty > 0) || !completeWarehouse}
      >
        <div className="mb-4 space-y-3">
        {completeOrder && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المخطط</dt>
            <dd className="min-w-0 break-words">{qtyText(completeOrder.quantity, completeOrder.productId)}</dd>
            <dt className="text-muted-foreground">المنتج حتى الآن</dt>
            <dd className="min-w-0 break-words">{qtyText(completeOrder.producedQuantity, completeOrder.productId)}</dd>
            <dt className="text-muted-foreground">المتبقي</dt>
            <dd className="min-w-0 break-words">{qtyText(Math.max(0, completeOrder.quantity - completeOrder.producedQuantity), completeOrder.productId)}</dd>
            <dt className="text-muted-foreground">قائمة المواد المستخدمة</dt>
            <dd className="min-w-0 break-words">{bomLabel(completeOrder)}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.
            </dd>
          </dl>
        )}
          <TextField
            label="الكمية المنتجة"
            type="number"
            step="any"
            min={0}
            // The service caps this at the order quantity; stating the cap here
            // turns a rejection after the fact into an obvious input limit.
            max={completeOrder ? completeOrder.quantity : undefined}
            value={completeQty}
            onChange={(e) => setCompleteQty(Number(e.target.value))}
          />
          <select
            value={completeWarehouse}
            onChange={(e) => setCompleteWarehouse(e.target.value)}
            aria-label="مستودع استلام المنتجات النهائية"
            aria-required="true"
            aria-describedby="complete-warehouse-hint"
            className="flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm leading-snug ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="">اختر المستودع...</option>
            {warehouseOptions.map((w) => (
              <option key={w.value} value={w.value}>{w.label}</option>
            ))}
          </select>
          {!(completeQty > 0) && (
            <p className="text-xs text-muted-foreground">أدخل كمية أكبر من صفر للمتابعة.</p>
          )}
          {!completeWarehouse && (
            <p className="text-xs text-muted-foreground">المستودع مطلوب — بدونه لا يمكن استلام المنتجات النهائية.</p>
          )}
          {/*
            Completing into a DIFFERENT warehouse voids the material hold `startProduction`
            took in the order's own warehouse (`warehouse_changed`), and the draw then
            competes for whatever that warehouse actually has. That is allowed — the
            operator may genuinely have moved the batch — but it must not be silent.
          */}
          {completeOrder?.warehouseId && completeWarehouse !== completeOrder.warehouseId && (
            <p id="complete-warehouse-hint" className="text-xs text-amber-700 dark:text-amber-400">
              تنبيه: المواد محجوزة في «{warehouseOptions.find((w) => w.value === completeOrder.warehouseId)?.label ?? completeOrder.warehouseId}».
              الإكمال في مستودع آخر سيُلغي هذا الحجز ويصرف المواد من المستودع المختار.
            </p>
          )}
          {(!completeOrder?.warehouseId || completeWarehouse === completeOrder.warehouseId) && (
            <p id="complete-warehouse-hint" className="sr-only">
             Materials for this order are held in its production warehouse.
            </p>
          )}
          <TextField
            label="الكمية الهالكة (اختياري)"
            type="number"
            step="any"
            min={0}
            // Scrap is a MULTIPLIER on every BOM line, so the service bounds it by
            // what is left to account for on the order. Surfacing the same ceiling
            // here stops the mistyped-extra-zero case from reaching the warehouse.
            max={completeOrder
              ? Math.max(0, completeOrder.quantity - completeOrder.producedQuantity - (completeOrder.scrappedQuantity ?? 0))
              : undefined}
            value={completeScrap}
            onChange={(e) => setCompleteScrap(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            مواد الإنتاج السليم والهالك تُصرف من وصفة واحدة، لذلك لا يمكن أن تتجاوز كمية الهالك ما لم يُحاسب عنه بعد في هذا الأمر.
          </p>
          {Number(completeScrap) > 0 && (
            <TextField
              label="سبب الهالك (مطلوب عند تسجيل الهالك)"
              value={completeScrapReason}
              onChange={(e) => setCompleteScrapReason(e.target.value)}
            />
          )}
          <TextField
            label="كمية إعادة التشغيل (اختياري)"
            type="number"
            step="any"
            value={completeRework}
            onChange={(e) => setCompleteRework(e.target.value)}
          />
          {Number(completeRework) > 0 && (
            <TextField
              label="ملاحظات إعادة التشغيل"
              value={completeReworkNotes}
              onChange={(e) => setCompleteReworkNotes(e.target.value)}
            />
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!shortCloseId}
        onOpenChange={() => setShortCloseId(null)}
        title="إغلاق أمر الإنتاج مبكراً"
        description={shortCloseOrder ? `إغلاق الأمر ${shortCloseOrder.orderNumber} مع ترك الكمية غير المنتجة (${qtyText(Math.max(0, shortCloseOrder.quantity - shortCloseOrder.producedQuantity), shortCloseOrder.productId)}) دون إنتاج.` : 'أدخل سبب الإغلاق المبكر.'}
        onConfirm={handleShortClose}
        isLoading={shortCloseMutation.isPending}
        confirmDisabled={!shortCloseReason.trim()}
      >
        <div className="mb-4 space-y-3">
        {shortCloseOrder && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">الكمية غير المنتجة</dt>
            <dd className="min-w-0 break-words">{qtyText(Math.max(0, shortCloseOrder.quantity - shortCloseOrder.producedQuantity), shortCloseOrder.productId)}</dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر.
            </dd>
          </dl>
        )}
          <TextField
            label="سبب الإغلاق المبكر (مطلوب)"
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء أمر الإنتاج"
        description={cancelOrder ? `إلغاء الأمر ${cancelOrder.orderNumber} — المنتج ${productNameById.get(cancelOrder.productId) ?? 'غير معروف'}؟` : 'هل أنت متأكد من إلغاء أمر الإنتاج هذا?'}
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
        variant="destructive"
      >
        {cancelOrder && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المنتج حتى الآن</dt>
            <dd className="min-w-0 break-words">{qtyText(cancelOrder.producedQuantity, cancelOrder.productId)}</dd>
            <dt className="text-muted-foreground">تنبيه</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. إذا كان الأمر قد أنتج أو استهلك مواد فاستخدم «إغلاق مبكر» بدلاً منه للحفاظ على المواد المنصرفة والمنتجات المسجلة.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
