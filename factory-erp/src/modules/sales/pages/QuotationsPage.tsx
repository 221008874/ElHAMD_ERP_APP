import { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { addDays } from 'date-fns';
import { useSalesQuotations, useSalesOrders, useSalesCustomers, useCreateQuotation, useUpdateQuotation, useApproveQuotation, useConvertToOrder } from '../hooks/useSales';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useProductList } from '../../../hooks/useProducts';
import { useStockLevelList } from '../../inventory/hooks/useInventory';
import { usePriceLists } from '../hooks/usePriceLists';
import { useReferenceData, useWarehousesMap } from '../../../hooks/useReferenceData';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { useSelectedReferences } from '../../../hooks/useReferenceOptions';
import { costCenterService } from '../../../services/CostCenterService';
import { customerOption, productOption, costCenterOption, warehouseOption } from '../../../lib/selectLabels';
import { toDateSafe, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { useFormatCurrency, useCurrencySymbol } from '../../../hooks/useCurrencySymbol';
import type { Quotation, QuotationItem } from '../../../types/firebase/quotations';
import { computeQuotationTotals } from '../../../services/SalesService';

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
  taxRate: string;
  priceListOverrideReason: string;
}

const emptyLine = (): QuoteFormLine => ({
  productId: '',
  quantity: '1',
  unitPrice: '0',
  discountRate: '',
  taxRate: '',
  priceListOverrideReason: '',
});

const emptyForm = () => ({
  customerId: '',
  lines: [emptyLine()],
  validUntil: addDays(new Date(), 30).toISOString().slice(0, 10),
  notes: '',
});

