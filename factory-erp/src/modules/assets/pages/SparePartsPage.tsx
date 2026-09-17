import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useSparePartList, useCreateSparePart, useSparePartUsageList } from '../hooks/useAsset';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { supplierOption } from '../../../lib/selectLabels';
import type { SparePart } from '../../../types/firebase';

const categoryOptions = [
  { value: 'mechanical', label: 'ميكانيكي' },
  { value: 'electrical', label: 'كهربائي' },
  { value: 'hydraulic', label: 'هيدروليكي' },
  { value: 'pneumatic', label: 'هوائي' },
  { value: 'electronic', label: 'إلكتروني' },
  { value: 'consumable', label: 'مستهلك' },
  { value: 'other', label: 'أخرى' },
];

export default function SparePartsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const [showLowStock, setShowLowStock] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    code: '', name: '', description: '', category: 'mechanical',
    stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs',
    unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '',
  });
  const [formError, setFormError] = useState('');

  const { data: parts, isLoading } = useSparePartList({ lowStock: showLowStock || undefined });
  const { data: supplierList } = useSupplierList({ pageSize: 500 });

  const supplierOptions = useMemo(() => {
    const rows = supplierList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((s) => supplierOption(s))];
  }, [supplierList]);

  const handleSupplierPick = (supplierId: string) => {
    const s = (supplierList?.data ?? []).find((x) => x.id === supplierId);
    setForm((f) => ({ ...f, supplierId, supplierName: s?.name ?? '' }));
  };
  const { data: allUsage } = useSparePartUsageList({ limit: 1000 });
  const createMutation = useCreateSparePart();

  const usageStats = useMemo(() => {
    const stats: Record<string, { totalUsed: number; workOrderCount: number }> = {};
    for (const u of allUsage ?? []) {
      const entry = stats[u.sparePartId] ?? (stats[u.sparePartId] = { totalUsed: 0, workOrderCount: 0 });
      entry.totalUsed += u.quantityUsed;
      entry.workOrderCount += 1;
    }
    return stats;
  }, [allUsage]);

  const openCreate = () => {
    const autoCode = nextCode((parts ?? []).map((p) => p.code), { prefix: 'SP' });
    setForm({ code: autoCode, name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    setFormError('');
    setFormOpen(true);
  };

  const handleCreate = async () => {
    if (!form.code || !form.name || !form.stockQuantity || !form.unitCost) {
      setFormError('الكود والاسم والكمية والتكلفة مطلوبة');
      return;
    }
    try {
      await createMutation.mutateAsync({
        code: form.code, name: form.name, description: form.description || undefined,
        category: form.category as SparePart['category'],
        stockQuantity: Number(form.stockQuantity), minimumStock: Number(form.minimumStock) || 0,
        reorderQuantity: Number(form.reorderQuantity) || 0, unit: form.unit,
        unitCost: Number(form.unitCost),
        supplierId: form.supplierId || undefined,
        supplierName: form.supplierName || undefined,
        leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : undefined,
        storageLocation: form.storageLocation || undefined,
      });
      setFormOpen(false);
      setForm({ code: '', name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    } catch { setFormError('فشل في إنشاء قطعة غيار'); }
  };

  const isLowStock = (p: SparePart) => p.stockQuantity <= p.minimumStock;

  return (
    <EntityPageLayout
      title="مخزون قطع الغيار"
      description="إدارة قطع الغيار وتتبع مستويات المخزون"
      actions={canWrite && (
        <button onClick={openCreate} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">قطعة جديدة</button>
      )}
    >
      <div className="space-y-4">
        <div className="flex gap-3 items-center">
          <button
            onClick={() => setShowLowStock(!showLowStock)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium border ${showLowStock ? 'bg-red-50 border-red-300 text-red-700 dark:bg-red-950 dark:border-red-700 dark:text-red-300' : 'bg-card hover:bg-accent'}`}
          >
            {showLowStock ? 'عرض المخزون المنخفض' : 'عرض المخزون المنخفض'}
          </button>
        </div>

        {isLoading ? <LoadingState /> : parts && parts.length > 0 ? (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكود</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاسم</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الفئة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المخزون</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحد الأدنى</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">إعادة الطلب</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة الوحدة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المورد</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الموقع</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاستهلاك</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">المخزون العام</th>
                </tr>
              </thead>
              <tbody>
                {parts.map((p: SparePart) => {
                  const usage = usageStats[p.id];
                  return (
                    <tr key={p.id} className={`border-b hover:bg-muted/50 ${isLowStock(p) ? 'bg-red-50/50 dark:bg-red-950/30' : ''}`}>
                      <td className="px-4 py-2 font-medium">{p.code}</td>
                      <td className="px-4 py-2">{p.name}</td>
                      <td className="px-4 py-2 capitalize">{p.category}</td>
                      <td className="px-4 py-2 text-start font-medium">
                        <span className={isLowStock(p) ? 'text-red-600' : ''}>{p.stockQuantity} {p.unit}</span>
                      </td>
                      <td className="px-4 py-2 text-start">{p.minimumStock} {p.unit}</td>
                      <td className="px-4 py-2 text-start">{p.reorderQuantity} {p.unit}</td>
                      <td className="px-4 py-2 text-start">{p.unitCost.toLocaleString()}</td>
                      <td className="px-4 py-2">{p.supplierName || '-'}</td>
                      <td className="px-4 py-2">{p.storageLocation || '-'}</td>
                      <td className="px-4 py-2">
                        {usage ? (
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">{usage.totalUsed} {p.unit}</span>
                            <Link
                              to="/assets/work-orders"
                              className="text-xs text-blue-600 hover:underline dark:text-blue-400"
                              title={`${usage.workOrderCount} أوامر عمل`}
                            >
                              {usage.workOrderCount} أمر عمل
                            </Link>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {p.linkedProductId ? (
                          <Link
                            to={`/inventory/stock-levels`}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 dark:hover:bg-emerald-900"
                          >
                            عرض المخزون
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted-foreground">لم يتم العثور على قطع غيار.</p>}
      </div>

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="قطعة غيار جديدة" onSave={handleCreate} saveLabel="إنشاء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="كود القطعة" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} required disabled title="يُنشأ تلقائياً" />
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="الفئة" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} options={categoryOptions} />
        <TextField label="كمية المخزون" type="number" value={form.stockQuantity} onChange={(e) => setForm((f) => ({ ...f, stockQuantity: e.target.value }))} required />
        <TextField label="الحد الأدنى للمخزون" type="number" value={form.minimumStock} onChange={(e) => setForm((f) => ({ ...f, minimumStock: e.target.value }))} />
        <TextField label="كمية إعادة الطلب" type="number" value={form.reorderQuantity} onChange={(e) => setForm((f) => ({ ...f, reorderQuantity: e.target.value }))} />
        <SelectField label="الوحدة" options={unitOptions} value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} />
        <TextField label="تكلفة الوحدة" type="number" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} required />
        <SelectField label="المورد" options={supplierOptions} value={form.supplierId} onChange={(e) => handleSupplierPick(e.target.value)} />
        <TextField label="مدة التسليم (أيام)" type="number" value={form.leadTimeDays} onChange={(e) => setForm((f) => ({ ...f, leadTimeDays: e.target.value }))} />
        <TextField label="موقع التخزين" value={form.storageLocation} onChange={(e) => setForm((f) => ({ ...f, storageLocation: e.target.value }))} />
      </FormDialog>
    </EntityPageLayout>
  );
}
