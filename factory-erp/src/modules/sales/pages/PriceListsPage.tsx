import { useState, useMemo } from 'react';
import { usePriceLists, useCreatePriceEntry, useSetPriceActive } from '../hooks/usePriceLists';
import { useSalesCustomers } from '../hooks/useSales';
import { useProductList } from '../../../hooks/useProducts';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useToast } from '../../../components/feedback/toast/Toast';
import { customerOption, productOption } from '../../../lib/selectLabels';
import { useAuthStore } from '../../../stores/authStore';

export default function PriceListsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('sales:write');
  const { data: entries, isLoading } = usePriceLists();
  const { data: customers } = useSalesCustomers();
  const { data: productsData } = useProductList({ pageSize: 500 });
  const createMutation = useCreatePriceEntry();
  const setActiveMutation = useSetPriceActive();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [customerId, setCustomerId] = useState('');
  const [productId, setProductId] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [currency, setCurrency] = useState('SAR');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [deactivateId, setDeactivateId] = useState<string | null>(null);

  const customerOptions = useMemo(() => [
    { value: '*', label: 'سعر افتراضي — كل العملاء' },
    ...((customers ?? []).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))),
  ], [customers]);
  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);
  const nameOf = useMemo(() => {
    const cm = new Map((customers ?? []).map((c) => [c.id, c.name]));
    const pm = new Map((productsData?.data ?? []).map((p) => [p.id, p.name]));
    return { c: (id: string) => (id === '*' ? 'افتراضي' : (cm.get(id) ?? id)), p: (id: string) => pm.get(id) ?? id };
  }, [customers, productsData]);

  const filtered = useMemo(() => {
    const list = entries ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((e) => [nameOf.c(e.customerId), nameOf.p(e.productId), String(e.unitPrice)].join(' ').toLowerCase().includes(term));
  }, [entries, search, nameOf]);

  const handleCreate = async () => {
    if (!customerId || !productId || !(Number(unitPrice) > 0)) {
      toast({ type: 'error', title: 'خطأ', description: 'العميل والمنتج وسعر موجب مطلوبة.' });
      return;
    }
    if (effectiveFrom && effectiveTo && new Date(effectiveTo) <= new Date(effectiveFrom)) {
      toast({ type: 'error', title: 'خطأ', description: 'تاريخ الانتهاء يجب أن يكون بعد البداية.' });
      return;
    }
    try {
      await createMutation.mutateAsync({
        customerId,
        productId,
        unitPrice: Number(unitPrice),
        currency: currency || undefined,
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : undefined,
        effectiveTo: effectiveTo ? new Date(effectiveTo) : undefined,
      });
      toast({ type: 'success', title: 'تمت الإضافة', description: 'تمت إضافة سعر العميل.' });
      setFormOpen(false);
      setCustomerId(''); setProductId(''); setUnitPrice(''); setEffectiveFrom(''); setEffectiveTo('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإضافة' });
    }
  };

  return (
    <EntityPageLayout
      title="أسعار العملاء"
      description="أسعار خاصة لكل عميل ومنتج مع نوافذ سريان — تُستخدم عند التسعير"
      actions={canWrite ? (
        <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          إضافة سعر
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={setSearch} searchPlaceholder="بحث بالعميل أو المنتج..." />
      {isLoading ? <LoadingState /> : filtered.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start font-medium text-muted-foreground">العميل</th>
                <th className="px-3 py-2 text-start font-medium text-muted-foreground">المنتج</th>
                <th className="px-3 py-2 text-start font-medium text-muted-foreground">السعر</th>
                <th className="px-3 py-2 text-start font-medium text-muted-foreground">النافذة</th>
                <th className="px-3 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                {canWrite && <th className="px-3 py-2 text-start font-medium text-muted-foreground">إجراء</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{nameOf.c(e.customerId)}</td>
                  <td className="px-3 py-2">{nameOf.p(e.productId)}</td>
                  <td className="px-3 py-2 font-medium">{e.unitPrice.toLocaleString()} {e.currency ?? ''}</td>
                  <td className="px-3 py-2 text-xs">
                    {(e.effectiveFrom?.toDate?.()?.toLocaleDateString() ?? '—')} ← {(e.effectiveTo?.toDate?.()?.toLocaleDateString() ?? '—')}
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={e.isActive === false ? 'inactive' : 'active'} /></td>
                  {canWrite && (
                    <td className="px-3 py-2">
                      {e.isActive !== false ? (
                        <button onClick={() => setDeactivateId(e.id)} className="text-xs text-red-600 hover:underline">إيقاف</button>
                      ) : (
                        <button onClick={() => setActiveMutation.mutate({ id: e.id, isActive: true })} className="text-xs text-emerald-700 hover:underline">تفعيل</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">لا توجد أسعار خاصة بعد — أضف سعراً افتراضياً (*) أو لعميل محدد.</p>
      )}

      <FormDialog open={formOpen} onOpenChange={setFormOpen} title="إضافة سعر عميل" onSave={handleCreate} isLoading={createMutation.isPending}>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField label="العميل" options={customerOptions} value={customerId} onChange={(e) => setCustomerId(e.target.value)} placeholder="اختر..." />
          <SelectField label="المنتج" options={productOptions} value={productId} onChange={(e) => setProductId(e.target.value)} placeholder="اختر..." />
          <TextField label="سعر الوحدة" type="number" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} placeholder="0" />
          <TextField label="العملة" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder="SAR" />
          <TextField label="ساري من" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          <TextField label="ساري حتى" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} />
        </div>
      </FormDialog>

      <ConfirmDialog
        open={!!deactivateId}
        onOpenChange={(open) => { if (!open) setDeactivateId(null); }}
        title="إيقاف السعر"
        description="سيتم إيقاف هذا السعر ولن يُستخدم في التسعير الجديد."
        confirmLabel="إيقاف"
        variant="destructive"
        onConfirm={async () => {
          if (!deactivateId) return;
          try {
            await setActiveMutation.mutateAsync({ id: deactivateId, isActive: false });
            setDeactivateId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إيقاف السعر.' });
          }
        }}
        isLoading={setActiveMutation.isPending}
      />
    </EntityPageLayout>
  );
}
