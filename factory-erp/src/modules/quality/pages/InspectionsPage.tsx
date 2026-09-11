import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useInspectionList, useCreateInspection, useStartInspection, useCompleteInspection, useCancelInspection } from '../hooks/useQuality';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useAuthStore } from '../../../stores/authStore';
import type { QualityInspection, InspectionResult } from '../../../types/firebase';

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

export default function InspectionsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('quality:write');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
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
  });
  const [formError, setFormError] = useState('');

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
          ? [{ parameter: form.checkParameter, expectedValue: form.checkExpected }]
          : [],
      });
      setFormOpen(false);
      setForm({ inspectionType: 'incoming', referenceType: 'manual', referenceId: '', productCode: '', productName: '', productId: '', lotNumber: '', serialNumber: '', inspectorName: '', inspectorId: '', scheduledDate: new Date().toISOString().slice(0, 10), inspectedQuantity: '', checkParameter: '', checkExpected: '' });
    } catch {
      setFormError('فشل في إنشاء الفحص');
    }
  };

  const handleComplete = async (inspection: QualityInspection, result: InspectionResult) => {
    const passedQty = result === 'pass' ? inspection.inspectedQuantity : 0;
    const failedQty = result === 'fail' ? inspection.inspectedQuantity : 0;
    const holdQty = result === 'conditional' ? inspection.inspectedQuantity : 0;
    await completeMutation.mutateAsync({
      id: inspection.id,
      result,
      checks: inspection.checks.map((c) => ({ ...c })),
      passedQuantity: passedQty,
      failedQuantity: failedQty,
      holdQuantity: holdQty,
    });
  };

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
        {isLoading ? (
          <LoadingState />
        ) : inspections && inspections.length > 0 ? (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم الفحص</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">النوع</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المنتج</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الفاحص</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المجدول</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">النتيجة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {inspections.map((insp: QualityInspection) => (
                  <tr key={insp.id} className="border-b hover:bg-muted/50">
                    <td className="px-4 py-2 font-medium">{insp.inspectionNumber}</td>
                    <td className="px-4 py-2"><StatusBadge status={insp.inspectionType} /></td>
                    <td className="px-4 py-2">
                      {insp.productId ? (
                        <Link to={`/inventory/stock-levels?productId=${insp.productId}`} className="text-primary hover:underline">{insp.productName}</Link>
                      ) : (
                        insp.productName
                      )}
                    </td>
                    <td className="px-4 py-2">{insp.inspectorName}</td>
                    <td className="px-4 py-2">
                      {new Date(insp.scheduledDate.seconds * 1000).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-2"><StatusBadge status={insp.status} /></td>
                    <td className="px-4 py-2">
                      {insp.result ? <StatusBadge status={insp.result} /> : '-'}
                    </td>
                    <td className="px-4 py-2">{insp.inspectedQuantity}</td>
                    <td className="px-4 py-2">
                      {canWrite && (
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
                                onClick={() => handleComplete(insp, 'pass')}
                                disabled={completeMutation.isPending}
                                className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                              >
                                ناجح
                              </button>
                              <button
                                onClick={() => handleComplete(insp, 'fail')}
                                disabled={completeMutation.isPending}
                                className="text-xs text-red-600 hover:underline disabled:opacity-50"
                              >
                                راسب
                              </button>
                            </>
                          )}
                          {(insp.status === 'scheduled' || insp.status === 'in_progress') && (
                            <button
                              onClick={() => cancelMutation.mutate(insp.id)}
                              disabled={cancelMutation.isPending}
                              className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
                            >
                              إلغاء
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
          <p className="text-sm text-muted-foreground">لم يتم العثور على فحوصات.</p>
        )}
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
          onChange={(e) => setForm((f) => ({ ...f, referenceType: e.target.value as QualityInspection['referenceType'] }))}
          options={referenceTypeOptions}
        />
        <TextField
          label="معرف المرجع"
          value={form.referenceId}
          onChange={(e) => setForm((f) => ({ ...f, referenceId: e.target.value }))}
          placeholder="معرف الدفعة / أمر الإنتاج / الاستلام (اختياري)"
        />
        <TextField
          label="كود المنتج"
          value={form.productCode}
          onChange={(e) => setForm((f) => ({ ...f, productCode: e.target.value }))}
          required
        />
        <TextField
          label="اسم المنتج"
          value={form.productName}
          onChange={(e) => setForm((f) => ({ ...f, productName: e.target.value }))}
          required
        />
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
        <TextField
          label="اسم الفاحص"
          value={form.inspectorName}
          onChange={(e) => setForm((f) => ({ ...f, inspectorName: e.target.value }))}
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
      </FormDialog>
    </EntityPageLayout>
  );
}
