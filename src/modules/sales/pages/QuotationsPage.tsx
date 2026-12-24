import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { addDays } from 'date-fns';
import { Check, ChevronDown, ChevronUp, Pencil, Plus, Search, Send, Trash2, X } from 'lucide-react';
import { useSalesQuotations, useSalesOrders, useSalesCustomers, useCreateQuotation, useUpdateQuotation, useApproveQuotation, useConvertToOrder } from '../hooks/useSales';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useProductList } from '../../../hooks/useProducts';
import { useStockLevelList } from '../../inventory/hooks/useInventory';
import { usePriceLists } from '../hooks/usePriceLists';
import { useReferenceData, useWarehousesMap } from '../../../hooks/useReferenceData';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { productsService } from '../../../services/ProductsService';
import { customerOption, productOption, costCenterOption, warehouseOption } from '../../../lib/selectLabels';
import { toDateSafe, fmtNum } from '../../../lib/arLocale';
import { useFormatCurrency, useCurrencySymbol } from '../../../hooks/useCurrencySymbol';
import { pushModal, popModal, isTopModal, createModalId } from '../../../lib/modalStack';
import { cn } from '../../../lib/utils';
import type { Quotation, QuotationItem, QuotationStatus } from '../../../types/firebase/quotations';
import { filterProductsForUse } from '../../../types/firebase/products';
import { computeQuotationTotals } from '../../../services/SalesService';
import { toUserMessage } from '../../../lib/errorMessages';

const EXPIRY_WARN_DAYS = 7;

const quotationColumnHelper = createColumnHelper<Quotation>();

function validityOf(validUntil: Quotation['validUntil']): { state: 'expired' | 'expiring' | 'valid'; daysLeft: number } {
  const t = validUntil?.toDate?.()?.getTime();
  if (t == null) return { state: 'valid', daysLeft: Number.POSITIVE_INFINITY };
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const daysLeft = Math.ceil((t - startOfToday.getTime()) / 86_400_000);
  if (daysLeft < 0) return { state: 'expired', daysLeft };
  if (daysLeft <= EXPIRY_WARN_DAYS) return { state: 'expiring', daysLeft };
  return { state: 'valid', daysLeft };
}

