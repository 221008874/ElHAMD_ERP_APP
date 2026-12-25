import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useRequisitionList, usePurchaseOrderList, usePurchaseOrderById, useCreatePurchaseOrder, useApprovePurchaseOrder, useSendPurchaseOrder, useCancelPurchaseOrder, useGoodsReceiptList } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useInvoices } from '../../accounting/hooks/useInvoices';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { PurchaseOrderForm } from '../components/PurchaseOrderForm';
import { type OperationDocInput } from '../../operations/components/OperationDocuments';
import { PurchaseOrderPrintDocument } from '../components/PurchaseOrderPrintDocument';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import { filterProductsForUse } from '../../../types/firebase/products';
import { getPurchaseOrderWarehouseNames } from '../../../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';
import { supplierOption, productOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { exportBusinessDocument } from '../../../lib/document/exportDocument';
import { toBusinessReportData } from '../../../lib/document/legacy';
import { cn } from '../../../lib/utils';

const columnHelper = createColumnHelper<PurchaseOrder>();

/**
 * Page-level Arabic labels for purchase-order statuses. They are the exact
 * labels the page's status filter used before the redesign, so the chip row and
 * the table pill cannot drift apart; anything not listed here (requisition,
 * invoice, receipt statuses rendered inside the cells) falls back to the shared
 * `statusLabelsAr`.
 */
const PO_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  approved: 'موافق عليه',
  sent: 'مُرسل',
  partially_received: 'تم الاستلام جزئياً',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

/** Ordered statuses offered by the filter chip row (same set as before). */
const PO_STATUS_FILTERS = ['draft', 'approved', 'sent', 'partially_received', 'completed', 'cancelled'] as const;

function statusLabel(status: string): string | undefined {
  return PO_STATUS_LABELS[status] ?? statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()];
}

type PillTone = 'neutral' | 'success' | 'warning' | 'info' | 'error';

function statusTone(status: string): PillTone {
  const s = status.toLowerCase();
  if (['approved', 'completed', 'posted', 'paid', 'cleared', 'matched', 'active', 'closed'].includes(s)) return 'success';
  if (['cancelled', 'rejected', 'bounced', 'unmatched', 'failed', 'overdue', 'expired'].includes(s)) return 'error';
  if (['partially_received', 'partially_paid', 'partially_matched', 'pending', 'picking', 'on_leave'].includes(s)) return 'warning';
  if (['sent', 'shipped', 'submitted', 'in_progress', 'open', 'reserved', 'partial'].includes(s)) return 'info';
  return 'neutral';
}

