import { useMemo, useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useNcrList, useCreateNcr, useInvestigateNcr, useDispositionNcr, useCloseNcr } from '../hooks/useQuality';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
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

const ncrColumnHelper = createColumnHelper<Ncr>();

function NcrReturnsCell({ ncrId }: { ncrId: string }) {
  const { data: purchaseReturns, isLoading: loadingPr } = usePurchaseReturnsForNcr(ncrId);
  const { data: salesReturns, isLoading: loadingSr } = useSalesReturnsForNcr(ncrId);
  if (loadingPr || loadingSr) return <span className="text-xs text-muted-foreground">...</span>;
  const items: string[] = [
    ...((purchaseReturns ?? []).map((r) => `${r.returnNumber} (${r.status})`)),
    ...((salesReturns ?? []).map((r) => `${r.returnNumber} (${r.status})`)),
  ];
  if (items.length === 0) return <span className="text-muted-foreground text-xs">-</span>;
  return <span className="text-xs" title={items.join('\n')}>{items.length === 1 ? items[0] : `${items.length} مرتجعات`}</span>;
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

  const { data: ncrs, isLoading } = useNcrList({
    status: statusFilter || undefined,
    severity: severityFilter || undefined,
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
    } catch {
      setFormError('فشل في إنشاء تقرير عدم المطابقة');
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
      cell: (info) => <bdi dir="ltr" className="font-medium">{info.getValue()}</bdi>,
    }),
    ncrColumnHelper.accessor('title', {
      header: 'العنوان',
      // E7/D5: free text with no width bound — one long title set the width of
      // the whole table. `truncate` is paired with `title` so the full value
      // stays reachable on hover.
      cell: (info) => <span className="block max-w-[200px] truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    ncrColumnHelper.accessor('severity', {
      header: 'الخطورة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    ncrColumnHelper.accessor('source', {
      header: 'المصدر',
      cell: (info) => <StatusBadge status={info.getValue()} />,
      meta: { className: 'hidden md:table-cell' },
    }),
    ncrColumnHelper.display({
      id: 'product',
      header: 'المنتج',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.productId ? (
          <Link to={`/inventory/stock-levels?productId=${ncr.productId}`} className="text-primary hover:underline">{ncr.productName}</Link>
        ) : (
          ncr.productName || '-'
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
        return <bdi dir="ltr">{fmtNum(ncr.affectedQuantity)}{ncr.unit ? ` ${ncr.unit}` : ''}</bdi>;
      },
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    }),
    ncrColumnHelper.display({
      id: 'lotSerial',
      header: 'الدفعة / التسلسلي',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.lotNumber || ncr.serialNumber ? (
          <span className="text-xs">
            {ncr.lotNumber && <span className="block">دفعة: <bdi dir="ltr">{ncr.lotNumber}</bdi></span>}
            {ncr.serialNumber && <span className="block">تسلسلي: <bdi dir="ltr">{ncr.serialNumber}</bdi></span>}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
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
          <Link to={`/production/orders/${ncr.productionOrderId}`} className="text-primary hover:underline text-xs"><bdi dir="ltr">{orderNumberById.get(ncr.productionOrderId) ?? 'عرض'}</bdi></Link>
        ) : (
          <span className="text-muted-foreground text-xs">-</span>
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
          <Link to="/procurement/goods-receipts" className="text-primary hover:underline text-xs"><bdi dir="ltr">{grNumberById.get(ncr.goodsReceiptId) ?? 'عرض'}</bdi></Link>
        ) : (
          <span className="text-muted-foreground text-xs">-</span>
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
          <span className="text-xs text-muted-foreground">–</span>
        ) : (
          <span className="text-xs"><bdi dir="ltr">{fmtNum(daysOpen(ncr))} يوم</bdi></span>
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
          <Link to="/master-data/customers" className="text-primary hover:underline text-xs">{ncr.customerName}</Link>
        ) : (
          <span className="text-muted-foreground text-xs">-</span>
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
        return name ? <span className="max-w-[140px] truncate" title={name}>{name}</span> : '—';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    ncrColumnHelper.accessor((ncr) => ncr.assignee ?? '', {
      id: 'assignee',
      header: 'المسؤول',
      cell: (info) => {
        const assignee = info.row.original.assignee;
        return assignee
          ? <span className="max-w-[140px] truncate" title={assignee}>{assignee}</span>
          : <span className="text-muted-foreground text-xs">-</span>;
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    ncrColumnHelper.accessor((ncr) => ncr.targetDate?.seconds ?? 0, {
      id: 'targetDate',
      header: 'تاريخ الاستحقاق',
      cell: (info) => {
        const ncr = info.row.original;
        return ncr.targetDate ? (
          <span className="inline-flex items-center gap-1 text-xs whitespace-nowrap">
            {/* C15: the bare `toLocaleDateString()` followed the BROWSER
                locale, mixing numeral systems with the rest of the module. */}
            <bdi dir="ltr">{fmtDateShort(new Date(ncr.targetDate.seconds * 1000))}</bdi>
            {isOverdue(ncr) && <StatusBadge status="overdue" />}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
      meta: { className: 'hidden sm:table-cell' },
    }),
    ncrColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    ncrColumnHelper.display({
      id: 'disposition',
      header: 'الإجراء',
      cell: (info) => {
        const disposition = info.row.original.disposition;
        return disposition ? <StatusBadge status={disposition} /> : '-';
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
            {(ncr.status === 'open' || ncr.status === 'containment') && (
              <button
                onClick={() => openInvestigate(ncr)}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
              >
                تحقيق
              </button>
            )}
            {ncr.status === 'investigating' && (
              <button
                onClick={() => setDispositionTarget(ncr)}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-amber-700 hover:bg-amber-500/10 hover:underline dark:text-amber-400 dark:hover:bg-amber-500/20 sm:min-h-8"
              >
                إجراء
              </button>
            )}
            {(ncr.status === 'corrective_action' || ncr.status === 'verified') && (
              <button
                onClick={() => setCloseTarget(ncr)}
                disabled={closeMutation.isPending}
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline disabled:opacity-50 dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8"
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
                className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-blue-600 hover:bg-blue-500/10 hover:underline dark:text-blue-400 dark:hover:bg-blue-500/20 sm:min-h-8"
              >
                إنشاء CAPA
              </button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  const table = useReactTable({
    data: ncrs ?? [],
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
      title="تقارير عدم المطابقة"
      description="تتبع وحل حالات عدم المطابقة في الجودة"
      actions={
        canWrite && (
          <button
            onClick={() => setFormOpen(true)}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            تقرير جديد
          </button>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          {/* F5: neither picker had `label` nor `ariaLabel`, so each was named
              only by its placeholder — which the chosen value replaces. */}
          <SelectField ariaLabel="تصفية حسب حالة التقرير" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <SelectField ariaLabel="تصفية حسب خطورة التقرير" value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} options={[{ value: '', label: 'جميع الخطورات' }, ...severityOptions]} className="w-40" />
          {orderFilter && (
            <span className="inline-flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-1.5 text-xs font-medium">
              أمر الإنتاج: {orderNumberById.get(orderFilter) ?? orderFilter}
              <button onClick={() => setOrderFilter('')} className="text-primary hover:underline" title="إزالة تصفية أمر الإنتاج">
                ✕ مسح
              </button>
            </span>
          )}
        </div>

        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول تقارير عدم المطابقة"
          emptyMessage="لم يتم العثور على تقارير عدم المطابقة."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(ncrs ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

      {/* Create NCR Dialog */}
      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="تقرير عدم مطابقة جديد" onSave={handleCreate} saveLabel="إنشاء التقرير" isLoading={createMutation.isPending} error={formError}>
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
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">المنتج:</span> {investigateTarget.productName || '—'}</p>
            <p><span className="font-medium">الكمية المتأثرة:</span> {investigateTarget.affectedQuantity}{investigateTarget.unit ? ` ${investigateTarget.unit}` : ''}</p>
            <p><span className="font-medium">المصدر:</span> {sourceLabel(investigateTarget.source)}</p>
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
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">المنتج:</span> {dispositionTarget.productName || '—'}</p>
            <p><span className="font-medium">الكمية المتأثرة:</span> {dispositionTarget.affectedQuantity}{dispositionTarget.unit ? ` ${dispositionTarget.unit}` : ''}</p>
            <p><span className="font-medium">المصدر:</span> {sourceLabel(dispositionTarget.source)}</p>
          </div>
        )}
        <SelectField label="الإجراء" value={dispositionForm.disposition} onChange={(e) => setDispositionForm((f) => ({ ...f, disposition: e.target.value }))} options={dispositionOptions} />
        {dispositionTarget && (
          <p className="text-xs text-muted-foreground">{dispositionEffect(dispositionForm.disposition, dispositionTarget.affectedQuantity, dispositionTarget.unit)}</p>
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
            <dt className="text-muted-foreground">التصرف</dt>
            <dd className="min-w-0 break-words">{dispositionLabel(closeTarget.disposition)}</dd>
            <dt className="text-muted-foreground">الكمية المتأثرة</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{fmtNum(closeTarget.affectedQuantity)}{closeTarget.unit ? ` ${closeTarget.unit}` : ''}</bdi></dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">
              بعد الإغلاق لن يظهر ضمن التقارير المفتوحة.
            </dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
