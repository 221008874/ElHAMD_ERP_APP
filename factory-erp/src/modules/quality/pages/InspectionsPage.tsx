import { useMemo, useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useInspectionList, useCreateInspection, useStartInspection, useCompleteInspection, useCancelInspection } from '../hooks/useQuality';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList } from '../../../hooks/useProducts';
import { useUserList } from '../../../hooks/useUsers';
import { useLotList, useSerialNumberList } from '../../inventory/hooks/useInventory';
import { useProductionOrderList } from '../../production/hooks/useProduction';
import { useGoodsReceiptList } from '../../procurement/hooks/useProcurement';
import { productOption, lotOption, serialOption, productionOrderOption, goodsReceiptOption } from '../../../lib/selectLabels';
import { fmtDateShort, fmtNum, fmtPct } from '../../../lib/arLocale';
import type { QualityInspection, InspectionResult } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

const inspectionTypeOptions = [
  { value: 'incoming', label: 'وارد' },
  { value: 'in_process', label: 'قيد المعالجة' },
  { value: 'final', label: 'نهائي' },
  { value: 'periodic', label: 'دوري' },
  { value: 'customer_return', label: 'مرتجع عميل' },
];

const referenceTypeOptions = [
  { value: 'manual', label: 'يدوي' },
  { value: 'stock_lot', label: 'دفعة مخزون' },
  { value: 'serial_number', label: 'رقم تسلسلي' },
  { value: 'production_order', label: 'أمر إنتاج' },
  { value: 'purchase_receipt', label: 'استلام شراء' },
];

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'scheduled', label: 'مجدول' },
  { value: 'in_progress', label: 'قيد التنفيذ' },
  { value: 'completed', label: 'مكتمل' },
  { value: 'cancelled', label: 'ملغي' },
];

const inspectionColumnHelper = createColumnHelper<QualityInspection>();

