import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import {
  BadgeCheck,
  Ban,
  ChevronDown,
  CircleCheck,
  Clock,
  Eye,
  Info,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  RefreshCw,
  Scale,
  Search,
  Send,
  Trash2,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList } from '../../../hooks/useProducts';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import {
  useInvoices,
  useCreateInvoice,
  useMatchInvoice,
  usePostInvoice,
  useCancelInvoice,
  useSuppliers,
  useInvoiceablePurchaseOrders,
  useInvoiceablePurchaseOrderLines,
  useGoodsReceipts,
} from '../hooks/useInvoices';
import {
  supplierInvoiceFormSchema,
  type SupplierInvoiceFormData,
  type SupplierInvoiceFormInput,
} from '../schemas/supplierInvoiceSchema';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { registerNumber, toInputDate } from '../../../lib/formNumber';
import type { SupplierInvoice, SupplierInvoiceStatus, ThreeWayMatchResult } from '../../../types/firebase';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { procurementService } from '../../../services/ProcurementService';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { ProgressiveDisclosure } from '../../../components/ux/ProgressiveDisclosure';
import { supplierOption, costCenterOption, purchaseOrderOption, goodsReceiptOption, productOption } from '../../../lib/selectLabels';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtCurrency, fmtNum, toDateSafe } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { toUserMessage } from '../../../lib/errorMessages';
import { BidiText } from '../../../components/ux/BidiText';
import { bidiIsolated } from '../../../components/ux/bidiRuns';
import { cn } from '../../../lib/utils';

const WARM_PILL_ICON = 'h-3.5 w-3.5 shrink-0';
const WARM_ACTION_BASE =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-warm border border-light-outline-variant font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:focus-visible:ring-dark-primary lg:min-h-[36px] lg:min-w-[36px]';

/** Warm status vocabulary tone (label comes from the shared `statusLabelsAr`). */
const STATUS_TONES: Record<string, string> = {
  draft:
    'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  matched: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  posted:
    'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  partially_paid:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  paid: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'posted':
    case 'paid':
      return <CircleCheck className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'matched':
      return <BadgeCheck className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'partially_paid':
      return <Wallet className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'cancelled':
      return <Ban className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'draft':
      return <Pencil className={WARM_PILL_ICON} aria-hidden="true" />;
    default:
      return <Info className={WARM_PILL_ICON} aria-hidden="true" />;
  }
}

/** Status pill in the warm palette; the Arabic label still comes from the shared map. */
function WarmStatusPill({ status }: { status: string }) {
  const key = status.toLowerCase();
  const label = statusLabelsAr[status] ?? statusLabelsAr[key];
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
        STATUS_TONES[key] ?? STATUS_TONES.draft,
      )}
    >
      <StatusIcon status={key} />
      {label ?? <bdi dir="ltr">{status}</bdi>}
    </span>
  );
}

const MATCH_TONES: Record<string, string> = {
  fully_matched: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  partial_match: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  mismatch: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  pending: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
};

function MatchIcon({ status }: { status: string }) {
  switch (status) {
    case 'fully_matched':
      return <BadgeCheck className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'partial_match':
      return <Scale className={WARM_PILL_ICON} aria-hidden="true" />;
    case 'mismatch':
      return <TriangleAlert className={WARM_PILL_ICON} aria-hidden="true" />;
    default:
      return <Clock className={WARM_PILL_ICON} aria-hidden="true" />;
  }
}

function WarmMatchPill({ status }: { status?: string }) {
  const key = status ?? 'pending';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 font-warm-label text-warm-label-sm',
        MATCH_TONES[key] ?? MATCH_TONES.pending,
      )}
    >
      <MatchIcon status={key} />
      {MATCH_STATUS_LABELS[key] ?? key}
    </span>
  );
}

/** Compact warm row-action button; its visible name is the accessible name. */
function RowAction({
  label,
  onClick,
  icon,
  disabled,
  destructive,
}: {
  label: string;
  onClick: () => void;
  icon: ReactElement;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        WARM_ACTION_BASE,
        destructive
          ? 'text-light-error hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/30'
          : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
      )}
    >
      {icon}
    </button>
  );
}