export default function QuotationsPage() {
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { data: quotations, isLoading } = useSalesQuotations();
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
        taxRate: item.taxRate == null ? '' : String(item.taxRate),
        priceListOverrideReason: item.priceListOverrideReason ?? '',
      })),
      validUntil: dateInputValue(quotation.validUntil),
      notes: quotation.notes ?? '',
    });
    setFormError(null);
    setCreateOpen(true);
  }, [setCreateOpen]);

  const filteredQuotations = useMemo(() => {
    const list = quotations ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((q) =>
      [q.quoteNumber, q.customerId, q.status]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [quotations, search]);

  const productOptions = useMemo(
    () =>
      (productsData?.data ?? [])
        .filter((p) => p.isActive)
        .map((p) => productOption(p)),
    [productsData],
  );

  const activeProducts = useMemo(
    () => (productsData?.data ?? []).filter((p) => p.isActive),
    [productsData],
  );

  const productById = useMemo(
    () => new Map(activeProducts.map((p) => [p.id, p])),
    [activeProducts],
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
            taxRate: l.taxRate === '' ? undefined : Number(l.taxRate),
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
    const filled = form.lines.filter((l) => l.productId);
    if (filled.length === 0) {
      setFormError('أضف صنفاً واحداً على الأقل');
      return;
    }
    for (let i = 0; i < filled.length; i++) {
      const line = filled[i]!;
      if (!productById.has(line.productId)) {
        setFormError(`تعذر العثور على المنتج في السطر ${i + 1}`);
        return;
      }
      if ((Number(line.quantity) || 0) <= 0) {
        setFormError(`الكمية في السطر ${i + 1} يجب أن تكون أكبر من صفر`);
        return;
      }
      const listPrice = priceHintOf(form.customerId, line.productId)?.price;
      if (
        listPrice != null
        && Math.abs((Number(line.unitPrice) || 0) - listPrice) > 0.005
        && !line.priceListOverrideReason.trim()
      ) {
        setFormError(`سبب تجاوز سعر القائمة مطلوب في السطر ${i + 1}`);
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل اعتماد عرض السعر.' });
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
      cell: (info) => <span className="font-medium">{info.getValue()}</span>,
    }),
    quotationColumnHelper.accessor((q) => customerName(q.customerId), {
      id: 'customer',
      header: 'العميل',
      cell: (info) => info.getValue(),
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
          <span className="flex flex-col gap-0.5 text-xs">
            {visibleLines.map((it) => (
              <span key={it.productId} title={`${it.productName} × ${it.quantity} ${it.unit}`} className="block max-w-[220px] truncate">
                <span className="font-medium">{it.productName}</span>
                {/* C11: `×` is bidi-neutral between an Arabic name and a Latin
                    numeral, so the separator migrates to the wrong side. It is
                    hidden from AT and the figure is isolated instead. */}
                <span className="text-muted-foreground" aria-hidden="true"> × </span>
                <bdi>{`${it.quantity} ${it.unit}`}</bdi>
              </span>
            ))}
            {overflow > 0 && (
              <span className="text-muted-foreground">{`+${overflow} أصناف أخرى`}</span>
            )}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    quotationColumnHelper.accessor('total', {
      header: 'الإجمالي',
      // D21: money column.
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
      cell: (info) => fmtCurrency(info.getValue()),
    }),
    quotationColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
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
          <span className="whitespace-nowrap text-muted-foreground">
            <bdi>{toDateSafe(q.validUntil)?.toLocaleDateString('ar-EG') ?? '-'}</bdi>
            {validity.state === 'expired' && (
              <span className="ms-2 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-800 dark:bg-red-950/50 dark:text-red-200">منتهية الصلاحية</span>
            )}
            {validity.state === 'expiring' && (
              <span className="ms-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">{`تنتهي خلال ${validity.daysLeft} يوم`}</span>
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
          <Link to="/sales/orders" className="whitespace-nowrap text-xs text-primary hover:underline">{so.soNumber}</Link>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    quotationColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      // The status-conditional actions stay in a COLUMN here (they are at most
      // two at once, and they carry status text like "منتهي الصلاحية"), but they
      // are given a real hit area and a keyboard focus ring, which the bare
      // `text-xs hover:underline` links had neither of.
      cell: (info) => {
        const q = info.row.original;
        const validity = validityOf(q.validUntil);
        return (
          <span className="inline-flex flex-col items-start gap-1">
            {q.status === 'draft' && canWrite && (
              <button
                onClick={() => openQuotationForEdit(q)}
                className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
              >
                تعديل
              </button>
            )}
            {q.status === 'draft' && canApprove && validity.state !== 'expired' && (
              <button
                onClick={() => handleApprove(q)}
                disabled={approveQuotation.isPending}
                className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-emerald-700 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-0 dark:text-emerald-400"
              >
                اعتماد
              </button>
            )}
            {q.status === 'approved' && canWrite && validity.state !== 'expired' && (
              <button
                onClick={() => {
                  setConvertTarget(q);
                  setConvertError(null);
                  setConvertWarehouseId(defaultWarehouseId ?? '');
                  setConvertCostCenterId('');
                }}
                className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-blue-600 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-400"
              >
                تحويل لأمر
              </button>
            )}
            {(q.status === 'draft' || q.status === 'approved') && validity.state === 'expired' && (
              <span className="text-[10px] text-red-600 dark:text-red-400">منتهي الصلاحية</span>
            )}
            {q.status === 'draft' && validity.state === 'expiring' && (
              <span className="text-[10px] text-amber-700 dark:text-amber-400">{`ينتهي خلال ${validity.daysLeft} يوم`}</span>
            )}
            {q.status !== 'draft' && q.status !== 'approved' && (
              <span className="text-xs text-muted-foreground">-</span>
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

  return (
    <EntityPageLayout
      title="عروض الأسعار"
      description="إنشاء ومتابعة عروض الأسعار"
      actions={
        canWrite && (
          <button
            onClick={() => {
              resetQuotationForm();
              setCreateOpen(true);
            }}
            className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            + عرض سعر جديد
          </button>
        )
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في عروض الأسعار..."
      />
      <DataTable
        table={table}
        isLoading={isLoading}
        ariaLabel="جدول عروض الأسعار"
        emptyMessage={search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد عروض أسعار بعد.'}
        enableColumnResizing
      />
      <PaginationControls
        pageIndex={table.getState().pagination.pageIndex}
        pageCount={table.getPageCount()}
        totalItems={filteredQuotations.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

      <FormDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) resetQuotationForm();
        }}
        title={editingQuotationId ? 'تعديل عرض السعر' : 'عرض سعر جديد'}
        description="اختر العميل ثم أضف بنداً أو أكثر مع الخصم والضريبة لكل سطر"
        onSave={handleSave}
        saveLabel={editingQuotationId ? 'حفظ المسودة' : 'إنشاء العرض'}
        isLoading={createQuotation.isPending || updateQuotation.isPending}
        error={formError}
      >
        <SelectField
          label="العميل"
          options={(customers ?? []).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))}
          value={form.customerId}
          onChange={(e) => setForm({ ...form, customerId: e.target.value })}
          disabled={!!editingQuotationId}
          placeholder="اختر العميل"
        />
        {selectedCustomer && (selectedCustomer.creditLimit != null || selectedCustomer.paymentTerms) && (
          <p className="rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {selectedCustomer.creditLimit != null && (
              <span>{`الحد الائتماني: ${fmtNum(selectedCustomer.creditLimit)}`}</span>
            )}
            {selectedCustomer.creditLimit != null && selectedCustomer.paymentTerms && <span> — </span>}
            {selectedCustomer.paymentTerms && (
              <span>شروط الدفع: {selectedCustomer.paymentTerms}</span>
            )}
          </p>
        )}
        {form.lines.map((line, idx) => (
          <div key={idx} className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-3">
            {/* `min-w-0 flex-1` on the picker container (it already carries
                `min-w-0`; `flex-1` is what lets it actually shrink) and
                `flex-wrap` so the 32px index, the picker and the delete button
                reflow instead of overflowing a 240px dialog body.
                C8: `ms-auto`, not `ml-auto` — `ml` is the RIGHT edge in RTL, so
                the delete button landed on the same edge as the first field. */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground">{idx + 1}</span>
              <SelectField
                label=""
                ariaLabel="المنتج"
                options={productOptions}
                value={line.productId}
                onChange={(e) => handleLineProductChange(idx, e.target.value)}
                placeholder="اختر المنتج"
                className="min-w-0 flex-1"
              />
              <button
                type="button"
                onClick={() => removeLine(idx)}
                disabled={form.lines.length <= 1}
                className="ms-auto inline-flex h-10 w-10 items-center justify-center rounded-md text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30"
                aria-label={`حذف السطر ${idx + 1}`}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <TextField
                label="الكمية"
                type="number"
                min="1"
                value={line.quantity}
                onChange={(e) => updateLine(idx, { quantity: e.target.value })}
              />
              <TextField
                label={`سعر الوحدة (${currencySymbol})`}
                type="number"
                min="0"
                step="0.01"
                value={line.unitPrice}
                onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
              />
              <TextField
                label="الخصم %"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={line.discountRate}
                onChange={(e) => updateLine(idx, { discountRate: e.target.value })}
                placeholder="0"
              />
              <TextField
                label="الضريبة %"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={line.taxRate}
                onChange={(e) => updateLine(idx, { taxRate: e.target.value })}
                placeholder="0"
              />
            </div>
            {line.productId && (
              <div className="space-y-0.5 text-[11px] text-muted-foreground">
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
                        <span>{` — تنبيه: الكمية المطلوبة (${fmtNum(qty)}) تتجاوز المتاح — استرشادي فقط ولا يمنع الحفظ.`}</span>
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
                        {differs && <span> — يختلف عن السعر المدخل.</span>}
                      </p>
                      {differs && (
                        <TextField
                          label="سبب تجاوز سعر القائمة"
                          value={line.priceListOverrideReason}
                          onChange={(e) => updateLine(idx, { priceListOverrideReason: e.target.value })}
                          placeholder="مطلوب لحفظ السعر المختلف"
                        />
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={addLine}
          className="text-sm text-primary hover:underline"
        >
          + إضافة بند
        </button>
        <div className="space-y-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
          {preview ? (
            <>
              <p><span className="text-muted-foreground">الإجمالي الفرعي: </span><span className="font-medium">{fmtCurrency(preview.subtotal)}</span></p>
              <p><span className="text-muted-foreground">الخصم: </span><span className="font-medium">{fmtCurrency(preview.discountTotal)}</span></p>
              <p><span className="text-muted-foreground">الضريبة: </span><span className="font-medium">{fmtCurrency(preview.tax)}</span></p>
              <p><span className="text-muted-foreground">الإجمالي: </span><span className="font-semibold">{fmtCurrency(preview.total)}</span></p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">اختر منتجاً وأدخل الكمية لعرض الإجمالي.</p>
          )}
        </div>
        <TextField
          label="صالح حتى"
          type="date"
          value={form.validUntil}
          onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
        />
        <TextField
          label="ملاحظات"
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
          placeholder="ملاحظات (اختياري)"
        />
      </FormDialog>

      <ConfirmDialog
        open={!!convertTarget}
        onOpenChange={(open) => {
          if (!open) {
            setConvertTarget(null);
            setConvertWarehouseId('');
            setConvertCostCenterId('');
          }
        }}
        title="تحويل العرض إلى أمر بيع"
        description={`سيتم إنشاء أمر بيع بحالة قيد الانتظار من العرض ${convertTarget?.quoteNumber ?? ''}. هل تريد المتابعة؟`}
        confirmLabel="تحويل"
        onConfirm={handleConvert}
        isLoading={convertToOrder.isPending}
      >
        {convertTarget && (
          <div className="mb-4 space-y-1 rounded-md border bg-muted/30 px-3 py-2 text-sm">
            <p><span className="text-muted-foreground">العميل: </span><span className="font-medium">{customerName(convertTarget.customerId)}</span></p>
            {(convertTarget.items ?? []).map((it, idx) => (
              <p key={`${it.productId}-${idx}`} className="text-xs text-muted-foreground">
                {it.productName} × {it.quantity} {it.unit} — {fmtCurrency(it.totalPrice)}
                {(it.discountAmount ?? 0) > 0 && (
                  <span> (خصم {fmtCurrency(it.discountAmount!)})</span>
                )}
                {(it.taxAmount ?? 0) > 0 && (
                  <span> + ضريبة {fmtCurrency(it.taxAmount!)}</span>
                )}
              </p>
            ))}
            <p><span className="text-muted-foreground">الإجمالي الفرعي: </span><span className="font-medium">{fmtCurrency(convertTarget.subtotal)}</span></p>
            {(convertTarget.discountTotal ?? 0) > 0 && (
              <p><span className="text-muted-foreground">الخصم: </span><span className="font-medium">{fmtCurrency(convertTarget.discountTotal!)}</span></p>
            )}
            {convertTarget.tax > 0 && (
              <p><span className="text-muted-foreground">الضريبة: </span><span className="font-medium">{fmtCurrency(convertTarget.tax)}</span></p>
            )}
            <p><span className="text-muted-foreground">الإجمالي: </span><span className="font-semibold">{fmtCurrency(convertTarget.total)}</span></p>
            <p className="text-xs text-muted-foreground">
              صالح حتى: {toDateSafe(convertTarget.validUntil)?.toLocaleDateString('ar-EG') ?? '-'}
              {validityOf(convertTarget.validUntil).state === 'expired' && (
                <span className="ms-2 font-medium text-red-600">تنبيه: العرض منتهي الصلاحية</span>
              )}
              {validityOf(convertTarget.validUntil).state === 'expiring' && (
                <span className="ms-2 font-medium text-amber-700">تنبيه: ينتهي خلال {validityOf(convertTarget.validUntil).daysLeft} يوم</span>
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
        />
        <SelectField
          label="Cost Center"
          value={convertCostCenterId}
          onChange={(e) => setConvertCostCenterId(e.target.value)}
          options={costCenterOptions}
          onSearchChange={setCostCenterSearch}
          placeholder="اختر مركز التكلفة (اختياري)"
        />
        {convertError && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{convertError}</p>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