const PILL_TONES: Record<PillTone, string> = {
  neutral: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/** Inline status glyph so state is never conveyed by colour alone. */
function StatusGlyph({ status }: { status: string }) {
  const s = status.toLowerCase();
  const props = {
    width: 14,
    height: 14,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className: 'shrink-0',
  };
  if (['approved', 'completed', 'posted', 'paid', 'cleared', 'matched', 'active'].includes(s)) {
    return (
      <svg {...props}>
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
    );
  }
  if (['cancelled', 'rejected', 'bounced', 'unmatched', 'failed'].includes(s)) {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="10" />
        <line x1="15" y1="9" x2="9" y2="15" />
        <line x1="9" y1="9" x2="15" y2="15" />
      </svg>
    );
  }
  if (['sent', 'shipped', 'submitted'].includes(s)) {
    return (
      <svg {...props}>
        <line x1="22" y1="2" x2="11" y2="13" />
        <polygon points="22 2 15 22 11 13 2 9 22 2" />
      </svg>
    );
  }
  if (['partially_received', 'partially_delivered'].includes(s)) {
    return (
      <svg {...props}>
        <rect x="1" y="3" width="15" height="13" />
        <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
        <circle cx="5.5" cy="18.5" r="2.5" />
        <circle cx="18.5" cy="18.5" r="2.5" />
      </svg>
    );
  }
  if (['draft', 'pending', 'picking'].includes(s)) {
    return (
      <svg {...props}>
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <circle cx="12" cy="12" r="10" />
    </svg>
  );
}

function StatusPill({ status, className }: { status: string; className?: string }) {
  const label = statusLabel(status);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm',
        PILL_TONES[statusTone(status)],
        className,
      )}
    >
      <StatusGlyph status={status} />
      {label ? <span>{label}</span> : <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

/**
 * The row-actions column is pinned to the inline-end edge (same rule as
 * `DataTable`): it is the only interactive control on the row and in RTL it
 * renders furthest from the reading origin, so it must stay reachable when the
 * 13-column table scrolls sideways.
 */
function isStickyColumn(columnId: string, columnDefMeta: unknown): boolean {
  if (columnId === 'actions') return true;
  const meta = columnDefMeta as { sticky?: unknown } | undefined;
  return meta?.sticky === true;
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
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
      className="ms-1 shrink-0"
    >
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

export default function PurchaseOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [approveId, setApproveId] = useState<string | null>(null);
  const [sendId, setSendId] = useState<string | null>(null);
  // Stakeholder-facing verification document for the selected PO.
  const [printDoc, setPrintDoc] = useState<OperationDocInput | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = usePurchaseOrderList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  // Display-only deep-link isolation: movement ?search= links carry a Firestore
  // doc id, but the server list prefix-matches poNumber — so an exact by-id
  // lookup merges the single hit first. Gated on ?search= presence (null id
  // keeps the hook disabled, so no extra read otherwise).
  const deepLinkTerm = (searchParams.get('search') ?? '').trim();
  const { data: deepLinkedPO } = usePurchaseOrderById(deepLinkTerm || null);
  const tableRows = useMemo(() => {
    const rows = listData?.data ?? [];
    if (deepLinkTerm && deepLinkedPO && !rows.some((r) => r.id === deepLinkedPO.id)) {
      return [deepLinkedPO, ...rows];
    }
    return rows;
  }, [listData, deepLinkedPO, deepLinkTerm]);
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: grData } = useGoodsReceiptList({ pageSize: 200 });
  const { data: prData } = useRequisitionList({ pageSize: 200 });
  const warehousesMap = useWarehousesMap();
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: invoicesData } = useInvoices({ pageSize: 200 });

  const supplierOptions = (suppliersData?.data ?? []).map((s) => supplierOption(s));

  // Purchase order lines buy MATERIALS, not finished goods.
  const productOptions = filterProductsForUse(productsData?.data ?? [], 'purchasable').map((p) => productOption(p));

  // DISPLAY ONLY: active-warehouse options for the optional PO receiving-warehouse field.
  const warehouseOptions = useMemo(
    () => [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name })),
    [warehousesMap],
  );

  const supplierMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of suppliersData?.data ?? []) {
      const o = supplierOption(s);
      m.set(s.id, o.code ? `${o.label} · ${o.code}` : o.label);
    }
    return m;
  }, [suppliersData?.data]);

  const supplierCodeMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of suppliersData?.data ?? []) {
      if (s.code) m.set(s.id, s.code);
    }
    return m;
  }, [suppliersData?.data]);

  const prMap = useMemo(() => {
    const m = new Map<string, { prNumber: string; status: string }>();
    for (const pr of prData?.data ?? []) {
      m.set(pr.id, { prNumber: pr.prNumber, status: pr.status });
    }
    return m;
  }, [prData?.data]);

  // DISPLAY ONLY: non-cancelled receipts grouped per PO (numbers/dates/warehouses).
  const grsByPO = useMemo(() => {
    const m = new Map<string, GoodsReceipt[]>();
    for (const gr of grData?.data ?? []) {
      if (gr.status === 'cancelled') continue;
      const list = m.get(gr.purchaseOrderId) ?? [];
      list.push(gr);
      m.set(gr.purchaseOrderId, list);
    }
    return m;
  }, [grData?.data]);

  // A posted goods receipt IS the arrival: `postGoodsReceipt` books the stock, the
  // journal entry and the PO's partially_received/completed in one transaction, so
  // there is no separate "received" receipt state (and `firestore.rules` has never
  // permitted one — the legal transitions are draft->posted / draft->cancelled).
  const isCountedReceipt = (gr: GoodsReceipt) => gr.status === 'posted';

  // DISPLAY ONLY: received qty = sum of GR item quantities on posted receipts.
  const receivedQtyByPO = useMemo(() => {
    const m = new Map<string, number>();
    for (const gr of grData?.data ?? []) {
      if (!isCountedReceipt(gr)) continue;
      const qty = (gr.items ?? []).reduce((s, it) => s + (it.quantity ?? 0), 0);
      m.set(gr.purchaseOrderId, (m.get(gr.purchaseOrderId) ?? 0) + qty);
    }
    return m;
  }, [grData?.data]);

  const warehouseLabel = (id: string) => {
    const w = warehousesMap.get(id);
    if (!w) return null;
    return w.code ? `${w.name} · ${w.code}` : w.name;
  };

  // DISPLAY ONLY: warehouses derived from linked receipts (fallback for POs
  // without their own optional warehouseId).
  const warehousesByPO = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const [poId, grs] of grsByPO) {
      const names = [...new Set(grs.map((g) => warehouseLabel(g.warehouseId)).filter((n): n is string => !!n))];
      if (names.length > 0) m.set(poId, names);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grsByPO, warehousesMap]);

  const costCenterMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of costCentersData?.data ?? []) {
      m.set(c.id, c.code ? `${c.name} · ${c.code}` : c.name);
    }
    return m;
  }, [costCentersData?.data]);

  // DISPLAY ONLY: supplier invoices grouped by PO (read-only link, no logic change).
  const invoicesByPO = useMemo(() => {
    const m = new Map<string, Array<{ invoiceNumber: string; status: string; balance: number }>>();
    for (const inv of invoicesData?.data ?? []) {
      if (!inv.purchaseOrderId) continue;
      const list = m.get(inv.purchaseOrderId) ?? [];
      list.push({ invoiceNumber: inv.invoiceNumber, status: inv.status, balance: inv.balance });
      m.set(inv.purchaseOrderId, list);
    }
    return m;
  }, [invoicesData]);

  const findPO = (id: string | null) =>
    tableRows.find((po) => po.id === id) ?? null;
  const approvePO = findPO(approveId);
  const sendPO = findPO(sendId);
  const cancelPO = findPO(cancelId);

  // DISPLAY ONLY: lines + cost center + requisition + notes, all from stored PO fields.
  const poSummary = (po: PurchaseOrder | null) =>
    po ? (
      <div className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
        <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الأمر: </span><bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{po.poNumber}</bdi></div>
        <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المورد: </span>{supplierMap.get(po.supplierId) ?? supplierCodeMap.get(po.supplierId) ?? '—'}</div>
        {po.requisitionId ? (
          <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">طلب الاحتياج: </span>{prMap.get(po.requisitionId)?.prNumber ?? '—'}</div>
        ) : null}
        {po.costCenterId ? (
          <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">مركز التكلفة: </span>{costCenterMap.get(po.costCenterId) ?? '—'}</div>
        ) : null}
        {po.warehouseId ? (
          <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع: </span>{warehouseLabel(po.warehouseId) ?? '—'}</div>
        ) : null}
        <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">البنود: </span>{po.items?.length ?? 0}<span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · الفرعي: </span><bdi dir="ltr" className="tabular-nums">{fmtCurrency(po.subtotal)}</bdi><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · الضريبة: </span><bdi dir="ltr" className="tabular-nums">{fmtCurrency(po.tax)}</bdi><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · الإجمالي: </span><bdi dir="ltr" className="tabular-nums">{fmtCurrency(po.total)}</bdi></div>
        {(po.items?.length ?? 0) > 0 ? (
          <ul className="mt-1 list-disc space-y-0.5 pe-5 text-xs">
            {po.items.map((it) => (
              <li key={it.productId}>
                {it.productName || it.productCode} — الكمية {it.quantity} {it.unit} × <bdi dir="ltr" className="tabular-nums">{fmtCurrency(it.unitPrice)}</bdi> = <bdi dir="ltr" className="tabular-nums">{fmtCurrency(it.totalPrice)}</bdi>
              </li>
            ))}
          </ul>
        ) : null}
        {po.expectedDelivery ? (
          <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التسليم المتوقع: </span><bdi className="tabular-nums">{arDate(po.expectedDelivery)}</bdi></div>
        ) : null}
        {po.notes ? (
          <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">ملاحظات: </span>{po.notes}</div>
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
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    // A doc-id term additionally isolates via the deepLinkedPO merge above.
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  // Quick-create deep link (?create=1) used by the FAB / dashboard. Same
  // contract as the shared PageTemplate: open the create dialog, then consume
  // the param so a reload does not reopen it.
  const createRequested = searchParams.get('create') === '1';
  const clearCreateParam = () => {
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  };
  const handleCreateOpenChange = (open: boolean) => {
    if (!open) clearCreateParam();
    setFormOpen(open);
  };
  useEffect(() => {
    if (createRequested && canWrite && !formOpen) {
      setFormOpen(true);
      clearCreateParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canWrite]);

  const handleCreate = async (data: PurchaseOrderFormData) => {
    if (!user) return;
    // Round each line to 2 decimals before summing, exactly as
    // `ProcurementService.validateProcurementLines` does. Summing raw
    // quantity*price products produced a subtotal the service then rejected
    // (it rounds per line, then the subtotal, and tolerates only 0.01).
    const roundedLines = data.items.map((i) => ({
      ...i,
      unitPrice: i.unitPrice ?? 0,
      totalPrice: Math.round(i.quantity * (i.unitPrice ?? 0) * 100) / 100,
    }));
    const subtotal = Math.round(roundedLines.reduce((s, i) => s + i.totalPrice, 0) * 100) / 100;
    try {
      await createMutation.mutateAsync({
        data: {
          supplierId: data.supplierId,
          costCenterId: data.costCenterId || undefined,
          requisitionId: data.requisitionId || undefined,
          warehouseId: data.warehouseId || undefined,
          // `unitPrice` is optional in the FORM type so a fresh line can stay
          // genuinely blank (the BOM fix's pattern, applied here because a seeded
          // 0 passed `.min(0)` and produced a zero-priced purchase order).
          // `purchaseOrderFormSchema` refines every line back to a finite number
          // before this runs, so `?? 0` is a TYPE NARROWING ONLY and never
          // changes a reachable value. `ProcurementService.validateProcurementLines`
          // re-validates at the service boundary and refuses an absent price, so
          // the narrowing cannot smuggle an unpriced line through.
          items: roundedLines,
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
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء أمر الشراء.' }) });
    }
  };

  const handleApprove = async () => {
    if (!user || !approveId) return;
    try {
      await approveMutation.mutateAsync({ id: approveId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تمت الموافقة', description: 'تمت الموافقة على أمر الشراء بنجاح.' });
      setApproveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشلت الموافقة.' }) });
    }
  };

  const handleSend = async () => {
    if (!user || !sendId) return;
    try {
      await sendMutation.mutateAsync({ id: sendId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإرسال', description: 'تم إرسال أمر الشراء للمورد بنجاح.' });
      setSendId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإرسال.' }) });
    }
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      toast({ type: 'success', title: 'تم الإلغاء', description: 'تم إلغاء أمر الشراء بنجاح.' });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإلغاء.' }) });
    }
  };

  const isMutationLoading = createMutation.isPending || approveMutation.isPending || sendMutation.isPending || cancelMutation.isPending;

  // A 13-column table with NO column hidden at any breakpoint is unusable below
  // `lg`: at 390px at most four columns are legible and the reader has to scroll
  // past all of them to reach the actions. The meta class is applied to BOTH the
  // `th` and the `td`, so `hidden md:table-cell` / `hidden lg:table-cell` removes
  // the column outright below the breakpoint. Kept always-visible: رقم الأمر
  // (identity), الحالة (status), الإجمالي (the figure the whole page exists for)
  // and الإجراءات. Audit E2/E12.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;

  const columns = [
    columnHelper.accessor('poNumber', {
      header: 'رقم الأمر',
      enableSorting: true,
      cell: (info) => (
        <bdi dir="ltr" className="font-warm-mono text-warm-mono-md text-light-primary tabular-nums dark:text-dark-primary">
          {info.getValue()}
        </bdi>
      ),
    }),
    columnHelper.accessor('supplierId', {
      header: 'المورد',
      cell: (info) => {
        const id = info.getValue();
        const name = supplierMap.get(id) ?? supplierCodeMap.get(id) ?? '—';
        return <Link to="/master-data/suppliers" className="text-xs text-light-primary hover:underline dark:text-dark-primary" title={name}>{name}</Link>;
      },
    }),
    columnHelper.accessor('requisitionId', {
      header: 'طلب الشراء',
      meta: { className: SECONDARY },
      cell: (info) => {
        const id = info.getValue();
        if (!id) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
        const pr = prMap.get(id);
        if (!pr) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        return <Link to="/procurement/requisitions" className="text-xs text-light-primary hover:underline dark:text-dark-primary" title={`طلب الشراء ${pr.prNumber}`}>{pr.prNumber} · <StatusPill status={pr.status} /></Link>;
      },
    }),
    columnHelper.display({
      id: 'grCount',
      header: 'استلامات',
      meta: { className: SECONDARY },
      cell: (info) => {
        const grs = grsByPO.get(info.row.original.id) ?? [];
        if (grs.length === 0) {
          return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
        }
        const received = receivedQtyByPO.get(info.row.original.id) ?? 0;
        const shown = grs.slice(0, 2).map((g) => g.grNumber).join('، ');
        const latest = grs
          .map((g) => g.createdAt?.toDate?.()?.getTime() ?? 0)
          .reduce((a, b) => Math.max(a, b), 0);
        return (
          // `truncate` on the LINK itself (with its `title` carrying the full
          // number list) rather than only capping the wrapper: a `max-w-*`
          // wrapper without `overflow-hidden` on the inner element let the
          // receipt numbers run past the cap and set the width of the column.
          <div className="max-w-[13rem] text-xs">
            <Link
              to="/procurement/goods-receipts"
              className="block truncate text-light-primary hover:underline dark:text-dark-primary"
              title={grs.map((g) => g.grNumber).join('، ')}
            >
              {shown}{grs.length > 2 ? `… (+${grs.length - 2})` : ''}
            </Link>
            <div className="truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={`مستلم ${received}`}>
              مستلم <bdi dir="ltr" className="tabular-nums">{received}</bdi>{latest > 0 ? ` · آخرها ${arDate(new Date(latest))}` : ''}
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusPill status={info.getValue()} />,
    }),
    columnHelper.accessor('total', {
      header: 'الإجمالي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md">{fmtCurrency(info.getValue())}</bdi>,
    }),
    columnHelper.display({
      id: 'itemsSummary',
      header: 'البنود',
      meta: { className: SECONDARY },
      cell: (info) => {
        const items = info.row.original.items ?? [];
        if (items.length === 0) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">لا بنود</span>;
        const shown = items.slice(0, 2).map((it) => {
          const name = it.productName || it.productCode;
          return `${name} × ${it.quantity} ${it.unit} @ ${fmtCurrency(it.unitPrice)}`;
        }).join('، ');
        return (
          // `truncate` on BOTH lines now (the first line previously had none, so a
          // long `fmtCurrency` total or product name ran past `max-w-56` and
          // widened the whole column). Audit E7.
          <div className="max-w-[14rem] text-xs">
            <div className="truncate" title={`${items.length} بنود · الإجمالي ${fmtCurrency(info.row.original.total)}`}>
              {items.length} بنود · الإجمالي <bdi dir="ltr" className="tabular-nums">{fmtCurrency(info.row.original.total)}</bdi>
            </div>
            <div className="truncate text-light-on-surface-variant dark:text-dark-on-surface-variant" title={items.map((it) => `${it.productName || it.productCode} × ${it.quantity} ${it.unit}`).join('، ')}>{shown}{items.length > 2 ? '…' : ''}</div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'receiptProgress',
      header: 'المستلم/المتبقي',
      meta: { className: SECONDARY },
      cell: (info) => {
        const po = info.row.original;
        const ordered = (po.items ?? []).reduce((s, it) => s + (it.quantity ?? 0), 0);
        const received = receivedQtyByPO.get(po.id) ?? 0;
        const remaining = Math.max(0, ordered - received);
        const pct = ordered > 0 ? Math.min(100, Math.round((received / ordered) * 100)) : 0;
        return (
          // `min-w-28` was a hard floor; replaced by a `shrink-0` figure pair
          // (which may wrap) inside a shrinkable wrapper so the column can
          // compress instead of forcing a table-wide minimum width.
          <div className="min-w-0 text-xs">
            <div className="whitespace-nowrap">
              <bdi dir="ltr" className="tabular-nums">{received}/{ordered}</bdi> · متبقي <bdi dir="ltr" className="tabular-nums">{remaining}</bdi>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-light-surface-container-high dark:bg-dark-surface-container-high" title={`${pct}% مستلم`}>
              <div className="h-full rounded bg-light-success dark:bg-dark-success" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'warehouse',
      header: 'المستودع',
      meta: { className: SECONDARY },
      cell: (info) => {
        const po = info.row.original;
        const names = getPurchaseOrderWarehouseNames(
          po,
          (id) => warehouseLabel(id) ?? undefined,
          warehousesByPO.get(po.id) ?? [],
        );
        if (names.length === 0) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant" title="لم يرد استلام بعد">—</span>;
        return <span className="block max-w-[12rem] truncate text-xs" title={names.join('، ')}>{names.slice(0, 2).join('، ')}{names.length > 2 ? '…' : ''}</span>;
      },
    }),
    columnHelper.display({
      id: 'invoices',
      header: 'الفواتير',
      meta: { className: SECONDARY_MD },
      cell: (info) => {
        const invs = invoicesByPO.get(info.row.original.id) ?? [];
        if (invs.length === 0) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
        const shown = invs.slice(0, 2).map((v) => v.invoiceNumber).join('، ');
        return (
          <div className="max-w-[13rem] text-xs">
            <Link
              to="/accounting/supplier-invoices"
              className="block truncate text-light-primary hover:underline dark:text-dark-primary"
              title={invs.map((v) => `${v.invoiceNumber} · متبقي ${fmtCurrency(v.balance)}`).join('، ')}
            >
              {shown}{invs.length > 2 ? `… (+${invs.length - 2})` : ''}
            </Link>
            <div><StatusPill status={invs[0]!.status} /></div>
          </div>
        );
      },
    }),
    columnHelper.accessor('expectedDelivery', {
      header: 'التسليم المتوقع',
      meta: { className: SECONDARY_MD },
      cell: (info) => (
        <span className="whitespace-nowrap tabular-nums">{arDate(info.getValue())}</span>
      ),
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      meta: { className: SECONDARY_MD },
      cell: (info) => (
        <span className="whitespace-nowrap tabular-nums">{arDate(info.getValue(), '')}</span>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean; disabledReason?: string }> = [];
        items.push({ label: 'عرض', onClick: () => navigate(`/procurement/purchase-orders/${row.id}`) });
        // Stakeholder document: printable, verification-stamped PO.
        items.push({ label: 'مستند أمر الشراء', onClick: () => setPrintDoc({ kind: 'purchase-order', po: row }) });
        if (row.status === 'draft' && canWrite) {
          // `procurement:approve` is a separate capability from
          // `procurement:write`, so a user who can edit a PO can still be
          // unable to approve one. Without the reason the action is simply
          // greyed out and indistinguishable from a bug.
          items.push({
            label: 'موافقة',
            onClick: () => setApproveId(row.id),
            disabled: !canApprove,
            disabledReason: canApprove ? undefined : 'يتطلب صلاحية اعتماد المشتريات (procurement:approve)',
          });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if (row.status === 'approved' && canWrite) {
          items.push({ label: 'إرسال', onClick: () => setSendId(row.id) });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if ((row.status === 'sent' || row.status === 'partially_received') && canWrite) {
          items.push({ label: 'إنشاء استلام', onClick: () => navigate(`/procurement/goods-receipts?purchaseOrderId=${row.id}`) });
        }
        if (items.length === 0) return <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
        return <ActionsMenu items={items} />;
      },
    }),
  ];

  const table = useReactTable({
    data: tableRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const hasActiveFilters = search.trim().length > 0 || statusFilter.length > 0;
  const resetFilters = () => {
    handleSearch('');
    setStatusFilter('');
    setPage(0);
  };

  /**
   * CSV export of the rows currently loaded on this page.
   *
   * It goes through the governed export pipeline (canonical model + SHA-256 +
   * server-side audit row) like every other export in the app. The previous
   * direct blob download produced business data with no audit trail at all,
   * which is exactly what the export governance exists to prevent. The dataset
   * is still the visible page: the table is client-paginated.
   */
  const exportCsv = async () => {
    const rows = tableRows.map((po) => ({
      orderNumber: po.poNumber,
      supplier: supplierMap.get(po.supplierId) ?? supplierCodeMap.get(po.supplierId) ?? '',
      warehouse: getPurchaseOrderWarehouseNames(po, (id) => warehouseLabel(id) ?? undefined, warehousesByPO.get(po.id) ?? []).join('، '),
      expectedDelivery: arDate(po.expectedDelivery, ''),
      total: po.total ?? 0,
      status: statusLabel(po.status) ?? po.status,
      createdAt: arDate(po.createdAt, ''),
    }));
    await exportBusinessDocument(
      toBusinessReportData(
        rows,
        [
          { key: 'orderNumber', label: 'رقم الأمر' },
          { key: 'supplier', label: 'المورد' },
          { key: 'warehouse', label: 'المستودع' },
          { key: 'expectedDelivery', label: 'التسليم المتوقع' },
          { key: 'total', label: 'الإجمالي' },
          { key: 'status', label: 'الحالة' },
          { key: 'createdAt', label: 'أنشئ في' },
        ],
        `purchase-orders-${new Date().toISOString().slice(0, 10)}`,
        { reportName: 'أوامر الشراء', reportCode: 'purchase-orders' },
      ),
      'csv',
    );
  };

  /**
   * Phone view of the same rows (Stitch "أوامر الشراء (Mobile)"): a stacked
   * card per order with the identity, status chip, supplier, delivery/total and
   * the ONE primary action that is legal for its status. The table stays for
   * `md` and up; every action here reuses the exact handlers the table's
   * ActionsMenu calls, so the two views cannot diverge.
   */
  const mobileCards = (
    <div className="flex flex-col gap-gutter-md">
      {tableRows.map((po) => {
        const supplierName = supplierMap.get(po.supplierId) ?? supplierCodeMap.get(po.supplierId) ?? '—';
        let primary: { label: string; onClick: () => void; disabled?: boolean; title?: string } | null = null;
        if (po.status === 'draft' && canWrite) {
          primary = {
            label: 'اعتماد الأمر',
            onClick: () => setApproveId(po.id),
            disabled: !canApprove,
            title: canApprove ? undefined : 'يتطلب صلاحية اعتماد المشتريات (procurement:approve)',
          };
        } else if (po.status === 'approved' && canWrite) {
          primary = { label: 'إرسال للمورد', onClick: () => setSendId(po.id) };
        } else if ((po.status === 'sent' || po.status === 'partially_received') && canWrite) {
          primary = {
            label: 'إنشاء إذن استلام',
            onClick: () => navigate(`/procurement/goods-receipts?purchaseOrderId=${po.id}`),
          };
        }
        return (
          <article
            key={po.id}
            className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
          >
            <div className="flex items-start justify-between gap-gutter-sm">
              <div className="min-w-0">
                <span className="block truncate font-warm-mono text-warm-mono-md text-light-primary tabular-nums dark:text-dark-primary" title={po.poNumber} dir="ltr">
                  {po.poNumber}
                </span>
                <h2 className="mt-1 truncate font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface" title={supplierName}>{supplierName}</h2>
              </div>
              <StatusPill status={po.status} />
            </div>
            <dl className="grid grid-cols-2 gap-gutter-sm font-warm-body text-warm-body-sm">
              <div className="min-w-0">
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التسليم المتوقع</dt>
                <dd className="truncate tabular-nums text-light-on-surface dark:text-dark-on-surface">{arDate(po.expectedDelivery)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي</dt>
                <dd className="truncate font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  <bdi dir="ltr">{fmtCurrency(po.total)}</bdi>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">البنود</dt>
                <dd className="truncate tabular-nums text-light-on-surface dark:text-dark-on-surface">{po.items?.length ?? 0}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستلم/المطلوب</dt>
                <dd className="truncate tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  <bdi dir="ltr">{receivedQtyByPO.get(po.id) ?? 0}/{(po.items ?? []).reduce((s, it) => s + (it.quantity ?? 0), 0)}</bdi>
                </dd>
              </div>
            </dl>
            {primary ? (
              <button
                type="button"
                onClick={primary.onClick}
                disabled={primary.disabled}
                title={primary.title}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
              >
                {primary.label}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPrintDoc({ kind: 'purchase-order', po })}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
              >
                عرض المستند
              </button>
            )}
          </article>
        );
      })}
    </div>
  );

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">أوامر الشراء</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">إدارة دورة الشراء من طلب التوريد حتى الاستلام المخزني ومطابقة الفواتير.</p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            onClick={() => void exportCsv()}
            disabled={tableRows.length === 0}
            title="تصدير الصفوف المعروضة"
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>تصدير CSV</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={() => handleCreateOpenChange(true)}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>إنشاء أمر شراء</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter & search bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="relative flex w-full items-center sm:w-[280px]">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث برقم أمر الشراء..."
              aria-label="بحث في أوامر الشراء"
              className="min-h-[40px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            )}
          </div>
          <div role="group" aria-label="تصفية بالحالة" className="flex flex-wrap items-center gap-gutter-xs">
            <button
              type="button"
              aria-pressed={statusFilter === ''}
              onClick={() => { setStatusFilter(''); setPage(0); }}
              className={cn(
                'min-h-[38px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                statusFilter === ''
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              الكل
            </button>
            {PO_STATUS_FILTERS.map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={statusFilter === status}
                onClick={() => { setStatusFilter(status); setPage(0); }}
                className={cn(
                  'min-h-[38px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                  statusFilter === status
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
                )}
              >
                {statusLabel(status) ?? status}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Content: skeleton → error → empty → mobile cards + desktop table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل أوامر الشراء"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-error dark:text-dark-error">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            حاول مرة أخرى
          </button>
        </div>
      ) : tableRows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لا توجد أوامر شراء مطابقة للبحث</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو إنشاء أمر شراء جديد.</p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[40px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="md:hidden">{mobileCards}</div>

          {/* Desktop table */}
          <section className="hidden overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:block">
            <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول أوامر الشراء">
              <caption className="sr-only">جدول أوامر الشراء</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(header.column.id, header.column.columnDef.meta);
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : (
                            headerContent
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {table.getRowModel().rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(cell.column.id, cell.column.columnDef.meta);
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      {/* Pagination is the shared, accessible pager (kept for behavior parity). */}
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={20}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      {/* Create dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={handleCreateOpenChange}
        title="إنشاء أمر شراء"
        isLoading={isMutationLoading}
        size="lg"
      >
        <PurchaseOrderForm
          onSave={handleCreate}
          isLoading={isMutationLoading}
          supplierOptions={supplierOptions}
          productOptions={productOptions}
          products={productsData?.data ?? []}
          suppliers={suppliersData?.data ?? []}
          requisitionOptions={(prData?.data ?? [])
            .filter((pr) => pr.status === 'approved')
            .map((pr) => ({
              value: pr.id,
              label: `${pr.prNumber} · ${(pr.items ?? []).length} بنود`,
            }))}
          warehouseOptions={warehouseOptions}
        />
      </FormDialog>

      {/* Approve confirmation */}
      <ConfirmDialog
        open={!!approveId}
        onOpenChange={() => setApproveId(null)}
        title="موافقة على أمر الشراء"
        description={approvePO
          ? `الموافقة على الأمر ${approvePO.poNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إرساله للمورد.`
          : 'هل أنت متأكد من الموافقة على أمر الشراء هذا؟'}
        onConfirm={handleApprove}
        isLoading={approveMutation.isPending}
      >
        {poSummary(approvePO)}
      </ConfirmDialog>

      {/* Send confirmation */}
      <ConfirmDialog
        open={!!sendId}
        onOpenChange={() => setSendId(null)}
        title="إرسال أمر الشراء"
        description={sendPO
          ? `سيتم تحديد الأمر ${sendPO.poNumber} كمُرسل إلى المورد (${supplierMap.get(sendPO.supplierId) ?? supplierCodeMap.get(sendPO.supplierId) ?? '—'}).`
          : 'تحديد أمر الشراء هذا كمُرسل إلى المورد؟'}
        onConfirm={handleSend}
        isLoading={sendMutation.isPending}
      >
        {poSummary(sendPO)}
      </ConfirmDialog>

      {/* Destructive cancel confirmation */}
      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء أمر الشراء"
        description={cancelPO
          ? `سيتم إلغاء الأمر ${cancelPO.poNumber} نهائياً ولن يمكن إرساله أو الاستلام عليه بعد ذلك.`
          : 'هل أنت متأكد من إلغاء أمر الشراء هذا؟'}
        variant="destructive"
        confirmLabel="تأكيد الإلغاء النهائي"
        cancelLabel="تراجع"
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
      >
        {poSummary(cancelPO)}
      </ConfirmDialog>

      <PurchaseOrderPrintDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />
    </div>
  );
}
