import { useMemo, useState, useEffect, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useNcrList, useCreateNcr, useInvestigateNcr, useDispositionNcr, useCloseNcr } from '../hooks/useQuality';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { unitOptions } from '../../../components/forms/unitOptions';
import { useProductList } from '../../../hooks/useProducts';
import { useUserList } from '../../../hooks/useUsers';
import { useCustomerList } from '../../../hooks/useCustomers';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useProductionOrderList } from '../../production/hooks/useProduction';
import { useGoodsReceiptList, usePurchaseOrderList, usePurchaseReturnsForNcr } from '../../procurement/hooks/useProcurement';
import { isOpenNcr } from '../../procurement/lib/dashboardAlerts';
import { customerOption, productOption, productionOrderOption, userOption } from '../../../lib/selectLabels';
import { fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { buildNcrReceiptOption } from '../lib/ncrReceiptOptions';
import { useSalesReturnsForNcr } from '../../sales/hooks/useSales';
import type { Ncr, NcrSeverity, NcrSource } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';

const ncrColumnHelper = createColumnHelper<Ncr>();

// ── Warm presentation helpers ───────────────────────────────────────────────
// The table keeps every existing column, but the badges are warm-toned pills
// that always carry a text label + icon (never color alone).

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

const severityTone: Record<NcrSeverity, WarmTone> = { critical: 'error', major: 'warning', minor: 'info' };
const ncrStatusTone: Record<string, WarmTone> = {
  open: 'warning',
  investigating: 'info',
  containment: 'warning',
  corrective_action: 'info',
  verified: 'success',
  closed: 'neutral',
  cancelled: 'neutral',
};
const dispositionTone: Record<string, WarmTone> = {
  use_as_is: 'success',
  rework: 'warning',
  scrap: 'error',
  return_to_supplier: 'error',
  concession: 'warning',
};
const sourceTone: Record<string, WarmTone> = {
  inspection: 'info',
  production: 'success',
  customer: 'info',
  audit: 'neutral',
  supplier: 'warning',
  other: 'neutral',
};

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

function NcrReturnsCell({ ncrId }: { ncrId: string }) {
  const { data: purchaseReturns, isLoading: loadingPr } = usePurchaseReturnsForNcr(ncrId);
  const { data: salesReturns, isLoading: loadingSr } = useSalesReturnsForNcr(ncrId);
  if (loadingPr || loadingSr) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">...</span>;
  const items: string[] = [
    ...((purchaseReturns ?? []).map((r) => `${r.returnNumber} (${r.status})`)),
    ...((salesReturns ?? []).map((r) => `${r.returnNumber} (${r.status})`)),
  ];
  if (items.length === 0) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
  return (
    <span className="font-warm-body text-warm-body-sm" title={items.join('\n')}>
      {items.length === 1 ? <bdi dir="ltr">{items[0]}</bdi> : `${items.length} مرتجعات`}
    </span>
  );
}

const severityOptions = [
  { value: 'critical', label: 'حرج' },
  { value: 'major', label: 'رئيسي' },
  { value: 'minor', label: 'بسيط' },
];

const sourceOptions = [
  { value: 'inspection', label: 'فحص' },
  { value: 'production', label: 'إنتاج' },
  { value: 'customer', label: 'عميل' },
  { value: 'audit', label: 'تدقيق' },
  { value: 'supplier', label: 'مورد' },
  { value: 'other', label: 'أخرى' },
];

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'open', label: 'مفتوح' },
  { value: 'investigating', label: 'قيد التحقيق' },
  { value: 'containment', label: 'احتواء' },
  { value: 'corrective_action', label: 'إجراء تصحيحي' },
  { value: 'verified', label: 'تم التحقق' },
  { value: 'closed', label: 'مغلق' },
];

const rootCauseOptions = [
  { value: 'process', label: 'عملية' },
  { value: 'material', label: 'مادة' },
  { value: 'equipment', label: 'معدات' },
  { value: 'human', label: 'بشري' },
  { value: 'design', label: 'تصميم' },
  { value: 'supplier', label: 'مورد' },
  { value: 'other', label: 'أخرى' },
];

const dispositionOptions = [
  { value: 'use_as_is', label: 'استخدام كما هو' },
  { value: 'rework', label: 'إعادة عمل' },
  { value: 'scrap', label: 'هالك' },
  { value: 'return_to_supplier', label: 'إرجاع للمورد' },
  { value: 'concession', label: 'تنازل' },
];

