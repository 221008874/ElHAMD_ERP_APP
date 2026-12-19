import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useRequisitionList, usePurchaseOrderList, usePurchaseOrderById, useCreatePurchaseOrder, useApprovePurchaseOrder, useSendPurchaseOrder, useCancelPurchaseOrder, useGoodsReceiptList } from '../hooks/useProcurement';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useInvoices } from '../../accounting/hooks/useInvoices';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PurchaseOrderForm } from '../components/PurchaseOrderForm';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import { getPurchaseOrderWarehouseNames } from '../../../types/firebase/purchase_orders';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { PurchaseOrderFormData } from '../../../schemas/purchaseOrderSchema';
import { supplierOption, productOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

const columnHelper = createColumnHelper<PurchaseOrder>();

export default function PurchaseOrdersPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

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
  const { data: invoicesData } = useInvoices();

  const supplierOptions = (suppliersData?.data ?? []).map((s) => supplierOption(s));

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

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
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <div><span className="text-muted-foreground">رقم الأمر: </span><span className="font-medium">{po.poNumber}</span></div>
        <div><span className="text-muted-foreground">المورد: </span>{supplierMap.get(po.supplierId) ?? supplierCodeMap.get(po.supplierId) ?? '—'}</div>
        {po.requisitionId ? (
          <div><span className="text-muted-foreground">طلب الاحتياج: </span>{prMap.get(po.requisitionId)?.prNumber ?? '—'}</div>
        ) : null}
        {po.costCenterId ? (
          <div><span className="text-muted-foreground">مركز التكلفة: </span>{costCenterMap.get(po.costCenterId) ?? '—'}</div>
        ) : null}
        {po.warehouseId ? (
          <div><span className="text-muted-foreground">المستودع: </span>{warehouseLabel(po.warehouseId) ?? '—'}</div>
        ) : null}
        <div><span className="text-muted-foreground">البنود: </span>{po.items?.length ?? 0}<span className="text-muted-foreground"> · الفرعي: </span>{fmtCurrency(po.subtotal)}<span className="text-muted-foreground"> · الضريبة: </span>{fmtCurrency(po.tax)}<span className="text-muted-foreground"> · الإجمالي: </span>{fmtCurrency(po.total)}</div>
        {(po.items?.length ?? 0) > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pe-5 text-xs">
            {po.items.map((it) => (
              <li key={it.productId}>
                {it.productName || it.productCode} — الكمية {it.quantity} {it.unit} × {fmtCurrency(it.unitPrice)} = {fmtCurrency(it.totalPrice)}
              </li>
            ))}
          </ul>
        ) : null}
        {po.expectedDelivery ? (
          <div><span className="text-muted-foreground">التسليم المتوقع: </span>{arDate(po.expectedDelivery)}</div>
        ) : null}
        {po.notes ? (
          <div><span className="text-muted-foreground">ملاحظات: </span>{po.notes}</div>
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

  const handleCreate = async (data: PurchaseOrderFormData) => {
    if (!user) return;
    const subtotal = data.items.reduce((s, i) => s + i.totalPrice, 0);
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
          items: data.items.map((i) => ({
            ...i,
            unitPrice: i.unitPrice ?? 0,
          })),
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
  // past all of them to reach the actions. `DataTable` applies `meta.className`
  // to BOTH the `th` and the `td`, so `hidden md:table-cell` / `hidden
  // lg:table-cell` removes the column outright below the breakpoint. Kept
  // always-visible: رقم الأمر (identity), الحالة (status), الإجمالي (the figure
  // the whole page exists for) and الإجراءات. Audit E2/E12.
  const SECONDARY = 'hidden lg:table-cell' as const;
  const SECONDARY_MD = 'hidden md:table-cell' as const;

  const columns = [
    columnHelper.accessor('poNumber', { header: 'رقم الأمر', enableSorting: true }),
    columnHelper.accessor('supplierId', {
      header: 'المورد',
      cell: (info) => {
        const id = info.getValue();
        const name = supplierMap.get(id) ?? supplierCodeMap.get(id) ?? '—';
        return <Link to="/master-data/suppliers" className="text-xs text-primary hover:underline" title={name}>{name}</Link>;
      },
    }),
    columnHelper.accessor('requisitionId', {
      header: 'طلب الشراء',
      meta: { className: SECONDARY },
      cell: (info) => {
        const id = info.getValue();
        if (!id) return <span className="text-xs text-muted-foreground">-</span>;
        const pr = prMap.get(id);
        if (!pr) return <span className="text-xs text-muted-foreground">—</span>;
        return <Link to="/procurement/requisitions" className="text-primary hover:underline text-xs" title={`طلب الشراء ${pr.prNumber}`}>{pr.prNumber} · <StatusBadge status={pr.status} /></Link>;
      },
    }),
    columnHelper.display({
      id: 'grCount',
      header: 'استلامات',
      meta: { className: SECONDARY },
      cell: (info) => {
        const grs = grsByPO.get(info.row.original.id) ?? [];
        if (grs.length === 0) {
          return <span className="text-xs text-muted-foreground">-</span>;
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
              className="block truncate text-primary hover:underline"
              title={grs.map((g) => g.grNumber).join('، ')}
            >
              {shown}{grs.length > 2 ? `… (+${grs.length - 2})` : ''}
            </Link>
            <div className="truncate text-muted-foreground" title={`مستلم ${received}`}>
              مستلم <bdi dir="ltr" className="tabular-nums">{received}</bdi>{latest > 0 ? ` · آخرها ${arDate(new Date(latest))}` : ''}
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('total', {
      header: 'الإجمالي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => fmtCurrency(info.getValue()),
    }),
    columnHelper.display({
      id: 'itemsSummary',
      header: 'البنود',
      meta: { className: SECONDARY },
      cell: (info) => {
        const items = info.row.original.items ?? [];
        if (items.length === 0) return <span className="text-xs text-muted-foreground">لا بنود</span>;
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
              {items.length} بنود · الإجمالي {fmtCurrency(info.row.original.total)}
            </div>
            <div className="truncate text-muted-foreground" title={items.map((it) => `${it.productName || it.productCode} × ${it.quantity} ${it.unit}`).join('، ')}>{shown}{items.length > 2 ? '…' : ''}</div>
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
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-muted" title={`${pct}% مستلم`}>
              <div className="h-full rounded bg-emerald-500" style={{ width: `${pct}%` }} />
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
        if (names.length === 0) return <span className="text-xs text-muted-foreground" title="لم يرد استلام بعد">—</span>;
        return <span className="block max-w-[12rem] truncate text-xs" title={names.join('، ')}>{names.slice(0, 2).join('، ')}{names.length > 2 ? '…' : ''}</span>;
      },
    }),
    columnHelper.display({
      id: 'invoices',
      header: 'الفواتير',
      meta: { className: SECONDARY_MD },
      cell: (info) => {
        const invs = invoicesByPO.get(info.row.original.id) ?? [];
        if (invs.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
        const shown = invs.slice(0, 2).map((v) => v.invoiceNumber).join('، ');
        return (
          <div className="max-w-[13rem] text-xs">
            <Link
              to="/accounting/supplier-invoices"
              className="block truncate text-primary hover:underline"
              title={invs.map((v) => `${v.invoiceNumber} · متبقي ${fmtCurrency(v.balance)}`).join('، ')}
            >
              {shown}{invs.length > 2 ? `… (+${invs.length - 2})` : ''}
            </Link>
            <div className="text-muted-foreground"><StatusBadge status={invs[0]!.status} /></div>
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
        if (items.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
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

  /**
   * Phone view of the same rows (Stitch "أوامر الشراء (Mobile)"): a stacked
   * card per order with the identity, status chip, supplier, delivery/total and
   * the ONE primary action that is legal for its status. The table stays for
   * `md` and up; every action here reuses the exact handlers the table's
   * ActionsMenu calls, so the two views cannot diverge.
   */
  const mobileCards = (
    <div className="flex flex-col gap-3">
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
            className="flex flex-col gap-3 rounded-md border border-outline-variant bg-surface-container-lowest p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-mono text-mono-md text-primary tabular-nums" title={po.poNumber}>
                {po.poNumber}
              </span>
              <StatusBadge status={po.status} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-title-md text-foreground" title={supplierName}>{supplierName}</h2>
              <p className="text-body-sm text-muted-foreground tabular-nums">
                التسليم: {arDate(po.expectedDelivery)} • {fmtCurrency(po.total)}
              </p>
            </div>
            {primary ? (
              <button
                type="button"
                onClick={primary.onClick}
                disabled={primary.disabled}
                title={primary.title}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-md bg-primary px-4 text-label-lg text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {primary.label}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setPrintDoc({ kind: 'purchase-order', po })}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-md border border-outline-variant px-4 text-label-lg text-foreground transition-colors hover:bg-surface-container"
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
    <PageTemplate<PurchaseOrder>
      title="أوامر الشراء"
      description="إدارة دورة الشراء، الاعتمادات المالية، ومتابعة التوريد وإذون الاستلام."
      createLabel="إنشاء أمر شراء"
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
          suppliers={suppliersData?.data ?? []}
          requisitionOptions={(prData?.data ?? [])
            .filter((pr) => pr.status === 'approved')
            .map((pr) => ({
              value: pr.id,
              label: `${pr.prNumber} · ${(pr.items ?? []).length} بنود`,
            }))}
          warehouseOptions={warehouseOptions}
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
            ? `سيتم تحديد الأمر ${sendPO.poNumber} كمُرسل إلى المورد (${supplierMap.get(sendPO.supplierId) ?? supplierCodeMap.get(sendPO.supplierId) ?? '—'}).`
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
      mobileList={tableRows.length > 0 ? mobileCards : undefined}
      isLoading={isLoading}
      error={error as Error | null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={20}
      onPageChange={setPage}
      extra={
        <OperationDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />
      }
    />
  );
}
