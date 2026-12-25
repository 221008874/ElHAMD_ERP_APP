import { useMemo, useState, useEffect, useCallback, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useInspectionList, useCreateInspection, useStartInspection, useCompleteInspection, useCancelInspection } from '../hooks/useQuality';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { InspectionPlansDialog } from '../components/InspectionPlansDialog';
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
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';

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

// ── Warm presentation helpers (same vocabulary as NcrsPage) ────────────────

type WarmTone = 'error' | 'warning' | 'info' | 'success' | 'neutral';

const warmToneClass: Record<WarmTone, string> = {
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  neutral: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

function ToneIcon({ tone }: { tone: WarmTone }) {
  const common = { xmlns: 'http://www.w3.org/2000/svg', width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (tone) {
    case 'error':
      return <svg {...common}><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>;
    case 'warning':
      return <svg {...common}><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>;
    case 'info':
      return <svg {...common}><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>;
    case 'success':
      return <svg {...common}><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="4" /></svg>;
  }
}

function WarmBadge({ tone, children }: { tone: WarmTone; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm', warmToneClass[tone])}>
      <ToneIcon tone={tone} />
      {children}
    </span>
  );
}

const inspectionStatusTone: Record<string, WarmTone> = {
  scheduled: 'info',
  in_progress: 'warning',
  completed: 'success',
  cancelled: 'neutral',
};
const resultTone: Record<string, WarmTone> = { pass: 'success', fail: 'error', conditional: 'warning' };

const labelOf = (value: string) => statusLabelsAr[value] ?? value;

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function isStickyColumn(columnId: string, columnDefMeta: unknown): boolean {
  if (columnId === 'actions') return true;
  const meta = columnDefMeta as { sticky?: unknown } | undefined;
  return meta?.sticky === true;
}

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
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [plansOpen, setPlansOpen] = useState(false);
  const [form, setForm] = useState({
    inspectionType: 'incoming',
    inspectionPoint: 'receipt' as QualityInspection['inspectionPoint'],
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
  };

  const { data: lotList } = useLotList({ limit: 500 });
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

  const { data: inspections, isLoading, error, refetch } = useInspectionList({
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
        inspectionPoint: form.inspectionPoint,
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
      setForm({ inspectionType: 'incoming', inspectionPoint: 'receipt', referenceType: 'manual', referenceId: '', productCode: '', productName: '', productId: '', lotNumber: '', serialNumber: '', inspectorName: '', inspectorId: '', scheduledDate: new Date().toISOString().slice(0, 10), inspectedQuantity: '', checkParameter: '', checkExpected: '', toleranceLower: '', toleranceUpper: '' });
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء الفحص' }));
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
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary">{info.getValue()}</bdi>,
    }),
    inspectionColumnHelper.accessor('inspectionType', {
      header: 'النوع',
      cell: (info) => <WarmBadge tone="info">{labelOf(info.getValue())}</WarmBadge>,
      meta: { className: 'hidden md:table-cell' },
    }),
    inspectionColumnHelper.display({
      id: 'product',
      header: 'المنتج',
      cell: (info) => {
        const insp = info.row.original;
        return (
          <span className="font-warm-body text-warm-body-sm">
            {insp.productId ? (
              <Link to={`/inventory/stock-levels?productId=${insp.productId}`} className="text-light-primary hover:underline dark:text-dark-primary">{insp.productName}</Link>
            ) : (
              insp.productName
            )}
            {insp.productCode && (
              <span className="block font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"><bdi dir="ltr">{insp.productCode}</bdi></span>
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
          <span className="font-warm-mono text-warm-mono-sm">
            {insp.lotNumber && <span className="block">دفعة: <bdi dir="ltr">{insp.lotNumber}</bdi></span>}
            {insp.serialNumber && <span className="block">تسلسلي: <bdi dir="ltr">{insp.serialNumber}</bdi></span>}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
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
          <span className="font-warm-body text-warm-body-sm">
            <Link to={`/production/orders/${insp.referenceId}`} className="text-light-primary hover:underline dark:text-dark-primary">
              {referenceTypeLabel(insp.referenceType)}: <bdi dir="ltr">{referenceDisplayById.get(insp.referenceId) ?? 'عرض'}</bdi>
            </Link>
          </span>
        ) : insp.referenceId ? (
          <span className="font-warm-body text-warm-body-sm">{referenceTypeLabel(insp.referenceType)}: <bdi dir="ltr">{referenceDisplayById.get(insp.referenceId) ?? '—'}</bdi></span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{referenceTypeLabel(insp.referenceType)}</span>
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
          <span className="font-warm-body text-warm-body-sm" title={insp.checks.map((c) => `${c.parameter}: ${c.expectedValue}`).join('\n')}>
            {insp.checks.length} {insp.checks.length === 1 ? 'معيار' : 'معايير'} · {insp.checks[0]?.parameter ?? ''}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    inspectionColumnHelper.accessor('inspectorName', {
      header: 'الفاحص',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[140px] truncate font-warm-body text-warm-body-sm" title={v}>{v}</span> : '—';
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
        <bdi dir="ltr" className="font-warm-body text-warm-body-sm">{fmtDateShort(new Date(info.getValue()))}</bdi>
      ),
      meta: { className: 'hidden sm:table-cell whitespace-nowrap' },
    }),
    inspectionColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <WarmBadge tone={inspectionStatusTone[info.getValue()] ?? 'neutral'}>{labelOf(info.getValue())}</WarmBadge>,
    }),
    inspectionColumnHelper.accessor((insp) => insp.result ?? '', {
      id: 'result',
      header: 'النتيجة',
      cell: (info) => {
        const result = info.row.original.result;
        return result
          ? <WarmBadge tone={resultTone[result] ?? 'neutral'}>{labelOf(result)}</WarmBadge>
          : <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
    }),
    inspectionColumnHelper.accessor('inspectedQuantity', {
      header: 'الكمية',
      cell: (info) => {
        const insp = info.row.original;
        return (
          <span className="font-warm-body text-warm-body-sm">
            <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtNum(info.getValue())}</bdi>
            {insp.status === 'completed' && (
              <span className="block text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-info hover:bg-light-info-container/60 hover:underline disabled:opacity-50 dark:text-dark-info dark:hover:bg-dark-info-container/60"
              >
                بدء
              </button>
            )}
            {insp.status === 'in_progress' && (
              <>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'pass' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-success hover:bg-light-success-container/60 hover:underline disabled:opacity-50 dark:text-dark-success dark:hover:bg-dark-success-container/60"
                >
                  ناجح
                </button>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'fail' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error hover:bg-light-error-container/60 hover:underline disabled:opacity-50 dark:text-dark-error dark:hover:bg-dark-error-container/60"
                >
                  راسب
                </button>
              </>
            )}
            {(insp.status === 'scheduled' || insp.status === 'in_progress') && (
              <button
                onClick={() => setCancelTarget(insp)}
                disabled={cancelMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-on-surface-variant hover:bg-light-surface-container hover:underline disabled:opacity-50 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                إلغاء
              </button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  // Client-side search over the loaded rows (server list has no free-text filter here).
  const filteredInspections = useMemo(() => {
    const list = inspections ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((i) =>
      [i.inspectionNumber, i.productName, i.productCode, i.lotNumber, i.serialNumber, i.inspectorName]
        .some((v) => (v ?? '').toLowerCase().includes(q)),
    );
  }, [inspections, search]);

  const table = useReactTable({
    data: filteredInspections,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const rows = table.getRowModel().rows;
  const hasActiveFilters = !!(statusFilter || typeFilter || search);
  const resetFilters = () => {
    setStatusFilter('');
    setTypeFilter('');
    setSearch('');
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">سجل فحوصات الجودة</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">جدولة وتتبع فحوصات الجودة الواردة والخطوط والفحوصات النهائية.</p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            onClick={() => setPlansOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
          >
            خطط الفحص
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span>فحص جديد</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[300px]">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الفحص أو المنتج..."
            aria-label="بحث في فحوصات الجودة"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
        </div>

        <div role="group" aria-label="تصفية حسب حالة الفحص" className="flex flex-wrap items-center gap-gutter-xs">
          {statusFilters.map((s) => (
            <button
              key={s.value || 'all-status'}
              type="button"
              aria-pressed={statusFilter === s.value}
              onClick={() => setStatusFilter(s.value)}
              className={cn(
                'min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                statusFilter === s.value
                  ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              {s.value === '' ? 'الكل' : s.label}
            </button>
          ))}
        </div>

        {/* Type filter kept as a labelled select (same server-side filter). */}
        <select
          aria-label="تصفية حسب نوع الفحص"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
        >
          <option value="">جميع الأنواع</option>
          {inspectionTypeOptions.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface-variant underline-offset-4 hover:underline dark:text-dark-on-surface-variant"
          >
            إعادة تعيين
          </button>
        )}
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل فحوصات الجودة"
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
          {refetch && (
            <button
              type="button"
              onClick={() => refetch()}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              حاول مرة أخرى
            </button>
          )}
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على فحوصات.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو جدولة فحص جديد.</p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-x-auto rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <table className="w-full min-w-[1000px] border-collapse text-start" aria-label="جدول فحوصات الجودة">
            <caption className="sr-only">جدول فحوصات الجودة</caption>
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
              {rows.map((row) => (
                <tr key={row.id} className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container">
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
      )}

      <PaginationControls
        pageIndex={table.getState().pagination.pageIndex}
        pageCount={table.getPageCount()}
        totalItems={filteredInspections.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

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
          label="ظ†ظˆط¹ ط§ظ„ظپط­طµ"
          value={form.inspectionType}
          onChange={(e) => setForm((f) => ({ ...f, inspectionType: e.target.value }))}
          options={inspectionTypeOptions}
        />
        <SelectField
          label="ظ…ظˆط§ط¯ ط§ظ„ظپط­طµ"
          value={form.inspectionPoint}
          onChange={(e) => setForm((f) => ({ ...f, inspectionPoint: e.target.value as QualityInspection['inspectionPoint'] }))}
          options={[
            { value: 'receipt', label: 'الاستلام (المواد الخام)' },
            { value: 'in_process', label: 'أثناء الإنتاج' },
            { value: 'final_output', label: 'المخرج النهائي' },
            { value: 'pre_dispatch', label: 'قبل الشحن' },
          ]}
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
          <p className="rounded-warm border border-light-warning-container bg-light-warning-container/40 p-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning-container dark:bg-dark-warning-container/30 dark:text-dark-on-warning-container">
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
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رقم الفحص</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{completeTarget.inspection.inspectionNumber}</bdi></dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</dt>
              <dd className="min-w-0 break-words">{completeTarget.inspection.productName}</dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</dt>
              <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(completeTarget.inspection.inspectedQuantity)}</bdi></dd>
              <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
              <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">المنتج</dt>
            <dd className="min-w-0 break-words">{cancelTarget.productName}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(cancelTarget.inspectedQuantity)}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
              لن تُحتسب أي كمية ولن يمكن إتمامه بعد الإلغاء.
            </dd>
          </dl>
        )}
      </ConfirmDialog>

      <InspectionPlansDialog open={plansOpen} onOpenChange={setPlansOpen} />
    </div>
  );
}