export default function NcrsPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('quality:write');
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link readers: seed existing filter state from
  // the URL only (?status= / ?severity=); absent or unknown values keep defaults.
  const [statusFilter, setStatusFilter] = useState(() => {
    const v = searchParams.get('status') ?? '';
    return statusFilters.some((o) => o.value === v) ? v : '';
  });
  const [severityFilter, setSeverityFilter] = useState(() => {
    const v = searchParams.get('severity') ?? '';
    return severityOptions.some((o) => o.value === v) ? v : '';
  });
  // Deep-link reader for the production-order detail page (additive read-only):
  // ?productionOrderId= filters the list to NCRs raised against that order.
  const [orderFilter, setOrderFilter] = useState(() => searchParams.get('productionOrderId') ?? '');
  // Source ("type") filter: `useNcrList` already supports it server-side.
  const [sourceFilter, setSourceFilter] = useState('');
  // Free-text search over the rows already loaded for the current filters.
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [investigateTarget, setInvestigateTarget] = useState<Ncr | null>(null);
  const [dispositionTarget, setDispositionTarget] = useState<Ncr | null>(null);
  const [form, setForm] = useState({
    title: '',
    description: '',
    severity: 'major' as NcrSeverity,
    source: 'inspection' as NcrSource,
    productCode: '',
    productName: '',
    productId: '',
    lotNumber: '',
    serialNumber: '',
    productionOrderId: '',
    goodsReceiptId: '',
    customerId: '',
    affectedQuantity: '',
    unit: '',
    reportedBy: '',
  });
  const [investigateForm, setInvestigateForm] = useState({ rootCause: '', rootCauseCategory: 'process', assignee: '', targetDate: '' });
  const [dispositionForm, setDispositionForm] = useState({ disposition: 'use_as_is', dispositionNotes: '' });
  const [closeTarget, setCloseTarget] = useState<Ncr | null>(null);
  const [formError, setFormError] = useState('');

  const { data: ncrs, isLoading, error, refetch } = useNcrList({
    status: statusFilter || undefined,
    severity: severityFilter || undefined,
    source: sourceFilter || undefined,
    productionOrderId: orderFilter || undefined,
  });

  const { data: productList } = useProductList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  // Reporter stores the user id (value); the display name is resolved from the
  // same list at submit/display time, so duplicate display names can't collide.
  const reporterNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of userList?.data ?? []) m.set(u.id, u.displayName);
    return m;
  }, [userList]);
  const reporterOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختر المبلِّغ' }, ...rows.map((u) => userOption({ id: u.id, displayName: u.displayName, email: u.email, roleId: u.roleId, isActive: u.isActive }))];
  }, [userList]);
  // G04: same display-name options pattern as the reporter picker; optional.
  const investigationAssigneeOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((u) => ({ value: u.displayName, label: u.displayName }))];
  }, [userList]);
  const { data: orderList } = useProductionOrderList({ pageSize: 500 });
  const { data: grList } = useGoodsReceiptList({ pageSize: 500 });
  // G09: read-only PO + supplier lists for the GR → PO → supplier join in receipt options.
  // Display-only (no payload/type changes); '—' fallback when unresolvable, never raw ids.
  const { data: poList } = usePurchaseOrderList({ pageSize: 500 });
  const { data: supplierList } = useSupplierList({ pageSize: 500 });
  const { data: customerList } = useCustomerList({ pageSize: 500 });

  // C-10: Auto-fill product, quantity, unit, customer from selected order/GR
  const selectedOrder = useMemo(() => orderList?.data?.find((o) => o.id === form.productionOrderId) ?? null, [orderList, form.productionOrderId]);
  const selectedGR = useMemo(() => grList?.data?.find((g) => g.id === form.goodsReceiptId) ?? null, [grList, form.goodsReceiptId]);

  useEffect(() => {
    if (!form.productionOrderId && !form.goodsReceiptId) return;
    const updates: Partial<typeof form> = {};
    if (selectedOrder) {
      const prod = (productList?.data ?? []).find((p) => p.id === selectedOrder.productId);
      if (prod) {
        updates.productId = prod.id;
        updates.productCode = prod.code;
        updates.productName = prod.name;
        updates.unit = prod.unit ?? '';
      }
      updates.affectedQuantity = String(selectedOrder.quantity ?? '');
    } else if (selectedGR) {
      const firstItem = selectedGR.items?.[0];
      if (firstItem) {
        const prod = (productList?.data ?? []).find((p) => p.id === firstItem.productId);
        if (prod) {
          updates.productId = prod.id;
          updates.productCode = prod.code;
          updates.productName = prod.name;
        }
        updates.affectedQuantity = String(firstItem.quantity ?? '');
        updates.unit = firstItem.unit ?? '';
        // GR -> PO -> supplier, but we need customer for NCR. If the GR has a customer, use it.
        // Note: NCR customer is typically for customer complaints, not supplier issues.
      }
    }
    if (Object.keys(updates).length > 0) {
      setForm((f) => ({ ...f, ...updates }));
    }
  }, [form.productionOrderId, form.goodsReceiptId, selectedOrder, selectedGR, productList]);

  // Customer picker for the create dialog (optional; same option pattern as
  // PriceListsPage). Ncr/NcrCreate already carry customerId/customerName —
  // no type change needed, the form just never sent them.

  const customerNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of customerList?.data ?? []) m.set(c.id, c.name);
    return m;
  }, [customerList]);
  const customerOptions = useMemo(() => {
    const rows = customerList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((c) => customerOption({ id: c.id, code: c.code, name: c.name, isActive: c.isActive, creditLimit: c.creditLimit, phone: c.phone }))];
  }, [customerList]);
  const productNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of productList?.data ?? []) m.set(p.id, p.name);
    return m;
  }, [productList]);
  const productOptions = useMemo(() => {
    const rows = productList?.data ?? [];
    return [{ value: '', label: 'اختر المنتج' }, ...rows.map((p) => productOption(p))];
  }, [productList]);
  const orderOptions = useMemo(() => {
    const rows = orderList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((o) => productionOrderOption({ id: o.id, orderNumber: o.orderNumber, quantity: o.quantity, status: o.status }, productNameById.get(o.productId)))];
  }, [orderList, productNameById]);
  // G09: GR → PO → supplier read-only join maps (display-only, same pattern as GoodsReceiptsPage).
  const poNumberById = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poList?.data ?? []) m.set(po.id, po.poNumber);
    return m;
  }, [poList]);
  const poSupplierIdByPoId = useMemo(() => {
    const m = new Map<string, string>();
    for (const po of poList?.data ?? []) m.set(po.id, po.supplierId);
    return m;
  }, [poList]);
  const supplierNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of supplierList?.data ?? []) m.set(s.id, s.name);
    return m;
  }, [supplierList]);
  const grOptions = useMemo(() => {
    const rows = grList?.data ?? [];
    // Date only: createdAt is already on the loaded GR docs (GoodsReceipt has no supplier field —
    // supplier resolves read-only via GR.purchaseOrderId → PO.supplierId → supplier name, G09).
    return [{ value: '', label: 'اختياري' }, ...rows.map((g) => buildNcrReceiptOption({ id: g.id, grNumber: g.grNumber, purchaseOrderId: g.purchaseOrderId, itemsCount: g.items?.length, receivedDate: g.createdAt ? fmtDateShort(new Date(g.createdAt.seconds * 1000)) : undefined }, poNumberById, poSupplierIdByPoId, supplierNameById))];
  }, [grList, poNumberById, poSupplierIdByPoId, supplierNameById]);

  // Display-only lookups from already-loaded lists (no new data plumbing).
  const orderNumberById = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of orderList?.data ?? []) m.set(o.id, o.orderNumber);
    return m;
  }, [orderList]);
  const grNumberById = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of grList?.data ?? []) m.set(g.id, g.grNumber);
    return m;
  }, [grList]);

  const dispositionLabel = (d: Ncr['disposition']) =>
    dispositionOptions.find((o) => o.value === d)?.label ?? '—';
  const sourceLabel = (s: Ncr['source']) =>
    sourceOptions.find((o) => o.value === s)?.label ?? s;
  const daysOpen = (ncr: Ncr) =>
    Math.max(0, Math.floor((new Date().getTime() - ncr.reportedDate.seconds * 1000) / 86400000));
  const toDateInputValue = (t?: { seconds: number }) =>
    t ? new Date(t.seconds * 1000).toISOString().slice(0, 10) : '';
  // G04 overdue: due date past + still open. The open rule is NOT re-inlined here
  // — `isOpenNcr` is the single tested definition (dashboardAlerts.test.ts asserts
  // that `verified` IS open). This page used to treat `verified` as closed, so a
  // verified NCR past its target date was not drawn overdue even though it still
  // blocks goods-receipt posting and delivery completion.
  const isOverdue = (ncr: Ncr) =>
    !!ncr.targetDate &&
    ncr.targetDate.seconds * 1000 < new Date().getTime() &&
    isOpenNcr(ncr);
  const openInvestigate = (ncr: Ncr) => {
    setInvestigateTarget(ncr);
    setInvestigateForm({
      rootCause: ncr.rootCause ?? '',
      rootCauseCategory: ncr.rootCauseCategory ?? 'process',
      assignee: ncr.assignee ?? '',
      targetDate: toDateInputValue(ncr.targetDate),
    });
  };
  // Qty-effect preview text per disposition choice, computed from the STORED affectedQuantity only.
  const dispositionEffect = (d: string, qty: number, unit?: string) => {
    const q = `${qty}${unit ? ` ${unit}` : ''}`;
    switch (d) {
      case 'scrap': return `سيتم إهلاك كامل الكمية المتأثرة (${q}).`;
      case 'rework': return `ستدخل الكمية المتأثرة (${q}) إعادة عمل.`;
      case 'return_to_supplier': return `ستُرجع الكمية المتأثرة (${q}) إلى المورد.`;
      case 'use_as_is': return `ستُستخدم الكمية المتأثرة (${q}) كما هي دون تغيير.`;
      case 'concession': return `سيُطبق تنازل على الكمية المتأثرة (${q}).`;
      default: return '';
    }
  };

  const handleProductPick = (productId: string) => {
    const p = (productList?.data ?? []).find((x) => x.id === productId);
    setForm((f) => ({ ...f, productId, productCode: p?.code ?? '', productName: p?.name ?? '' }));
  };

  const createMutation = useCreateNcr();
  const investigateMutation = useInvestigateNcr();
  const dispositionMutation = useDispositionNcr();
  const closeMutation = useCloseNcr();

  const handleCreate = async () => {
    if (!form.title || !form.description || !form.affectedQuantity || !form.reportedBy) {
      setFormError('العنوان والوصف والكمية والمبلِّغ مطلوبون');
      return;
    }
    try {
      await createMutation.mutateAsync({
        title: form.title,
        description: form.description,
        severity: form.severity,
        source: form.source,
        productId: form.productId || form.productCode,
        productCode: form.productCode,
        productName: form.productName,
        lotNumber: form.lotNumber || undefined,
        serialNumber: form.serialNumber || undefined,
        productionOrderId: form.productionOrderId || undefined,
        goodsReceiptId: form.goodsReceiptId || undefined,
        customerId: form.customerId || undefined,
        customerName: customerNameById.get(form.customerId) ?? undefined,
        affectedQuantity: Number(form.affectedQuantity),
        unit: form.unit || undefined,
        reportedBy: form.reportedBy,
        reportedByName: reporterNameById.get(form.reportedBy) ?? form.reportedBy,
      });
      setFormOpen(false);
      setForm({ title: '', description: '', severity: 'major', source: 'inspection', productCode: '', productName: '', productId: '', lotNumber: '', serialNumber: '', productionOrderId: '', goodsReceiptId: '', customerId: '', affectedQuantity: '', unit: '', reportedBy: '' });
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء تقرير عدم المطابقة' }));
    }
  };

  const handleInvestigate = async () => {
    if (!investigateTarget || !investigateForm.rootCause) return;
    try {
      await investigateMutation.mutateAsync({
        id: investigateTarget.id,
        rootCause: investigateForm.rootCause,
        rootCauseCategory: investigateForm.rootCauseCategory as Ncr['rootCauseCategory'],
        assignee: investigateForm.assignee.trim() || undefined,
        targetDate: investigateForm.targetDate ? new Date(investigateForm.targetDate) : undefined,
      });
      setInvestigateTarget(null);
      setInvestigateForm({ rootCause: '', rootCauseCategory: 'process', assignee: '', targetDate: '' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل التحقيق.' }) });
    }
  };

  const handleDisposition = async () => {
    if (!dispositionTarget) return;
    try {
      await dispositionMutation.mutateAsync({
        id: dispositionTarget.id,
        disposition: dispositionForm.disposition as Ncr['disposition'],
        dispositionBy: 'المستخدم الحالي',
        dispositionNotes: dispositionForm.dispositionNotes || undefined,
      });
      setDispositionTarget(null);
      setDispositionForm({ disposition: 'use_as_is', dispositionNotes: '' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تسجيل التصرف.' }) });
    }
  };

  const columns = [
    ncrColumnHelper.accessor('ncrNumber', {
      header: 'رقم التقرير',
      // C13: Latin report number in an RTL cell — isolated so the bidi
      // algorithm cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary">{info.getValue()}</bdi>,
    }),
    ncrColumnHelper.accessor('title', {
      header: 'العنوان',
      // E7/D5: free text with no width bound — one long title set the width of
      // the whole table. `truncate` is paired with `title` so the full value
      // stays reachable on hover.
      cell: (info) => <span className="block max-w-[200px] truncate font-warm-body text-warm-body-md" title={info.getValue()}>{info.getValue()}</span>,
    }),
    ncrColumnHelper.accessor('severity', {
      header: 'الخطورة',
      cell: (info) => <WarmBadge tone={severityTone[info.getValue()] ?? 'neutral'}>{labelOf(info.getValue())}</WarmBadge>,
    }),
    ncrColumnHelper.accessor('source', {
      header: 'المصدر',
      cell: (info) => <WarmBadge tone={sourceTone[info.getValue()] ?? 'neutral'}>{labelOf(info.getValue())}</WarmBadge>,
      meta: { className: 'hidden md:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'product',
      header: 'المنتج',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.productId ? (
          <Link to={`/inventory/stock-levels?productId=${ncr.productId}`} className="font-warm-body text-warm-body-sm text-light-primary hover:underline dark:text-dark-primary">{ncr.productName}</Link>
        ) : (
          <span className="font-warm-body text-warm-body-sm">{ncr.productName || '-'}</span>
        );
      },
    }),
    ncrColumnHelper.display({
      id: 'affectedQuantity',
      header: 'الكمية المتأثرة',
      // D21: quantity cell gets `text-end tabular-nums` and the figure+unit
      // pair is isolated so the neutral space cannot migrate across the run.
      cell: (info) => {
        const ncr = info.row.original;
        return <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{fmtNum(ncr.affectedQuantity)}{ncr.unit ? ` ${ncr.unit}` : ''}</bdi>;
      },
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    }),
    ncrColumnHelper.display({
      id: 'lotSerial',
      header: 'الدفعة / التسلسلي',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.lotNumber || ncr.serialNumber ? (
          <span className="font-warm-mono text-warm-mono-sm">
            {ncr.lotNumber && <span className="block">دفعة: <bdi dir="ltr">{ncr.lotNumber}</bdi></span>}
            {ncr.serialNumber && <span className="block">تسلسلي: <bdi dir="ltr">{ncr.serialNumber}</bdi></span>}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'productionOrder',
      header: 'أمر الإنتاج',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.productionOrderId ? (
          <Link to={`/production/orders/${ncr.productionOrderId}`} className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"><bdi dir="ltr">{orderNumberById.get(ncr.productionOrderId) ?? 'عرض'}</bdi></Link>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'goodsReceipt',
      header: 'الاستلام',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.goodsReceiptId ? (
          <Link to="/procurement/goods-receipts" className="font-warm-mono text-warm-mono-sm text-light-primary hover:underline dark:text-dark-primary"><bdi dir="ltr">{grNumberById.get(ncr.goodsReceiptId) ?? 'عرض'}</bdi></Link>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'age',
      header: 'العمر',
      cell: (info) => {
        const ncr = info.row.original;
        return (ncr.status === 'closed' || ncr.status === 'cancelled') ? (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">–</span>
        ) : (
          <span className="font-warm-body text-warm-body-sm"><bdi dir="ltr">{fmtNum(daysOpen(ncr))} يوم</bdi></span>
        );
      },
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    }),
    ncrColumnHelper.display({
      id: 'customer',
      header: 'العميل',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.customerId ? (
          <Link to="/master-data/customers" className="font-warm-body text-warm-body-sm text-light-primary hover:underline dark:text-dark-primary">{ncr.customerName}</Link>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'reporter',
      header: 'المبلِّغ',
      cell: (info) => {
        const ncr = info.row.original;
        const name = reporterNameById.get(ncr.reportedBy) ?? ncr.reportedByName;
        return name ? <span className="block max-w-[140px] truncate font-warm-body text-warm-body-sm" title={name}>{name}</span> : '—';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    ncrColumnHelper.accessor((ncr) => ncr.assignee ?? '', {
      id: 'assignee',
      header: 'المسؤول',
      cell: (info) => {
        const assignee = info.row.original.assignee;
        return assignee
          ? <span className="block max-w-[140px] truncate font-warm-body text-warm-body-sm" title={assignee}>{assignee}</span>
          : <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    ncrColumnHelper.accessor((ncr) => ncr.targetDate?.seconds ?? 0, {
      id: 'targetDate',
      header: 'تاريخ الاستحقاق',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.targetDate ? (
          <span className="inline-flex flex-wrap items-center gap-1 whitespace-nowrap font-warm-body text-warm-body-sm">
            {/* C15: the bare `toLocaleDateString()` followed the BROWSER
                locale, mixing numeral systems with the rest of the module. */}
            <bdi dir="ltr">{fmtDateShort(new Date(ncr.targetDate.seconds * 1000))}</bdi>
            {isOverdue(ncr) && <WarmBadge tone="error">{labelOf('overdue')}</WarmBadge>}
          </span>
        ) : (
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>
        );
      },
      meta: { className: 'hidden sm:table-cell' },
    }),
    ncrColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <WarmBadge tone={ncrStatusTone[info.getValue()] ?? 'neutral'}>{labelOf(info.getValue())}</WarmBadge>,
    }),
    ncrColumnHelper.display({
      id: 'disposition',
      header: 'الإجراء',
      cell: (info) => {
        const disposition = info.row.original.disposition;
        return disposition
          ? <WarmBadge tone={dispositionTone[disposition] ?? 'neutral'}>{labelOf(disposition)}</WarmBadge>
          : <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
    }),
    ncrColumnHelper.display({
      id: 'returns',
      header: 'المرتجعات المرتبطة',
      cell: (info) => <NcrReturnsCell ncrId={info.row.original.id} />,
      meta: { className: 'hidden xl:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const ncr = info.row.original;
        return canWrite ? (
          /* E11: up to two inline `text-xs` buttons ≈14px tall with no padding
             and no touch target, in a non-wrapping cell. `flex-wrap` + 44px
             targets fix both; D: the blue branches gained their `dark:` pair. */
          <div className="flex flex-wrap items-center gap-x-2">
            {ncr.status === 'open' && (
              <button
                onClick={() => openInvestigate(ncr)}
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-info hover:bg-light-info-container/60 hover:underline dark:text-dark-info dark:hover:bg-dark-info-container/60"
              >
                تحقيق
              </button>
            )}
            {ncr.status === 'investigating' && (
              <button
                onClick={() => setDispositionTarget(ncr)}
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-warning hover:bg-light-warning-container/60 hover:underline dark:text-dark-warning dark:hover:bg-dark-warning-container/60"
              >
                إجراء
              </button>
            )}
            {(ncr.status === 'corrective_action' || ncr.status === 'verified') && (
              <button
                onClick={() => setCloseTarget(ncr)}
                disabled={closeMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-success hover:bg-light-success-container/60 hover:underline disabled:opacity-50 dark:text-dark-success dark:hover:bg-dark-success-container/60"
              >
                إغلاق
              </button>
            )}
            {(ncr.status === 'corrective_action' || ncr.status === 'verified') && (
              <button
                onClick={() => {
                  const params = new URLSearchParams();
                  params.set('ncrId', ncr.id);
                  params.set('ncrNumber', ncr.ncrNumber);
                  if (ncr.productId) params.set('productId', ncr.productId);
                  if (ncr.productName) params.set('productName', ncr.productName);
                  if (ncr.rootCause) params.set('rootCause', ncr.rootCause);
                  if (ncr.rootCauseCategory) params.set('rootCauseCategory', ncr.rootCauseCategory);
                  navigate(`/quality/capas?${params.toString()}`);
                }}
                className="min-h-[44px] whitespace-nowrap rounded-warm px-2 font-warm-label text-warm-label-sm text-light-info hover:bg-light-info-container/60 hover:underline dark:text-dark-info dark:hover:bg-dark-info-container/60"
              >
                إنشاء CAPA
              </button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  // Client-side search over the loaded rows (the server list has no free-text
  // filter on this hook). Pagination total follows the filtered rows.
  const filteredNcrs = useMemo(() => {
    const list = ncrs ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((n) =>
      [n.ncrNumber, n.title, n.description, n.lotNumber, n.serialNumber, n.productName, n.customerName, n.assignee]
        .some((v) => (v ?? '').toLowerCase().includes(q)),
    );
  }, [ncrs, search]);

  const table = useReactTable({
    data: filteredNcrs,
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const rows = table.getRowModel().rows;
  const hasActiveFilters = !!(statusFilter || severityFilter || sourceFilter || orderFilter || search);
  const resetFilters = () => {
    setStatusFilter('');
    setSeverityFilter('');
    setSourceFilter('');
    setOrderFilter('');
    setSearch('');
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">سجل فحوصات الجودة وعدم المطابقة (NCR)</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">تتبع دفعات الفحص الواردة ومنتجات الخطوط وإجراءات العزل التصحيحية.</p>
        </div>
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
            <span>تسجيل تقرير NCR</span>
          </button>
        )}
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
            placeholder="بحث برقم NCR أو الدفعة LOT..."
            aria-label="بحث في تقارير عدم المطابقة"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
        </div>

        <div role="group" aria-label="تصفية حسب حالة التقرير" className="flex flex-wrap items-center gap-gutter-xs">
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

        <div role="group" aria-label="تصفية حسب خطورة التقرير" className="flex flex-wrap items-center gap-gutter-xs">
          {[{ value: '', label: 'جميع الخطورات' }, ...severityOptions].map((s) => (
            <button
              key={s.value || 'all-severity'}
              type="button"
              aria-pressed={severityFilter === s.value}
              onClick={() => setSeverityFilter(s.value)}
              className={cn(
                'min-h-[44px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                severityFilter === s.value
                  ? 'bg-light-secondary text-light-on-secondary dark:bg-dark-secondary dark:text-dark-on-secondary'
                  : 'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
              )}
            >
              {s.value === '' ? 'الكل' : s.label}
            </button>
          ))}
        </div>

        {/* Source ("type") filter — backed by the existing server-side filter. */}
        <select
          aria-label="تصفية حسب نوع مصدر التقرير"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md font-warm-body text-warm-body-sm text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
        >
          <option value="">جميع المصادر</option>
          {sourceOptions.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>

        {/* Active production-order filter chip (deep link ?productionOrderId=) */}
        {orderFilter && (
          <span className="inline-flex flex-wrap items-center gap-gutter-sm rounded-full border border-light-primary/40 bg-light-primary/10 px-gutter-md py-1 font-warm-label text-warm-label-sm text-light-primary dark:border-dark-primary/40 dark:bg-dark-primary/10 dark:text-dark-primary">
            <span>
              أمر الإنتاج: <bdi dir="ltr">{orderNumberById.get(orderFilter) ?? orderFilter}</bdi>
            </span>
            <button
              type="button"
              onClick={() => setOrderFilter('')}
              title="إزالة تصفية أمر الإنتاج"
              aria-label="إزالة تصفية أمر الإنتاج"
              className="inline-flex min-h-[44px] items-center gap-1 rounded-full px-1 hover:underline"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
              مسح
            </button>
          </span>
        )}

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
          aria-label="جارٍ تحميل تقارير عدم المطابقة"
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
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على تقارير عدم المطابقة.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو تسجيل تقرير جديد.</p>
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
          <table className="w-full min-w-[1280px] border-collapse text-start" aria-label="جدول تقارير عدم المطابقة">
            <caption className="sr-only">جدول تقارير عدم المطابقة</caption>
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
        totalItems={filteredNcrs.length}
        pageSize={table.getState().pagination.pageSize}
        onPageChange={(index) => table.setPageIndex(index)}
        onPageSizeChange={(size) => table.setPageSize(size)}
      />

      {/* Create NCR Dialog */}
      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="تسجيل تقرير عدم مطابقة (NCR)" onSave={handleCreate} saveLabel="إنشاء التقرير" isLoading={createMutation.isPending} error={formError}>
        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} required />
        <SelectField label="الخطورة" value={form.severity} onChange={(e) => setForm((f) => ({ ...f, severity: e.target.value as NcrSeverity }))} options={severityOptions} />
        <SelectField label="المصدر" value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as NcrSource }))} options={sourceOptions} />
        <SelectField label="المنتج" value={form.productId} onChange={(e) => handleProductPick(e.target.value)} options={productOptions} />
        <TextField label="رقم الدفعة" value={form.lotNumber} onChange={(e) => setForm((f) => ({ ...f, lotNumber: e.target.value }))} placeholder="اختياري" />
        <TextField label="الرقم التسلسلي" value={form.serialNumber} onChange={(e) => setForm((f) => ({ ...f, serialNumber: e.target.value }))} placeholder="اختياري" />
        <SelectField label="أمر الإنتاج" value={form.productionOrderId} onChange={(e) => setForm((f) => ({ ...f, productionOrderId: e.target.value }))} options={orderOptions} />
        <SelectField label="استلام الشراء" value={form.goodsReceiptId} onChange={(e) => setForm((f) => ({ ...f, goodsReceiptId: e.target.value }))} options={grOptions} />
        <SelectField label="العميل" value={form.customerId} onChange={(e) => setForm((f) => ({ ...f, customerId: e.target.value }))} options={customerOptions} />
        <TextField label="الكمية المتأثرة" type="number" value={form.affectedQuantity} onChange={(e) => setForm((f) => ({ ...f, affectedQuantity: e.target.value }))} required />
        <SelectField label="الوحدة" value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} options={unitOptions} placeholder="اختياري" />
        <SelectField label="المبلِّغ" value={form.reportedBy} onChange={(e) => setForm((f) => ({ ...f, reportedBy: e.target.value }))} options={reporterOptions} required />
      </FormDialog>

      {/* Investigate Dialog */}
      <FormDialog open={!!investigateTarget} onOpenChange={(open) => setInvestigateTarget(open ? investigateTarget : null)} title={`تحقيق ${investigateTarget?.ncrNumber ?? ''}`} onSave={handleInvestigate} saveLabel="إرسال التحقيق" isLoading={investigateMutation.isPending}>
        {investigateTarget && (
          <div className="space-y-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p><span className="font-warm-label text-warm-label-md">المنتج:</span> {investigateTarget.productName || '—'}</p>
            <p><span className="font-warm-label text-warm-label-md">الكمية المتأثرة:</span> <bdi dir="ltr">{investigateTarget.affectedQuantity}{investigateTarget.unit ? ` ${investigateTarget.unit}` : ''}</bdi></p>
            <p><span className="font-warm-label text-warm-label-md">المصدر:</span> {sourceLabel(investigateTarget.source)}</p>
          </div>
        )}
        <TextAreaField label="السبب الجذري" value={investigateForm.rootCause} onChange={(e) => setInvestigateForm((f) => ({ ...f, rootCause: e.target.value }))} required />
        <SelectField label="فئة السبب الجذري" value={investigateForm.rootCauseCategory} onChange={(e) => setInvestigateForm((f) => ({ ...f, rootCauseCategory: e.target.value }))} options={rootCauseOptions} />
        <SelectField label="المسؤول" value={investigateForm.assignee} onChange={(e) => setInvestigateForm((f) => ({ ...f, assignee: e.target.value }))} options={investigationAssigneeOptions} />
        <TextField label="تاريخ الاستحقاق" type="date" value={investigateForm.targetDate} onChange={(e) => setInvestigateForm((f) => ({ ...f, targetDate: e.target.value }))} />
      </FormDialog>

      {/* Disposition Dialog */}
      <FormDialog open={!!dispositionTarget} onOpenChange={(open) => setDispositionTarget(open ? dispositionTarget : null)} title={`إجراء ${dispositionTarget?.ncrNumber ?? ''}`} onSave={handleDisposition} saveLabel="تطبيق الإجراء" isLoading={dispositionMutation.isPending}>
        {dispositionTarget && (
          <div className="space-y-1 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p><span className="font-warm-label text-warm-label-md">المنتج:</span> {dispositionTarget.productName || '—'}</p>
            <p><span className="font-warm-label text-warm-label-md">الكمية المتأثرة:</span> <bdi dir="ltr">{dispositionTarget.affectedQuantity}{dispositionTarget.unit ? ` ${dispositionTarget.unit}` : ''}</bdi></p>
            <p><span className="font-warm-label text-warm-label-md">المصدر:</span> {sourceLabel(dispositionTarget.source)}</p>
          </div>
        )}
        <SelectField label="الإجراء" value={dispositionForm.disposition} onChange={(e) => setDispositionForm((f) => ({ ...f, disposition: e.target.value }))} options={dispositionOptions} />
        {dispositionTarget && (
          <p aria-live="polite" className="rounded-warm border border-light-info-container bg-light-info-container/40 p-gutter-sm font-warm-body text-warm-body-sm text-light-on-info-container dark:border-dark-info-container dark:bg-dark-info-container/30 dark:text-dark-on-info-container">
            {dispositionEffect(dispositionForm.disposition, dispositionTarget.affectedQuantity, dispositionTarget.unit)}
          </p>
        )}
        <TextAreaField label="ملاحظات الإجراء" value={dispositionForm.dispositionNotes} onChange={(e) => setDispositionForm((f) => ({ ...f, dispositionNotes: e.target.value }))} />
      </FormDialog>

      {/* Close confirm: names the target + consequence; same mechanics (close with id only) */}
      <ConfirmDialog
        open={!!closeTarget}
        onOpenChange={(open) => { if (!open) setCloseTarget(null); }}
        title="إغلاق التقرير"
        description={closeTarget ? `سيتم إغلاق التقرير ${closeTarget.ncrNumber} (التصرف: ${dispositionLabel(closeTarget.disposition)}، الكمية المتأثرة: ${closeTarget.affectedQuantity}${closeTarget.unit ? ` ${closeTarget.unit}` : ''}).` : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={() => { if (closeTarget) closeMutation.mutate({ id: closeTarget.id }); setCloseTarget(null); }}
        isLoading={closeMutation.isPending}
      >
        {/* A5: the details moved out of the non-scrolling header into the
            scrolling body. Nothing was removed. */}
        {closeTarget && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">التصرف</dt>
            <dd className="min-w-0 break-words">{dispositionLabel(closeTarget.disposition)}</dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية المتأثرة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(closeTarget.affectedQuantity)}{closeTarget.unit ? ` ${closeTarget.unit}` : ''}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">
              بعد الإغلاق لن يظهر ضمن التقارير المفتوحة.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}
