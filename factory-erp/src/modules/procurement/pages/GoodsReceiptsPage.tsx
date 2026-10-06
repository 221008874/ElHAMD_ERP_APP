import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useGoodsReceiptList, useGoodsReceiptById, useCreateGoodsReceipt, usePostGoodsReceipt, useCancelGoodsReceipt, useCreatePurchaseReturn, usePostPurchaseReturn } from '../hooks/useProcurement';
import { useOpenNcrsForGr } from '../../quality/hooks/useQuality';
import { usePurchaseOrderList, usePurchaseOrderById } from '../hooks/useProcurement';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useProductList } from '../../../hooks/useProducts';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useUserList } from '../../../hooks/useUsers';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useWarehouseBinList, usePutawayGoodsReceiptItem } from '../../inventory/hooks/useInventory';
import { ScanButton } from '../../../components/ux/ScanButton';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { GoodsReceiptForm, type PoDisplayHint } from '../components/GoodsReceiptForm';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useQuery } from '@tanstack/react-query';
import { invoiceService } from '../../../services/InvoiceService';
import type { SupplierInvoice } from '../../../types/firebase/supplier_invoices';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { LineItem } from '../../../types/firebase/common';
import type { GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import { purchaseOrderOption, warehouseOption, productOption, supplierOption } from '../../../lib/selectLabels';
import { arDate } from '../../../lib/arLocale';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';

const columnHelper = createColumnHelper<GoodsReceipt>();

/** How many receipt lines a table cell spells out before collapsing to "+N". */
const MAX_ITEM_LINES = 2;

/**
 * NCR enum → Arabic, for the "non-conformances linked to this receipt" drawer.
 *
 * The Arabic wording is deliberately identical to the `statusFilters` /
 * `dispositionOptions` labels in `modules/quality/pages/NcrsPage.tsx` so the same
 * NCR never appears under two different names depending on which screen the
 * clerk opened it from. The drawer used to render the raw Latin tokens
 * ("investigating", "return_to_supplier") next to an RTL label.
 */
const NCR_STATUS_AR: Record<string, string> = {
  open: 'مفتوح',
  investigating: 'قيد التحقيق',
  containment: 'احتواء',
  corrective_action: 'إجراء تصحيحي',
  verified: 'تم التحقق',
  closed: 'مغلق',
  cancelled: 'ملغى',
};

const NCR_DISPOSITION_AR: Record<string, string> = {
  use_as_is: 'استخدام كما هو',
  rework: 'إعادة عمل',
  scrap: 'هالك',
  return_to_supplier: 'إرجاع للمورد',
  concession: 'تنازل',
};

type GrItem = LineItem;

function GrNcrBadge({ grId, onOpen }: { grId: string; onOpen: (id: string) => void }) {
  const { data, isLoading } = useOpenNcrsForGr(grId);
  if (isLoading) return <span className="text-xs text-muted-foreground">…</span>;
  const count = data?.length ?? 0;
  if (count === 0) return <span className="text-xs text-muted-foreground">—</span>;
  const hasCritical = (data ?? []).some((n) => n.severity === 'critical');
  return (
    <button
      onClick={() => onOpen(grId)}
      className={`rounded-full px-2 py-0.5 text-xs font-medium hover:underline ${hasCritical ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}
        // This tooltip was `${count} NCR(s) open` — the only fully-English string
        // left in the UI. The badge itself stays short (`N عدم مطابقة`) so it
        // does not blow out the table row; the tooltip carries the full phrase.
        title={`${count} تقرير عدم مطابقة مفتوح`}
      >
        {count} عدم مطابقة
      </button>
  );
}

/**
 * One receipt line, bidi-safe (audit C11).
 *
 * `×` (U+00D7) is BIDI-NEUTRAL, so in a plain RTL paragraph between an Arabic
 * product name and a Latin-digit quantity it does not stay where it was
 * written: the neutral run takes the surrounding resolution and the separator
 * ends up mirrored relative to the number, so "صنف × 5" reads as though the
 * quantity belonged to something else. The separator and the digits are placed
 * together inside a single `dir="ltr"` isolate, which pins them as one atomic
 * LTR run regardless of the surrounding language.
 */
function GrItemLine({ it }: { it: GrItem }) {
  const full = `${it.productName ?? ''} × ${it.quantity ?? 0}${it.unit ? ` ${it.unit}` : ''}`.trim();
  return (
    <span className="block truncate" title={full}>
      {it.productName}{' '}
      <bdi dir="ltr" className="whitespace-nowrap">× {it.quantity}</bdi>
      {it.unit ? ` ${it.unit}` : ''}
    </span>
  );
}

function itemsSummary(gr: GoodsReceipt): { shown: GrItem[]; extra: number; total: number } {
  const items = gr.items ?? [];
  return {
    shown: items.slice(0, MAX_ITEM_LINES),
    extra: Math.max(0, items.length - MAX_ITEM_LINES),
    total: items.reduce((s, it) => s + (it.quantity ?? 0), 0),
  };
}

// Traceability (G01/G02): line expiry may come back as a Firestore
// Timestamp, a Date, or a pass-through string — format defensively, and through
// the module's single `ar-EG` formatter (audit C15) so the numeral system does
// not depend on the browser default.
function formatGrExpiry(value: unknown): string {
  return arDate(value);
}

// Display-only summary of a supplier invoice linked to a GR (drawer mapping).
export interface GrLinkedInvoiceSummary {
  id: string;
  invoiceNumber: string;
  total: number;
  balance: number;
  status: string;
}

// Pure display mapping for the GR-details invoice list (defensive: the
// drawer renders even when the finder returns partial docs).
// Display-only mapping exported for unit tests; no state, hooks, or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function summarizeGrInvoices(
  invoices: Pick<SupplierInvoice, 'id' | 'invoiceNumber' | 'total' | 'balance' | 'status'>[] | undefined | null,
): GrLinkedInvoiceSummary[] {
  if (!invoices) return [];
  return invoices.map((inv) => ({
    id: inv.id,
    invoiceNumber: inv.invoiceNumber ?? '—',
    total: inv.total ?? 0,
    balance: inv.balance ?? 0,
    status: inv.status ?? '—',
  }));
}

// Read-only reverse lookup: supplier invoices whose goodsReceiptIds contain
// this GR (list-level link target, same as the PO page — no new routes).
function useGrInvoices(grId: string | null) {
  return useQuery({
    queryKey: ['supplierInvoices', 'byGr', grId],
    queryFn: () => invoiceService.getInvoicesByGoodsReceipt(grId ?? ''),
    enabled: !!grId,
  });
}

// Display-only fallback for a PO outside the loaded page: the GR row stores
// only purchaseOrderId (no denormalized poNumber), so resolve it read-only
// via the existing by-id hook instead of showing a dash.
function MissingPoLabel({ id }: { id: string }) {
  const { data, isLoading } = usePurchaseOrderById(id);
  if (isLoading) return <span className="text-xs text-muted-foreground">…</span>;
  if (!data) return <span className="text-xs text-muted-foreground">—</span>;
  return <Link to="/procurement/purchase-orders" className="text-primary hover:underline text-xs">{data.poNumber}</Link>;
}

function GrConfirmSummary({ gr, poNumber, supplierName, warehouseName }: { gr: GoodsReceipt; poNumber: string; supplierName: string; warehouseName: string }) {
  const s = itemsSummary(gr);
  return (
    <div className="rounded-md border bg-muted/30 p-3 text-sm">
      <div><span className="text-muted-foreground">رقم الاستلام: </span><span className="font-medium">{gr.grNumber}</span></div>
      <div><span className="text-muted-foreground">أمر الشراء: </span>{poNumber}<span className="text-muted-foreground"> · المورد: </span>{supplierName}</div>
      <div className="flex flex-wrap items-baseline gap-x-1">
        <span className="text-muted-foreground">الأصناف:</span>
        {s.shown.length > 0 ? s.shown.map((it, i) => <GrItemLine key={`${it.productId}-${i}`} it={it} />) : <span>—</span>}
        {s.extra > 0 && <span className="text-muted-foreground">(+{s.extra})</span>}
        <span className="text-muted-foreground"> · الإجمالي: </span>
        <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{s.total}</bdi>
      </div>
      <div><span className="text-muted-foreground">المستودع: </span>{warehouseName}</div>
    </div>
  );
}

// Read-only open-NCR count line for the post dialog (same hook as the table badge).
function PostNcrLine({ grId }: { grId: string }) {
  const { data, isLoading } = useOpenNcrsForGr(grId);
  if (isLoading) return null;
  return <div className="text-sm"><span className="text-muted-foreground">تقارير عدم المطابقة المفتوحة على هذا الاستلام: </span>{data?.length ?? 0}</div>;
}

export default function GoodsReceiptsPage() {
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const navigate = useNavigate();
  const canWrite = hasPermission('procurement:write');
  const canQuality = hasPermission('quality:write');
  const canInventory = hasPermission('inventory:write');
  // Posting a goods receipt is an ACCOUNTING act, not a procurement one:
  // `ProcurementService.postGoodsReceipt` requires PROCUREMENT_WRITE **and**
  // `requireAllPermissions([ACCOUNTING_WRITE, ACCOUNTING_POST])`. The "ترحيل"
  // action used to be gated on `canWrite` alone, so a procurement-only account
  // was offered a fully enabled action that failed with
  // "Missing required permission: accounting:post" at submit — the failure only
  // surfaced through the global mutation error toast.
  const canPost = canWrite
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');
  // `postPurchaseReturn` additionally requires QUALITY_WRITE when the return is
  // linked to an NCR (ProcurementService:1784). `canQuality` is already in scope;
  // it was only used for the "open NCR" link, never for the action it guards.
  const canPostReturn = canWrite
    && hasPermission('accounting:write')
    && hasPermission('accounting:post');
  const postNotice = 'ترحيل الاستلام يتطلب صلاحيات المشتريات والمحاسبة والترحيل.';
  const returnNotice = 'ترحيل الإرجاع يتطلب صلاحيات المشتريات والمحاسبة والترحيل.';
  const [searchParams] = useSearchParams();
  const preselectedPOId = searchParams.get('purchaseOrderId') ?? '';

  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [postId, setPostId] = useState<string | null>(null);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  // Stakeholder-facing verification document for the selected receipt.
  const [printDoc, setPrintDoc] = useState<OperationDocInput | null>(null);
  const [returnTarget, setReturnTarget] = useState<GoodsReceipt | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnNcrId, setReturnNcrId] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [ncrDrawerGrId, setNcrDrawerGrId] = useState<string | null>(null);
  const [putAwayGrId, setPutAwayGrId] = useState<string | null>(null);
  const [putAwayItemIdx, setPutAwayItemIdx] = useState(0);
  const [putAwayQty, setPutAwayQty] = useState<number>(0);
  const [putAwayBinId, setPutAwayBinId] = useState('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const today = useMemo(() => new Date(), []);
  // WI-2: server posts with entryDate = now — pre-check the same gates.
  const postGate = usePostingGate('goodsReceipt', { entryDate: today });
  const returnGate = usePostingGate('purchaseReturn', { entryDate: today });
  const { data: listData, isLoading, error, refetch } = useGoodsReceiptList({ cursor, pageSize: 20, status: statusFilter || undefined, search: search || undefined });
  // Display-only deep-link isolation: movement ?search= links carry a Firestore
  // doc id, but the server list prefix-matches grNumber — so an exact by-id
  // lookup merges the single hit first. Gated on ?search= presence (null id
  // keeps the hook disabled, so no extra read otherwise).
  const deepLinkTerm = (searchParams.get('search') ?? '').trim();
  const { data: deepLinkedGR } = useGoodsReceiptById(deepLinkTerm || null);
  const tableRows = useMemo(() => {
    const rows = listData?.data ?? [];
    if (deepLinkTerm && deepLinkedGR && !rows.some((r) => r.id === deepLinkedGR.id)) {
      return [deepLinkedGR, ...rows];
    }
    return rows;
  }, [listData, deepLinkedGR, deepLinkTerm]);
  const { data: poData } = usePurchaseOrderList({ pageSize: 200 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 200 });
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  const { data: userList } = useUserList({ pageSize: 500 });
  const { data: costCentersData } = useCostCenterList({ pageSize: 200 });
  const { data: detailsData } = useGoodsReceiptById(detailsId);
  const { data: detailsNcrs } = useOpenNcrsForGr(detailsId);
  const { data: grInvoices, isLoading: grInvoicesLoading } = useGrInvoices(detailsId);

  const canCreateAgainst = (status: string | undefined) => status === 'sent' || status === 'partially_received';

  // Only auto-open/prefill when the preselected PO exists AND is GR-eligible. Otherwise the
  // form would submit a PO that `createGoodsReceipt` rejects ("sent purchase order" guard).
  const preselectedPO = poData?.data.find((po) => po.id === preselectedPOId && canCreateAgainst(po.status));
  const validPreselectedPOId = preselectedPO?.id ?? '';
  const preselectedPOCostCenterId = (preselectedPO as unknown as { costCenterId?: string } | undefined)?.costCenterId ?? '';

  useEffect(() => {
    if (preselectedPOId && poData && preselectedPO && !formOpen) {
      setFormOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poData, preselectedPOId]);

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));

  const productOptions = (productsData?.data ?? []).map((p) => productOption(p));

  const poNumberMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poData?.data ?? []) m.set(po.id, po.poNumber);
    return m;
  }, [poData?.data]);

  const whMap2 = useMemo(() => {
    const m: Record<string, string> = {};
    (warehousesData?.data ?? []).forEach((w) => { m[w.id] = w.name; });
    return m;
  }, [warehousesData]);

  const supplierMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of suppliersData?.data ?? []) {
      const o = supplierOption(s);
      m.set(s.id, o.code ? `${o.label} · ${o.code}` : o.label);
    }
    return m;
  }, [suppliersData?.data]);

  // Display-only PO option enrichment (supplier + expected qty + delivery).
  // Received/remaining per PO is NOT derivable here: the GR list is paginated
  // (pageSize 20), so any received total from it would be a partial count.
  const purchaseOrderOptions = (poData?.data ?? [])
    .filter((po) => canCreateAgainst(po.status))
    .map((po) => {
      const base = purchaseOrderOption(
        { id: po.id, poNumber: po.poNumber, total: po.total, itemsCount: po.items?.length },
        supplierMap.get(po.supplierId),
      );
      const expectedQty = (po.items ?? []).reduce((s, it) => s + (it.quantity ?? 0), 0);
      const delivery = po.expectedDelivery ? arDate(po.expectedDelivery, '') : '';
      const extra = [
        expectedQty > 0 ? `متوقع ${expectedQty}` : '',
        delivery ? `تسليم ${delivery}` : '',
      ].filter(Boolean).join(' · ');
      return extra ? { ...base, secondary: base.secondary ? `${base.secondary} · ${extra}` : extra } : base;
    });

  // Display-only PO context for GoodsReceiptForm (ordered lines for per-item hints).
  const poHints = useMemo(() => {
    const m: Record<string, PoDisplayHint> = {};
    for (const po of poData?.data ?? []) {
      m[po.id] = {
        supplierName: supplierMap.get(po.supplierId) ?? '—',
        expectedDelivery: po.expectedDelivery ? arDate(po.expectedDelivery) : '—',
        itemsCount: po.items?.length ?? 0,
        total: po.total,
        lines: (po.items ?? []).map((it) => ({ productId: it.productId, quantity: it.quantity, unit: it.unit })),
      };
    }
    return m;
  }, [poData?.data, supplierMap]);

  const poSupplierMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poData?.data ?? []) m.set(po.id, po.supplierId);
    return m;
  }, [poData?.data]);

  const userMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of userList?.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [userList?.data]);

  const costCenterMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of costCentersData?.data ?? []) m.set(c.id, c.name);
    return m;
  }, [costCentersData?.data]);

  const supplierNameFor = (purchaseOrderId: string): string => {
    const supplierId = poSupplierMap.get(purchaseOrderId);
    return (supplierId && supplierMap.get(supplierId)) || '—';
  };

  const grSummaryProps = (gr: GoodsReceipt | null) => {
    if (!gr) return null;
    return {
      gr,
      poNumber: poNumberMap.get(gr.purchaseOrderId) ?? '—',
      supplierName: supplierNameFor(gr.purchaseOrderId),
      warehouseName: whMap2[gr.warehouseId] ?? '—',
    };
  };

  

  const createMutation = useCreateGoodsReceipt();
  const postMutation = usePostGoodsReceipt();
  const cancelMutation = useCancelGoodsReceipt();
  const createReturnMutation = useCreatePurchaseReturn();
  const postReturnMutation = usePostPurchaseReturn();
  const { data: openNcrs } = useOpenNcrsForGr(returnTarget?.id ?? null);
  const { data: drawerNcrs } = useOpenNcrsForGr(ncrDrawerGrId);
  const putawayMutation = usePutawayGoodsReceiptItem();
  // Server-side progress lives on the GR doc (`putAway`), so the dialog
  // derives from the fresh list row — shared across users/devices.
  const putAwayGr: GoodsReceipt | null = putAwayGrId
    ? tableRows.find((g) => g.id === putAwayGrId) ?? null
    : null;
  const { data: putAwayBins } = useWarehouseBinList(putAwayGr ? { warehouseId: putAwayGr.warehouseId } : {});

  // Escape-to-dismiss for the two hand-rolled overlays on this page (Put Away and
  // Purchase Return). They predate FormDialog, so they had no Escape, no
  // backdrop click and no X — the small footer button was the only exit, and
  // the Put Away dialog's item list can be long enough to push it off-screen.
  const closePutAway = useCallback(() => {
    setPutAwayGrId(null);
    setPutAwayItemIdx(0);
    setPutAwayQty(0);
    setPutAwayBinId('');
  }, []);
  const closeReturn = useCallback(() => setReturnTarget(null), []);
  useDialogDismiss(!!putAwayGr, closePutAway);
  useDialogDismiss(!!returnTarget, closeReturn);

  const putAwayDoneOf = (gr: GoodsReceipt): Record<string, number> => (gr as unknown as { putAway?: Record<string, number> }).putAway ?? {};
  const putAwayRemaining = (gr: GoodsReceipt): number => {
    const done = putAwayDoneOf(gr);
    return (gr.items ?? []).reduce((s, it) => s + Math.max(0, it.quantity - (done[it.productId] ?? 0)), 0);
  };
  const openPutAway = (gr: GoodsReceipt) => {
    const done = putAwayDoneOf(gr);
    const idx = (gr.items ?? []).findIndex((it) => (done[it.productId] ?? 0) < it.quantity);
    const at = idx >= 0 ? idx : 0;
    const item = (gr.items ?? [])[at];
    setPutAwayGrId(gr.id);
    setPutAwayItemIdx(at);
    setPutAwayQty(item ? Math.max(0, item.quantity - (done[item.productId] ?? 0)) : 0);
    setPutAwayBinId('');
  };
  const putAwayItem = putAwayGr ? (putAwayGr.items ?? [])[putAwayItemIdx] : undefined;
  const putAwayDone = putAwayGr ? putAwayDoneOf(putAwayGr) : {};
  const putAwayRemainingForItem = putAwayItem ? Math.max(0, putAwayItem.quantity - (putAwayDone[putAwayItem.productId] ?? 0)) : 0;
  const receivableBins = ((putAwayBins as unknown as { data?: Array<{ id: string; code: string; name?: string; isActive?: boolean; isReceivable?: boolean; capacity?: number; currentOccupancy?: number }> } | undefined)?.data ?? (Array.isArray(putAwayBins) ? (putAwayBins as unknown as Array<{ id: string; code: string; name?: string; isActive?: boolean; isReceivable?: boolean; capacity?: number; currentOccupancy?: number }>) : []))
    .filter((b) => b.isActive !== false && b.isReceivable !== false);
  const suggestedBin = receivableBins.find((b) => (b.capacity == null ? true : (b.currentOccupancy ?? 0) < b.capacity)) ?? receivableBins[0];
  const selectedBin = receivableBins.find((b) => b.id === putAwayBinId) ?? (putAwayBinId ? undefined : suggestedBin);
  const handleConfirmPutAway = async () => {
    if (!putAwayGr || !putAwayItem || !selectedBin) return;
    const qty = Math.min(putAwayQty, putAwayRemainingForItem);
    if (!(qty > 0)) {
      toast({ type: 'error', title: 'خطأ', description: 'أدخل كمية موجبة.' });
      return;
    }
    try {
      const done = await putawayMutation.mutateAsync({ grId: putAwayGr.id, productId: putAwayItem.productId, binId: selectedBin.id, quantity: qty });
      toast({ type: 'success', title: 'تم التخزين', description: `تم تخزين ${qty} من ${putAwayItem.productName} في ${selectedBin.code}.` });
      const nextIdx = (putAwayGr.items ?? []).findIndex((it, i) => i > putAwayItemIdx && ((done[it.productId] ?? 0) < it.quantity));
      if (nextIdx >= 0) {
        const next = (putAwayGr.items ?? [])[nextIdx]!;
        setPutAwayItemIdx(nextIdx);
        setPutAwayQty(Math.max(0, next.quantity - (done[next.productId] ?? 0)));
        setPutAwayBinId('');
      } else {
        setPutAwayGrId(null);
      }
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التخزين.' }) });
    }
  };
  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    // A doc-id term additionally isolates via the deepLinkedGR merge above.
    // Independent from ?purchaseOrderId= (form preselect) — both may coexist.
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

  const handleCreate = async (data: GoodsReceiptFormData) => {
    if (!user) return;
    try {
      const gr = await createMutation.mutateAsync({
        data: {
          purchaseOrderId: data.purchaseOrderId,
          warehouseId: data.warehouseId,
          costCenterId: data.costCenterId || undefined,
          receivedBy: user.id,
          // Traceability (G01/G02): the form carries expiryDate as a
          // YYYY-MM-DD string; the service persists a Date (StockLot type).
          // Empty optionals are omitted (Firestore rejects undefined).
          items: data.items.map((it) => {
            const { lotNumber, serialNumber, expiryDate, ...rest } = it;
            return {
              ...rest,
              // `unitPrice` is optional in the FORM type so a fresh receipt line
              // can stay blank instead of being seeded 0 — see PurchaseOrdersPage
              // for the full rationale. `goodsReceiptFormSchema` refines every
              // line back to a finite number before this runs, so `?? 0` is a TYPE
              // NARROWING ONLY; `ProcurementService.validateProcurementLines`
              // refuses an absent price at the service boundary.
              unitPrice: it.unitPrice ?? 0,
              ...(lotNumber?.trim() ? { lotNumber: lotNumber.trim() } : {}),
              ...(serialNumber?.trim() ? { serialNumber: serialNumber.trim() } : {}),
              ...(expiryDate?.trim() ? { expiryDate: new Date(expiryDate.trim()) } : {}),
            };
          }),
          notes: data.notes,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setFormOpen(false);
      toast({ type: 'success', title: 'تم إنشاء الاستلام', description: `تم إنشاء الاستلام ${gr.grNumber}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الاستلام.' }) });
    }
  };

  const handlePost = async () => {
    if (!user || !postId) return;
    const grNumber = tableRows.find((g) => g.id === postId)?.grNumber ?? postId;
    try {
      await postMutation.mutateAsync({ id: postId, userId: user.id, userEmail: user.email });
      setPostId(null);
    } catch (e) {
      // Surface rejections (e.g. the open-NCR guard) as a toast — otherwise
      // the dialog just sits open with zero user-visible signal.
      toast({ type: 'error', title: 'خطأ', description: `فشل ترحيل الاستلام ${grNumber}: ${toUserMessage(e, { fallback: 'فشل ترحيل الاستلام.' })}` });
    }
  };

  // A blocked gate (no open fiscal period, auto-post off, an unset/deleted
  // default account) makes the confirm button permanently disabled. Opening a
  // dialog whose only way forward is a greyed-out button reads as a broken
  // screen, so the row action states the reason up front instead of opening it.
  const openPost = (grId: string) => {
    if (postGate.blocked) {
      toast({
        type: 'error',
        title: 'تعذر ترحيل الاستلام',
        description: postGate.issues.map((i) => i.message).join(' '),
      });
      return;
    }
    setPostId(grId);
  };

  const handleCancel = async () => {
    if (!user || !cancelId) return;
    const grNumber = tableRows.find((g) => g.id === cancelId)?.grNumber ?? cancelId;
    try {
      await cancelMutation.mutateAsync({ id: cancelId, userId: user.id, userEmail: user.email });
      setCancelId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: `فشل إلغاء الاستلام ${grNumber}: ${toUserMessage(e, { fallback: 'فشل إلغاء الاستلام.' })}` });
    }
  };

  const isMutationLoading = createMutation.isPending || postMutation.isPending || cancelMutation.isPending;

  const openReturn = (gr: GoodsReceipt) => {
    setReturnTarget(gr);
    const q: Record<string, number> = {};
    for (const it of gr.items ?? []) q[it.productId] = 0;
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
  };

  const handleCreateReturn = async () => {
    if (!returnTarget) return;
    const items = (returnTarget.items ?? [])
      .map((it) => ({ ...it, quantity: returnQuantities[it.productId] ?? 0, totalPrice: (returnQuantities[it.productId] ?? 0) * it.unitPrice }))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'حدد كمية موجبة للإرجاع.' });
      return;
    }
    if (!returnReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإرجاع مطلوب.' });
      return;
    }
    try {
      const ret = await createReturnMutation.mutateAsync({
        purchaseOrderId: returnTarget.purchaseOrderId,
        goodsReceiptId: returnTarget.id,
        warehouseId: returnTarget.warehouseId,
        items,
        reason: returnReason.trim(),
        ncrId: returnNcrId || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      try {
        await postReturnMutation.mutateAsync(ret.id);
        toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تم عكس المخزون والقيد، وتسجيل التصرف على الـ NCR المرتبط إن وجد.' });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ في الترحيل', description: toUserMessage(e, { fallback: 'فشل ترحيل الإرجاع.' }) });
      }
      setReturnTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الإرجاع.' }) });
    }
  };

  // Secondary columns carry `meta.className = 'hidden md:table-cell'` /
  // `'hidden lg:table-cell'`. `DataTable` applies that class to BOTH the `th`
  // and the `td`, so the column disappears entirely below the breakpoint
  // instead of being squeezed. The identity column (رقم الاستلام), the status
  // and the actions column always stay — a row that cannot be identified or
  // acted on is useless at any width. Audit E2/E12.
  const SECONDARY = 'hidden md:table-cell' as const;
  const SECONDARY_LG = 'hidden lg:table-cell' as const;

  const columns = [
    columnHelper.accessor('grNumber', { header: 'رقم الاستلام', enableSorting: true }),
    columnHelper.accessor('purchaseOrderId', {
      header: 'رقم أمر الشراء',
      meta: { className: SECONDARY },
      cell: (info) => {
        const id = info.getValue();
        const poNum = poNumberMap.get(id);
        // PurchaseOrdersPage has no deep-link/search param (no useSearchParams),
        // so link to the list and show PO number + supplier context inline.
        if (poNum) {
          return (
            <div className="text-xs">
              <Link to="/procurement/purchase-orders" className="text-primary hover:underline">{poNum}</Link>
              <div className="truncate text-muted-foreground" title={supplierNameFor(id)}>{supplierNameFor(id)}</div>
            </div>
          );
        }
        return <MissingPoLabel id={id} />;
      },
    }),
    columnHelper.display({
      id: 'supplier',
      header: 'المورد',
      meta: { className: SECONDARY },
      cell: (info) => <span className="text-xs">{supplierNameFor(info.row.original.purchaseOrderId)}</span>,
    }),
    columnHelper.display({
      id: 'items',
      header: 'الأصناف',
      meta: { className: 'max-w-[220px]' },
      cell: (info) => {
        const s = itemsSummary(info.row.original);
        if (s.shown.length === 0) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          // Bounded: at most MAX_ITEM_LINES lines + the overflow marker + the
          // total, and `max-w-[220px]` + per-line `truncate`/`title` so one long
          // product name can no longer set the width of the whole table
          // (audit E7/E10). The full list is in the details drawer.
          <div className="text-xs">
            {s.shown.map((it, i) => <GrItemLine key={`${it.productId}-${i}`} it={it} />)}
            {s.extra > 0 && <div className="text-muted-foreground">+{s.extra} أخرى</div>}
            <div className="text-muted-foreground">
              الإجمالي: <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{s.total}</bdi>
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'putaway',
      header: 'التخزين',
      meta: { className: SECONDARY },
      cell: (info) => {
        const gr = info.row.original;
        if (gr.status !== 'posted') return <span className="text-xs text-muted-foreground">—</span>;
        const total = (gr.items ?? []).reduce((x, it) => x + (it.quantity ?? 0), 0);
        const doneByProduct = putAwayDoneOf(gr);
        const done = (gr.items ?? []).reduce((x, it) => x + Math.min(doneByProduct[it.productId] ?? 0, it.quantity ?? 0), 0);
        return (
          <span className="text-xs whitespace-nowrap">
            مخزّن <bdi dir="ltr" className="tabular-nums">{done}</bdi> من <bdi dir="ltr" className="tabular-nums">{total}</bdi>
          </span>
        );
      },
    }),
    columnHelper.accessor('warehouseId', {
      header: 'المستودع',
      meta: { className: SECONDARY },
      cell: (info) => <span className="text-xs">{whMap2[info.getValue()] ?? '—'}</span>,
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      meta: { className: SECONDARY_LG },
      cell: (info) => (
        <span className="whitespace-nowrap tabular-nums">{arDate(info.getValue(), '')}</span>
      ),
    }),
    columnHelper.display({
      id: 'ncr',
      header: 'NCR',
      cell: (info) => <GrNcrBadge grId={info.row.original.id} onOpen={setNcrDrawerGrId} />,
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        // Up to SEVEN inline text actions (عرض / مستند / ترحيل / إلغاء / إرجاع /
        // Put Away / عرض تأثير المخزون) ≈ 330px of non-negotiable width in one
        // non-wrapping `flex gap-2` cell. That single cell was WIDER than a 320px
        // viewport, so it forced the whole 10-column table ~350px wider and
        // pushed every data column out of view. Collapsed into the shared
        // `ActionsMenu` (portal-based, viewport-clamped) — the same treatment
        // `StockTransfersPage` and `PurchaseOrdersPage` already use. Every
        // action and every permission guard is preserved verbatim. Audit B26.
        const items: Array<{
          label: string;
          onClick: () => void;
          variant?: 'default' | 'destructive';
          disabled?: boolean;
          disabledReason?: string;
        }> = [
          { label: 'عرض', onClick: () => setDetailsId(row.id) },
          { label: 'مستند', onClick: () => setPrintDoc({ kind: 'goods-receipt', gr: row, poNumber: poNumberMap.get(row.purchaseOrderId) }) },
        ];
        if (row.status === 'draft' && canWrite) {
          items.push({
            label: 'ترحيل',
            onClick: () => openPost(row.id),
            // Same "never a dead button" contract as the old inline button: the
            // reason is stated on the trigger itself — here whether the reason is
            // the posting GATE (business configuration) or the account LACKING the
            // accounting permission.
            disabled: !canPost || postGate.blocked,
            disabledReason: !canPost
              ? postNotice
              : postGate.blocked
                ? postGate.issues.map((i) => i.message).join(' ')
                : undefined,
          });
          items.push({ label: 'إلغاء', onClick: () => setCancelId(row.id), variant: 'destructive' });
        }
        if (row.status === 'posted' && canWrite) {
          items.push({
            label: 'إرجاع',
            onClick: () => openReturn(row),
            // An NCR-linked return additionally needs quality:write, which the
            // return dialog exposes as an optional field, so the action states the
            // accounting requirement and the dialog enforces the NCR one.
            disabled: !canPostReturn,
            disabledReason: canPostReturn ? undefined : returnNotice,
          });
        }
        if (row.status === 'posted' && canInventory && putAwayRemaining(row) > 0) {
          items.push({ label: 'التخزين', onClick: () => openPutAway(row) });
        }
        if (row.status === 'posted') {
          // Was a `<Link>`; `ActionsMenu` renders menu items as buttons, so the
          // same destination is reached through the router instead. The
          // navigation itself is unchanged.
          items.push({
            label: 'عرض تأثير المخزون',
            onClick: () => navigate(`/inventory/movements?referenceId=${encodeURIComponent(row.id)}`),
          });
        }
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

  const detailsSupplierId = detailsData ? poSupplierMap.get(detailsData.purchaseOrderId) : undefined;
  const detailsFields = detailsData ? [
    { label: 'رقم الاستلام', value: detailsData.grNumber },
    { label: 'رقم أمر الشراء', value: poNumberMap.get(detailsData.purchaseOrderId) ?? '—' },
    { label: 'المورد', value: (detailsSupplierId && supplierMap.get(detailsSupplierId)) || '—' },
    { label: 'المستودع', value: whMap2[detailsData.warehouseId] ?? '—' },
    { label: 'الحالة', value: <StatusBadge status={detailsData.status} /> },
    { label: 'تم الاستلام بواسطة', value: userMap.get(detailsData.receivedBy) ?? '—' },
    { label: 'تاريخ الاستلام', value: arDate(detailsData.createdAt) },
    { label: 'مركز التكلفة', value: (detailsData.costCenterId && costCenterMap.get(detailsData.costCenterId)) || '—' },
    { label: 'تقارير عدم المطابقة المفتوحة', value: `${detailsNcrs?.length ?? 0}` },
    {
      label: 'الفواتير المرتبطة',
      value: grInvoicesLoading ? '…' : (() => {
        const linked = summarizeGrInvoices(grInvoices);
        if (linked.length === 0) return '—';
        return (
          <div className="space-y-1">
            {linked.map((inv) => (
              // `flex-wrap` + `min-w-0`/`truncate` on the link (audit E7/C13): the
              // invoice number is a Latin token and the balance a pair of figures,
              // so a long number used to set the width of the whole row and push
              // the balance + status badge past the drawer edge. The full text
              // stays in the link's `title`, and each figure is isolated.
              <div key={inv.id} className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  to="/accounting/supplier-invoices"
                  className="min-w-0 max-w-[180px] truncate text-primary hover:underline"
                  title={`${inv.invoiceNumber} · الإجمالي ${inv.total} · متبقي ${inv.balance}`}
                >
                  {inv.invoiceNumber}
                </Link>
                <span className="whitespace-nowrap text-muted-foreground">
                  متبقي <bdi dir="ltr" className="tabular-nums">{inv.balance}</bdi> / <bdi dir="ltr" className="tabular-nums">{inv.total}</bdi>
                </span>
                <StatusBadge status={inv.status} />
              </div>
            ))}
          </div>
        );
      })(),
    },
    {
      label: 'العناصر',
      value: (detailsData.items ?? []).length === 0 ? '—' : (
        <div className="space-y-1">
          {(detailsData.items ?? []).map((it, idx) => (
            <div key={`${it.productId}-${idx}`}>
              <div>{it.productName} — {it.quantity} {it.unit}</div>
              {(it.lotNumber || it.serialNumber || it.expiryDate) && (
                <div className="text-xs text-muted-foreground">
                  {[it.lotNumber ? `تشغيلة: ${it.lotNumber}` : '',
                    it.serialNumber ? `تسلسلي: ${it.serialNumber}` : '',
                    it.expiryDate ? `انتهاء: ${formatGrExpiry(it.expiryDate)}` : '']
                    .filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          ))}
        </div>
      ),
    },
     { label: 'ملاحظات', value: detailsData.notes || '—' },
     { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsData.id} documentType="goods_receipt" /> },
   ] : [];

  const postGr = postId ? tableRows.find((g) => g.id === postId) ?? null : null;
  const cancelGr = cancelId ? tableRows.find((g) => g.id === cancelId) ?? null : null;
  const postSummary = grSummaryProps(postGr);
  const cancelSummary = grSummaryProps(cancelGr);

  return (
    <PageTemplate<GoodsReceipt>
      title="استلام البضائع"
      description="تسجيل استلام البضائع مقابل أوامر الشراء"
      createLabel="استلام جديد"
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      createLoading={isMutationLoading}
      createChildren={
        <GoodsReceiptForm
          // NOTE: no key={preselectedPOId} here on purpose. Keying by the
          // async-validated PO id remounts the form when option queries
          // resolve, wiping in-progress user input (and automation fills).
          // PO eligibility is enforced by createGoodsReceipt server-side.
          onSave={handleCreate}
          isLoading={isMutationLoading}
          purchaseOrderOptions={purchaseOrderOptions}
          warehouseOptions={warehouseOptions}
          productOptions={productOptions}
          products={productsData?.data ?? []}
          poHints={poHints}
          defaultValues={validPreselectedPOId ? { purchaseOrderId: validPreselectedPOId, costCenterId: preselectedPOCostCenterId || undefined } : undefined}
          inheritedCostCenterFrom={preselectedPOCostCenterId ? 'PO' : undefined}
        />
      }
      confirmations={[
        {
          open: !!postId,
          title: 'ترحيل استلام البضائع',
          description: 'سيقوم الترحيل بتحديث مستويات المخزون وتحديد البضائع كمستلمة. هل تريد المتابعة؟',
          onConfirm: handlePost,
          onClose: () => setPostId(null),
          isLoading: postMutation.isPending,
          confirmDisabled: !canPost || postGate.loading || postGate.blocked,
          children: (
            <div className="space-y-2">
              {postSummary && <GrConfirmSummary {...postSummary} />}
              {postId && <PostNcrLine grId={postId} />}
              <PostingGateAlert issues={postGate.issues} loading={postGate.loading} onRetry={postGate.retryPeriodCheck} />
            </div>
          ),
        },
        {
          open: !!cancelId,
          title: 'إلغاء استلام البضائع',
          description: 'هل أنت متأكد من إلغاء استلام البضائع هذا؟',
          variant: 'destructive',
          onConfirm: handleCancel,
          onClose: () => setCancelId(null),
          isLoading: cancelMutation.isPending,
          children: (
            <div className="space-y-2">
              {cancelSummary && <GrConfirmSummary {...cancelSummary} />}
              <p className="text-sm text-muted-foreground">سيبقى أمر الشراء مفتوحاً للكمية المتبقية لاستلامها لاحقاً.</p>
            </div>
          ),
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      statusFilter={statusFilter}
      onStatusChange={(value) => { setStatusFilter(value); setPage(0); }}
      statusOptions={[
        { value: 'draft', label: 'مسودة' },
        { value: 'posted', label: 'تم الترحيل' },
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
      extra={
        <>
          {/* Stakeholder-facing verification document for the selected receipt. */}
          <OperationDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />
          <DetailsDrawer
            open={!!detailsId}
            onOpenChange={() => setDetailsId(null)}
            title="تفاصيل استلام البضائع"
            fields={detailsFields}
          />
          <DetailsDrawer
            open={!!ncrDrawerGrId}
            onOpenChange={() => setNcrDrawerGrId(null)}
            title="تقارير عدم المطابقة المرتبطة بالاستلام"
            fields={[
              ...((drawerNcrs ?? []).map((n) => ({
                label: `NCR ${n.ncrNumber}`,
                value: (
                  <div className="space-y-1 text-sm">
                    <div><span className="text-muted-foreground">السبب: </span>{n.title}</div>
                    {/* `status` / `disposition` are stored as raw Latin enum tokens
                        (audit C13). They are rendered through `NCR_STATUS_AR` /
                        `NCR_DISPOSITION_AR` so an Arabic-speaking clerk reads them,
                        and any token the maps do not know falls back to the raw
                        value inside a `bdi` isolate — an unknown status must stay
                        visible rather than silently render as "—". The `bdi`
                        isolation is retained because the fallback path is still
                        Latin, and without an isolate it is re-ordered against the
                        neighbouring Arabic label. */}
                    <div><span className="text-muted-foreground">الحالة: </span><bdi dir="ltr">{NCR_STATUS_AR[n.status] ?? n.status}</bdi></div>
                    <div><span className="text-muted-foreground">التصرف: </span><bdi dir="ltr">{n.disposition ? (NCR_DISPOSITION_AR[n.disposition] ?? n.disposition) : '—'}</bdi></div>
                    <div className="min-w-0">
                      <span className="text-muted-foreground">التشغيلة/الصنف: </span>
                      <span className="inline-block max-w-[16rem] truncate align-bottom" title={n.lotNumber ?? n.productName ?? undefined}>
                        {n.lotNumber ?? n.productName ?? '—'}
                      </span>
                    </div>
                  </div>
                ),
              }))),
              ...(((drawerNcrs ?? []).length === 0) ? [{ label: 'NCR', value: '—' }] : []),
              ...(canQuality ? [{
                label: 'فتح تقرير عدم المطابقة',
                value: (
                  <button
                    onClick={() => { setNcrDrawerGrId(null); navigate('/quality/ncrs'); }}
                    className="text-xs text-primary hover:underline"
                  >
                    فتح تقرير عدم المطابقة
                  </button>
                ),
              }] : []),
            ]}
          />
          {putAwayGr && putAwayItem && (
            // Backdrop + panel split: the container is no longer the dim
            // background, so it can be a plain flex wrapper and the dimming
            // layer becomes its own click-to-dismiss sibling — this overlay
            // previously had no backdrop click, no Escape and no X, leaving the
            // small footer button as the only exit.
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div
                className="fixed inset-0 bg-black/50"
                aria-hidden="true"
                onClick={closePutAway}
              />
              <div role="dialog" aria-modal="true" className="relative z-50 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-background p-4 sm:p-6">
                {/* The bare `→` (U+2192) is a NEUTRAL character: inside this RTL
                    document it is re-ordered and the heading read backwards. It is
                    replaced by an SVG chevron inside an `inline-flex` row, with
                    `rtl:scale-x-[-1]` so the arrow always points the way the
                    process actually moves. The chevrons also now carry the only
                    Latin left in the heading (`aria-hidden`, so untranslated to
                    the screen reader); the visible COPY is Arabic. Audit C12. */}
                <h3 className="mb-1 flex flex-wrap items-center gap-1.5 text-lg font-semibold">
                  <span>التخزين</span>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="shrink-0 rtl:scale-x-[-1]"
                  >
                    <polyline points="5 12 12 19 19 12" />
                    <polyline points="12 5 12 19" />
                  </svg>
                  <span>الاستلام</span>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                    className="shrink-0 rtl:scale-x-[-1]"
                  >
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                  <span>التخزين</span>
                </h3>
                <p className="mb-4 text-sm text-muted-foreground">استلام {putAwayGr.grNumber}</p>
                <div className="space-y-2 rounded border p-3 text-sm">
                  <div className="min-w-0">
                    <span className="text-muted-foreground">المنتج: </span>
                    <span className="inline-block max-w-[16rem] truncate align-bottom" title={`${putAwayItem.productName ?? ''} (${putAwayItem.productCode ?? ''})`}>
                      {putAwayItem.productName} (<bdi dir="ltr">{putAwayItem.productCode}</bdi>)
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">الكمية المستلمة: </span>
                    <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{putAwayItem.quantity} {putAwayItem.unit}</bdi>
                  </div>
                  <div>
                    <span className="text-muted-foreground">المتبقي: </span>
                    <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{putAwayRemainingForItem} {putAwayItem.unit}</bdi>
                  </div>
                </div>
                <div className="mt-3 rounded border bg-muted/30 p-3 text-sm">
                  <div className="text-xs text-muted-foreground">حاوية الوجهة المقترحة من النظام</div>
                  <div className="font-medium">{suggestedBin ? `${suggestedBin.code}${suggestedBin.name ? ` — ${suggestedBin.name}` : ''}` : '—'}</div>
                  {suggestedBin && (
                    <div className="text-xs text-muted-foreground">
                      <span>المتاح: </span><bdi dir="ltr" className="tabular-nums whitespace-nowrap">{suggestedBin.capacity != null ? Math.max(0, suggestedBin.capacity - (suggestedBin.currentOccupancy ?? 0)) : '—'}</bdi>
                      <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{suggestedBin.capacity != null ? ` / ${suggestedBin.capacity}` : ' (السعة غير محددة)'}</bdi>
                    </div>
                  )}
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">الكمية</label>
                    <input
                      type="number"
                      min={0}
                      max={putAwayRemainingForItem}
                      value={putAwayQty}
                      onChange={(e) => setPutAwayQty(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded border bg-background px-2 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">حاوية الوجهة</label>
                    {/* `min-w-0` on the select and `shrink-0` on the scan button:
                        without them the select (whose longest option is
                        "CODE — متاح: N") took its full intrinsic width, squeezed
                        the ScanButton out of the row and clipped the
                        `اختر البن...` placeholder to a couple of characters inside
                        a 240px dialog body. */}
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <select
                        value={selectedBin?.id ?? ''}
                        onChange={(e) => setPutAwayBinId(e.target.value)}
                        className="min-w-0 flex-1 rounded-md border bg-background px-3 py-1.5 text-sm"
                      >
                        <option value="">اختر البن...</option>
                        {receivableBins.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.code}{b.capacity != null ? ` — متاح: ${Math.max(0, b.capacity - (b.currentOccupancy ?? 0))}` : ''}
                          </option>
                        ))}
                      </select>
                      <ScanButton onScan={(v) => {
                        const found = receivableBins.find((b) => b.code === v || b.id === v);
                        if (found) setPutAwayBinId(found.id);
                        else toast({ type: 'error', title: 'خطأ', description: 'لم يتم العثور على البن.' });
                      }} />
                    </div>
                    {selectedBin && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        <span>السعة/الرصيد المتاح: </span><bdi dir="ltr" className="tabular-nums whitespace-nowrap">{selectedBin.capacity != null ? Math.max(0, selectedBin.capacity - (selectedBin.currentOccupancy ?? 0)) : '—'}</bdi>
                      </p>
                    )}
                  </div>
                </div>
                {/* `flex-wrap` on the row AND on the inner button group (audit B37):
                    "تغيير الحاوية" + "إلغاء" + "تأكيد التخزين" is ≈286px of
                    non-wrapping controls inside a 240px body at a 320px viewport,
                    so the primary confirm button was pushed outside the panel with
                    no scrollbar and no way to reach it. Wrapping lets the pair
                    stack; nothing about the actions changes. */}
                <div className="mt-4 flex flex-wrap justify-between gap-2">
                  <button onClick={() => setPutAwayBinId('')} className="rounded-md border px-4 py-2 text-sm">تغيير الحاوية</button>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button onClick={() => setPutAwayGrId(null)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
                    <button onClick={handleConfirmPutAway} disabled={putawayMutation.isPending || !(putAwayQty > 0) || !selectedBin} className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50">تأكيد التخزين</button>
                  </div>
                </div>
              </div>
            </div>
          )}
          {returnTarget && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div
                className="fixed inset-0 bg-black/50"
                aria-hidden="true"
                onClick={closeReturn}
              />
              <div role="dialog" aria-modal="true" className="relative z-50 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-background p-6">
                <h3 className="mb-1 text-lg font-semibold">إرجاع مشتريات</h3>
                <p className="mb-4 text-sm text-muted-foreground">إرجاع من الاستلام {returnTarget.grNumber} — حدد الكميات والسبب، واربط تقرير عدم مطابقة مفتوحاً عند الحاجة (الترحيل يسجل تصرف الإرجاع للمورد تلقائياً).</p>
                <div className="space-y-2 rounded border p-2">
                  {(returnTarget.items ?? []).map((it) => (
                    // `flex-wrap` + `min-w-0` on the name and `shrink-0` +
                    // `whitespace-nowrap` on the received-quantity figure (audit
                    // B37): the name is the only elastic element, so the figure and
                    // the number input keep their size and the product name absorbs
                    // the shrink instead of the controls overflowing the panel.
                    <div key={it.productId} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="min-w-0 flex-1 truncate" title={`${it.productName ?? ''} (${it.productCode ?? ''})`}>
                        {it.productName} (<bdi dir="ltr">{it.productCode}</bdi>)
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-muted-foreground">
                        تم استلام <bdi dir="ltr" className="tabular-nums">{it.quantity} {it.unit}</bdi>
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={it.quantity}
                        value={returnQuantities[it.productId] ?? 0}
                        onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                        className="w-20 shrink-0 rounded border bg-background px-2 py-1 text-sm"
                      />
                    </div>
                  ))}
                </div>
                <div className="mt-3 space-y-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">تقرير عدم مطابقة مرتبط (اختياري)</label>
                    <select
                      value={returnNcrId}
                      onChange={(e) => setReturnNcrId(e.target.value)}
                      className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
                    >
                      <option value="">بدون ربط</option>
                      {(openNcrs ?? []).map((n) => (
                        <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">سبب الإرجاع *</label>
                    <textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="سبب الإرجاع..." rows={2} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
                  </div>
                  <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} onRetry={returnGate.retryPeriodCheck} />
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  <button onClick={() => setReturnTarget(null)} className="rounded-md border px-4 py-2 text-sm">إلغاء</button>
                  <button
                  onClick={handleCreateReturn}
                  disabled={createReturnMutation.isPending || postReturnMutation.isPending || !canPostReturn || returnGate.loading || returnGate.blocked}
                  title={canPostReturn ? returnGate.issues[0]?.message : returnNotice}
                  className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
                >
                  إنشاء وترحيل الإرجاع
                </button>
                </div>
              </div>
            </div>
          )}
        </>
      }
    />
  );
}
