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
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { GoodsReceiptForm, type PoDisplayHint } from '../components/GoodsReceiptForm';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useQuery } from '@tanstack/react-query';
import { invoiceService } from '../../../services/InvoiceService';
import type { SupplierInvoice } from '../../../types/firebase/supplier_invoices';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import { filterProductsForUse } from '../../../types/firebase/products';
import type { LineItem } from '../../../types/firebase/common';
import type { GoodsReceiptFormData } from '../../../schemas/goodsReceiptSchema';
import { purchaseOrderOption, warehouseOption, productOption, supplierOption } from '../../../lib/selectLabels';
import { arDate } from '../../../lib/arLocale';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

const columnHelper = createColumnHelper<GoodsReceipt>();

/** How many receipt lines a table cell spells out before collapsing to "+N". */
const MAX_ITEM_LINES = 2;

/**
 * How long a pending list read may keep the skeleton up before it is treated as
 * a failure. Same contract (and value) as the shared `DataTable`: an
 * offline-with-empty-cache read must not spin forever with no way to retry.
 */
const LOADING_TIMEOUT_MS = 15_000;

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

/** Arabic labels for the receipt statuses (same copy the filter chips use). */
const GR_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  posted: 'تم الترحيل',
  cancelled: 'ملغي',
};

function grStatusLabel(status: string): string {
  return GR_STATUS_LABELS[status] ?? status;
}

/** Statuses offered by the filter chip row (same values as the old select). */
const GR_STATUS_FILTERS = ['draft', 'posted', 'cancelled'] as const;

type PillTone = 'neutral' | 'success' | 'error';

const PILL_TONES: Record<PillTone, string> = {
  neutral: 'bg-light-surface-container-high text-light-on-surface dark:bg-dark-surface-container-high dark:text-dark-on-surface',
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

function grStatusTone(status: string): PillTone {
  if (status === 'posted') return 'success';
  if (status === 'cancelled') return 'error';
  return 'neutral';
}

/** Status glyph so the state is never conveyed by colour alone. */
function GrStatusGlyph({ status }: { status: string }) {
  const common = {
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
  if (status === 'posted') {
    return (
      <svg {...common}>
        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
        <polyline points="22 4 12 14.01 9 11.01" />
      </svg>
    );
  }
  if (status === 'cancelled') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="10" />
        <line x1="15" y1="9" x2="9" y2="15" />
        <line x1="9" y1="9" x2="15" y2="15" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function GrStatusPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm',
        PILL_TONES[grStatusTone(status)],
      )}
    >
      <GrStatusGlyph status={status} />
      <span>{grStatusLabel(status)}</span>
    </span>
  );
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

function GrNcrBadge({ grId, onOpen }: { grId: string; onOpen: (id: string) => void }) {
  const { data, isLoading } = useOpenNcrsForGr(grId);
  if (isLoading) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">…</span>;
  const count = data?.length ?? 0;
  if (count === 0) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا يوجد</span>;
  const hasCritical = (data ?? []).some((n) => n.severity === 'critical');
  return (
    <button
      onClick={() => onOpen(grId)}
      // This tooltip was `${count} NCR(s) open` — the only fully-English string
      // left in the UI. The badge itself stays short (`N عدم مطابقة`) so it
      // does not blow out the table row; the tooltip carries the full phrase.
      title={`${count} تقرير عدم مطابقة مفتوح`}
      className={cn(
        'inline-flex items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
        hasCritical
          ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
          : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
      )}
    >
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
        {hasCritical ? (
          <>
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </>
        ) : (
          <>
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </>
        )}
      </svg>
      <span>{count} عدم مطابقة</span>
    </button>
  );
}

type GrItem = LineItem;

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
    <span className="block truncate font-warm-body text-warm-body-sm" title={full}>
      {it.productName}{' '}
      <bdi dir="ltr" className="whitespace-nowrap tabular-nums">× {it.quantity}</bdi>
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
  if (isLoading) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">…</span>;
  if (!data) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
  return <Link to="/procurement/purchase-orders" className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary">{data.poNumber}</Link>;
}

