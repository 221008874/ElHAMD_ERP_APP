import { useMemo, useState } from 'react';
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
import type { QualityInspection, InspectionResult } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';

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
  const productMismatch = !!form.productId && referenceProductIds.length > 0 && !referenceProductIds.includes(form.productId);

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
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إتمام الفحص.' });
    }
  };

  const columns = [
    inspectionColumnHelper.accessor('inspectionNumber', {
      header: 'رقم الفحص',
      cell: (info) => <span className="font-medium">{info.getValue()}</span>,
    }),
    inspectionColumnHelper.accessor('inspectionType', {
      header: 'النوع',
      cell: (info) => <StatusBadge status={info.getValue()} />,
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
              <span className="block text-xs text-muted-foreground">{insp.productCode}</span>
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
            {insp.lotNumber && <span className="block">دفعة: {insp.lotNumber}</span>}
            {insp.serialNumber && <span className="block">تسلسلي: {insp.serialNumber}</span>}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">-</span>
        );
      },
    }),
    inspectionColumnHelper.display({
      id: 'reference',
      header: 'المرجع',
      cell: (info) => {
        const insp = info.row.original;
        return insp.referenceType === 'production_order' && insp.referenceId ? (
          <span className="text-xs">
            <Link to={`/production/orders/${insp.referenceId}`} className="text-primary hover:underline">
              {referenceTypeLabel(insp.referenceType)}: {referenceDisplayById.get(insp.referenceId) ?? 'عرض'}
            </Link>
          </span>
        ) : insp.referenceId ? (
          <span className="text-xs">{referenceTypeLabel(insp.referenceType)}: {referenceDisplayById.get(insp.referenceId) ?? '—'}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{referenceTypeLabel(insp.referenceType)}</span>
        );
      },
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
    }),
    inspectionColumnHelper.accessor('inspectorName', {
      header: 'الفاحص',
      cell: (info) => info.getValue(),
    }),
    inspectionColumnHelper.accessor((insp) => insp.scheduledDate.seconds * 1000, {
      id: 'scheduledDate',
      header: 'المجدول',
      cell: (info) => (
        <span>{new Date(info.getValue()).toLocaleDateString()}</span>
      ),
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
            <span className="font-medium">{info.getValue()}</span>
            {insp.status === 'completed' && (
              <span className="block text-xs text-muted-foreground">
                ناجح {insp.passedQuantity} · راسب {insp.failedQuantity} · معلق {insp.holdQuantity}
                {insp.inspectedQuantity > 0 && (
                  <> · عيوب {((insp.failedQuantity / insp.inspectedQuantity) * 100).toFixed(1)}%</>
                )}
              </span>
            )}
          </span>
        );
      },
    }),
    inspectionColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const insp = info.row.original;
        return canWrite ? (
          <div className="flex gap-2">
            {insp.status === 'scheduled' && (
              <button
                onClick={() => startMutation.mutate(insp.id)}
                disabled={startMutation.isPending}
                className="text-xs text-blue-600 hover:underline disabled:opacity-50"
              >
                بدء
              </button>
            )}
            {insp.status === 'in_progress' && (
              <>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'pass' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                >
                  ناجح
                </button>
                <button
                  onClick={() => { setCompleteTarget({ inspection: insp, result: 'fail' }); setCompleteNotes(''); }}
                  disabled={completeMutation.isPending}
                  className="text-xs text-red-600 hover:underline disabled:opacity-50"
                >
                  راسب
                </button>
              </>
            )}
            {(insp.status === 'scheduled' || insp.status === 'in_progress') && (
              <button
                onClick={() => setCancelTarget(insp)}
                disabled={cancelMutation.isPending}
                className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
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
        {/* Filters */}
        <div className="flex gap-3">
          <SelectField
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={statusFilters}
            className="w-40"
          />
          <SelectField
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
        <div className="grid grid-cols-2 gap-4">
          <TextField
            label="الحد الأدنى للتفاوت (toleranceLower)"
            type="number"
            step="any"
            value={form.toleranceLower}
            onChange={(e) => setForm((f) => ({ ...f, toleranceLower: e.target.value }))}
            placeholder="مثال: 0.5"
          />
          <TextField
            label="الحد الأقصى للتفاوت (toleranceUpper)"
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
        <div className="space-y-2 mt-2">
          <TextAreaField label="ملاحظات (اختياري)" value={completeNotes} onChange={(e) => setCompleteNotes(e.target.value)} />
        </div>
      </ConfirmDialog>

      {/* Cancel confirm: names the target; no reason input (cancel service takes id only) */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء الفحص"
        description={cancelTarget ? `سيتم إلغاء الفحص ${cancelTarget.inspectionNumber} للمنتج ${cancelTarget.productName} (الكمية ${cancelTarget.inspectedQuantity}). لن تُحتسب أي كمية ولن يمكن إتمامه بعد الإلغاء.` : ''}
        confirmLabel="تأكيد الإلغاء"
        variant="destructive"
        onConfirm={() => { if (cancelTarget) cancelMutation.mutate(cancelTarget.id); setCancelTarget(null); }}
        isLoading={cancelMutation.isPending}
      />
    </EntityPageLayout>
  );
}
