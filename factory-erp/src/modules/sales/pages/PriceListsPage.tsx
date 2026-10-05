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
import { arDate, fmtNum } from '../../../lib/arLocale';
import { useAuthStore } from '../../../stores/authStore';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import { toUserMessage } from '../../../lib/errorMessages';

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
  // Seeded from the CONFIGURED company currency, not the literal `'SAR'` that
  // used to sit here. A price entry denominated in a currency the company does
  // not trade in silently misprices every quote built from it.
  const baseCurrency = useBaseCurrency();
  const [currency, setCurrency] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [deactivateId, setDeactivateId] = useState<string | null>(null);

  const customerOptions = useMemo(() => [
    { value: '*', label: 'سعر افتراضي — كل العملاء' },
    ...((customers ?? []).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))),
  ], [customers]);
  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);
  const nameOf = useMemo(() => {
    const cm = new Map((customers ?? []).map((c) => [c.id, c] as const));
    const pm = new Map((productsData?.data ?? []).map((p) => [p.id, p] as const));
    return {
      c: (id: string) => {
        if (id === '*') return 'افتراضي';
        const c = cm.get(id);
        if (c?.name?.trim()) return c.name;
        return c?.code ?? '—';
      },
      p: (id: string) => {
        const p = pm.get(id);
        if (p?.name?.trim()) return p.name;
        return p?.code ?? '—';
      },
    };
  }, [customers, productsData]);

  const filtered = useMemo(() => {
    const list = entries ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((e) => [nameOf.c(e.customerId), nameOf.p(e.productId), String(e.unitPrice)].join(' ').toLowerCase().includes(term));
  }, [entries, search, nameOf]);

  // Display-only overlap hint from the already-loaded price list (never blocks submit).
  const overlappingEntries = useMemo(() => {
    if (!customerId || !productId) return [];
    const newFrom = effectiveFrom ? new Date(effectiveFrom).getTime() : Number.NEGATIVE_INFINITY;
    const newTo = effectiveTo ? new Date(effectiveTo).getTime() : Number.POSITIVE_INFINITY;
    return (entries ?? []).filter((e) => {
      if (e.customerId !== customerId || e.productId !== productId || e.isActive === false) return false;
      const f = e.effectiveFrom?.toDate?.()?.getTime() ?? Number.NEGATIVE_INFINITY;
      const t = e.effectiveTo?.toDate?.()?.getTime() ?? Number.POSITIVE_INFINITY;
      return newFrom <= t && f <= newTo;
    });
  }, [entries, customerId, productId, effectiveFrom, effectiveTo]);

  const deactivateEntry = useMemo(
    () => (entries ?? []).find((e) => e.id === deactivateId) ?? null,
    [entries, deactivateId],
  );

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
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإضافة' }) });
    }
  };

  return (
    <EntityPageLayout
      title="أسعار العملاء"
      description="أسعار خاصة لكل عميل ومنتج مع نوافذ سريان — تُستخدم عند التسعير"
      actions={canWrite ? (
        <button onClick={() => { setCurrency(baseCurrency ?? ''); setFormOpen(true); }} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          إضافة سعر
        </button>
      ) : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={setSearch} searchPlaceholder="بحث بالعميل أو المنتج..." />
      {isLoading ? <LoadingState /> : filtered.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          {/* `min-w-[640px]`: with only `w-full` the browser COMPRESSES the
              columns instead of engaging the horizontal scroller, so at 320px a
              6-column table gave ~45px per column. The minimum is what makes
              the wrapper actually scroll. */}
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                {/* D3: `whitespace-nowrap` so Arabic headers stay one line and the
                    header band matches the row height beneath it. */}
                <th className="whitespace-nowrap px-3 py-2 text-start font-medium text-muted-foreground">العميل</th>
                <th className="whitespace-nowrap px-3 py-2 text-start font-medium text-muted-foreground">المنتج</th>
                <th className="whitespace-nowrap px-3 py-2 text-end font-medium text-muted-foreground">السعر</th>
                <th className="whitespace-nowrap px-3 py-2 text-start font-medium text-muted-foreground">النافذة</th>
                <th className="whitespace-nowrap px-3 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                {canWrite && <th className="whitespace-nowrap px-3 py-2 text-start font-medium text-muted-foreground">إجراء</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2">{nameOf.c(e.customerId)}</td>
                  <td className="px-3 py-2">{nameOf.p(e.productId)}</td>
                  {/* D21: money column — `text-end tabular-nums whitespace-nowrap`
                      so the figures line up and never wrap mid-number. */}
                  <td className="whitespace-nowrap px-3 py-2 text-end font-medium tabular-nums">
                    <bdi>{`${fmtNum(e.unitPrice)} ${e.currency ?? ''}`}</bdi>
                  </td>
                  {/* C12: `←` used as a range arrow is a bare LTR glyph in an RTL
                      run; the two dates are isolated instead of joined by it. */}
                  <td className="whitespace-nowrap px-3 py-2 text-xs">
                    <bdi>{arDate(e.effectiveFrom)}</bdi>
                    <span className="mx-1 text-muted-foreground" aria-hidden="true">←</span>
                    <bdi>{arDate(e.effectiveTo)}</bdi>
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={e.isActive === false ? 'inactive' : 'active'} /></td>
                  {canWrite && (
                    <td className="px-3 py-2">
                      {e.isActive !== false ? (
                        <button
                          onClick={() => setDeactivateId(e.id)}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-red-600 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
                        >
                          إيقاف
                        </button>
                      ) : (
                        <button
                          onClick={() => setActiveMutation.mutate({ id: e.id, isActive: true })}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-emerald-700 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0 dark:text-emerald-400"
                        >
                          تفعيل
                        </button>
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
          <TextField
            label="العملة"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            placeholder={baseCurrency ?? 'غير محددة'}
            hint={baseCurrency ? `عملة الشركة: ${baseCurrency}` : 'لم يتم إعداد عملة الشركة بعد.'}
          />
          <TextField label="ساري من" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          <TextField label="ساري حتى" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} />
        </div>
        {overlappingEntries.length > 0 && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {`تنبيه: يوجد ${overlappingEntries.length} سعر نشط متداخل لنفس العميل والمنتج`}
            {overlappingEntries.slice(0, 3).map((e) => (
              <span key={e.id}>
                {` — ${fmtNum(e.unitPrice)} ${e.currency ?? ''} (${arDate(e.effectiveFrom)} ← ${arDate(e.effectiveTo)})`}
              </span>
            ))}
            {'. يمكنك الحفظ مع ذلك.'}
          </p>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!deactivateId}
        onOpenChange={(open) => { if (!open) setDeactivateId(null); }}
        title="إيقاف السعر"
        description={deactivateEntry
          ? `سيتم إيقاف سعر ${nameOf.c(deactivateEntry.customerId)} — ${nameOf.p(deactivateEntry.productId)} بمبلغ ${fmtNum(deactivateEntry.unitPrice)} ${deactivateEntry.currency ?? ''} (${arDate(deactivateEntry.effectiveFrom)} ← ${arDate(deactivateEntry.effectiveTo)}). لن يُستخدم في التسعير الجديد.`
          : 'سيتم إيقاف هذا السعر ولن يُستخدم في التسعير الجديد.'}
        confirmLabel="إيقاف"
        variant="destructive"
        onConfirm={async () => {
          if (!deactivateId) return;
          try {
            await setActiveMutation.mutateAsync({ id: deactivateId, isActive: false });
            setDeactivateId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إيقاف السعر.' }) });
          }
        }}
        isLoading={setActiveMutation.isPending}
      />
    </EntityPageLayout>
  );
}