function GrConfirmSummary({ gr, poNumber, supplierName, warehouseName }: { gr: GoodsReceipt; poNumber: string; supplierName: string; warehouseName: string }) {
  const s = itemsSummary(gr);
  return (
    <div className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
      <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الاستلام: </span><span className="font-warm-mono text-warm-mono-sm font-semibold" dir="ltr">{gr.grNumber}</span></div>
      <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">أمر الشراء: </span><bdi dir="ltr">{poNumber}</bdi><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · المورد: </span>{supplierName}</div>
      <div className="flex flex-wrap items-baseline gap-x-1">
        <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الأصناف:</span>
        {s.shown.length > 0 ? s.shown.map((it, i) => <GrItemLine key={`${it.productId}-${i}`} it={it} />) : <span>—</span>}
        {s.extra > 0 && <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">(+{s.extra})</span>}
        <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · الإجمالي: </span>
        <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{s.total}</bdi>
      </div>
      <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المستودع: </span>{warehouseName}</div>
    </div>
  );
}

// Read-only open-NCR count line for the post dialog (same hook as the table badge).
function PostNcrLine({ grId }: { grId: string }) {
  const { data, isLoading } = useOpenNcrsForGr(grId);
  if (isLoading) return null;
  return <div className="font-warm-body text-warm-body-sm"><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">تقارير عدم المطابقة المفتوحة على هذا الاستلام: </span>{data?.length ?? 0}</div>;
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
  const [searchParams, setSearchParams] = useSearchParams();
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
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({});
  // A return that was CREATED but failed to POST. Kept so the retry posts the
  // same document instead of creating a second draft return.
  const [pendingReturn, setPendingReturn] = useState<{ id: string; returnNumber: string } | null>(null);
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
  // Lifts the skeleton to the error state once the load has clearly stalled, so
  // an offline-with-empty-cache read cannot spin indefinitely (same 15s
  // contract as the shared `DataTable`).
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isLoading) {
      setStalled(false);
      return;
    }
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (isLoading && stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);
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
  // The deep-linked PO may be outside the 200-row list page: resolve it by id so
  // ?purchaseOrderId= prefill works for EVERY purchase order, not just the
  // first 200. Null id keeps the query disabled (no extra read otherwise).
  const { data: deepLinkedPO } = usePurchaseOrderById(preselectedPOId || null);
  const poRows = useMemo(() => {
    const rows = poData?.data ?? [];
    if (deepLinkedPO && !rows.some((po) => po.id === deepLinkedPO.id)) {
      return [deepLinkedPO, ...rows];
    }
    return rows;
  }, [poData, deepLinkedPO]);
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
  const preselectedPO = poRows.find((po) => po.id === preselectedPOId && canCreateAgainst(po.status));
  const validPreselectedPOId = preselectedPO?.id ?? '';
  const preselectedPOCostCenterId = (preselectedPO as unknown as { costCenterId?: string } | undefined)?.costCenterId ?? '';

  useEffect(() => {
    if (preselectedPOId && poRows.length > 0 && preselectedPO && !formOpen) {
      setFormOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poRows, preselectedPOId]);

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

  const warehouseOptions = (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city }));

  // Goods receipts receive MATERIALS against a purchase order.
  const productOptions = filterProductsForUse(productsData?.data ?? [], 'purchasable').map((p) => productOption(p));

  const poNumberMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poRows) m.set(po.id, po.poNumber);
    return m;
  }, [poRows]);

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
  const purchaseOrderOptions = poRows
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
    for (const po of poRows) {
      m[po.id] = {
        supplierName: supplierMap.get(po.supplierId) ?? '—',
        expectedDelivery: po.expectedDelivery ? arDate(po.expectedDelivery) : '—',
        itemsCount: po.items?.length ?? 0,
        total: po.total,
        lines: (po.items ?? []).map((it) => ({ productId: it.productId, quantity: it.quantity, unit: it.unit, unitPrice: it.unitPrice })),
      };
    }
    return m;
  }, [poRows, supplierMap]);

  const poSupplierMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poRows) m.set(po.id, po.supplierId);
    return m;
  }, [poRows]);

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
    // Keyed by LINE INDEX, not productId: two receipt lines of the same
    // product would otherwise share one quantity and return double.
    const q: Record<number, number> = {};
    (gr.items ?? []).forEach((_, idx) => { q[idx] = 0; });
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
    setPendingReturn(null);
  };

  const handleCreateReturn = async () => {
    if (!returnTarget) return;
    // Retry path: the return already exists as a draft, only the posting failed.
    let created = pendingReturn;
    if (!created) {
      const items = (returnTarget.items ?? [])
        .map((it, idx) => ({ ...it, quantity: returnQuantities[idx] ?? 0, totalPrice: (returnQuantities[idx] ?? 0) * it.unitPrice }))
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
        created = { id: ret.id, returnNumber: ret.returnNumber };
        setPendingReturn(created);
        toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء الإرجاع.' }) });
        return;
      }
    }
    try {
      await postReturnMutation.mutateAsync(created.id);
      toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تم عكس المخزون والقيد، وتسجيل التصرف على الـ NCR المرتبط إن وجد.' });
      setPendingReturn(null);
      setReturnTarget(null);
    } catch (e) {
      // The draft return exists; the dialog stays open so the same document can
      // be re-posted. Closing it here (old behaviour) orphaned the draft with no
      // list to retry it from.
      toast({
        type: 'error',
        title: 'خطأ في الترحيل',
        description: `تم إنشاء الإرجاع ${created.returnNumber} لكن فشل ترحيله: ${toUserMessage(e, { fallback: 'فشل ترحيل الإرجاع.' })} أعد المحاولة بزر «إنشاء وترحيل الإرجاع».`,
      });
    }
  };

  // Secondary columns carry `meta.className = 'hidden md:table-cell'` /
  // `'hidden lg:table-cell'`. The table applies that class to BOTH the `th`
  // and the `td`, so the column disappears entirely below the breakpoint
  // instead of being squeezed. The identity column (رقم الاستلام), the status
  // and the actions column always stay — a row that cannot be identified or
  // acted on is useless at any width. Audit E2/E12.
  const SECONDARY = 'hidden md:table-cell' as const;
  const SECONDARY_LG = 'hidden lg:table-cell' as const;

  const columns = [
    columnHelper.accessor('grNumber', {
      header: 'رقم الاستلام',
      enableSorting: true,
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary" dir="ltr">
          {info.getValue()}
        </span>
      ),
    }),
    columnHelper.accessor('purchaseOrderId', {
      // Same information as the old separate "رقم أمر الشراء" + "المورد"
      // columns, presented as the mockup's single "أمر الشراء والمورد" cell.
      header: 'أمر الشراء والمورد',
      meta: { className: SECONDARY },
      cell: (info) => {
        const id = info.getValue();
        const poNum = poNumberMap.get(id);
        // The PO detail route (/procurement/purchase-orders/:id) exists, so
        // the number links straight to the document it names.
        return (
          <div className="min-w-0">
            {poNum
              ? <Link to={`/procurement/purchase-orders/${id}`} className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary" dir="ltr">{poNum}</Link>
              : <MissingPoLabel id={id} />}
            <div className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={supplierNameFor(id)}>
              {supplierNameFor(id)}
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'items',
      header: 'الأصناف',
      meta: { className: 'max-w-[220px]' },
      cell: (info) => {
        const s = itemsSummary(info.row.original);
        if (s.shown.length === 0) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        return (
          // Bounded: at most MAX_ITEM_LINES lines + the overflow marker + the
          // total, and `max-w-[220px]` + per-line `truncate`/`title` so one long
          // product name can no longer set the width of the whole table
          // (audit E7/E10). The full list is in the details drawer.
          <div className="min-w-0">
            {s.shown.map((it, i) => <GrItemLine key={`${it.productId}-${i}`} it={it} />)}
            {s.extra > 0 && <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">+{s.extra} أخرى</div>}
            <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
        if (gr.status !== 'posted') return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>;
        const total = (gr.items ?? []).reduce((x, it) => x + (it.quantity ?? 0), 0);
        const doneByProduct = putAwayDoneOf(gr);
        const done = (gr.items ?? []).reduce((x, it) => x + Math.min(doneByProduct[it.productId] ?? 0, it.quantity ?? 0), 0);
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
        return (
          <div className="min-w-[7rem] whitespace-nowrap">
            <div className="font-warm-body text-warm-body-sm">
              مخزّن <bdi dir="ltr" className="tabular-nums">{done}</bdi> من <bdi dir="ltr" className="tabular-nums">{total}</bdi>
            </div>
            <div
              className="mt-1 h-1.5 w-28 overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label={`تقدم التخزين ${pct}%`}
            >
              <div className="h-full bg-light-primary dark:bg-dark-primary" style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('warehouseId', {
      header: 'المستودع',
      meta: { className: SECONDARY },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm" dir="ltr">{whMap2[info.getValue()] ?? '—'}</span>
      ),
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <GrStatusPill status={info.getValue()} />,
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      meta: { className: SECONDARY_LG },
      cell: (info) => (
        <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums" dir="ltr">{arDate(info.getValue(), '')}</span>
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
                  className="min-w-0 max-w-[180px] truncate text-light-primary dark:text-dark-primary hover:underline"
                  title={`${inv.invoiceNumber} · الإجمالي ${inv.total} · متبقي ${inv.balance}`}
                >
                  {inv.invoiceNumber}
                </Link>
                <span className="whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                <div className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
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

  const hasActiveFilters = search !== '' || statusFilter !== '';
  const resetFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPage(0);
  };

  // Shared look for the warm buttons.
  const primaryBtn = 'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
  const outlineBtn = 'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">استلام البضائع</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            استلام بنود أوامر الشراء، الترحيل المخزني والمحاسبي، التخزين في المواقع، ومرتجعات الموردين
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => handleCreateOpenChange(true)}
            className={primaryBtn}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>استلام جديد</span>
          </button>
        )}
      </div>

      {/* Search & status filter toolbar */}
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
              placeholder="بحث برقم الاستلام..."
              aria-label="بحث في أذون الاستلام"
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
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
                'min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                statusFilter === ''
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              الكل
            </button>
            {GR_STATUS_FILTERS.map((status) => (
              <button
                key={status}
                type="button"
                aria-pressed={statusFilter === status}
                onClick={() => { setStatusFilter(status); setPage(0); }}
                className={cn(
                  'min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                  statusFilter === status
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
                )}
              >
                {grStatusLabel(status)}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Content: skeleton → error (incl. stalled read) → empty → table */}
      {isLoading && !stalled ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل أذون الاستلام"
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
      ) : effectiveError ? (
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
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل أذون الاستلام.' })}
            </p>
          </div>
          <button type="button" onClick={() => refetch()} className={primaryBtn}>
            حاول مرة أخرى
          </button>
        </div>
      ) : tableRows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
            <polyline points="3.3 7 12 12 20.7 7" />
            <line x1="12" y1="22" x2="12" y2="12" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لا توجد أذون استلام مطابقة</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {hasActiveFilters ? 'جرّب مسح المرشحات أو البحث برقم استلام آخر.' : 'لم يتم تسجيل أي استلام بضائع بعد.'}
            </p>
          </div>
          {hasActiveFilters && (
            <button type="button" onClick={resetFilters} className={primaryBtn}>
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <table className="w-full min-w-[1000px] border-collapse text-start" aria-label="جدول استلام البضائع">
            <caption className="sr-only">جدول استلام البضائع</caption>
            <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sorted = header.column.getIsSorted();
                    const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                    const sticky = header.column.id === 'actions';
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
            <tbody className="divide-y divide-light-outline-variant align-middle dark:divide-dark-outline-variant">
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                >
                  {row.getVisibleCells().map((cell) => {
                    const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                    const sticky = cell.column.id === 'actions';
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

      {/* Create receipt */}
      <FormDialog
        open={formOpen}
        onOpenChange={handleCreateOpenChange}
        title="استلام جديد"
        isLoading={isMutationLoading}
        size="lg"
      >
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
      </FormDialog>

      {/* Post receipt */}
      <ConfirmDialog
        open={!!postId}
        onOpenChange={() => setPostId(null)}
        title="ترحيل استلام البضائع"
        description="سيقوم الترحيل بتحديث مستويات المخزون وتحديد البضائع كمستلمة. هل تريد المتابعة؟"
        onConfirm={handlePost}
        isLoading={postMutation.isPending}
        confirmDisabled={!canPost || postGate.loading || postGate.blocked}
      >
        <div className="space-y-2">
          {postSummary && <GrConfirmSummary {...postSummary} />}
          {postId && <PostNcrLine grId={postId} />}
          <PostingGateAlert issues={postGate.issues} loading={postGate.loading} onRetry={postGate.retryPeriodCheck} />
        </div>
      </ConfirmDialog>

      {/* Cancel receipt */}
      <ConfirmDialog
        open={!!cancelId}
        onOpenChange={() => setCancelId(null)}
        title="إلغاء استلام البضائع"
        description="هل أنت متأكد من إلغاء استلام البضائع هذا؟"
        variant="destructive"
        onConfirm={handleCancel}
        isLoading={cancelMutation.isPending}
      >
        <div className="space-y-2">
          {cancelSummary && <GrConfirmSummary {...cancelSummary} />}
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">سيبقى أمر الشراء مفتوحاً للكمية المتبقية لاستلامها لاحقاً.</p>
        </div>
      </ConfirmDialog>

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
                <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">السبب: </span>{n.title}</div>
                {/* `status` / `disposition` are stored as raw Latin enum tokens
                    (audit C13). They are rendered through `NCR_STATUS_AR` /
                    `NCR_DISPOSITION_AR` so an Arabic-speaking clerk reads them,
                    and any token the maps do not know falls back to the raw
                    value inside a `bdi` isolate — an unknown status must stay
                    visible rather than silently render as "—". The `bdi`
                    isolation is retained because the fallback path is still
                    Latin, and without an isolate it is re-ordered against the
                    neighbouring Arabic label. */}
                <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الحالة: </span><bdi dir="ltr">{NCR_STATUS_AR[n.status] ?? n.status}</bdi></div>
                <div><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التصرف: </span><bdi dir="ltr">{n.disposition ? (NCR_DISPOSITION_AR[n.disposition] ?? n.disposition) : '—'}</bdi></div>
                <div className="min-w-0">
                  <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التشغيلة/الصنف: </span>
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
                className="font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
              >
                فتح تقرير عدم المطابقة
              </button>
            ),
          }] : []),
        ]}
      />

      {/* Put-away overlay */}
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
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="putaway-title"
            className="stitch-warm relative z-50 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl font-warm-body text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
          >
            {/* The bare `→` (U+2192) is a NEUTRAL character: inside this RTL
                document it is re-ordered and the heading read backwards. It is
                replaced by an SVG chevron inside an `inline-flex` row, with
                `rtl:scale-x-[-1]` so the arrow always points the way the
                process actually moves. The chevrons also now carry the only
                Latin left in the heading (`aria-hidden`, so untranslated to
                the screen reader); the visible COPY is Arabic. Audit C12. */}
            <div className="mb-1 flex items-center justify-between gap-gutter-md">
              <h3 id="putaway-title" className="flex flex-wrap items-center gap-1.5 font-warm-headline text-warm-headline-sm">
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
              <button
                type="button"
                onClick={closePutAway}
                aria-label="إغلاق"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p className="mb-4 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              استلام <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{putAwayGr.grNumber}</bdi>
            </p>
            <div className="space-y-2 rounded-warm border border-light-outline-variant p-gutter-md text-warm-body-sm dark:border-dark-outline-variant">
              <div className="min-w-0">
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج: </span>
                <span className="inline-block max-w-[16rem] truncate align-bottom" title={`${putAwayItem.productName ?? ''} (${putAwayItem.productCode ?? ''})`}>
                  {putAwayItem.productName} (<bdi dir="ltr">{putAwayItem.productCode}</bdi>)
                </span>
              </div>
              <div>
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية المستلمة: </span>
                <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{putAwayItem.quantity} {putAwayItem.unit}</bdi>
              </div>
              <div>
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المتبقي: </span>
                <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{putAwayRemainingForItem} {putAwayItem.unit}</bdi>
              </div>
            </div>
            <div className="mt-3 rounded-warm border border-light-secondary/40 bg-light-secondary-container/30 p-gutter-md text-warm-body-sm dark:border-dark-secondary/40 dark:bg-dark-secondary-container/30">
              <div className="font-warm-label text-warm-label-sm">حاوية الوجهة المقترحة من النظام</div>
              <div className="font-semibold">{suggestedBin ? `${suggestedBin.code}${suggestedBin.name ? ` — ${suggestedBin.name}` : ''}` : '—'}</div>
              {suggestedBin && (
                <div className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>المتاح: </span><bdi dir="ltr" className="tabular-nums whitespace-nowrap">{suggestedBin.capacity != null ? Math.max(0, suggestedBin.capacity - (suggestedBin.currentOccupancy ?? 0)) : '—'}</bdi>
                  <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{suggestedBin.capacity != null ? ` / ${suggestedBin.capacity}` : ' (السعة غير محددة)'}</bdi>
                </div>
              )}
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-warm-label text-warm-label-sm">الكمية</label>
                <input
                  type="number"
                  min={0}
                  max={putAwayRemainingForItem}
                  value={putAwayQty}
                  onChange={(e) => setPutAwayQty(Math.max(0, Number(e.target.value) || 0))}
                  className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low px-2 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                />
              </div>
              <div>
                <label className="mb-1 block font-warm-label text-warm-label-sm">حاوية الوجهة</label>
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
                    aria-label="حاوية الوجهة"
                    className="min-h-[44px] min-w-0 flex-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low px-3 font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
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
                  <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
              <button type="button" onClick={() => setPutAwayBinId('')} className={outlineBtn}>تغيير الحاوية</button>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setPutAwayGrId(null)} className={outlineBtn}>إلغاء</button>
                <button type="button" onClick={handleConfirmPutAway} disabled={putawayMutation.isPending || !(putAwayQty > 0) || !selectedBin} className={cn(primaryBtn, 'disabled:opacity-50')}>تأكيد التخزين</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Supplier-return overlay */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/50"
            aria-hidden="true"
            onClick={closeReturn}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-title"
            className="stitch-warm relative z-50 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl font-warm-body text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
          >
            <div className="mb-1 flex items-center justify-between gap-gutter-md">
              <h3 id="return-title" className="font-warm-headline text-warm-headline-sm">إرجاع مشتريات</h3>
              <button
                type="button"
                onClick={closeReturn}
                aria-label="إغلاق"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <p className="mb-4 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              إرجاع من الاستلام <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{returnTarget.grNumber}</bdi> — حدد الكميات والسبب، واربط تقرير عدم مطابقة مفتوحاً عند الحاجة (الترحيل يسجل تصرف الإرجاع للمورد تلقائياً).
            </p>
            <div className="mb-2 rounded-warm bg-light-warning-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
              سيتم خصم الكمية المرتجعة من المستودع وعكس القيد المحاسبي، وإصدار إشعار دائن للمورد.
            </div>
            <div className="space-y-2 rounded-warm border border-light-outline-variant p-2 dark:border-dark-outline-variant">
              {(returnTarget.items ?? []).map((it, idx) => (
                // `flex-wrap` + `min-w-0` on the name and `shrink-0` +
                // `whitespace-nowrap` on the received-quantity figure (audit
                // B37): the name is the only elastic element, so the figure and
                // the number input keep their size and the product name absorbs
                // the shrink instead of the controls overflowing the panel.
                <div key={`${it.productId}-${idx}`} className="flex flex-wrap items-center gap-2 font-warm-body text-warm-body-sm">
                  <span className="min-w-0 flex-1 truncate" title={`${it.productName ?? ''} (${it.productCode ?? ''})`}>
                    {it.productName} (<bdi dir="ltr">{it.productCode}</bdi>)
                  </span>
                  <span className="shrink-0 whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    تم استلام <bdi dir="ltr" className="tabular-nums">{it.quantity} {it.unit}</bdi>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={it.quantity}
                    value={returnQuantities[idx] ?? 0}
                    onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [idx]: Math.max(0, Number(e.target.value) || 0) }))}
                    aria-label={`كمية الإرجاع من ${it.productName ?? it.productId}`}
                    className="min-h-[40px] w-20 shrink-0 rounded-warm border border-light-outline-variant bg-light-surface-container-low px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
                  />
                </div>
              ))}
            </div>
            <div className="mt-3 space-y-3">
              <div>
                <label className="mb-1 block font-warm-label text-warm-label-sm">تقرير عدم مطابقة مرتبط (اختياري)</label>
                <select
                  value={returnNcrId}
                  onChange={(e) => setReturnNcrId(e.target.value)}
                  disabled={!canQuality}
                  title={canQuality ? undefined : 'يتطلب صلاحية تعديل الجودة'}
                  className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low px-3 font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                >
                  <option value="">بدون ربط</option>
                  {(openNcrs ?? []).map((n) => (
                    <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-warm-label text-warm-label-sm">سبب الإرجاع *</label>
                <textarea
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="سبب الإرجاع..."
                  rows={2}
                  className="w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
                />
              </div>
              <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} onRetry={returnGate.retryPeriodCheck} />
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setReturnTarget(null)} className={outlineBtn}>إلغاء</button>
              <button
                type="button"
                onClick={handleCreateReturn}
                disabled={createReturnMutation.isPending || postReturnMutation.isPending || !canPostReturn || returnGate.loading || returnGate.blocked}
                title={canPostReturn ? returnGate.issues[0]?.message : returnNotice}
                className={cn(primaryBtn, 'disabled:opacity-50')}
              >
                إنشاء وترحيل الإرجاع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
