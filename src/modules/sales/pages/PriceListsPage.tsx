import { useState, useMemo } from 'react';
import { AlertTriangle, Plus, Search, Tag, X } from 'lucide-react';
import { usePriceLists, useCreatePriceEntry, useSetPriceActive } from '../hooks/usePriceLists';
import { useSalesCustomers } from '../hooks/useSales';
import { useProductList } from '../../../hooks/useProducts';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { customerOption, productOption } from '../../../lib/selectLabels';
import { arDate, fmtNum } from '../../../lib/arLocale';
import { useAuthStore } from '../../../stores/authStore';
import { useBaseCurrency } from '../../../hooks/useBaseCurrency';
import { toUserMessage } from '../../../lib/errorMessages';
import { filterProductsForUse } from '../../../types/firebase/products';

const CARD = 'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const PRIMARY_BTN = 'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';

export default function PriceListsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('sales:write');
  const { data: entries, isLoading, isError, refetch } = usePriceLists();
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
  // A price list prices what is SOLD.
  const productOptions = useMemo(() => filterProductsForUse(productsData?.data ?? [], 'sellable').map((p) => productOption(p)), [productsData]);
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
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            أسعار العملاء
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحديد الأسعار المخصصة لكل عميل والأسعار الافتراضية وفترات السريان
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => { setCurrency(baseCurrency ?? ''); setFormOpen(true); }}
            className={PRIMARY_BTN}
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            إضافة سعر
          </button>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="البحث في أسعار العملاء"
        className={`${CARD} flex flex-wrap items-center justify-between gap-gutter-md p-gutter-md`}
      >
        <div className="relative flex w-full items-center sm:w-[360px]">
          <Search
            className="pointer-events-none absolute start-gutter-md h-5 w-5 text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالعميل أو المنتج..."
            aria-label="بحث بالعميل أو المنتج"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-10 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <span
          role="status"
          className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          {`${filtered.length} سعر`}
        </span>
      </section>

      {/* Price lists table */}
      {isLoading ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل أسعار العملاء"
          className={`${CARD} p-gutter-lg`}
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
        </section>
      ) : isError ? (
        <section className={`${CARD} flex flex-col items-center justify-center gap-gutter-sm p-section text-center`}>
          <h2 className="font-warm-headline text-warm-title-lg text-light-error dark:text-dark-error">
            تعذّر تحميل أسعار العملاء
          </h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            حدث خطأ أثناء قراءة البيانات — القائمة فارغة لأنها لم تُحمّل، وليست خالية فعلاً.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] items-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
          >
            إعادة المحاولة
          </button>
        </section>
      ) : filtered.length > 0 ? (
        <section className={`${CARD} overflow-hidden`}>
          {/* `min-w-[640px]`: with only `w-full` the browser COMPRESSES the
              columns instead of engaging the horizontal scroller, so at 320px a
              6-column table gave ~45px per column. The minimum is what makes
              the wrapper actually scroll. */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-start">
              <caption className="sr-only">أسعار العملاء</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <tr>
                  {/* D3: `whitespace-nowrap` so Arabic headers stay one line and the
                      header band matches the row height beneath it. */}
                  {['العميل', 'المنتج', 'السعر', 'النافذة', 'الحالة', ...(canWrite ? ['إجراء'] : [])].map((label) => (
                    <th
                      key={label}
                      scope="col"
                      className="whitespace-nowrap px-4 py-3 text-start font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant/60 dark:divide-dark-outline-variant/60">
                {filtered.map((e) => (
                  <tr
                    key={e.id}
                    className="transition-colors hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                  >
                    <td className="whitespace-nowrap px-4 py-3">
                      {e.customerId === '*' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-light-secondary-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
                          <Tag className="h-3 w-3" aria-hidden="true" />
                          افتراضي (*)
                        </span>
                      ) : (
                        <span className="font-warm-body text-warm-body-sm">{nameOf.c(e.customerId)}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-warm-body text-warm-body-sm">{nameOf.p(e.productId)}</td>
                    {/* D21: money column — `text-end tabular-nums whitespace-nowrap`
                        so the figures line up and never wrap mid-number. */}
                    <td className="whitespace-nowrap px-4 py-3 text-start font-warm-mono text-warm-mono-md tabular-nums">
                      <bdi>{`${fmtNum(e.unitPrice)} ${e.currency ?? ''}`}</bdi>
                    </td>
                    {/* C12: `←` used as a range arrow is a bare LTR glyph in an RTL
                        run; the two dates are isolated instead of joined by it. */}
                    <td className="whitespace-nowrap px-4 py-3 font-warm-mono text-warm-mono-sm tabular-nums">
                      <bdi>{arDate(e.effectiveFrom)}</bdi>
                      <span className="mx-1 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">←</span>
                      <bdi>{arDate(e.effectiveTo)}</bdi>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={e.isActive === false ? 'inactive' : 'active'} />
                    </td>
                    {canWrite && (
                      <td className="px-4 py-3">
                        {e.isActive !== false ? (
                          <button
                            type="button"
                            onClick={() => setDeactivateId(e.id)}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-error/50 px-gutter-sm font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error/50 dark:text-dark-error dark:hover:bg-dark-error-container/30 dark:focus-visible:ring-dark-error"
                          >
                            إيقاف
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveMutation.mutate({ id: e.id, isActive: true })}
                            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-success/50 px-gutter-sm font-warm-label text-warm-label-sm text-light-success transition-colors hover:bg-light-success-container/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-success dark:border-dark-success/50 dark:text-dark-success dark:hover:bg-dark-success-container/30 dark:focus-visible:ring-dark-success"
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
        </section>
      ) : (
        <div className={`${CARD} flex flex-col items-center justify-center gap-gutter-sm p-8 text-center`}>
          <Tag className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد أسعار خاصة بعد — أضف سعراً افتراضياً (*) أو لعميل محدد.
          </p>
        </div>
      )}

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إضافة سعر عميل جديد"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
      >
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
          <div
            role="status"
            className="flex items-start gap-2 rounded-warm-md border border-light-warning/50 bg-light-warning-container/40 p-3 dark:border-dark-warning/50 dark:bg-dark-warning-container/25"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-light-warning dark:text-dark-warning" aria-hidden="true" />
            <div className="font-warm-body text-warm-body-sm text-light-on-warning-container dark:text-dark-on-warning-container">
              <p className="font-semibold">
                {`تنبيه تداخل فترات الصلاحية: يوجد ${overlappingEntries.length} سعر نشط متداخل لنفس العميل والمنتج. سيُعتمد أحدث سعر عند التسعير.`}
              </p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {overlappingEntries.slice(0, 3).map((e) => (
                  <li key={e.id} className="font-warm-mono text-warm-mono-sm">
                    <bdi>
                      {`${fmtNum(e.unitPrice)} ${e.currency ?? ''} (${arDate(e.effectiveFrom)} ← ${arDate(e.effectiveTo)})`}
                    </bdi>
                  </li>
                ))}
              </ul>
              <p className="mt-1">يمكنك الحفظ مع ذلك.</p>
            </div>
          </div>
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
    </div>
  );
}
