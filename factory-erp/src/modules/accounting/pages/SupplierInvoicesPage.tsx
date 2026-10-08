import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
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
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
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
        className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-green-600 hover:bg-green-50 disabled:pointer-events-none disabled:opacity-50"
      >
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
    <div className="flex flex-col gap-2 p-3 border rounded-lg bg-muted/20">
      {/* B25. Six controls with fixed widths (24+24+20+28+20 = 116 characters'
         worth of Tailwind widths plus a `flex-1` picker that could not shrink)
         in a 240px dialog body at 320px. Now: the picker owns a full line below
         `sm` and is shrinkable (`min-w-0`), the numeric fields sit in a grid,
         and the delete control is on its own logical end. */}
      <div className="flex flex-wrap items-end gap-2">
        <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">{index + 1}</span>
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
          className="min-w-0 basis-full sm:basis-auto sm:flex-1"
        />
        <div className="grid w-full grid-cols-2 gap-2 sm:flex-1 sm:grid-cols-3 lg:grid-cols-5">
          <TextField label="الكود" value={line.productCode} onChange={(e) => onUpdate(index, { productCode: e.target.value })} className="w-full sm:w-24" readOnly />
          <TextField label="الكمية" type="number" value={line.quantity} onChange={(e) => onUpdate(index, { quantity: parseFloat(e.target.value) || 0 })} className="w-full sm:w-24" />
          <TextField label="الوحدة" value={line.unit} onChange={(e) => onUpdate(index, { unit: e.target.value })} className="w-full sm:w-20" />
          <TextField label="سعر الوحدة" type="number" value={line.unitPrice} onChange={(e) => onUpdate(index, { unitPrice: parseFloat(e.target.value) || 0 })} className="w-full sm:w-28" />
          <TextField label="الضريبة %" type="number" value={line.taxRate ?? 0} onChange={(e) => onUpdate(index, { taxRate: parseFloat(e.target.value) || 0 })} className="w-full sm:w-20" />
        </div>
        {/* C8: `ml-auto` is a PHYSICAL margin. In RTL `ml` is the RIGHT edge —
           the same edge the product picker already occupies as the first DOM
           child — so "push to the far end" was inverted and the trash icon sat
           on top of the picker. */}
        <button
          type="button"
          onClick={() => onRemove(index)}
          className="ms-auto shrink-0 text-destructive hover:text-destructive/80"
          aria-label="حذف البند"
          title="حذف البند"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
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
      purchaseOrders?.map((p) =>
        purchaseOrderOption(
          { id: p.id, poNumber: p.poNumber, total: p.total, itemsCount: p.items?.length },
          supplierNameById.get(p.supplierId),
        ),
      ) ?? [],
    [purchaseOrders, supplierNameById],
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
      cell: (info) => <span dir="ltr" className="block max-w-[140px] truncate font-mono text-xs text-muted-foreground" title={info.getValue()}>{info.getValue()}</span>,
    }),
    supplierInvoiceColumnHelper.accessor('supplierName', {
      header: 'المورد',
      meta: { className: 'max-w-[200px]' },
      cell: (info) => <span className="min-w-0 truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    supplierInvoiceColumnHelper.accessor('supplierInvoiceNumber', {
      header: 'فاتورة المورد',
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => <span dir="ltr" className="block max-w-[160px] truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    supplierInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.invoiceDate)?.getTime() ?? 0, {
      id: 'invoiceDate',
      header: 'التاريخ',
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr">{toDateSafe(info.row.original.invoiceDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>,
    }),
    supplierInvoiceColumnHelper.accessor((inv) => toDateSafe(inv.dueDate)?.getTime() ?? 0, {
      id: 'dueDate',
      header: 'الاستحقاق',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => <bdi dir="ltr">{toDateSafe(info.row.original.dueDate)?.toLocaleDateString('ar-EG') ?? '—'}</bdi>,
    }),
    supplierInvoiceColumnHelper.accessor('total', {
      header: 'المجموع',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="font-mono text-sm tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi></span>;
      },
    }),
    supplierInvoiceColumnHelper.accessor('balance', {
      header: 'المتبقي',
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="font-mono text-sm tabular-nums whitespace-nowrap" title={`المدفوع ${fmtCurrency(inv.paidAmount)}`}><bdi dir="ltr">{fmtCurrency(info.getValue())} {inv.currency}</bdi></span>;
      },
    }),
    supplierInvoiceColumnHelper.display({
      id: 'matchStatus',
      header: 'المطابقة',
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
      cell: (info) => {
        const inv = info.row.original;
        return <span className="text-xs text-muted-foreground">{MATCH_STATUS_LABELS[inv.matchStatus ?? 'pending'] ?? inv.matchStatus ?? '-'}</span>;
      },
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
          <div dir="ltr" className="block max-w-[180px] truncate font-mono text-xs text-muted-foreground" title={`أمر الشراء: ${poLabel} — الاستلامات: ${grLabel}`}>
            <span className="block truncate">{inv.purchaseOrderId ? (poNumberById.get(inv.purchaseOrderId) ?? inv.purchaseOrderNumber ?? '-') : '-'}</span>
            <span className="block truncate text-[11px]">استلام: {grLabel}</span>
          </div>
        );
      },
    }),
    supplierInvoiceColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    supplierInvoiceColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const inv = info.row.original;
        return (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
             <button onClick={() => setDetailsId(inv.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">عرض</button>
             <button onClick={() => setPrintId(inv.id)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">طباعة</button>
             {inv.status === 'draft' && (
              <>
                {canWrite && (
                  <>
                    <button onClick={() => openEdit(inv)} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground">تعديل</button>
                    <button onClick={() => handleMatch(inv.id)} disabled={matchMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-50">مطابقة</button>
                    <button onClick={() => handleCancel(inv.id)} disabled={cancelMutation.isPending} className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-md px-2 text-xs text-destructive hover:bg-destructive/10">حذف</button>
                  </>
                )}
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

  const table = useReactTable({
    data: invoices ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const detailsInvoice = detailsId ? invoices?.find(i => i.id === detailsId) : undefined;
  const detailsFields: DetailField[] = detailsInvoice ? [
    { label: 'رقم الفاتورة', value: detailsInvoice.invoiceNumber },
    { label: 'فاتورة المورد', value: detailsInvoice.supplierInvoiceNumber },
    { label: 'المورد', value: detailsInvoice.supplierName },
    { label: 'الرقم الضريبي', value: detailsInvoice.supplierTaxId ?? '-' },
    { label: 'تاريخ الفاتورة', value: toDateSafe(detailsInvoice.invoiceDate)?.toLocaleDateString('ar-EG') ?? '—' },
    { label: 'تاريخ الاستحقاق', value: toDateSafe(detailsInvoice.dueDate)?.toLocaleDateString('ar-EG') ?? '—' },
    { label: 'شروط الدفع', value: detailsInvoice.paymentTerms ?? '-' },
    { label: 'أمر الشراء', value: detailsInvoice.purchaseOrderNumber ?? (detailsInvoice.purchaseOrderId ? (poNumberById.get(detailsInvoice.purchaseOrderId) ?? detailsInvoice.purchaseOrderId) : '-') },
    { label: 'استلام البضائع', value: detailsInvoice.goodsReceiptIds.length > 0 ? detailsInvoice.goodsReceiptIds.map((id) => grNumberById.get(id) ?? id).join('، ') : '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsInvoice.status} /> },
    ...(detailsInvoice.postedEntryId ? [{ label: 'قيد اليومية', value: <Link to={`/accounting/journal-entries/${detailsInvoice.postedEntryId}`} className="inline-flex items-center gap-1 text-primary hover:underline">عرض القيد<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block rtl:scale-x-[-1]"><path d="M5 12h14" /><path d="m12 5 7 7-7 7" /></svg></Link> }] : []),
    { label: 'مطابقة', value: MATCH_STATUS_LABELS[detailsInvoice.matchStatus ?? 'pending'] ?? detailsInvoice.matchStatus ?? '-' },
    { label: 'الصافي قبل الضريبة', value: `${fmtCurrency(detailsInvoice.subtotal)} ${detailsInvoice.currency}` },
    { label: 'الضريبة', value: `${fmtCurrency(detailsInvoice.taxTotal)} ${detailsInvoice.currency}` },
    { label: 'الإجمالي', value: `${fmtCurrency(detailsInvoice.total)} ${detailsInvoice.currency}` },
    { label: 'المدفوع', value: `${fmtCurrency(detailsInvoice.paidAmount)} ${detailsInvoice.currency}` },
    { label: 'الرصيد', value: `${fmtCurrency(detailsInvoice.balance)} ${detailsInvoice.currency}` },
    { label: 'البنود', value: detailsInvoice.lines.map((l) => `${l.productName} ×${l.quantity} بسعر ${fmtCurrency(l.unitPrice)} = ${fmtCurrency(l.totalPrice)}`).join('؛ ') || '-' },
     { label: 'الملاحظات', value: detailsInvoice.notes ?? '-' },
     { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsInvoice.id} documentType="supplier_invoice" /> },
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
    <EntityPageLayout
      title="فواتير الموردين"
      description="إدارة فواتير الموردين، المطابقة الثلاثية، والترحيل المحاسبي"
      actions={
        <>
          {canWrite && (
            <button
              onClick={openCreate}
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              إضافة فاتورة
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={e => { setSearch(e.target.value); resetPaging(); }} placeholder="بحث برقم الفاتورة أو المورد..." className="h-9 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:w-64" />
        <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value as SupplierInvoiceStatus); resetPaging(); }} className="h-9 rounded-md border bg-background px-3 py-2 text-sm">
          <option value="">جميع الحالات</option>
          <option value="draft">مسودة</option>
          <option value="matched">مطابق</option>
          <option value="posted">مرحل</option>
          <option value="partially_paid">مدفوعة جزئياً</option>
          <option value="paid">مدفوعة</option>
          <option value="cancelled">ملغي</option>
        </select>
      </div>

      <DataTable
        table={table}
        isLoading={isLoading}
        error={error instanceof Error ? error : null}
        onRefresh={() => refetch()}
        ariaLabel="جدول فواتير الموردين"
        emptyMessage="لا توجد فواتير"
        enableColumnResizing
      />
      <PaginationControls
        pageIndex={page}
        pageCount={listData?.hasMore ? page + 2 : page + 1}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => { setPageSize(size); resetPaging(); }}
      />

      <FormDialog open={formOpen} onOpenChange={open => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }} title={editingId ? 'تعديل فاتورة' : 'إضافة فاتورة'} description="أدخل بيانات الفاتورة وأضف البنود. اختر أمر شراء لاستلام البضائع المرتبطين." onSave={handleSave} isLoading={createMutation.isPending} error={formError} size="lg">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="المورد" options={supplierOptions} value={form.watch('supplierId')} onChange={e => form.setValue('supplierId', e.target.value)} placeholder="اختر المورد" loading={supplierQuery.isPending} loadError={supplierQuery.error ? toUserMessage(supplierQuery.error, { context: 'supplierOptions' }) : undefined} emptyMessage="لا يوجد موردون مسجلون. أضف مورداً من صفحة الموردين." />
          <TextField label="رقم فاتورة المورد" {...form.register('supplierInvoiceNumber')} placeholder="مثال: INV-2026-001" />
          <SelectField label="أمر الشراء" options={poOptions} value={form.watch('purchaseOrderId')} onChange={e => form.setValue('purchaseOrderId', e.target.value)} placeholder="اختر أمر الشراء (اختياري)" loading={purchaseOrderQuery.isPending} loadError={purchaseOrderQuery.isError ? toUserMessage(purchaseOrderQuery.error, { context: 'purchaseOrderOptions' }) : undefined} hasMore={poOptionsTruncated} onSearchChange={setPoSearch} emptyMessage="لا يوجد أمر شراء مُرسل أو مُستلم جزئياً. افتح طلبية من صفحة أوامر الشراء ثم أرسلها لتتمكن من المطابقة معها." />
          {/* Say what selecting the PO did. A silent auto-fill reads as a glitch,
              and an EMPTY result must not look like the form forgot to load. */}
          {watchedPO && poLinesQuery.isPending ? (
            <p className="text-xs text-muted-foreground">جارٍ تحميل بنود أمر الشراء…</p>
          ) : null}
          {watchedPO && poLinesQuery.isError ? (
            <p role="alert" className="text-xs text-destructive">
              تعذّر تحميل بنود أمر الشراء: {toUserMessage(poLinesQuery.error, { context: 'poLines' })}
            </p>
          ) : null}
          {watchedPO && poLinesQuery.data && poLinesQuery.data.lines.length === 0 ? (
            <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
              كل بنود هذا الأمر الشراء تم استلامها وفوترتها بالفعل. اختر أمر شراء آخر.
            </p>
          ) : null}
          {watchedPO && poLinesQuery.data && poLinesQuery.data.lines.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              تم تحميل {poLinesQuery.data.lines.length} بند من أمر الشراء تلقائياً — راجع الكميات وعدّلها عند الحاجة.
            </p>
          ) : null}
          <div>
            <SelectField label="مركز التكلفة" options={costCenterOptions} onSearchChange={setCostCenterSearch} value={form.watch('costCenterId') ?? ''} onChange={e => { form.setValue('costCenterId', e.target.value); setInheritedCcFrom(null); }} placeholder="اختر مركز التكلفة (اختياري)" />
            {inheritedCcFrom && form.watch('costCenterId') ? (
              <p className="text-xs text-muted-foreground">موروث من {inheritedCcFrom}</p>
            ) : null}
          </div>
          <TextField label="تاريخ الفاتورة" type="date" {...form.register('invoiceDate')} />
          <TextField label="تاريخ الاستحقاق" type="date" {...form.register('dueDate')} />
        </div>
        <ProgressiveDisclosure label="تفاصيل إضافية">
          <div className="grid gap-4 sm:grid-cols-2">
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
          <div className="space-y-2">
            <label className="text-sm font-medium">استلام البضائع المرتبطة</label>
            {goodsReceiptQuery.isPending ? (
              <p className="rounded border border-dashed p-3 text-center text-xs text-muted-foreground">
                جاري تحميل استلامات البضائع…
              </p>
            ) : goodsReceiptQuery.isError ? (
              <p className="rounded border border-destructive/40 bg-destructive/5 p-3 text-center text-xs text-destructive">
                تعذّر تحميل استلامات البضائع: {toUserMessage(goodsReceiptQuery.error, { context: 'goodsReceiptOptions' })}
              </p>
            ) : grOptions.length === 0 ? (
              <p className="rounded border border-dashed p-3 text-center text-xs text-muted-foreground">
                لا توجد استلامات بضائع مُرحّلة للربط. سجّل الاستلام من صفحة استلامات البضائع ثم رحّله.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {grOptions.map(g => (
                  <label key={g.value} className="inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs hover:bg-accent cursor-pointer" title={bidiIsolated([g.label, g.secondary ?? ''].filter(Boolean).join(' · '))}>
                    <input type="checkbox" value={g.value} {...form.register('goodsReceiptIds')} />
                    <span className="font-medium"><BidiText text={g.label} /></span>
                    {g.secondary && <span className="text-muted-foreground"><BidiText text={g.secondary} /></span>}
                  </label>
                ))}
              </div>
            )}
          </div>
        <div className="border-t pt-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-medium">البنود</h3>
            <button type="button" onClick={() => form.setValue('lines', [...form.getValues('lines'), { id: `line-${form.getValues('lines').length + 1}`, productId: '', productCode: '', productName: '', quantity: 0, unit: '', unitPrice: 0, taxRate: 0, taxAmount: 0, description: '' }])} className="text-sm text-primary hover:underline">إضافة بند</button>
          </div>
          {(form.watch('lines') ?? []).map((line, idx) => (
            <InvoiceLineRow key={line.id} line={line} index={idx} onRemove={idx => form.setValue('lines', form.getValues('lines').filter((_, i) => i !== idx))} onUpdate={(idx, data) => form.setValue('lines', form.getValues('lines').map((l, i) => i === idx ? { ...l, ...data } : l))} products={productOptions.slice(1)} />
          ))}
        </div>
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
            { label: 'المورد', value: matchInvoice.supplierName },
            { label: 'إجمالي الفاتورة', value: `${fmtCurrency(matchInvoice.total)} ${matchInvoice.currency}` },
          ] : []),
          { label: 'الحالة العامة', value: MATCH_STATUS_LABELS[matchResult.overallStatus] ?? matchResult.overallStatus },
          { label: 'تباين السعر الإجمالي', value: fmtCurrency(matchResult.totalPriceVariance) },
          { label: 'تباين الكمية الإجمالي', value: fmtNum(matchResult.totalQtyVariance) },
          { label: 'البنود المطابقة', value: String(matchResult.lineResults.filter(r => r.matchResult === 'matched').length) },
          { label: 'البنود ذات التباين', value: String(matchResult.lineResults.filter(r => r.matchResult !== 'matched').length) },
          { label: 'تفاصيل البنود', value: matchResult.lineResults.map((r) => `${r.productName} (${r.productCode}): أمر ${r.poQty} / استلام ${r.grQty} / فاتورة ${r.invQty} — ${LINE_MATCH_LABELS[r.matchResult] ?? r.matchResult}`).join('؛ ') || '-' },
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
    </EntityPageLayout>
  );
}