/** Row-level post button with WI-2 pre-checks (server posts on invoiceDate). */
function PostSupplierInvoiceButton({ inv }: { inv: SupplierInvoice }) {
  const postMutation = usePostInvoice();
  const { toast } = useToast();
  const gate = usePostingGate('supplierInvoice', {
    entryDate: inv.invoiceDate?.toDate?.() ?? null,
    hasTax: (inv.lines ?? []).some((l) => (l.taxAmount ?? 0) > 0.005),
  });
  const handlePost = async () => {
    try {
      await postMutation.mutateAsync(inv.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل الفاتورة وإنشاء القيد.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل ترحيل الفاتورة' }) });
    }
  };
  const blockMessage = !gate.loading && gate.blocked ? gate.issues[0]?.message : undefined;
  return (
    <span className="inline-flex items-center gap-1">
      <button
        onClick={handlePost}
        disabled={postMutation.isPending || gate.loading || gate.blocked}
        /* E3: the block reason used to be ALSO rendered as a 160px truncated
           span beside the button inside the pinned actions column, pushing the
           column past the viewport. The `title` below already carried the same
           message, so the visible copy is dropped and the tooltip remains. */
        title={gate.issues[0]?.message}
        className="inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm bg-light-primary px-2.5 font-warm-label text-warm-label-sm text-light-on-primary transition-colors hover:bg-light-primary-container disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container lg:min-h-[36px]"
      >
        <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ترحيل
      </button>
      {blockMessage && <span className="sr-only">{blockMessage}</span>}
    </span>
  );
}

const MATCH_STATUS_LABELS: Record<string, string> = {
  fully_matched: 'مطابق بالكامل',
  partial_match: 'مطابقة جزئية',
  mismatch: 'تباين',
  pending: 'بانتظار المطابقة',
};

const LINE_MATCH_LABELS: Record<string, string> = {
  matched: 'مطابق',
  price_variance: 'تباين سعر',
  qty_variance: 'تباين كمية',
  missing_gr: 'لا يوجد استلام',
  mismatch: 'غير مطابق',
  pending: 'بانتظار',
};

/**
 * Arabic status vocabulary for the PRINTED invoice. Same words `StatusBadge`
 * renders, kept local because the badge's label map is not exported.
 */
const SUPPLIER_INVOICE_STATUS_AR: Record<string, string> = {
  draft: 'مسودة',
  matched: 'مطابق',
  posted: 'مرحل',
  partially_paid: 'مدفوع جزئياً',
  paid: 'مدفوع',
  cancelled: 'ملغي',
  reversed: 'معكوس',
};

const supplierInvoiceColumnHelper = createColumnHelper<SupplierInvoice>();

interface InvoiceLineRowProps {
  line: SupplierInvoiceFormData['lines'][0];
  index: number;
  onRemove: (idx: number) => void;
  onUpdate: (idx: number, data: Partial<SupplierInvoiceFormData['lines'][0]>) => void;
  products: Array<{ value: string; label: string; id?: string; code?: string; name?: string; unit?: string }>;
}

function InvoiceLineRow({ line, index, onRemove, onUpdate, products }: InvoiceLineRowProps) {
  return (
    /* The OUTER wrapper class string is unchanged (a test locates line rows by
       it); only the inner row was overflowing. */
    <div className="flex flex-col gap-2 p-3 border rounded-warm-lg border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
      {/* B25. Six controls with fixed widths (24+24+20+28+20 = 116 characters'
         worth of Tailwind widths plus a `flex-1` picker that could not shrink)
         in a 240px dialog body at 320px. Now: the picker owns a full line below
         `sm` and is shrinkable (`min-w-0`), the numeric fields sit in a grid,
         and the delete control is on its own logical end. */}
      <div className="flex flex-wrap items-end gap-2">
        <span className="w-8 shrink-0 font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{index + 1}</span>
        <SelectField
          label=""
          ariaLabel="المنتج"
          options={products.map(p => productOption({ id: p.id ?? '', code: p.code ?? '', name: p.name ?? '', unit: p.unit }))}
          value={line.productId}
          onChange={(e) => {
            const picked = products.find(p => p.id === e.target.value);
            onUpdate(index, {
              productId: e.target.value,
              productCode: picked?.code ?? '',
              productName: picked?.name ?? '',
              // The unit is a REQUIRED line field, so carry the picked
              // product's own unit across instead of leaving a blank the user
              // has to retype. Never overwrite a unit already entered.
              ...(picked?.unit && !line.unit ? { unit: picked.unit } : {}),
            });
          }}
          placeholder="منتج"
          className="min-w-0 basis-full sm:basis-[13rem] sm:grow"
        />
        {/* Fixed input widths (`sm:w-24`, `sm:w-28`) inside a `flex-1` grid
            overflowed their cells once the row got tight and drew the next
            field's border on top. The inputs fill their cell now, and the
            block's real basis makes a cramped row wrap instead of squeezing. */}
        <div className="grid w-full grid-cols-2 gap-2 sm:basis-[20rem] sm:grow sm:grid-cols-3 lg:grid-cols-5">
          <TextField label="الكود" value={line.productCode} onChange={(e) => onUpdate(index, { productCode: e.target.value })} className="w-full min-w-0" readOnly />
          <TextField label="الكمية" type="number" value={line.quantity} onChange={(e) => onUpdate(index, { quantity: parseFloat(e.target.value) || 0 })} className="w-full min-w-0" />
          <TextField label="الوحدة" value={line.unit} onChange={(e) => onUpdate(index, { unit: e.target.value })} className="w-full min-w-0" />
          <TextField label="سعر الوحدة" type="number" value={line.unitPrice} onChange={(e) => onUpdate(index, { unitPrice: parseFloat(e.target.value) || 0 })} className="w-full min-w-0" />
          <TextField label="الضريبة %" type="number" value={line.taxRate ?? 0} onChange={(e) => onUpdate(index, { taxRate: parseFloat(e.target.value) || 0 })} className="w-full min-w-0" />
        </div>
        {/* C8: `ml-auto` is a PHYSICAL margin. In RTL `ml` is the RIGHT edge —
           the same edge the product picker already occupies as the first DOM
           child — so "push to the far end" was inverted and the trash icon sat
           on top of the picker. */}
        <button
          type="button"
          onClick={() => onRemove(index)}
          className="ms-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-warm text-light-error transition-colors hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/30"
          aria-label="حذف البند"
          title="حذف البند"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Fresh-create defaults.
 *
 * `baseCurrency` is the CONFIGURED ledger currency. It used to be the literal
 * `'SAR'`, which stamped every invoice raised through this form as a FOREIGN
 * document against an EGP ledger — and because `'SAR' !== 'EGP'`, posting one
 * took the exchange-rate branch and translated an EGP amount. The amounts were
 * always base currency; only the label was wrong, and the label chose the
 * conversion path.
 */
const emptyDefaults = (baseCurrency: string): SupplierInvoiceFormInput => ({
  supplierId: '',
  supplierInvoiceNumber: '',
  invoiceDate: toInputDate(new Date()),
  dueDate: toInputDate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
  currency: baseCurrency,
  exchangeRate: 1,
  paymentTerms: '',
  purchaseOrderId: '',
  goodsReceiptIds: [],
  costCenterId: '',
  lines: [],
  notes: '',
});

// Deepest-first message hunt over a react-hook-form error tree. A rejected
// schema used to end the save with NOTHING on screen — the dialog stayed open
// and silent, so neither the user nor automation could tell which field the
// form was refusing.
function firstFormError(node: unknown, depth = 0): string {
  if (depth > 6 || !node || typeof node !== 'object') return '';
  const record = node as Record<string, { message?: unknown }>;
  for (const key of Object.keys(record)) {
    const message = record[key]?.message;
    if (typeof message === 'string' && message) return message;
  }
  for (const key of Object.keys(record)) {
    const nested = firstFormError(record[key], depth + 1);
    if (nested) return nested;
  }
  return '';
}

// react-hook-form only mirrors `formState` for subscribed renderers, so the
// tree it reports straight after trigger() can be empty. The schema is the
// authority on what was rejected — read its first issue as the fallback.
function firstSchemaIssue(values: unknown): string {
  const parsed = supplierInvoiceFormSchema.safeParse(values);
  if (parsed.success) return '';
  return parsed.error.issues[0]?.message ?? '';
}

export default function SupplierInvoicesPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('procurement:write');
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<SupplierInvoiceStatus | ''>('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [printId, setPrintId] = useState<string | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  const [matchResult, setMatchResult] = useState<ThreeWayMatchResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useInvoices({ search: search || undefined, status: statusFilter || undefined, cursor, pageSize });
  const invoices = listData?.data;
  const resetPaging = () => { setPage(0); setPageCursors({}); };

  useEffect(() => {
    if (listData?.nextCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.nextCursor }));
    }
  }, [listData?.nextCursor, page, isLoading]);
  const supplierQuery = useSuppliers();
  // The PO selector reads only ELIGIBLE purchase orders, server-side and
  // bounded. It is disabled until the create dialog is open so the read costs
  // nothing on page load. `search` is the server-side half of the picker's search
  // box: the picker filters the LOADED page itself, so without this a PO past the
  // page cap was unreachable while the box advertised search.
  const [poSearch, setPoSearch] = useState('');
  const purchaseOrderQuery = useInvoiceablePurchaseOrders({ enabled: formOpen, search: poSearch });
  const goodsReceiptQuery = useGoodsReceipts();
  const { data: suppliers } = supplierQuery;
  const { data: purchaseOrderPage } = purchaseOrderQuery;
  const purchaseOrders = purchaseOrderPage?.data;
  const { data: goodsReceipts } = goodsReceiptQuery;
  const { data: allProducts } = useProductList();
  const [inheritedCcFrom, setInheritedCcFrom] = useState<string | null>(null);
  const [costCenterSearch, setCostCenterSearch] = useState('');
  const { data: costCenterList } = useCostCenterList({ pageSize: 200, search: costCenterSearch });
  const createMutation = useCreateInvoice();
  const matchMutation = useMatchInvoice();
  const cancelMutation = useCancelInvoice();

  // The configured ledger currency. `null` until the settings query resolves —
  // and it stays `null` if Accounting Settings has no currency, in which case
  // creating an invoice is refused rather than labelled with a guess.
  const baseCurrency = useBaseCurrency();

  const form = useForm<SupplierInvoiceFormInput, unknown, SupplierInvoiceFormData>({
    resolver: zodResolver(supplierInvoiceFormSchema),
    defaultValues: emptyDefaults(baseCurrency ?? ''),
  });

  const supplierOptions = useMemo(() => suppliers?.map((s) => supplierOption(s)) ?? [], [suppliers]);
  // The picker read is capped, so a cost centre inherited from the GR/PO can sit
  // off the page; resolve it by id or the field would render its placeholder
  // while still holding the inherited value.
  const costCenterRows = useSelectedReferences({
    rows: costCenterList?.data,
    ids: [form.watch('costCenterId')],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = useMemo(() => costCenterRows.map((c) => costCenterOption(c)), [costCenterRows]);
  const supplierNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of suppliers ?? []) m.set(s.id, s.name);
    return m;
  }, [suppliers]);
  const poNumberById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of purchaseOrders ?? []) m.set(p.id, p.poNumber);
    return m;
  }, [purchaseOrders]);
  const grNumberById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of goodsReceipts ?? []) m.set(g.id, g.grNumber);
    return m;
  }, [goodsReceipts]);
  const watchedPO = form.watch('purchaseOrderId');
  const watchedGRs = form.watch('goodsReceiptIds');
  const watchedCC = form.watch('costCenterId');

  // The PO picker read is capped and search-scoped, so the PO currently held by
  // the form can sit outside the loaded page. Without this, the SelectField
  // renders its placeholder while still holding the value and the selection is
  // silently lost on the next save.
  const poRowsWithSelected = useSelectedReferences({
    rows: purchaseOrders,
    ids: [watchedPO],
    service: procurementService.purchaseOrders,
    collection: 'purchaseOrders',
  });

  /**
   * Selecting a purchase order loads the lines it can still be invoiced for.
   *
   * Previously choosing a PO only recorded `purchaseOrderId`, so the user had
   * to re-add and re-type every PO line by hand — the other half of the
   * reported bug. Quantities are the service's arithmetic (posted goods received
   * minus what this PO's surviving invoices already claim, capped at the PO
   * line quantity), so a fully-consumed line is simply absent rather than
   * fabricated at zero.
   */
  const poLinesQuery = useInvoiceablePurchaseOrderLines(watchedPO, { enabled: formOpen && !editingId });
  const poLinesLoadedFor = useRef<string | null>(null);
  useEffect(() => {
    const data = poLinesQuery.data;
    if (!watchedPO || !data || poLinesLoadedFor.current === watchedPO) return;
    poLinesLoadedFor.current = watchedPO;
    // The PO names the supplier; adopt it so the user is not asked to re-pick it.
    if (!form.getValues('supplierId') && data.supplierId) {
      form.setValue('supplierId', data.supplierId);
    }
    // Replace rather than append: re-picking a PO must not stack two copies of
    // the same lines. A create-from-blank form is the only thing written here —
    // the edit path keeps whatever the user already had.
    form.setValue(
      'lines',
      data.lines.map((l) => ({
        productId: l.productId,
        productCode: l.productCode,
        productName: l.productName,
        quantity: l.quantity,
        unit: l.unit,
        unitPrice: l.unitPrice,
        purchaseOrderId: l.purchaseOrderId,
      })),
    );
  }, [watchedPO, poLinesQuery.data, form]);

  useEffect(() => {
    // Clearing the PO must allow the next selection to repopulate.
    if (!watchedPO && poLinesLoadedFor.current) poLinesLoadedFor.current = null;
  }, [watchedPO]);

  useEffect(() => {
    // Opening the dialog for a NEW invoice starts from a blank slate, so a PO
    // chosen in a previous session cannot leak its lines into this one.
    if (formOpen && !editingId) poLinesLoadedFor.current = null;
  }, [formOpen, editingId]);

  useEffect(() => {
    if (watchedCC) {
      if (!inheritedCcFrom) return;
      // If user picked a different value than the inherited one, clear the indicator.
      return;
    }
    const grId = (watchedGRs ?? [])[0];
    const gr = (goodsReceipts ?? []).find((g) => g.id === grId) as unknown as { costCenterId?: string } | undefined;
    if (gr?.costCenterId) {
      form.setValue('costCenterId', gr.costCenterId);
      setInheritedCcFrom('GR → PO');
      return;
    }
    const po = (purchaseOrders ?? []).find((p) => p.id === watchedPO) as unknown as { costCenterId?: string } | undefined;
    if (po?.costCenterId) {
      form.setValue('costCenterId', po.costCenterId);
      setInheritedCcFrom('PO');
      return;
    }
    setInheritedCcFrom(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedPO, watchedGRs, watchedCC, purchaseOrders, goodsReceipts]);
  // The eligible-status filter now runs server-side, so it is NOT repeated
  // here. Keeping a client copy would be a second definition of eligibility that
  // could drift from the query; the only thing left to do is shape the options.
  const poOptions = useMemo(
    () =>
      poRowsWithSelected?.map((p) =>
        purchaseOrderOption(
          { id: p.id, poNumber: p.poNumber, total: p.total, itemsCount: p.items?.length },
          supplierNameById.get(p.supplierId),
        ),
      ) ?? [],
    [poRowsWithSelected, supplierNameById],
  );
  const poOptionsTruncated = purchaseOrderPage?.hasMore ?? false;
  const grOptions = useMemo(() => {
    const posted = goodsReceipts?.filter(g => g.status === 'posted') ?? [];
    const filtered = watchedPO ? posted.filter(g => g.purchaseOrderId === watchedPO) : posted;
    return filtered.map(g => goodsReceiptOption({ id: g.id, grNumber: g.grNumber, itemsCount: g.items?.length }, poNumberById.get(g.purchaseOrderId)));
  }, [goodsReceipts, poNumberById, watchedPO]);
  const productOptions = useMemo(() => {
    const fromPO = purchaseOrders?.flatMap(p => p.items.map(i => ({ value: i.productId, id: i.productId, code: i.productCode, name: i.productName, unit: i.unit }))) ?? [];
    const fromAll = allProducts?.data?.map(p => ({ value: p.id, id: p.id, code: p.code, name: p.name, unit: p.unit })) ?? [];
    const merged = new Map<string, { value: string; id: string; code: string; name: string; unit?: string }>();
    [...fromPO, ...fromAll].forEach(p => { if (p.id) merged.set(p.id, p); });
    return [{ value: '', label: 'اختر منتج', id: '', code: '', name: '', unit: '' }, ...Array.from(merged.values()).map((p) => ({ ...productOption({ id: p.id, code: p.code, name: p.name, unit: p.unit }), id: p.id, code: p.code, name: p.name, unit: p.unit ?? '' }))];
  }, [purchaseOrders, allProducts]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setFormError(null);
    setInheritedCcFrom(null);
    if (!baseCurrency) {
      // Refused, not guessed. Falling back to a literal here is what stamped
      // every invoice with the wrong currency.
      setFormOpen(true);
      form.reset(emptyDefaults(''));
      setFormError(
        'لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء فاتورة.',
      );
      return;
    }
    form.reset(emptyDefaults(baseCurrency));
    setFormOpen(true);
  }, [form, baseCurrency]);

  const openEdit = useCallback((invoice: SupplierInvoice) => {
    setEditingId(invoice.id);
    setFormError(null);
    setInheritedCcFrom(null);
    form.reset({
      supplierId: invoice.supplierId,
      supplierInvoiceNumber: invoice.supplierInvoiceNumber,
      invoiceDate: toInputDate(invoice.invoiceDate),
      dueDate: toInputDate(invoice.dueDate),
      currency: invoice.currency,
      exchangeRate: invoice.exchangeRate ?? 1,
      paymentTerms: invoice.paymentTerms ?? '',
      purchaseOrderId: invoice.purchaseOrderId ?? '',
      goodsReceiptIds: invoice.goodsReceiptIds,
      costCenterId: (invoice as unknown as { costCenterId?: string }).costCenterId ?? '',
      lines: invoice.lines.map(l => ({
        id: l.id,
        productId: l.productId,
        productCode: l.productCode,
        productName: l.productName,
        quantity: l.quantity,
        unit: l.unit,
        unitPrice: l.unitPrice,
        taxAmount: l.taxAmount ?? 0,
        taxRate: l.taxRate ?? 0,
        purchaseOrderId: l.purchaseOrderId,
        goodsReceiptId: l.goodsReceiptId,
        description: l.description ?? '',
      })),
      notes: invoice.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    setFormError(null);
    const valid = await form.trigger();
    if (!valid) {
      const message = firstFormError(form.formState.errors) || firstSchemaIssue(form.getValues());
      setFormError(message || 'تعذر حفظ الفاتورة: تحقق من الحقول المطلوبة.');
      return;
    }
    const input = form.getValues();
    const values = supplierInvoiceFormSchema.parse(input);

    const lines = values.lines.map((l, idx) => ({
      ...l,
      id: l.id ?? `line-${idx + 1}`,
      // `totalPrice` is the NET line total (qty × unitPrice). It must NOT include
      // the tax: `InvoiceService` computes `subtotal = Σ totalPrice` and then
      // `total = subtotal + taxTotal`, and `AccountingEventHandler` debits
      // inventory by `totalPrice` while debiting VAT-input by `taxTotal`. Folding
      // the tax in here therefore counted every VAT amount twice — inventory and
      // AP overstated by the VAT while the entry still balanced, so nothing
      // errored. The intended contract is pinned by
      // `src/services/__tests__/VatPosting.test.ts` (totalPrice 1000 +
      // taxAmount 150 -> Dr Inventory 1000, Dr VAT 150, Cr AP 1150).
      totalPrice: l.quantity * l.unitPrice,
    }));

    const payload = {
      ...values,
      lines,
    };

    try {
      if (editingId) {
        await createMutation.mutateAsync({ id: editingId, data: payload });
      } else {
        await createMutation.mutateAsync({ data: payload });
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل حفظ الفاتورة' }));
    }
  }, [form, editingId, createMutation]);

  const handleCancel = useCallback(async (id: string) => {
    setDeleteId(id);
  }, []);

  const handleConfirmCancel = async () => {
    if (!deleteId) return;
    try {
      await cancelMutation.mutateAsync(deleteId);
      setDeleteId(null);
    } catch (e) {
      const message = toUserMessage(e, { fallback: 'فشل إلغاء الفاتورة' });
      setFormError(message);
      toast({ type: 'error', title: 'خطأ', description: message });
      setDeleteId(null);
    }
  };

  const handleMatch = useCallback(async (id: string) => {
    try {
      const result = await matchMutation.mutateAsync(id);
      setMatchResult(result);
      setMatchId(id);
    } catch (e) {
      const message = toUserMessage(e, { fallback: 'فشل المطابقة' });
      setFormError(message);
      toast({ type: 'error', title: 'خطأ', description: message });
    }
  }, [matchMutation, toast]);

  const columns = [
    supplierInvoiceColumnHelper.accessor('invoiceNumber', {
      header: 'رقم الفاتورة',
      cell: (info) => (
        <button
          type="button"
          onClick={() => setDetailsId(info.row.original.id)}
          dir="ltr"
          title={info.getValue()}
          className="block max-w-[140px] truncate text-start font-warm-mono text-warm-mono-md text-light-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:focus-visible:ring-dark-primary"
        >
          {info.getValue()}
        </button>
      ),
    }),
    supplierInvoiceColumnHelper.accessor('supplierName', {
      header: 'المورد',
      meta: { className: 'max-w-[200px]' },
      cell: (info) => (
        <span
          className="block min-w-0 truncate font-warm-body text-warm-body-md font-semibold text-light-on-surface dark:text-dark-on-surface"
          title={info.getValue()}
        >
          {info.getValue()}
        </span>
      ),
    }),
    supplierInvoiceColumnHelper.accessor('supplierInvoiceNumber', {
      header: 'فاتورة المورد',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => (
        <span
          dir="ltr"
          className="block max-w-[160px] truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          title={info.getValue()}
        >
          {info.getValue()}
        </span>
      ),
    }),
    supplierInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.invoiceDate)?.getTime() ?? 0, {
      id: 'invoiceDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <bdi dir="ltr">{toDateSafe(info.row.original.invoiceDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
        </span>
      ),
    }),
    supplierInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.dueDate)?.getTime() ?? 0, {
      id: 'dueDate',
      header: 'الاستحقاق',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <bdi dir="ltr">{toDateSafe(info.row.original.dueDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
        </span>
      ),
    }),
    supplierInvoiceColumnHelper.accessor('total', {
      header: 'المجموع',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <span className="whitespace-nowrap font-warm-mono text-warm-mono-md font-semibold tabular-nums text-light-on-surface dark:text-dark-on-surface">
            <bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi>
          </span>
        );
      },
    }),
    supplierInvoiceColumnHelper.accessor('balance', {
      header: 'المتبقي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <span
            className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant"
            title={`المدفوع ${fmtCurrency(inv.paidAmount)}`}
          >
            <bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi>
          </span>
        );
      },
    }),
    supplierInvoiceColumnHelper.display({
      id: 'matchStatus',
      header: 'المطابقة',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => <WarmMatchPill status={info.row.original.matchStatus} />,
    }),
    supplierInvoiceColumnHelper.display({
      id: 'purchaseOrder',
      header: 'أمر الشراء / الاستلام',
      meta: { className: 'hidden md:table-cell max-w-[180px]' },
      cell: (info) => {
        const inv = info.row.original;
        const poLabel = inv.purchaseOrderId ? (poNumberById.get(inv.purchaseOrderId) ?? inv.purchaseOrderNumber ?? inv.purchaseOrderId) : '-';
        const grLabel = (inv.goodsReceiptIds ?? []).length > 0 ? inv.goodsReceiptIds.map((id) => grNumberById.get(id) ?? id).join('، ') : '-';
        /* C13: the two number spans were `truncate` INSIDE an inline <span>
           wrapper in an auto-layout cell, where `truncate` can never engage —
           so a long PO/GR list blew the column out instead of truncating. The
           wrapper is now a block with a width cap, the numbers are isolated,
           and the full value stays in `title`. */
        return (
          <div
            dir="ltr"
            className="block max-w-[180px] truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
            title={`أمر الشراء: ${poLabel} — الاستلامات: ${grLabel}`}
          >
            <span className="block truncate font-semibold text-light-primary dark:text-dark-primary">
              {inv.purchaseOrderId ? (poNumberById.get(inv.purchaseOrderId) ?? inv.purchaseOrderNumber ?? '-') : '-'}
            </span>
            <span className="block truncate text-[11px]">استلام: {grLabel}</span>
          </div>
        );
      },
    }),
    supplierInvoiceColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <WarmStatusPill status={info.getValue()} />,
    }),
    supplierInvoiceColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      meta: { className: 'text-end' },
      cell: (info) => {
        const inv = info.row.original;
        return (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            <RowAction label="عرض" onClick={() => setDetailsId(inv.id)} icon={<Eye className="h-4 w-4" aria-hidden="true" />} />
            <RowAction label="طباعة" onClick={() => setPrintId(inv.id)} icon={<Printer className="h-4 w-4" aria-hidden="true" />} />
            {inv.status === 'draft' && canWrite && (
              <>
                <RowAction label="تعديل" onClick={() => openEdit(inv)} icon={<Pencil className="h-4 w-4" aria-hidden="true" />} />
                <RowAction
                  label="مطابقة"
                  onClick={() => handleMatch(inv.id)}
                  disabled={matchMutation.isPending}
                  icon={<BadgeCheck className="h-4 w-4" aria-hidden="true" />}
                />
                <RowAction
                  label="حذف"
                  onClick={() => handleCancel(inv.id)}
                  disabled={cancelMutation.isPending}
                  destructive
                  icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                />
              </>
            )}
            {(inv.status === 'draft' || inv.status === 'matched') && canPost && (
              <PostSupplierInvoiceButton inv={inv} />
            )}
          </div>
        );
      },
    }),
  ];

  const pageCount = listData?.hasMore ? page + 2 : page + 1;
  const table = useReactTable({
    data: invoices ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount,
  });
  const rows = table.getRowModel().rows;
  const hasActiveFilters = search.trim().length > 0 || statusFilter !== '';
  const resetFilters = () => {
    setSearch('');
    setStatusFilter('');
    resetPaging();
  };

  const detailsInvoice = detailsId ? invoices?.find(i => i.id === detailsId) : undefined;
  const detailsCurrency = detailsInvoice?.currency ?? '';
  const amountRows: Array<{ label: string; value: number; strong?: boolean; tone?: 'warning' | 'success' }> = detailsInvoice ? [
    { label: 'الصافي قبل الضريبة', value: detailsInvoice.subtotal },
    { label: 'الضريبة', value: detailsInvoice.taxTotal },
    { label: 'الإجمالي', value: detailsInvoice.total, strong: true },
    { label: 'المدفوع', value: detailsInvoice.paidAmount },
    // A remaining balance is actionable (collect/pay it); a settled one is not.
    { label: 'الرصيد', value: detailsInvoice.balance, strong: true, tone: detailsInvoice.balance > 0.005 ? 'warning' : 'success' },
  ] : [];
  const detailsFields: DetailField[] = detailsInvoice ? [
    // ── The document itself ──────────────────────────────────────────────
    { section: 'بيانات الفاتورة', label: 'رقم الفاتورة', value: detailsInvoice.invoiceNumber },
    { section: 'بيانات الفاتورة', label: 'فاتورة المورد', value: detailsInvoice.supplierInvoiceNumber },
    { section: 'بيانات الفاتورة', label: 'المورد', value: detailsInvoice.supplierName },
    { section: 'بيانات الفاتورة', label: 'الرقم الضريبي', value: detailsInvoice.supplierTaxId ?? '-' },
    { section: 'بيانات الفاتورة', label: 'تاريخ الفاتورة', value: toDateSafe(detailsInvoice.invoiceDate)?.toLocaleDateString('ar-EG') ?? '—' },
    { section: 'بيانات الفاتورة', label: 'تاريخ الاستحقاق', value: toDateSafe(detailsInvoice.dueDate)?.toLocaleDateString('ar-EG') ?? '—' },
    { section: 'بيانات الفاتورة', label: 'شروط الدفع', value: detailsInvoice.paymentTerms ?? '-' },
    // ── What it is tied to ───────────────────────────────────────────────
    { section: 'الربط', label: 'أمر الشراء', value: detailsInvoice.purchaseOrderNumber ?? (detailsInvoice.purchaseOrderId ? (poNumberById.get(detailsInvoice.purchaseOrderId) ?? detailsInvoice.purchaseOrderId) : '-') },
    { section: 'الربط', label: 'استلام البضائع', value: detailsInvoice.goodsReceiptIds.length > 0 ? detailsInvoice.goodsReceiptIds.map((id) => grNumberById.get(id) ?? id).join('، ') : '-' },
    // ── Where it is in its lifecycle ─────────────────────────────────────
    { section: 'الحالة والمطابقة', label: 'الحالة', value: <WarmStatusPill status={detailsInvoice.status} /> },
    ...(detailsInvoice.postedEntryId ? [{ section: 'الحالة والمطابقة', label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsInvoice.postedEntryId}`} className="inline-flex items-center gap-1 text-light-primary hover:underline dark:text-dark-primary">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    { section: 'الحالة والمطابقة', label: 'مطابقة', value: <WarmMatchPill status={detailsInvoice.matchStatus} /> },
    // ── Money ────────────────────────────────────────────────────────────
    // One card instead of five stacked fields: the figures are one fact and
    // only read as a column when they sit together. The currency is stated
    // ONCE in the card header rather than repeated on every row.
    { section: 'المبالغ', label: 'الملخص', wide: true, value: (
      <dl className="overflow-hidden rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
        {detailsCurrency ? (
          <div className="flex items-center justify-between gap-3 bg-light-surface-container px-3 py-1.5 dark:bg-dark-surface-container">
            <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">العملة</dt>
            <dd className="font-warm-mono text-warm-mono-sm" dir="ltr">{detailsCurrency}</dd>
          </div>
        ) : null}
        <div className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/60">
          {amountRows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3 px-3 py-2">
              <dt className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{row.label}</dt>
              <dd className={cn(
                'font-warm-mono text-warm-mono-md tabular-nums',
                row.strong && 'font-semibold',
                row.tone === 'warning' && 'text-light-warning dark:text-dark-warning',
                row.tone === 'success' && 'text-light-success dark:text-dark-success',
              )}>
                <bdi dir="ltr">{fmtCurrency(row.value)}</bdi>
              </dd>
            </div>
          ))}
        </div>
      </dl>
    ) },
    // ── Lines ────────────────────────────────────────────────────────────
    // One row per line. The previous value was a single joined paragraph
    // ("name ×qty بسعر price = total؛ ..."), so a wrapped line split in the
    // middle of a number and no two lines could be compared.
    { section: 'البنود', label: `البنود (${detailsInvoice.lines.length})`, wide: true, value: detailsInvoice.lines.length === 0 ? '-' : (
      <ul className="divide-y divide-light-outline-variant/70 overflow-hidden rounded-warm border border-light-outline-variant dark:divide-dark-outline-variant/70 dark:border-dark-outline-variant">
        {detailsInvoice.lines.map((line, index) => (
          <li key={`${line.id}-${index}`} className="flex items-start justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="truncate font-warm-body text-warm-body-md" title={line.productName}>{line.productName}</p>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <bdi dir="ltr">{fmtNum(line.quantity)}</bdi> {line.unit} × <bdi dir="ltr">{fmtCurrency(line.unitPrice)}</bdi>
              </p>
            </div>
            <bdi dir="ltr" className="shrink-0 font-warm-mono text-warm-mono-md font-semibold tabular-nums">{fmtCurrency(line.totalPrice)}</bdi>
          </li>
        ))}
      </ul>
    ) },
    // ── References ───────────────────────────────────────────────────────
    { section: 'المراجع', label: 'الملاحظات', wide: true, value: detailsInvoice.notes ?? '-' },
    { section: 'المراجع', label: 'سلسلة المستندات', wide: true, value: <DocumentChain documentId={detailsInvoice.id} documentType="supplier_invoice" /> },
  ] : [];

  const deleteInvoice = deleteId ? invoices?.find((i) => i.id === deleteId) : undefined;
  const matchInvoice = matchId ? invoices?.find((i) => i.id === matchId) : undefined;
  const printInvoice = printId ? invoices?.find((i) => i.id === printId) : undefined;
  const printLines: DocLine[] = (printInvoice?.lines ?? []).map((line) => ({
    code: line.productCode,
    name: line.productName,
    quantity: String(line.quantity),
    unit: line.unit,
    unitPrice: fmtCurrency(line.unitPrice),
    total: fmtCurrency(line.totalPrice),
  }));
  const printFields = printInvoice
    ? [
        { label: 'المورد', value: printInvoice.supplierName },
        { label: 'فاتورة المورد', value: printInvoice.supplierInvoiceNumber },
        { label: 'أمر الشراء', value: printInvoice.purchaseOrderNumber ?? printInvoice.purchaseOrderId ?? '-' },
        { label: 'تاريخ الفاتورة', value: toDateSafe(printInvoice.invoiceDate)?.toLocaleDateString('ar-EG') ?? '-' },
        { label: 'تاريخ الاستحقاق', value: toDateSafe(printInvoice.dueDate)?.toLocaleDateString('ar-EG') ?? '-' },
        /* D19: a RAW English enum (`draft` / `matched` / `posted`) was printed
           into a client-facing ARABIC invoice. `StatusBadge` owns the Arabic
           status vocabulary but does not export its label map (and it is owned
           by another sweep agent), so the same Arabic terms are mirrored here
           and any status without an entry falls back to the enum, exactly as
           `StatusBadge` does. */
        { label: 'الحالة', value: SUPPLIER_INVOICE_STATUS_AR[printInvoice.status] ?? printInvoice.status },
      ]
    : [];
  const printTotals = printInvoice
    ? [
        { label: 'الصافي قبل الضريبة', value: `${fmtCurrency(printInvoice.subtotal)} ${printInvoice.currency}` },
        { label: 'الضريبة', value: `${fmtCurrency(printInvoice.taxTotal)} ${printInvoice.currency}` },
        { label: 'الإجمالي', value: `${fmtCurrency(printInvoice.total)} ${printInvoice.currency}`, strong: true },
      ]
    : [];

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            فواتير الموردين
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تسجيل فواتير الموردين، إجراء المطابقة الثلاثية مع أوامر الشراء وسندات الاستلام، والترحيل المحاسبي
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <Plus className="h-[18px] w-[18px]" aria-hidden="true" />
            <span>إضافة فاتورة</span>
          </button>
        )}
      </header>

      {/* Toolbar: search + status filter + page size */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low md:grid-cols-12"
      >
        <div className="flex flex-col gap-1 md:col-span-6">
          <label htmlFor="supplier-invoice-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
            <input
              id="supplier-invoice-search"
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); resetPaging(); }}
              placeholder="بحث برقم الفاتورة..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-3 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-4">
          <label htmlFor="supplier-invoice-status" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الحالة
          </label>
          <select
            id="supplier-invoice-status"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value as SupplierInvoiceStatus); resetPaging(); }}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary"
          >
            <option value="">جميع الحالات</option>
            <option value="draft">مسودة</option>
            <option value="matched">مطابق</option>
            <option value="posted">مرحل</option>
            <option value="partially_paid">مدفوعة جزئياً</option>
            <option value="paid">مدفوعة</option>
            <option value="cancelled">ملغي</option>
          </select>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="supplier-invoice-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="supplier-invoice-page-size"
            value={pageSize}
            onChange={(e) => { setPageSize(Number(e.target.value)); resetPaging(); }}
            dir="ltr"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-mono text-warm-mono-md text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary"
          >
            {[10, 20, 30, 50].map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
      </section>

      {/* Content: loading skeleton -> error card -> empty state -> table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل فواتير الموردين"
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
          <TriangleAlert className="h-8 w-8 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تعذّر تحميل فواتير الموردين.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>حاول مرة أخرى</span>
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <ReceiptText className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">لا توجد فواتير موردين مطابقة</h2>
          <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لم يتم العثور على فواتير تطابق معايير البحث أو التصفية المحددة.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
            >
              إعادة تعيين التصفية
            </button>
          )}
        </div>
      ) : (
        <section
          aria-label="جدول فواتير الموردين"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-start" aria-label="جدول فواتير الموردين">
              <caption className="sr-only">جدول فواتير الموردين</caption>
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
                          {sorted === 'asc' ? (
                            <ChevronDown className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
                          ) : sorted === 'desc' ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : null}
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
                {rows.map((row) => (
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
          </div>
          <footer className="border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <PaginationControls
              pageIndex={page}
              pageCount={pageCount}
              totalItems={-1}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); resetPaging(); }}
            />
          </footer>
        </section>
      )}

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل فاتورة' : 'إضافة فاتورة'} description="أدخل بيانات الفاتورة وأضف البنود. اختر أمر شراء لاستلام البضائع المرتبطين." onSave={handleSave} isLoading={createMutation.isPending} error={formError} size="lg">
        <section aria-label="بيانات الفاتورة" className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <h3 className="font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">بيانات الفاتورة</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="المورد" options={supplierOptions} value={form.watch('supplierId')} onChange={e => form.setValue('supplierId', e.target.value)} placeholder="اختر المورد" loading={supplierQuery.isPending} loadError={supplierQuery.error ? toUserMessage(supplierQuery.error, { context: 'supplierOptions' }) : undefined} emptyMessage="لا يوجد موردون مسجلون. أضف مورداً من صفحة الموردين." />
            <TextField label="رقم فاتورة المورد" {...form.register('supplierInvoiceNumber')} placeholder="مثال: INV-2026-001" />
            <SelectField label="أمر الشراء" options={poOptions} value={form.watch('purchaseOrderId')} onChange={e => form.setValue('purchaseOrderId', e.target.value)} placeholder="اختر أمر الشراء (اختياري)" loading={purchaseOrderQuery.isPending} loadError={purchaseOrderQuery.isError ? toUserMessage(purchaseOrderQuery.error, { context: 'purchaseOrderOptions' }) : undefined} hasMore={poOptionsTruncated} onSearchChange={setPoSearch} emptyMessage="لا يوجد أمر شراء مُرسل أو مُستلم جزئياً. افتح طلبية من صفحة أوامر الشراء ثم أرسلها لتتمكن من المطابقة معها." />
            <div>
              <SelectField label="مركز التكلفة" options={costCenterOptions} onSearchChange={setCostCenterSearch} value={form.watch('costCenterId') ?? ''} onChange={e => { form.setValue('costCenterId', e.target.value); setInheritedCcFrom(null); }} placeholder="اختر مركز التكلفة (اختياري)" />
              {inheritedCcFrom && form.watch('costCenterId') ? (
                <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">موروث من {inheritedCcFrom}</p>
              ) : null}
            </div>
            <TextField label="تاريخ الفاتورة" type="date" {...form.register('invoiceDate')} />
            <TextField label="تاريخ الاستحقاق" type="date" {...form.register('dueDate')} />
          </div>
          {/* Say what selecting the PO did. A silent auto-fill reads as a glitch,
              and an EMPTY result must not look like the form forgot to load. */}
          {watchedPO && poLinesQuery.isPending ? (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جارٍ تحميل بنود أمر الشراء…</p>
          ) : null}
          {watchedPO && poLinesQuery.isError ? (
            <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
              تعذّر تحميل بنود أمر الشراء: {toUserMessage(poLinesQuery.error, { context: 'poLines' })}
            </p>
          ) : null}
          {watchedPO && poLinesQuery.data && poLinesQuery.data.lines.length === 0 ? (
            <p role="alert" className="rounded-warm bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
              كل بنود هذا الأمر الشراء تم استلامها وفوترتها بالفعل. اختر أمر شراء آخر.
            </p>
          ) : null}
          {watchedPO && poLinesQuery.data && poLinesQuery.data.lines.length > 0 ? (
            <p className="rounded-warm bg-light-info-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container">
              تم تحميل {poLinesQuery.data.lines.length} بند من أمر الشراء تلقائياً — راجع الكميات وعدّلها عند الحاجة.
            </p>
          ) : null}
        </section>
        <ProgressiveDisclosure label="تفاصيل إضافية" className="rounded-warm-md border-light-outline-variant dark:border-dark-outline-variant">
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField
              label="العملة"
              {...form.register('currency')}
              placeholder={baseCurrency ?? 'غير محددة'}
            />
            <TextField
              label="سعر الصرف"
              type="number"
              {...form.register('exchangeRate', registerNumber)}
              placeholder="1"
              hint={baseCurrency && form.watch('currency')?.trim().toUpperCase() === baseCurrency
                ? `العملة مساوية لعملة الشركة — لا حاجة لسعر صرف.`
                : 'وحدة من عملة الشركة مقابل وحدة من عملة الفاتورة.'}
            />
            <TextField label="شروط الدفع" {...form.register('paymentTerms')} placeholder="مثال: Net 30" />
          </div>
        </ProgressiveDisclosure>
        <fieldset className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
          <legend className="px-gutter-xs font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">استلام البضائع المرتبطة</legend>
          {goodsReceiptQuery.isPending ? (
            <p className="rounded-warm border border-dashed border-light-outline-variant p-3 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
              جاري تحميل استلامات البضائع…
            </p>
          ) : goodsReceiptQuery.isError ? (
            <p className="rounded-warm border border-light-error/40 bg-light-error-container/40 p-3 text-center font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/30 dark:text-dark-on-error-container">
              تعذّر تحميل استلامات البضائع: {toUserMessage(goodsReceiptQuery.error, { context: 'goodsReceiptOptions' })}
            </p>
          ) : grOptions.length === 0 ? (
            <p className="rounded-warm border border-dashed border-light-outline-variant p-3 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
              لا توجد استلامات بضائع مُرحّلة للربط. سجّل الاستلام من صفحة استلامات البضائع ثم رحّله.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {grOptions.map(g => (
                <label key={g.value} className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-warm-mono text-warm-mono-sm hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high" title={bidiIsolated([g.label, g.secondary ?? ''].filter(Boolean).join(' · '))}>
                  <input type="checkbox" value={g.value} {...form.register('goodsReceiptIds')} />
                  <span className="font-medium"><BidiText text={g.label} /></span>
                  {g.secondary && <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"><BidiText text={g.secondary} /></span>}
                </label>
              ))}
            </div>
          )}
        </fieldset>
        <section aria-label="بنود الفاتورة" className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant p-gutter-md dark:border-dark-outline-variant">
          <div className="flex items-center justify-between">
            <h3 className="font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">البنود</h3>
            <button type="button" onClick={() => form.setValue('lines', [...form.getValues('lines'), { id: `line-${form.getValues('lines').length + 1}`, productId: '', productCode: '', productName: '', quantity: 0, unit: '', unitPrice: 0, taxRate: 0, taxAmount: 0, description: '' }])} className="inline-flex min-h-[44px] items-center gap-1 rounded-warm border border-light-outline-variant px-gutter-sm font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container">
              <Plus className="h-4 w-4" aria-hidden="true" />
              إضافة بند
            </button>
          </div>
          {(form.watch('lines') ?? []).map((line, idx) => (
            <InvoiceLineRow key={line.id} line={line} index={idx} onRemove={idx => form.setValue('lines', form.getValues('lines').filter((_, i) => i !== idx))} onUpdate={(idx, data) => form.setValue('lines', form.getValues('lines').map((l, i) => i === idx ? { ...l, ...data } : l))} products={productOptions.slice(1)} />
          ))}
        </section>
        <TextAreaField label="ملاحظات" {...form.register('notes')} />
      </FormDialog>

      <ConfirmDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)} title="إلغاء الفاتورة" description={deleteInvoice ? `سيتم إلغاء الفاتورة ${deleteInvoice.invoiceNumber} للمورد ${deleteInvoice.supplierName} بمبلغ ${fmtCurrency(deleteInvoice.total)} ${deleteInvoice.currency}. لا يمكن إلغاء فاتورة مرحلة أو مدفوعة.` : 'سيتم إلغاء هذه الفاتورة. لا يمكن إلغاء فاتورة مرحل أو مدفوعة.'} confirmLabel="تأكيد الإلغاء" variant="destructive" onConfirm={handleConfirmCancel} isLoading={cancelMutation.isPending} />

      {matchResult && (
        /* The title was FOUR concatenated parts (label + document number +
           supplier + total + currency) in one string, which the shared
           DetailsDrawer now truncates — so the most useful part was the one cut
           off. The title keeps the label and the document number; the supplier
           and total become rows in the body, where nothing is lost. */
        <DetailsDrawer open={!!matchId} onOpenChange={() => { setMatchId(null); setMatchResult(null); }} title={matchInvoice ? `نتيجة المطابقة — ${matchInvoice.invoiceNumber}` : 'نتيجة المطابقة الثلاثية'} fields={[
          ...(matchInvoice ? [
            { section: 'الفاتورة', label: 'المورد', value: matchInvoice.supplierName },
            { section: 'الفاتورة', label: 'إجمالي الفاتورة', value: <><bdi dir="ltr">{fmtCurrency(matchInvoice.total)}</bdi> {matchInvoice.currency}</> },
          ] : []),
          { section: 'نتيجة المطابقة', label: 'الحالة العامة', value: MATCH_STATUS_LABELS[matchResult.overallStatus] ?? matchResult.overallStatus },
          { section: 'نتيجة المطابقة', label: 'تباين السعر الإجمالي', value: fmtCurrency(matchResult.totalPriceVariance) },
          { section: 'نتيجة المطابقة', label: 'تباين الكمية الإجمالي', value: fmtNum(matchResult.totalQtyVariance) },
          { section: 'نتيجة المطابقة', label: 'البنود المطابقة', value: String(matchResult.lineResults.filter(r => r.matchResult === 'matched').length) },
          { section: 'نتيجة المطابقة', label: 'البنود ذات التباين', value: String(matchResult.lineResults.filter(r => r.matchResult !== 'matched').length) },
          // One row per matched line instead of a joined paragraph: the
          // quantities are compared side by side, which a wrapped run of text
          // made impossible.
          { section: 'تفاصيل البنود', label: 'مقارنة الكميات', wide: true, value: matchResult.lineResults.length === 0 ? '-' : (
            <ul className="divide-y divide-light-outline-variant/70 overflow-hidden rounded-warm border border-light-outline-variant dark:divide-dark-outline-variant/70 dark:border-dark-outline-variant">
              {matchResult.lineResults.map((r, index) => (
                <li key={`${r.productCode}-${index}`} className="px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate font-warm-body text-warm-body-md" title={r.productName}>{r.productName}</span>
                    <span className="shrink-0 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {LINE_MATCH_LABELS[r.matchResult] ?? r.matchResult}
                    </span>
                  </div>
                  <p className="mt-0.5 font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <bdi dir="ltr" className="me-2">{r.productCode}</bdi>
                    أمر <bdi dir="ltr">{fmtNum(r.poQty)}</bdi> · استلام <bdi dir="ltr">{fmtNum(r.grQty)}</bdi> · فاتورة <bdi dir="ltr">{fmtNum(r.invQty)}</bdi>
                  </p>
                </li>
              ))}
            </ul>
          ) },
        ]} />
      )}

      <DetailsDrawer open={!!detailsId} onOpenChange={() => setDetailsId(null)} title={detailsInvoice?.supplierInvoiceNumber ?? 'تفاصيل الفاتورة'} fields={detailsFields} />
      <DocPrintDialog
        open={!!printId}
        onClose={() => setPrintId(null)}
        title="فاتورة مورد"
        docNumber={`رقم الفاتورة: ${printInvoice?.invoiceNumber ?? ''}`}
        reportCode="supplier-invoice-print"
        fields={printFields}
        lines={printLines}
        totals={printTotals}
        notes={printInvoice?.notes}
      />
    </div>
  );
}