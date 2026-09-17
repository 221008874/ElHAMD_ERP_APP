import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useNcrList, useCreateNcr, useInvestigateNcr, useDispositionNcr, useCloseNcr } from '../hooks/useQuality';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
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
import { customerOption, productOption, productionOrderOption, userOption } from '../../../lib/selectLabels';
import { buildNcrReceiptOption } from '../lib/ncrReceiptOptions';
import { useSalesReturnsForNcr } from '../../sales/hooks/useSales';
import type { Ncr, NcrSeverity, NcrSource } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';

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
  const [formOpen, setFormOpen] = useState(false);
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
    return [{ value: '', label: 'اختياري' }, ...rows.map((g) => buildNcrReceiptOption({ id: g.id, grNumber: g.grNumber, purchaseOrderId: g.purchaseOrderId, itemsCount: g.items?.length, receivedDate: g.createdAt ? new Date(g.createdAt.seconds * 1000).toLocaleDateString() : undefined }, poNumberById, poSupplierIdByPoId, supplierNameById))];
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
  // G04 overdue: due date past + status not closed/verified.
  const isOverdue = (ncr: Ncr) =>
    !!ncr.targetDate &&
    ncr.targetDate.seconds * 1000 < new Date().getTime() &&
    ncr.status !== 'closed' &&
    ncr.status !== 'verified';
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تسجيل التحقيق.' });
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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تسجيل التصرف.' });
    }
  };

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
          <SelectField value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <SelectField value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} options={[{ value: '', label: 'جميع الخطورات' }, ...severityOptions]} className="w-40" />
          {orderFilter && (
            <span className="inline-flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-1.5 text-xs font-medium">
              أمر الإنتاج: {orderNumberById.get(orderFilter) ?? orderFilter}
              <button onClick={() => setOrderFilter('')} className="text-primary hover:underline" title="إزالة تصفية أمر الإنتاج">
                ✕ مسح
              </button>
            </span>
          )}
        </div>

        {isLoading ? (
          <LoadingState />
        ) : ncrs && ncrs.length > 0 ? (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم التقرير</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">العنوان</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الخطورة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المصدر</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المنتج</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية المتأثرة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الدفعة / التسلسلي</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">أمر الإنتاج</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاستلام</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">العمر</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">العميل</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المبلِّغ</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المسؤول</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">تاريخ الاستحقاق</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجراء</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المرتجعات المرتبطة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {ncrs.map((ncr: Ncr) => (
                  <tr key={ncr.id} className="border-b hover:bg-muted/50">
                    <td className="px-4 py-2 font-medium">{ncr.ncrNumber}</td>
                    <td className="px-4 py-2 max-w-[200px] truncate" title={ncr.title}>{ncr.title}</td>
                    <td className="px-4 py-2"><StatusBadge status={ncr.severity} /></td>
                    <td className="px-4 py-2"><StatusBadge status={ncr.source} /></td>
                    <td className="px-4 py-2">
                      {ncr.productId ? (
                        <Link to={`/inventory/stock-levels?productId=${ncr.productId}`} className="text-primary hover:underline">{ncr.productName}</Link>
                      ) : (
                        ncr.productName || '-'
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {ncr.affectedQuantity}{ncr.unit ? ` ${ncr.unit}` : ''}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {ncr.lotNumber || ncr.serialNumber ? (
                        <>
                          {ncr.lotNumber && <span className="block">دفعة: {ncr.lotNumber}</span>}
                          {ncr.serialNumber && <span className="block">تسلسلي: {ncr.serialNumber}</span>}
                        </>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {ncr.productionOrderId ? (
                        <Link to={`/production/orders/${ncr.productionOrderId}`} className="text-primary hover:underline text-xs">{orderNumberById.get(ncr.productionOrderId) ?? 'عرض'}</Link>
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {ncr.goodsReceiptId ? (
                        <Link to="/procurement/goods-receipts" className="text-primary hover:underline text-xs">{grNumberById.get(ncr.goodsReceiptId) ?? 'عرض'}</Link>
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {(ncr.status === 'closed' || ncr.status === 'cancelled') ? (
                        <span className="text-muted-foreground">–</span>
                      ) : (
                        `${daysOpen(ncr)} يوم`
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {ncr.customerId ? (
                        <Link to="/customers" className="text-primary hover:underline text-xs">{ncr.customerName}</Link>
                      ) : (
                        <span className="text-muted-foreground text-xs">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2">{reporterNameById.get(ncr.reportedBy) ?? ncr.reportedByName}</td>
                    <td className="px-4 py-2">{ncr.assignee || <span className="text-muted-foreground text-xs">-</span>}</td>
                    <td className="px-4 py-2 text-xs">
                      {ncr.targetDate ? (
                        <span className="inline-flex items-center gap-1">
                          {new Date(ncr.targetDate.seconds * 1000).toLocaleDateString()}
                          {isOverdue(ncr) && <StatusBadge status="overdue" />}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2"><StatusBadge status={ncr.status} /></td>
                    <td className="px-4 py-2">{ncr.disposition ? <StatusBadge status={ncr.disposition} /> : '-'}</td>
                    <td className="px-4 py-2"><NcrReturnsCell ncrId={ncr.id} /></td>
                    <td className="px-4 py-2">
                      {canWrite && (
                        <div className="flex gap-2">
                          {(ncr.status === 'open' || ncr.status === 'containment') && (
                            <button
                              onClick={() => openInvestigate(ncr)}
                              className="text-xs text-blue-600 hover:underline"
                            >
                              تحقيق
                            </button>
                          )}
                          {ncr.status === 'investigating' && (
                            <button
                              onClick={() => setDispositionTarget(ncr)}
                              className="text-xs text-amber-700 dark:text-amber-400 hover:underline"
                            >
                              إجراء
                            </button>
                          )}
                          {(ncr.status === 'corrective_action' || ncr.status === 'verified') && (
                            <button
                              onClick={() => setCloseTarget(ncr)}
                              disabled={closeMutation.isPending}
                              className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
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
                              className="text-xs text-blue-600 hover:underline"
                            >
                              إنشاء CAPA
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">لم يتم العثور على تقارير عدم المطابقة.</p>
        )}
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
        description={closeTarget ? `سيتم إغلاق التقرير ${closeTarget.ncrNumber} (التصرف: ${dispositionLabel(closeTarget.disposition)}، الكمية المتأثرة: ${closeTarget.affectedQuantity}${closeTarget.unit ? ` ${closeTarget.unit}` : ''}). بعد الإغلاق لن يظهر ضمن التقارير المفتوحة.` : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={() => { if (closeTarget) closeMutation.mutate({ id: closeTarget.id }); setCloseTarget(null); }}
        isLoading={closeMutation.isPending}
      />
    </EntityPageLayout>
  );
}