function dateInputValue(value: Quotation['validUntil']): string {
  const date = toDateSafe(value);
  if (!date) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

interface QuoteFormLine {
  productId: string;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  priceListOverrideReason: string;
}

const emptyLine = (): QuoteFormLine => ({
  productId: '',
  quantity: '1',
  unitPrice: '0',
  discountRate: '',
  discountAmount: '',
  taxRate: '',
  taxAmount: '',
  priceListOverrideReason: '',
});

const emptyForm = () => ({
  customerId: '',
  lines: [emptyLine()],
  validUntil: addDays(new Date(), 30).toISOString().slice(0, 10),
  notes: '',
});

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (the status is never conveyed
 * by colour alone); these classes only re-tone it into the warm palette.
 */
const QUOTATION_STATUS_PILL: Record<string, string> = {
  draft:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  approved:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  converted:
    'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  expired:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  cancelled:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/* ── Warm control classes ───────────────────────────────────────────────── */
const actionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-gutter-sm font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:focus-visible:ring-dark-primary';
const actionPrimary =
  'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const actionSecondary =
  'bg-light-secondary text-light-on-secondary hover:bg-light-secondary/90 dark:bg-dark-secondary dark:text-dark-on-secondary dark:hover:bg-dark-secondary/90';
const actionOutline =
  'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container';

const warmInputClass =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:border-light-primary focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary';

const warmTriggerClass =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface dark:border-dark-outline-variant dark:bg-dark-surface';

const chipBase =
  'inline-flex min-h-[40px] items-center justify-center whitespace-nowrap rounded-full px-3 font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const chipActive =
  'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary';
const chipIdle =
  'border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';

/* ── Warm modal shell ──────────────────────────────────────────────────────
 * Keeps the app's modal contract: registers on the shared modal stack (a
 * nested dialog does not close this one), traps Tab, closes on Escape when
 * not busy, and restores focus on close.
 */
function WarmDialog({
  open,
  onOpenChange,
  title,
  description,
  isLoading,
  footer,
  children,
  maxWidthClass = 'max-w-4xl',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  isLoading?: boolean;
  footer?: ReactNode;
  children: ReactNode;
  maxWidthClass?: string;
}) {
  const uid = useId();
  const titleId = `quotation-dialog-title-${uid}`;
  const descId = `quotation-dialog-desc-${uid}`;
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onOpenChange);
  const loadingRef = useRef(isLoading);

  useEffect(() => {
    closeRef.current = onOpenChange;
    loadingRef.current = isLoading;
  });

  useEffect(() => {
    if (!open) return;
    const id = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        if (!loadingRef.current) closeRef.current(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const node = panelRef.current;
      if (!node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((el) => !el.hasAttribute('disabled'));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    const timer = window.setTimeout(() => {
      if (!isTopModal(id)) return;
      const target = panelRef.current?.querySelector<HTMLElement>('input, select, textarea')
        ?? panelRef.current?.querySelector<HTMLElement>('button');
      target?.focus();
    }, 50);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      window.clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div
        className="fixed inset-0 bg-light-scrim/60 backdrop-blur-sm dark:bg-dark-scrim/60"
        onClick={() => !isLoading && onOpenChange(false)}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={cn(
          'stitch-warm relative z-50 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface',
          maxWidthClass,
        )}
      >
        <header className="flex shrink-0 items-start justify-between gap-gutter-md border-b border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate font-warm-headline text-warm-title-lg">
              {title}
            </h2>
            {description && (
              <p
                id={descId}
                className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
            aria-label="إغلاق"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
          >
            <X className="h-[18px] w-[18px]" aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-gutter-lg py-gutter-lg">{children}</div>

        {footer && (
          <footer className="flex shrink-0 flex-wrap justify-end gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

function isStickyColumn(columnId: string): boolean {
  return columnId === 'actions';
}

const STATUS_FILTERS: { value: 'all' | QuotationStatus; label: string }[] = [
  { value: 'all', label: 'الكل' },
  { value: 'draft', label: 'مسودة' },
  { value: 'approved', label: 'معتمد' },
  { value: 'converted', label: 'محوّل لأمر' },
];

export default function QuotationsPage() {
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data: quotations, isLoading, isError, refetch } = useSalesQuotations();
  const { data: orders } = useSalesOrders();
  const { data: customers } = useSalesCustomers();
  const { data: productsData } = useProductList({ pageSize: 500 });
  const { customerName } = useReferenceData();
  const warehousesMap = useWarehousesMap();
  const defaultWarehouseId = useDefaultWarehouseId();
  const [convertWarehouseId, setConvertWarehouseId] = useState('');
  const [convertCostCenterId, setConvertCostCenterId] = useState('');
  const [costCenterSearch, setCostCenterSearch] = useState('');
  const { data: costCenterList } = useCostCenterList({ pageSize: 200, search: costCenterSearch });
  // The picker read is capped, so a cost centre chosen in a previous visit to
  // this dialog can sit off the page; resolve it by id or the field would show
  // its placeholder while still holding the value.
  const costCenterRows = useSelectedReferences({
    rows: costCenterList?.data,
    ids: [convertCostCenterId],
    service: costCenterService,
    collection: 'costCenters',
  });
  const costCenterOptions = costCenterRows.map((c) => costCenterOption(c));
  const createQuotation = useCreateQuotation();
  const updateQuotation = useUpdateQuotation();
  const approveQuotation = useApproveQuotation();
  const convertToOrder = useConvertToOrder();

  const canWrite = hasPermission('sales:write');
  const canApprove = hasPermission('sales:approve');
  const fmtCurrency = useFormatCurrency();
  const currencySymbol = useCurrencySymbol();

  const [createOpen, setCreateOpen] = useCreateQueryParam();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingQuotationId, setEditingQuotationId] = useState<string | null>(null);
  const [convertTarget, setConvertTarget] = useState<Quotation | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | QuotationStatus>('all');

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const resetQuotationForm = useCallback(() => {
    setEditingQuotationId(null);
    setForm(emptyForm());
    setFormError(null);
  }, []);

  const openQuotationForEdit = useCallback((quotation: Quotation) => {
    setEditingQuotationId(quotation.id);
    setForm({
      customerId: quotation.customerId,
      lines: quotation.items.map((item) => ({
        productId: item.productId,
        quantity: String(item.quantity),
        unitPrice: String(item.unitPrice),
        discountRate: item.discountRate == null ? '' : String(item.discountRate),
        discountAmount: item.discountAmount == null ? '' : String(item.discountAmount),
        taxRate: item.taxRate == null ? '' : String(item.taxRate),
        taxAmount: item.taxAmount == null ? '' : String(item.taxAmount),
        priceListOverrideReason: item.priceListOverrideReason ?? '',
      })),
      validUntil: dateInputValue(quotation.validUntil),
      notes: quotation.notes ?? '',
    });
    setFormError(null);
    setCreateOpen(true);
  }, [setCreateOpen]);

  const filteredQuotations = useMemo(() => {
    let list = quotations ?? [];
    if (statusFilter !== 'all') list = list.filter((q) => q.status === statusFilter);
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((q) =>
      [q.quoteNumber, q.customerId, customerName(q.customerId), q.status, ...q.items.map((it) => it.productName ?? '')]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [quotations, search, statusFilter, customerName]);

  const productOptions = useMemo(
    () =>
      filterProductsForUse(productsData?.data ?? [], 'sellable')
        .filter((p) => p.isActive)
        .map((p) => productOption(p)),
    [productsData],
  );

  // The picker read is capped and active-only, so a quotation line's product can
  // sit outside it (inactive, or past the page). Resolve those by id so editing
  // a quotation never silently drops or refuses an existing line.
  const resolvedProducts = useSelectedReferences({
    rows: productsData?.data,
    ids: form.lines.map((line) => line.productId),
    service: productsService,
    collection: 'products',
  });
  const productById = useMemo(
    () => new Map(resolvedProducts.map((p) => [p.id, p])),
    [resolvedProducts],
  );

  const selectedCustomer = useMemo(
    () => (customers ?? []).find((c) => c.id === form.customerId),
    [customers, form.customerId],
  );

  const { data: stockListData } = useStockLevelList({ pageSize: 500 });
  const { data: priceListEntries } = usePriceLists();

  // Display-only on-hand per product from the loaded stock page.
  const stockByProduct = useMemo(() => {
    const m = new Map<string, { onHand: number; available: number }>();
    for (const s of stockListData?.data ?? []) {
      const prev = m.get(s.productId) ?? { onHand: 0, available: 0 };
      prev.onHand += s.quantity ?? 0;
      prev.available += s.availableQuantity ?? 0;
      m.set(s.productId, prev);
    }
    return m;
  }, [stockListData]);
  const stockLoaded = stockListData != null;
  const stockPartial = (stockListData as { hasMore?: boolean } | undefined)?.hasMore === true;

  const priceHintOf = useCallback(
    (customerId: string, productId: string): { price: number; currency?: string; source: 'خاص' | 'افتراضي' } | null => {
      if (!customerId || !productId || !priceListEntries) return null;
      const now = Date.now();
      const toTime = (ts?: { toDate?: () => Date }): number | null => {
        const d = ts?.toDate?.();
        return d ? d.getTime() : null;
      };
      for (const cid of [customerId, '*'] as const) {
        const candidates = priceListEntries.filter((e) => {
          if (e.customerId !== cid || e.productId !== productId || e.isActive === false) return false;
          const from = toTime(e.effectiveFrom) ?? Number.NEGATIVE_INFINITY;
          const to = toTime(e.effectiveTo) ?? Number.POSITIVE_INFINITY;
          return from <= now && now <= to;
        });
        if (candidates.length === 1) {
          const c = candidates[0]!;
          return { price: c.unitPrice, currency: c.currency, source: cid === '*' ? 'افتراضي' : 'خاص' };
        }
        if (candidates.length > 1) {
          candidates.sort((a, b) => (toTime(b.effectiveFrom) ?? 0) - (toTime(a.effectiveFrom) ?? 0));
          const c = candidates[0]!;
          return { price: c.unitPrice, currency: c.currency, source: cid === '*' ? 'افتراضي' : 'خاص' };
        }
      }
      return null;
    },
    [priceListEntries],
  );

  // Display-only SO lookup from loaded orders (quotationId match).
  const soByQuotationId = useMemo(() => {
    const m = new Map<string, { id: string; soNumber: string }>();
    for (const o of orders ?? []) {
      if (o.quotationId && !m.has(o.quotationId)) m.set(o.quotationId, { id: o.id, soNumber: o.soNumber });
    }
    return m;
  }, [orders]);

  const updateLine = (index: number, patch: Partial<QuoteFormLine>) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    }));
  };

  const handleLineProductChange = (index: number, productId: string) => {
    const product = productById.get(productId);
    const price = priceHintOf(form.customerId, productId)?.price ?? product?.unitPrice ?? 0;
    updateLine(index, {
      productId,
      unitPrice: String(price),
      priceListOverrideReason: '',
    });
  };

  const addLine = () => {
    setForm((prev) => ({ ...prev, lines: [...prev.lines, emptyLine()] }));
  };

  const removeLine = (index: number) => {
    setForm((prev) => ({
      ...prev,
      lines: prev.lines.length > 1 ? prev.lines.filter((_, i) => i !== index) : prev.lines,
    }));
  };

  // Form lines → LineItem[] for the totals preview (lines without a product
  // are skipped; the service recomputes authoritatively on create).
  const previewItems: QuotationItem[] = useMemo(
    () =>
      form.lines
        .filter((l) => l.productId && productById.has(l.productId))
        .map((l) => {
          const product = productById.get(l.productId)!;
          const quantity = Number(l.quantity) || 0;
          const unitPrice = Number(l.unitPrice) || 0;
          return {
            productId: product.id,
            productCode: product.code,
            productName: product.name,
            quantity,
            unit: product.unit,
            unitPrice,
            totalPrice: quantity * unitPrice,
            discountRate: l.discountRate === '' ? undefined : Number(l.discountRate),
            discountAmount: l.discountAmount === '' ? undefined : Number(l.discountAmount),
            taxRate: l.taxRate === '' ? undefined : Number(l.taxRate),
            taxAmount: l.taxAmount === '' ? undefined : Number(l.taxAmount),
            priceListOverrideReason: l.priceListOverrideReason.trim() || undefined,
          };
        }),
    [form.lines, productById],
  );

  const preview = useMemo(() => {
    if (previewItems.length === 0) return null;
    try {
      return computeQuotationTotals(previewItems);
    } catch {
      return null;
    }
  }, [previewItems]);

  const handleSave = async () => {
    if (!form.customerId) {
      setFormError('اختر العميل');
      return;
    }
    if (!form.validUntil || Number.isNaN(new Date(form.validUntil).getTime())) {
      setFormError('حدد تاريخ انتهاء صالحاً');
      return;
    }
    const filled = form.lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.productId);
    if (filled.length === 0) {
      setFormError('أضف صنفاً واحداً على الأقل');
      return;
    }
    for (const { line, index } of filled) {
      // The screen numbers every form line, so the message must use the line's
      // real index - not its position among the filled ones.
      const lineNumber = index + 1;
      if (!productById.has(line.productId)) {
        setFormError(`تعذر العثور على المنتج في السطر ${lineNumber}`);
        return;
      }
      if ((Number(line.quantity) || 0) <= 0) {
        setFormError(`الكمية في السطر ${lineNumber} يجب أن تكون أكبر من صفر`);
        return;
      }
      const listPrice = priceHintOf(form.customerId, line.productId)?.price;
      if (
        listPrice != null
        && Math.abs((Number(line.unitPrice) || 0) - listPrice) > 0.005
        && !line.priceListOverrideReason.trim()
      ) {
        setFormError(`سبب تجاوز سعر القائمة مطلوب في السطر ${lineNumber}`);
        return;
      }
    }
    setFormError(null);
    try {
      const computed = computeQuotationTotals(previewItems);
      const payload = {
        customerId: form.customerId,
        validUntil: new Date(form.validUntil),
        items: computed.items,
        subtotal: computed.subtotal,
        tax: computed.tax,
        total: computed.total,
        discountTotal: computed.discountTotal,
        notes: form.notes || undefined,
      };
      if (editingQuotationId) {
        await updateQuotation.mutateAsync({ id: editingQuotationId, data: payload });
        toast({ type: 'success', title: 'تم تحديث عرض السعر', description: 'تم حفظ المسودة بنجاح.' });
      } else {
        await createQuotation.mutateAsync(payload);
        toast({ type: 'success', title: 'تم إنشاء عرض السعر', description: 'تم الحفظ بنجاح.' });
      }
      setCreateOpen(false);
      resetQuotationForm();
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في حفظ عرض السعر' }));
    }
  };

  const handleApprove = async (quotation: Quotation) => {
    try {
      await approveQuotation.mutateAsync(quotation.id);
      toast({ type: 'success', title: 'تم اعتماد عرض السعر', description: `تم اعتماد العرض ${quotation.quoteNumber}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل اعتماد عرض السعر.' }) });
    }
  };

  const handleConvert = async () => {
    if (!convertTarget) return;
    setConvertError(null);
    try {
      const so = await convertToOrder.mutateAsync({
        quotationId: convertTarget.id,
        data: {
          customerId: convertTarget.customerId,
          quotationId: convertTarget.id,
          items: convertTarget.items,
          subtotal: convertTarget.subtotal,
          discountTotal: convertTarget.discountTotal ?? 0,
          tax: convertTarget.tax,
          total: convertTarget.total,
          notes: convertTarget.notes,
          warehouseId: convertWarehouseId || undefined,
          costCenterId: convertCostCenterId || undefined,
        },
      });
      toast({ type: 'success', title: 'تم تحويل العرض لأمر', description: `رقم الأمر: ${so.soNumber}` });
      setConvertTarget(null);
      setConvertWarehouseId('');
      setConvertCostCenterId('');
      navigate('/sales/orders');
    } catch (e) {
      setConvertError(toUserMessage(e, { fallback: 'فشل في تحويل العرض إلى أمر' }));
    }
  };

  const columns = [
    quotationColumnHelper.accessor('quoteNumber', {
      header: 'رقم العرض',
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-md font-semibold text-light-primary dark:text-dark-primary">
          <bdi dir="ltr">{info.getValue()}</bdi>
        </span>
      ),
    }),
    quotationColumnHelper.accessor((q) => customerName(q.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => (
        <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
          {info.getValue()}
        </span>
      ),
    }),
    quotationColumnHelper.display({
      id: 'items',
      header: 'الصنف',
      // E2/E7: secondary + free text → steps in at `lg` and is width-bounded so
      // one long product name cannot set the width of the whole table.
      meta: { className: 'hidden lg:table-cell' },
      cell: (info) => {
        const lines = info.row.original.items ?? [];
        const visibleLines = lines.slice(0, 2);
        const overflow = lines.length - visibleLines.length;
        return visibleLines.length > 0 ? (
          <span className="flex flex-col gap-0.5 font-warm-body text-warm-body-sm">
            {visibleLines.map((it) => (
              <span key={it.productId} title={`${it.productName} × ${it.quantity} ${it.unit}`} className="block max-w-[220px] truncate">
                <span className="font-medium">{it.productName}</span>
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so the separator migrates to the wrong side. It is
                    hidden from AT and the figure is isolated instead. */}
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </span>
            ))}
            {overflow > 0 && (
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">{`+${overflow} أصناف أخرى`}</span>
            )}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
    }),
    quotationColumnHelper.accessor('total', {
      header: 'الإجمالي',
      // D21: money column.
      meta: { className: 'text-end whitespace-nowrap tabular-nums' },
      cell: (info) => (
        <span className="font-warm-mono text-warm-mono-md font-semibold tabular-nums" dir="ltr">
          {fmtCurrency(info.getValue())}
        </span>
      ),
    }),
    quotationColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} className={QUOTATION_STATUS_PILL[info.getValue()] ?? ''} />,
    }),
    quotationColumnHelper.accessor((q) => toDateSafe(q.validUntil)?.getTime() ?? 0, {
      id: 'validUntil',
      header: 'صالح حتى',
      // D21: date column.
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
      cell: (info) => {
        const q = info.row.original;
        const validity = validityOf(q.validUntil);
        return (
          <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
            <bdi className="font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toDateSafe(q.validUntil)?.toLocaleDateString('ar-EG') ?? '-'}
            </bdi>
            {validity.state === 'expired' && (
              <span className="rounded bg-light-error-container px-1.5 py-0.5 font-warm-label text-[10px] text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
                منتهية الصلاحية
              </span>
            )}
            {validity.state === 'expiring' && (
              <span className="rounded bg-light-warning-container px-1.5 py-0.5 font-warm-label text-[10px] text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">{`تنتهي خلال ${validity.daysLeft} يوم`}</span>
            )}
            {validity.state === 'valid' && Number.isFinite(validity.daysLeft) && (
              <span className="rounded bg-light-success-container/60 px-1.5 py-0.5 font-warm-label text-[10px] text-light-on-success-container dark:bg-dark-success-container/60 dark:text-dark-on-success-container">
                ساري
              </span>
            )}
          </span>
        );
      },
    }),
    quotationColumnHelper.display({
      id: 'salesOrder',
      header: 'أمر البيع',
      meta: { className: 'hidden xl:table-cell' },
      cell: (info) => {
        const so = soByQuotationId.get(info.row.original.id);
        return so ? (
          <Link
            to="/sales/orders"
            className="whitespace-nowrap font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"
          >
            {so.soNumber}
          </Link>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
    }),
    quotationColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // The status-conditional actions stay in a COLUMN here (they are at most
      // two at once, and they carry status text like "منتهي الصلاحية"), but they
      // are given a real hit area and a keyboard focus ring.
      meta: { className: 'whitespace-nowrap' },
      cell: (info) => {
        const q = info.row.original;
        const validity = validityOf(q.validUntil);
        return (
          <span className="inline-flex flex-wrap items-center justify-end gap-1">
            {q.status === 'draft' && canWrite && (
              <button type="button" onClick={() => openQuotationForEdit(q)} className={cn(actionBase, actionOutline)}>
                <Pencil className="h-4 w-4" aria-hidden />
                تعديل
              </button>
            )}
            {q.status === 'draft' && canApprove && validity.state !== 'expired' && (
              <button
                type="button"
                onClick={() => handleApprove(q)}
                disabled={approveQuotation.isPending}
                className={cn(actionBase, actionSecondary)}
              >
                <Check className="h-4 w-4" aria-hidden />
                اعتماد
              </button>
            )}
            {q.status === 'approved' && canWrite && validity.state !== 'expired' && (
              <button
                type="button"
                onClick={() => {
                  setConvertTarget(q);
                  setConvertError(null);
                  setConvertWarehouseId(defaultWarehouseId ?? '');
                  setConvertCostCenterId('');
                }}
                className={cn(actionBase, actionPrimary)}
              >
                <Send className="h-4 w-4" aria-hidden />
                تحويل لأمر
              </button>
            )}
            {(q.status === 'draft' || q.status === 'approved') && validity.state === 'expired' && (
              <span className="font-warm-label text-[10px] text-light-error dark:text-dark-error">منتهي الصلاحية</span>
            )}
            {q.status === 'draft' && validity.state === 'expiring' && (
              <span className="font-warm-label text-[10px] text-light-warning dark:text-dark-warning">{`ينتهي خلال ${validity.daysLeft} يوم`}</span>
            )}
            {q.status !== 'draft' && q.status !== 'approved' && (
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
            )}
          </span>
        );
      },
    }),
  ];

  const table = useReactTable({
    data: filteredQuotations,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const rowCount = filteredQuotations.length;
  const filtering = !!search.trim() || statusFilter !== 'all';
  const isSaving = createQuotation.isPending || updateQuotation.isPending;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            عروض الأسعار
          </h1>
          <p className="mt-gutter-xs max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إعداد عروض الأسعار متعددة البنود، اعتمادها، وتحويلها إلى أوامر بيع
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => {
              resetQuotationForm();
              setCreateOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <Plus className="h-5 w-5" aria-hidden />
            عرض سعر جديد
          </button>
        )}
      </header>

      {/* Search & filter toolbar */}
      <section
        aria-label="البحث في عروض الأسعار"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[340px]">
          <Search className="pointer-events-none absolute start-gutter-md h-5 w-5 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden />
          <input
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث برقم العرض، العميل أو الصنف..."
            aria-label="بحث في عروض الأسعار"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-9 w-9 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-gutter-xs" role="group" aria-label="تصفية حسب الحالة">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setStatusFilter(f.value)}
              aria-pressed={statusFilter === f.value}
              className={cn(chipBase, statusFilter === f.value ? chipActive : chipIdle)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </section>

      {/* Content: skeleton → empty → table */}
      {isLoading ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل عروض الأسعار"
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
        </section>
      ) : isError ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-error-container bg-light-error-container/30 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/20">
          <h2 className="font-warm-headline text-warm-title-lg text-light-on-error-container dark:text-dark-on-error-container">
            تعذّر تحميل عروض الأسعار
          </h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            حدث خطأ أثناء قراءة البيانات — القائمة فارغة لأنها لم تُحمّل، وليست خالية فعلاً.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] items-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : rowCount === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Plus className="h-6 w-6" aria-hidden />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">
            {filtering ? 'لا توجد نتائج مطابقة' : 'لا توجد عروض أسعار بعد'}
          </h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {filtering
              ? 'لا توجد نتائج مطابقة للبحث أو التصفية الحالية.'
              : 'لا توجد عروض أسعار بعد. أنشئ عرض سعر جديداً للبدء.'}
          </p>
          {filtering && (
            <button
              type="button"
              onClick={() => {
                handleSearch('');
                setStatusFilter('all');
              }}
              className="mt-gutter-xs inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              مسح البحث والتصفية
            </button>
          )}
        </section>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] border-collapse text-start" aria-label="جدول عروض الأسعار">
              <caption className="sr-only">جدول عروض الأسعار</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(header.column.id);
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? (
                            <ChevronUp className="h-3 w-3 shrink-0" aria-hidden />
                          ) : sorted === 'desc' ? (
                            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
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
                            sticky &&
                              'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container text-start dark:border-dark-outline-variant dark:bg-dark-surface-container',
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
                    className="group bg-light-surface-container-lowest align-middle transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = isStickyColumn(cell.column.id);
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky &&
                              'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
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
        </section>
      )}

      <PaginationControls
        pageIndex={table.getState().pagination.pageIndex}
        pageCount={table.getPageCount()}
        totalItems={filteredQuotations.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

      {/* Create / edit quotation dialog */}
      <WarmDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) resetQuotationForm();
        }}
        title={editingQuotationId ? 'تعديل عرض السعر' : 'عرض سعر جديد'}
        description="اختر العميل ثم أضف بنداً أو أكثر مع الخصم والضريبة لكل سطر"
        isLoading={isSaving}
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                resetQuotationForm();
              }}
              disabled={isSaving}
              className={cn(actionBase, actionOutline)}
            >
              إلغاء
            </button>
            <button type="button" onClick={handleSave} disabled={isSaving} className={cn(actionBase, actionPrimary)}>
              {isSaving ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
              ) : (
                editingQuotationId ? 'حفظ المسودة' : 'إنشاء العرض'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
            <div className="md:col-span-2">
              <SelectField
                label="العميل"
                options={(customers ?? []).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))}
                value={form.customerId}
                onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                disabled={!!editingQuotationId}
                placeholder="اختر العميل"
                triggerClassName={warmTriggerClass}
              />
            </div>
            <TextField
              label="صالح حتى"
              type="date"
              value={form.validUntil}
              onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
              className={warmInputClass}
            />
          </div>

          {selectedCustomer && (selectedCustomer.creditLimit != null || selectedCustomer.paymentTerms) && (
            <p className="rounded-warm bg-light-surface-container-low px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
              {selectedCustomer.creditLimit != null && (
                <span>{`الحد الائتماني: ${fmtNum(selectedCustomer.creditLimit)}`}</span>
              )}
              {selectedCustomer.creditLimit != null && selectedCustomer.paymentTerms && <span> — </span>}
              {selectedCustomer.paymentTerms && (
                <span>شروط الدفع: {selectedCustomer.paymentTerms}</span>
              )}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <h3 className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">بنود عرض السعر</h3>
            <button type="button" onClick={addLine} className={cn(actionBase, actionOutline)}>
              <Plus className="h-4 w-4" aria-hidden />
              إضافة بند
            </button>
          </div>

          {form.lines.map((line, idx) => (
            <div
              key={idx}
              className="flex flex-col gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="w-8 shrink-0 font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{idx + 1}</span>
                <SelectField
                  label=""
                  ariaLabel="المنتج"
                  options={productOptions}
                  value={line.productId}
                  onChange={(e) => handleLineProductChange(idx, e.target.value)}
                  placeholder="اختر المنتج"
                  className="min-w-0 flex-1"
                  triggerClassName={warmTriggerClass}
                />
                <button
                  type="button"
                  onClick={() => removeLine(idx)}
                  disabled={form.lines.length <= 1}
                  className="ms-auto inline-flex h-11 w-11 items-center justify-center rounded-warm border border-light-outline-variant text-light-error transition-colors hover:bg-light-error-container/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-30 dark:border-dark-outline-variant dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-primary"
                  aria-label={`حذف السطر ${idx + 1}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <TextField
                  label="الكمية"
                  type="number"
                  min="1"
                  value={line.quantity}
                  onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                  className={warmInputClass}
                />
                <TextField
                  label={`سعر الوحدة (${currencySymbol})`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unitPrice}
                  onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                  className={warmInputClass}
                />
                <TextField
                  label="الخصم %"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={line.discountRate}
                  onChange={(e) => updateLine(idx, { discountRate: e.target.value, discountAmount: '' })}
                  placeholder="0"
                  className={warmInputClass}
                />
                <TextField
                  label="الضريبة %"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={line.taxRate}
                  onChange={(e) => updateLine(idx, { taxRate: e.target.value, taxAmount: '' })}
                  placeholder="0"
                  className={warmInputClass}
                />
              </div>
              {(line.discountAmount !== '' || line.taxAmount !== '') && (
                <div className="flex flex-wrap items-center gap-2 font-warm-body text-warm-body-sm">
                  {line.discountAmount !== '' && (
                    <span className="inline-flex items-center gap-1 rounded-warm bg-light-surface-container px-2 py-0.5 text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                      {`خصم ثابت: ${line.discountAmount}`}
                      <button
                        type="button"
                        onClick={() => updateLine(idx, { discountAmount: '' })}
                        aria-label="إزالة الخصم الثابت"
                        className="rounded-full px-1 text-light-error hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/30"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {line.taxAmount !== '' && (
                    <span className="inline-flex items-center gap-1 rounded-warm bg-light-surface-container px-2 py-0.5 text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                      {`ضريبة ثابتة: ${line.taxAmount}`}
                      <button
                        type="button"
                        onClick={() => updateLine(idx, { taxAmount: '' })}
                        aria-label="إزالة الضريبة الثابتة"
                        className="rounded-full px-1 text-light-error hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/30"
                      >
                        ×
                      </button>
                    </span>
                  )}
                </div>
              )}
              {line.productId && (
                <div className="space-y-0.5 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {!stockLoaded ? (
                    <p>تعذر عرض المخزون: بيانات الأرصدة غير محملة.</p>
                  ) : (() => {
                    const s = stockByProduct.get(line.productId);
                    if (!s) return <p>لا يوجد رصيد مخزني مسجل لهذا المنتج{stockPartial ? ' (حسب البيانات المحملة)' : ''} — تنبيه استرشادي فقط.</p>;
                    const qty = Number(line.quantity) || 0;
                    return (
                      <p>
                        المخزون: المتاح <bdi>{fmtNum(s.available)}</bdi> / الإجمالي <bdi>{fmtNum(s.onHand)}</bdi>{stockPartial ? ' (حسب البيانات المحملة)' : ''}
                        {qty > s.available && (
                          <span className="text-light-warning dark:text-dark-warning">{` — تنبيه: الكمية المطلوبة (${fmtNum(qty)}) تتجاوز المتاح — استرشادي فقط ولا يمنع الحفظ.`}</span>
                        )}
                      </p>
                    );
                  })()}
                  {!priceListEntries ? (
                    <p>تعذر عرض سعر القائمة: بيانات قوائم الأسعار غير محملة.</p>
                  ) : !form.customerId ? (
                    <p>اختر العميل لعرض سعر القائمة المطبق.</p>
                  ) : (() => {
                    const hint = priceHintOf(form.customerId, line.productId);
                    if (!hint) return <p>لا يوجد سعر خاص سارٍ — سيُستخدم سعر المنتج.</p>;
                    const entered = Number(line.unitPrice);
                    const differs = Number.isFinite(entered) && Math.abs(entered - hint.price) > 0.005;
                    return (
                      <div className="space-y-1">
                        <p>
                          سعر القائمة ({hint.source}): <bdi>{`${fmtNum(hint.price)} ${hint.currency ?? ''}`}</bdi> — سارٍ الآن
                          {differs && <span className="text-light-warning dark:text-dark-warning"> — يختلف عن السعر المدخل.</span>}
                        </p>
                        {differs && (
                          <TextField
                            label="سبب تجاوز سعر القائمة"
                            value={line.priceListOverrideReason}
                            onChange={(e) => updateLine(idx, { priceListOverrideReason: e.target.value })}
                            placeholder="مطلوب لحفظ السعر المختلف"
                            className={cn(warmInputClass, 'border-light-warning/60 dark:border-dark-warning/60')}
                          />
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          ))}

          {/* Totals preview */}
          <div className="grid grid-cols-2 gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md sm:grid-cols-4 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            {preview ? (
              <>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">المجموع الفرعي</div>
                  <div className="font-warm-mono text-warm-title-sm tabular-nums" dir="ltr">{fmtCurrency(preview.subtotal)}</div>
                </div>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">إجمالي الخصم</div>
                  <div className="font-warm-mono text-warm-title-sm tabular-nums text-light-warning dark:text-dark-warning" dir="ltr">{fmtCurrency(preview.discountTotal)}</div>
                </div>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">الضريبة</div>
                  <div className="font-warm-mono text-warm-title-sm tabular-nums" dir="ltr">{fmtCurrency(preview.tax)}</div>
                </div>
                <div>
                  <div className="font-warm-label text-warm-label-sm text-light-primary dark:text-dark-primary">الإجمالي النهائي</div>
                  <div className="font-warm-mono text-warm-title-md font-semibold tabular-nums text-light-primary dark:text-dark-primary" dir="ltr">{fmtCurrency(preview.total)}</div>
                </div>
              </>
            ) : (
              <p className="col-span-full font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                اختر منتجاً وأدخل الكمية لعرض الإجمالي.
              </p>
            )}
          </div>

          <TextField
            label="ملاحظات"
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            placeholder="ملاحظات (اختياري)"
            className={warmInputClass}
          />

          {formError && (
            <p role="alert" className="rounded-warm bg-light-error-container/50 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:bg-dark-error-container/50 dark:text-dark-on-error-container">
              {formError}
            </p>
          )}
        </div>
      </WarmDialog>

      {/* Convert to sales order dialog */}
      <WarmDialog
        open={!!convertTarget}
        onOpenChange={(open) => {
          if (!open) {
            setConvertTarget(null);
            setConvertWarehouseId('');
            setConvertCostCenterId('');
          }
        }}
        title="تحويل عرض السعر لأمر بيع"
        isLoading={convertToOrder.isPending}
        maxWidthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setConvertTarget(null);
                setConvertWarehouseId('');
                setConvertCostCenterId('');
              }}
              disabled={convertToOrder.isPending}
              className={cn(actionBase, actionOutline)}
            >
              إلغاء
            </button>
            <button
              type="button"
              onClick={handleConvert}
              disabled={convertToOrder.isPending}
              className={cn(actionBase, actionSecondary)}
            >
              {convertToOrder.isPending ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden />
              ) : (
                'تأكيد التحويل لأمر بيع'
              )}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-gutter-md">
          <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
            {`سيتم إنشاء أمر بيع بحالة قيد الانتظار من العرض ${convertTarget?.quoteNumber ?? ''}. هل تريد المتابعة؟`}
          </p>
          {convertTarget && (
            <div className="flex flex-col gap-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">العميل: </span><span className="font-medium">{customerName(convertTarget.customerId)}</span></p>
              {(convertTarget.items ?? []).map((it, idx) => (
                <p key={`${it.productId}-${idx}`} className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {it.productName} × {it.quantity} {it.unit} — {fmtCurrency(it.totalPrice)}
                  {(it.discountAmount ?? 0) > 0 && (
                    <span> (خصم {fmtCurrency(it.discountAmount!)})</span>
                  )}
                  {(it.taxAmount ?? 0) > 0 && (
                    <span> + ضريبة {fmtCurrency(it.taxAmount!)}</span>
                  )}
                </p>
              ))}
              <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي الفرعي: </span><span className="font-medium">{fmtCurrency(convertTarget.subtotal)}</span></p>
              {(convertTarget.discountTotal ?? 0) > 0 && (
                <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الخصم: </span><span className="font-medium">{fmtCurrency(convertTarget.discountTotal!)}</span></p>
              )}
              {convertTarget.tax > 0 && (
                <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الضريبة: </span><span className="font-medium">{fmtCurrency(convertTarget.tax)}</span></p>
              )}
              <p><span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الإجمالي: </span><span className="font-semibold">{fmtCurrency(convertTarget.total)}</span></p>
              <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صالح حتى: {toDateSafe(convertTarget.validUntil)?.toLocaleDateString('ar-EG') ?? '-'}
                {validityOf(convertTarget.validUntil).state === 'expired' && (
                  <span className="ms-2 font-medium text-light-error dark:text-dark-error">تنبيه: العرض منتهي الصلاحية</span>
                )}
                {validityOf(convertTarget.validUntil).state === 'expiring' && (
                  <span className="ms-2 font-medium text-light-warning dark:text-dark-warning">تنبيه: ينتهي خلال {validityOf(convertTarget.validUntil).daysLeft} يوم</span>
                )}
              </p>
            </div>
          )}
          <SelectField
            label="المستودع"
            value={convertWarehouseId}
            onChange={(e) => setConvertWarehouseId(e.target.value)}
            options={Array.from(warehousesMap, ([id, w]) => warehouseOption({ id, code: w.code, name: w.name }))}
            placeholder="اختر المستودع"
            triggerClassName={warmTriggerClass}
          />
          <SelectField
            label="مركز التكلفة"
            value={convertCostCenterId}
            onChange={(e) => setConvertCostCenterId(e.target.value)}
            options={costCenterOptions}
            onSearchChange={setCostCenterSearch}
            placeholder="اختر مركز التكلفة (اختياري)"
            triggerClassName={warmTriggerClass}
          />
          {convertError && (
            <p role="alert" className="rounded-warm bg-light-error-container/50 px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-error-container dark:bg-dark-error-container/50 dark:text-dark-on-error-container">
              {convertError}
            </p>
          )}
        </div>
      </WarmDialog>
    </div>
  );
}