export default function InspectionsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('quality:write');
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link readers: seed existing filter state from
  // the URL only (?status= / ?type=); absent or unknown values keep defaults.
  const [statusFilter, setStatusFilter] = useState(() => {
    const v = searchParams.get('status') ?? '';
    return statusFilters.some((o) => o.value === v) ? v : '';
  });
  const [typeFilter, setTypeFilter] = useState(() => {
    const v = searchParams.get('type') ?? '';
    return inspectionTypeOptions.some((o) => o.value === v) ? v : '';
  });
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [form, setForm] = useState({
    inspectionType: 'incoming',
    referenceType: 'manual' as QualityInspection['referenceType'],
    referenceId: '',
    productCode: '',
    productName: '',
    productId: '',
    lotNumber: '',
    serialNumber: '',
    inspectorName: '',
    inspectorId: '',
    scheduledDate: new Date().toISOString().slice(0, 10),
    inspectedQuantity: '',
    checkParameter: '',
    checkExpected: '',
    toleranceLower: '',
    toleranceUpper: '',
  });
  const [formError, setFormError] = useState('');
  const [completeTarget, setCompleteTarget] = useState<{ inspection: QualityInspection; result: InspectionResult } | null>(null);
  const [completeNotes, setCompleteNotes] = useState('');
  const [cancelTarget, setCancelTarget] = useState<QualityInspection | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });

  const { data: productList } = useProductList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const userOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختر الفاحص' }, ...rows.map((u) => ({ value: u.id, label: u.displayName }))];
  }, [userList]);

  const handleInspectorPick = (userId: string) => {
    const u = (userList?.data ?? []).find((x) => x.id === userId);
    setForm((f) => ({ ...f, inspectorId: userId, inspectorName: u?.displayName ?? '' }));
  };  const { data: lotList } = useLotList({ limit: 500 });
  const { data: serialList } = useSerialNumberList({ limit: 500 });
  const { data: orderList } = useProductionOrderList({ pageSize: 500 });
  const { data: grList } = useGoodsReceiptList({ pageSize: 500 });

  const productOptions = useMemo(() => {
    const rows = productList?.data ?? [];
    return [{ value: '', label: 'اختر المنتج' }, ...rows.map((p) => productOption(p))];
  }, [productList]);

  // Reference picker options follow the chosen reference type; the stored
  // value is always the document id (free text only for manual references).
  const referenceOptions = useMemo(() => {
    const productNameOf = (id: string) => (productList?.data ?? []).find((p) => p.id === id)?.name ?? '';
    switch (form.referenceType) {
      case 'stock_lot':
        return [{ value: '', label: 'اختر الدفعة' }, ...(lotList?.data ?? []).map((l) => lotOption({ lotNumber: l.lotNumber, availableQuantity: l.availableQuantity, unitOfMeasure: l.unitOfMeasure }, productNameOf(l.productId), l.id))];
      case 'serial_number':
        return [{ value: '', label: 'اختر الرقم التسلسلي' }, ...(serialList?.data ?? []).map((s) => serialOption({ id: s.id, serialNumber: s.serialNumber, status: s.status }, s.productName ?? productNameOf(s.productId)))];
      case 'production_order':
        return [{ value: '', label: 'اختر أمر الإنتاج' }, ...(orderList?.data ?? []).map((o) => productionOrderOption({ id: o.id, orderNumber: o.orderNumber, quantity: o.quantity, status: o.status }, productNameOf(o.productId)))];
      case 'purchase_receipt':
        return [{ value: '', label: 'اختر الاستلام' }, ...(grList?.data ?? []).map((g) => goodsReceiptOption({ id: g.id, grNumber: g.grNumber, itemsCount: g.items?.length }))];
      default:
        return [];
    }
  }, [form.referenceType, lotList, serialList, orderList, grList, productList]);

  const handleProductPick = (productId: string) => {
    const p = (productList?.data ?? []).find((x) => x.id === productId);
    setForm((f) => ({ ...f, productId, productCode: p?.code ?? '', productName: p?.name ?? '' }));
  };

  // Display-only lookup: document id -> human reference label, from already-loaded lists.
  const referenceDisplayById = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of lotList?.data ?? []) m.set(l.id, l.lotNumber);
    for (const s of serialList?.data ?? []) m.set(s.id, s.serialNumber);
    for (const o of orderList?.data ?? []) m.set(o.id, o.orderNumber);
    for (const g of grList?.data ?? []) m.set(g.id, g.grNumber);
    return m;
  }, [lotList, serialList, orderList, grList]);

  const referenceTypeLabel = (t: QualityInspection['referenceType']) =>
    referenceTypeOptions.find((r) => r.value === t)?.label ?? t;

  // Display-only warning data: the reference's product(s) vs the chosen product.
  // Compares already-loaded option data only; the form stays submittable.
  const referenceProductIds = useMemo(() => {
    if (!form.referenceId) return [] as string[];
    switch (form.referenceType) {
      case 'stock_lot':
        return [(lotList?.data ?? []).find((l) => l.id === form.referenceId)?.productId ?? ''].filter(Boolean);
      case 'serial_number':
        return [(serialList?.data ?? []).find((s) => s.id === form.referenceId)?.productId ?? ''].filter(Boolean);
      case 'production_order':
        return [(orderList?.data ?? []).find((o) => o.id === form.referenceId)?.productId ?? ''].filter(Boolean);
      case 'purchase_receipt':
        return [...new Set((grList?.data ?? []).find((g) => g.id === form.referenceId)?.items?.map((i) => i.productId) ?? [])];
      default:
        return [] as string[];
    }
   }, [form.referenceType, form.referenceId, lotList, serialList, orderList, grList]);
   // Memo to get the reference object based on type and id
   const referenceData = useMemo(() => {
     if (!form.referenceId) return null;
     switch (form.referenceType) {
       case 'stock_lot':
         return (lotList?.data ?? []).find((l) => l.id === form.referenceId) ?? null;
       case 'serial_number':
         return (serialList?.data ?? []).find((s) => s.id === form.referenceId) ?? null;
       case 'production_order':
         return (orderList?.data ?? []).find((o) => o.id === form.referenceId) ?? null;
       case 'purchase_receipt':
         return (grList?.data ?? []).find((g) => g.id === form.referenceId) ?? null;
       default:
         return null;
     }
   }, [form.referenceType, form.referenceId, lotList, serialList, orderList, grList]);
    // Helper to get product details by productId
    const getProductDetails = useCallback((productId: string) => {
      const p = (productList?.data ?? []).find((x) => x.id === productId);
      return {
        productId: p?.id ?? '',
        productCode: p?.code ?? '',
        productName: p?.name ?? '',
      };
    }, [productList]);
    const productMismatch = !!form.productId && referenceProductIds.length > 0 && !referenceProductIds.includes(form.productId);

    // C-09: Auto-fill product, lot, serial, and quantity from selected reference
    useEffect(() => {
      if (!form.referenceId || !referenceData) return;
      const ref = referenceData;
      let productId = '';
      let lotNumber = '';
      let serialNumber = '';
      let inspectedQty = '';
      switch (form.referenceType) {
        case 'stock_lot': {
          const lot = ref as { productId?: string; lotNumber?: string; availableQuantity?: number };
          productId = lot.productId ?? '';
          lotNumber = lot.lotNumber ?? '';
          if (lot.availableQuantity != null) inspectedQty = String(lot.availableQuantity);
          break;
        }
        case 'serial_number': {
          const serial = ref as { productId?: string; serialNumber?: string };
          productId = serial.productId ?? '';
          serialNumber = serial.serialNumber ?? '';
          inspectedQty = '1';
          break;
        }
        case 'production_order': {
          const order = ref as { productId?: string; quantity?: number };
          productId = order.productId ?? '';
          if (order.quantity != null) inspectedQty = String(order.quantity);
          break;
        }
        case 'purchase_receipt': {
          const gr = ref as { items?: Array<{ productId?: string; quantity?: number }> };
          const firstItem = gr.items?.[0];
          if (firstItem) {
            productId = firstItem.productId ?? '';
            if (firstItem.quantity != null) inspectedQty = String(firstItem.quantity);
          }
          break;
        }
      }
      if (productId) {
        const prod = getProductDetails(productId);
        setForm((f) => ({
          ...f,
          productId: prod.productId,
          productCode: prod.productCode,
          productName: prod.productName,
          lotNumber: lotNumber || f.lotNumber,
          serialNumber: serialNumber || f.serialNumber,
          inspectedQuantity: inspectedQty || f.inspectedQuantity,
        }));
      }
    }, [form.referenceId, form.referenceType, referenceData, getProductDetails]);

  const { data: inspections, isLoading } = useInspectionList({
    status: statusFilter || undefined,
    inspectionType: typeFilter || undefined,
  });

  const createMutation = useCreateInspection();
  const startMutation = useStartInspection();
  const completeMutation = useCompleteInspection();
  const cancelMutation = useCancelInspection();

  const handleCreate = async () => {
    if (!form.productCode || !form.productName || !form.inspectorName || !form.inspectedQuantity) {
      setFormError('المنتج والفحص والكمية مطلوبة');
      return;
    }
    try {
      await createMutation.mutateAsync({
        inspectionType: form.inspectionType as QualityInspection['inspectionType'],
        referenceType: form.referenceType,
        referenceId: form.referenceId || '',
        productId: form.productId || form.productCode,
        productCode: form.productCode,
        productName: form.productName,
        lotNumber: form.lotNumber || undefined,
        serialNumber: form.serialNumber || undefined,
        inspectorId: form.inspectorId || form.inspectorName,
        inspectorName: form.inspectorName,
        scheduledDate: new Date(form.scheduledDate),
        inspectedQuantity: Number(form.inspectedQuantity),
        checks: form.checkParameter
          ? [{
              parameter: form.checkParameter,
              expectedValue: form.checkExpected,
              toleranceLower: form.toleranceLower ? Number(form.toleranceLower) : undefined,
              toleranceUpper: form.toleranceUpper ? Number(form.toleranceUpper) : undefined,
            }]
          : [],
      });
      setFormOpen(false);
      setForm({ inspectionType: 'incoming', referenceType: 'manual', referenceId: '', productCode: '', productName: '', productId: '', lotNumber: '', serialNumber: '', inspectorName: '', inspectorId: '', scheduledDate: new Date().toISOString().slice(0, 10), inspectedQuantity: '', checkParameter: '', checkExpected: '', toleranceLower: '', toleranceUpper: '' });
    } catch {
      setFormError('فشل في إنشاء الفحص');
    }
  };

  const handleConfirmComplete = async () => {
    if (!completeTarget) return;
    const { inspection, result } = completeTarget;
    const passedQty = result === 'pass' ? inspection.inspectedQuantity : 0;
    const failedQty = result === 'fail' ? inspection.inspectedQuantity : 0;
    const holdQty = result === 'conditional' ? inspection.inspectedQuantity : 0;
    try {
      await completeMutation.mutateAsync({
        id: inspection.id,
        result,
        checks: inspection.checks.map((c) => ({ ...c })),
        passedQuantity: passedQty,
        failedQuantity: failedQty,
        holdQuantity: holdQty,
        notes: completeNotes.trim() || undefined,
      });
      setCompleteTarget(null);
      setCompleteNotes('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إتمام الفحص.' }) });
    }
  };

  const columns = [
    inspectionColumnHelper.accessor('inspectionNumber', {
      header: 'رقم الفحص',
      // C13: a Latin inspection number in an RTL cell — isolated so the bidi
      // algorithm cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-medium">{info.getValue()}</bdi>,
    }),
    inspectionColumnHelper.accessor('inspectionType', {
      header: 'النوع',
      cell: (info) => <StatusBadge status={info.getValue()} />,
      meta: { className: 'hidden md:table-cell' },
    }),
    inspectionColumnHelper.display({
      id: 'product',
      header: 'المنتج',
      cell: (info) => {
        const insp = info.row.original;
        return (
          <span>
            {insp.productId ? (
              <Link to={`/inventory/stock-levels?productId=${insp.productId}`} className="text-primary hover:underline">{insp.productName}</Link>
            ) : (
              insp.productName
            )}
            {insp.productCode && (
              <span className="block text-xs text-muted-foreground"><bdi dir="ltr">{insp.productCode}</bdi></span>
            )}
          </span>
        );
      },
    }),
    inspectionColumnHelper.display({
      id: 'lotSerial',
      header: 'الدفعة / التسلسلي',
      cell: (info) => {
        const insp = info.row.original;
        return insp.lotNumber || insp.serialNumber ? (
          <span className="text-xs">
            {insp.lotNumber && <span className="block">دفعة: <bdi dir="ltr">{insp.lotNumber}</bdi></span>}
            {insp.serialNumber && <span className="block">تسلسلي: <bdi dir="ltr">{insp.serialNumber}</bdi></span>}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    inspectionColumnHelper.display({
      id: 'reference',
      header: 'المرجع',
      cell: (info) => {
        const insp = info.row.original;
        return insp.referenceType === 'production_order' && insp.referenceId ? (
          <span className="text-xs">
            <Link to={`/production/orders/${insp.referenceId}`} className="text-primary hover:underline">
              {referenceTypeLabel(insp.referenceType)}: <bdi dir="ltr">{referenceDisplayById.get(insp.referenceId) ?? 'عرض'}</bdi>
            </Link>
          </span>
        ) : insp.referenceId ? (
          <span className="text-xs">{referenceTypeLabel(insp.referenceType)}: <bdi dir="ltr">{referenceDisplayById.get(insp.referenceId) ?? '—'}</bdi></span>
        ) : (
          <span className="text-xs text-muted-foreground">{referenceTypeLabel(insp.referenceType)}</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    inspectionColumnHelper.display({
      id: 'checks',
      header: 'المعايير',
      cell: (info) => {
        const insp = info.row.original;
        return insp.checks.length > 0 ? (
          <span className="text-xs" title={insp.checks.map((c) => `${c.parameter}: ${c.expectedValue}`).join('\n')}>
            {insp.checks.length} {insp.checks.length === 1 ? 'معيار' : 'معايير'} · {insp.checks[0]?.parameter ?? ''}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    inspectionColumnHelper.accessor('inspectorName', {
      header: 'الفاحص',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="max-w-[140px] truncate" title={v}>{v}</span> : '—';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    inspectionColumnHelper.accessor((insp) => insp.scheduledDate.seconds * 1000, {
      id: 'scheduledDate',
      header: 'المجدول',
      cell: (info) => (
        // C15: the bare `toLocaleDateString()` followed the BROWSER locale, so
        // this was the one date in the module printing a different numeral
        // system from every sibling. `fmtDateShort` pins 'ar-EG'.
        <bdi dir="ltr">{fmtDateShort(new Date(info.getValue()))}</bdi>
      ),
      meta: { className: 'hidden sm:table-cell whitespace-nowrap' },
    }),
    inspectionColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    inspectionColumnHelper.accessor((insp) => insp.result ?? '', {
      id: 'result',
      header: 'النتيجة',
      cell: (info) => {
        const result = info.row.original.result;
        return result ? <StatusBadge status={result} /> : '-';
      },
    }),
    inspectionColumnHelper.accessor('inspectedQuantity', {
      header: 'الكمية',
      cell: (info) => {
        const insp = info.row.original;
        return (
          <span>
            <bdi dir="ltr" className="font-medium tabular-nums">{fmtNum(info.getValue())}</bdi>
            {insp.status === 'completed' && (
              <span className="block text-xs text-muted-foreground">
                ناجح <bdi dir="ltr">{fmtNum(insp.passedQuantity)}</bdi> · راسب <bdi dir="ltr">{fmtNum(insp.failedQuantity)}</bdi> · معلق <bdi dir="ltr">{fmtNum(insp.holdQuantity)}</bdi>
                {insp.inspectedQuantity > 0 && (
                  <> · عيوب <bdi dir="ltr">{fmtPct(insp.failedQuantity / insp.inspectedQuantity)}</bdi></>
                )}
              </span>
            )}
          </span>
        );
      },
      meta: { className: 'text-end tabular-nums' },
    }),
    inspectionColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const insp = info.row.original;
        return canWrite ? (
          /* E11: three inline `text-xs` buttons ≈14px tall with no padding and
             no touch target, in a non-wrapping cell. `flex-wrap` + 44px targets
             fix both, and each label is `whitespace-nowrap` so an Arabic verb
             never breaks mid-word. D: the "راسب" red had no `dark:` pair beside
             a paired emerald. */
          <div className="flex flex-wrap items-center gap-x-2">
            {insp.status === 'scheduled' && (
              <button
                onClick={() => startMutation.mutate(insp.id)}
                disabled={startMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline disabled:opacity-50 dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
              >
                بدء
              </button>
            )}
            {insp.status === 'in_progress' && (
              <>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'pass' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8"
                >
                  ناجح
                </button>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'fail' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8"
                >
                  راسب
                </button>
              </>
            )}
            {(insp.status === 'scheduled' || insp.status === 'in_progress') && (
              <button
                onClick={() => setCancelTarget(insp)}
                disabled={cancelMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:underline disabled:opacity-50 sm:min-h-8"
              >
                إلغاء
              </button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  const table = useReactTable({
    data: inspections ?? [],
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
      title="فحوصات الجودة"
      description="جدولة وتتبع فحوصات الجودة"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            فحص جديد
          </button>
        )
      }
    >
      <div className="space-y-4">
        {/* Filters. `flex-wrap` so the two 160px pickers reflow instead of
            overflowing a 272px content column, and `min-w-0` lets them shrink
            further. F5: both pickers previously had neither `label` nor
            `ariaLabel`, so the only accessible name was the placeholder — which
            the chosen value replaces the instant it is selected. */}
        <div className="flex flex-wrap gap-3">
          <SelectField
            ariaLabel="تصفية حسب حالة الفحص"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={statusFilters}
            className="w-40"
          />
          <SelectField
            ariaLabel="تصفية حسب نوع الفحص"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            options={[{ value: '', label: 'جميع الأنواع' }, ...inspectionTypeOptions]}
            className="w-40"
          />
        </div>

        {/* Table */}
        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول فحوصات الجودة"
          emptyMessage="لم يتم العثور على فحوصات."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(inspections ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

      {/* Create Dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={(open) => setFormOpen(open)}
        title="فحص جودة جديد"
        onSave={handleCreate}
        saveLabel="إنشاء الفحص"
        isLoading={createMutation.isPending}
        error={formError}
      >
        <SelectField
          label="نوع الفحص"
          value={form.inspectionType}
          onChange={(e) => setForm((f) => ({ ...f, inspectionType: e.target.value }))}
          options={inspectionTypeOptions}
        />
        <SelectField
          label="مرجع الفحص"
          value={form.referenceType}
          onChange={(e) => setForm((f) => ({ ...f, referenceType: e.target.value as QualityInspection['referenceType'], referenceId: '' }))}
          options={referenceTypeOptions}
        />
        {form.referenceType === 'manual' ? (
          <TextField
            label="معرف المرجع"
            value={form.referenceId}
            onChange={(e) => setForm((f) => ({ ...f, referenceId: e.target.value }))}
            placeholder="معرف الدفعة / أمر الإنتاج / الاستلام (اختياري)"
          />
        ) : (
          <SelectField
            label="معرف المرجع"
            value={form.referenceId}
            onChange={(e) => setForm((f) => ({ ...f, referenceId: e.target.value }))}
            options={referenceOptions}
          />
        )}
        <SelectField
          label="المنتج"
          value={form.productId}
          onChange={(e) => handleProductPick(e.target.value)}
          options={productOptions}
          required
        />
        {productMismatch && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            تنبيه: المنتج المختار يختلف عن منتج المرجع المختار. يمكن المتابعة، لكن تحقق قبل الإنشاء.
          </p>
        )}
        <TextField
          label="رقم الدفعة"
          value={form.lotNumber}
          onChange={(e) => setForm((f) => ({ ...f, lotNumber: e.target.value }))}
          placeholder="اختياري"
        />
        <TextField
          label="الرقم التسلسلي"
          value={form.serialNumber}
          onChange={(e) => setForm((f) => ({ ...f, serialNumber: e.target.value }))}
          placeholder="اختياري"
        />
        <SelectField
          label="اسم الفاحص"
          value={form.inspectorId}
          onChange={(e) => handleInspectorPick(e.target.value)}
          options={userOptions}
          required
        />
        <TextField
          label="التاريخ المجدول"
          type="date"
          value={form.scheduledDate}
          onChange={(e) => setForm((f) => ({ ...f, scheduledDate: e.target.value }))}
        />
        <TextField
          label="الكمية المراد فحصها"
          type="number"
          value={form.inspectedQuantity}
          onChange={(e) => setForm((f) => ({ ...f, inspectedQuantity: e.target.value }))}
          required
        />
        <TextField
          label="معامل الفحص (اختياري)"
          value={form.checkParameter}
          onChange={(e) => setForm((f) => ({ ...f, checkParameter: e.target.value }))}
          placeholder="مثال: الأبعاد، اللون، درجة الحموضة"
        />
        <TextField
          label="القيمة المتوقعة"
          value={form.checkExpected}
          onChange={(e) => setForm((f) => ({ ...f, checkExpected: e.target.value }))}
          placeholder="مثال: 10 مم ± 0.5، أحمر، 7.0"
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="الحد الأدنى للتفاوت"
            type="number"
            step="any"
            value={form.toleranceLower}
            onChange={(e) => setForm((f) => ({ ...f, toleranceLower: e.target.value }))}
            placeholder="مثال: 0.5"
          />
          <TextField
            label="الحد الأقصى للتفاوت"
            type="number"
            step="any"
            value={form.toleranceUpper}
            onChange={(e) => setForm((f) => ({ ...f, toleranceUpper: e.target.value }))}
            placeholder="مثال: 0.5"
          />
        </div>
      </FormDialog>

      {/* Complete confirm: names the target + whole-qty consequence; notes optional (service accepts notes) */}
      <ConfirmDialog
        open={!!completeTarget}
        onOpenChange={(open) => { if (!open) { setCompleteTarget(null); setCompleteNotes(''); } }}
        title={completeTarget?.result === 'fail' ? 'تأكيد رسوب الفحص' : 'تأكيد نجاح الفحص'}
        description={completeTarget ? (
          completeTarget.result === 'fail'
            ? `سيتم ترسيب الفحص ${completeTarget.inspection.inspectionNumber} للمنتج ${completeTarget.inspection.productName} — كامل الكمية (${completeTarget.inspection.inspectedQuantity}) ستحتسب راسبة، وسيُنشأ تقرير عدم مطابقة تلقائياً.`
            : `سيتم تنجيح الفحص ${completeTarget.inspection.inspectionNumber} للمنتج ${completeTarget.inspection.productName} — كامل الكمية (${completeTarget.inspection.inspectedQuantity}) ستحتسب ناجحة.`
        ) : ''}
        confirmLabel={completeTarget?.result === 'fail' ? 'تأكيد الرسوب' : 'تأكيد النجاح'}
        variant={completeTarget?.result === 'fail' ? 'destructive' : 'default'}
        onConfirm={handleConfirmComplete}
        isLoading={completeMutation.isPending}
      >
        <div className="mt-2 space-y-2">
          {/* A5: the quantity and its consequence moved out of the
              non-scrolling header into a definition list in the scrolling body,
              so the header is one short line at every viewport. Nothing was
              removed — every clause of the old description is still on screen. */}
          {completeTarget && (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-muted-foreground">رقم الفحص</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{completeTarget.inspection.inspectionNumber}</bdi></dd>
              <dt className="text-muted-foreground">المنتج</dt>
              <dd className="min-w-0 break-words">{completeTarget.inspection.productName}</dd>
              <dt className="text-muted-foreground">الكمية</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(completeTarget.inspection.inspectedQuantity)}</bdi></dd>
              <dt className="text-muted-foreground">النتيجة</dt>
              <dd className="min-w-0 break-words text-muted-foreground">
                {completeTarget.result === 'fail'
                  ? 'كامل الكمية ستحتسب راسبة، وسيُنشأ تقرير عدم مطابقة تلقائياً.'
                  : 'كامل الكمية ستحتسب ناجحة.'}
              </dd>
            </dl>
          )}
          <TextAreaField label="ملاحظات (اختياري)" value={completeNotes} onChange={(e) => setCompleteNotes(e.target.value)} />
        </div>
      </ConfirmDialog>

      {/* Cancel confirm: names the target; no reason input (cancel service takes id only) */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء الفحص"
        description={cancelTarget ? `سيتم إلغاء الفحص ${cancelTarget.inspectionNumber} للمنتج ${cancelTarget.productName} (الكمية ${cancelTarget.inspectedQuantity}).` : ''}
        confirmLabel="تأكيد الإلغاء"
        variant="destructive"
        onConfirm={() => { if (cancelTarget) cancelMutation.mutate(cancelTarget.id); setCancelTarget(null); }}
        isLoading={cancelMutation.isPending}
      >
        {cancelTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">المنتج</dt>
            <dd className="min-w-0 break-words">{cancelTarget.productName}</dd>
            <dt className="text-muted-foreground">الكمية</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(cancelTarget.inspectedQuantity)}</bdi></dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              لن تُحتسب أي كمية ولن يمكن إتمامه بعد الإلغاء.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
