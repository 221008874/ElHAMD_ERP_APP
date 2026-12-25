import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Building2, CalendarClock, Factory, Lock, RotateCcw, Save, TriangleAlert, Warehouse } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useGeneralSettings, useUpdateGeneralSettings } from '../hooks/useSettings';
import { generalSettingsSchema, type GeneralSettingsFormData } from '../schemas';
import { registerNumber } from '../../../lib/formNumber';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { SelectField } from '../../../components/forms/SelectField';
import { warehouseOption } from '../../../lib/selectLabels';

// Native-input classes for the SelectField TRIGGER (its `className` lands on the
// container, `triggerClassName` on the button). Kept as-is so the picker keeps
// its 40px control height and border.
const inputCls =
  'flex h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

const warmInputCls =
  'min-h-10 w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary disabled:cursor-not-allowed disabled:opacity-50';

const warmCodeInputCls = `${warmInputCls} font-warm-mono text-warm-mono-md text-start`;

const cardCls =
  'flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

const cardTitleCls =
  'flex items-center gap-gutter-sm font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface';

const cardHintCls =
  'font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const fieldLabelCls =
  'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
          descenders (ر، و، ي) and stacked diacritics. */}
      <label htmlFor={id} className={`${fieldLabelCls} leading-snug`}>
        {label}
      </label>
      {children}
      {error && (
        <p className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{error}</p>
      )}
    </div>
  );
}

export default function GeneralSettingsPage() {
  const { data: settings, isLoading, isError, error } = useGeneralSettings();
  const updateSettings = useUpdateGeneralSettings();
  const { data: warehouses } = useWarehouseList();
  const canWriteSettings = useAuthStore((s) => s.hasPermission('settings:write'));
  const [writeDenied, setWriteDenied] = useState(false);

  const warehouseOptions = useMemo(
    () => (warehouses?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })),
    [warehouses]
  );

  const defaults = useMemo<GeneralSettingsFormData>(
    () => ({
      companyName: settings?.companyName ?? '',
      companyNameEn: settings?.companyNameEn ?? '',
      taxId: settings?.taxId ?? '',
      defaultWarehouseId: settings?.defaultWarehouseId ?? '',
      contactEmail: settings?.contactEmail ?? '',
      contactPhone: settings?.contactPhone ?? '',
      address: settings?.address ?? '',
      allowNegativeStock: settings?.allowNegativeStock ?? false,
      expiryAlertDays: settings?.expiryAlertDays ?? 30,
      cycleCountDaysA: settings?.cycleCountDays?.A ?? 30,
      cycleCountDaysB: settings?.cycleCountDays?.B ?? 90,
      cycleCountDaysC: settings?.cycleCountDays?.C ?? 180,
      productionCostTolerancePct: settings?.productionCostTolerancePct ?? 10,
    }),
    [settings],
  );

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty, isValid },
    reset,
    watch,
  } = useForm<GeneralSettingsFormData>({
    resolver: zodResolver(generalSettingsSchema),
    mode: 'onTouched',
    values: defaults,
  });

  useEffect(() => {
    if (settings) reset(defaults);
  }, [settings, defaults, reset]);

  // The amber warning is tied to the checkbox (mockup behaviour): it explains
  // the consequence exactly while the option is enabled.
  const allowNegativeStock = watch('allowNegativeStock');

  const onSubmit = async (data: GeneralSettingsFormData) => {
    if (!canWriteSettings) {
      setWriteDenied(true);
      return;
    }
    setWriteDenied(false);
    try {
      await updateSettings.mutateAsync({
        companyName: data.companyName,
        companyNameEn: data.companyNameEn || undefined,
        taxId: data.taxId || undefined,
        defaultWarehouseId: data.defaultWarehouseId || undefined,
        contactEmail: data.contactEmail || undefined,
        contactPhone: data.contactPhone || undefined,
        address: data.address || undefined,
        allowNegativeStock: data.allowNegativeStock,
        expiryAlertDays: data.expiryAlertDays ?? undefined,
        cycleCountDays: {
          A: data.cycleCountDaysA ?? 30,
          B: data.cycleCountDaysB ?? 90,
          C: data.cycleCountDaysC ?? 180,
        },
        productionCostTolerancePct: data.productionCostTolerancePct ?? undefined,
      });
    } catch {
      // error handled by mutation state
    }
  };

  if (isLoading) {
    return (
      <div className="stitch-warm flex items-center justify-center bg-light-surface py-section dark:bg-dark-surface" role="status" aria-label="جاري تحميل الإعدادات">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary dark:border-t-transparent" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="stitch-warm bg-light-surface dark:bg-dark-surface">
        <div
          role="alert"
          className="rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          {toUserMessage(error, { fallback: 'فشل تحميل الإعدادات.' })}
        </div>
      </div>
    );
  }

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          {/* No `tracking-tight`: Arabic is a cursive script and negative
              letter-spacing compresses the space between glyphs, visibly
              degrading the joins. */}
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الإعدادات العامة
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بيانات المنشأة، إعدادات المخزون الافتراضية، وفترات الجرد الدوري لتصنيف ABC
          </p>
        </div>
      </header>

      {updateSettings.isError && (
        <div
          role="alert"
          className="rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          {toUserMessage(updateSettings.error, { fallback: 'فشل حفظ الإعدادات.' })}
        </div>
      )}
      {!canWriteSettings && (
        <div
          role="status"
          className="flex items-center gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md font-warm-body text-warm-body-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <Lock className="h-[20px] w-[20px] shrink-0" aria-hidden="true" />
          <span>لديك صلاحية قراءة الإعدادات فقط — الحفظ يتطلب صلاحية settings:write.</span>
        </div>
      )}
      {writeDenied && (
        <div
          role="alert"
          className="rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          لا تملك صلاحية حفظ الإعدادات.
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-gutter-lg">
        <fieldset
          disabled={!canWriteSettings}
          className="m-0 flex flex-col gap-gutter-lg border-0 p-0 disabled:opacity-70"
        >
          {/* Card 1: company data */}
          <section aria-labelledby="general-company-heading" className={cardCls}>
            <div>
              <h2 id="general-company-heading" className={cardTitleCls}>
                <Building2 className="h-5 w-5" aria-hidden="true" />
                بيانات الشركة
              </h2>
              <p className={`mt-1 ${cardHintCls}`}>تظهر في المستندات والتقارير</p>
            </div>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
              <Field id="companyName" label="اسم الشركة" error={errors.companyName?.message}>
                <input id="companyName" className={warmInputCls} {...register('companyName')} />
              </Field>
              <Field id="companyNameEn" label="اسم الشركة (إنجليزي)" error={errors.companyNameEn?.message}>
                <input id="companyNameEn" dir="ltr" className={warmCodeInputCls} {...register('companyNameEn')} />
              </Field>
              <Field id="taxId" label="السجل التجاري / الرقم الضريبي" error={errors.taxId?.message}>
                <input id="taxId" dir="ltr" className={warmCodeInputCls} {...register('taxId')} />
              </Field>
              <Field id="contactEmail" label="البريد الإلكتروني" error={errors.contactEmail?.message}>
                <input id="contactEmail" type="email" dir="ltr" className={warmCodeInputCls} {...register('contactEmail')} />
              </Field>
              <Field id="contactPhone" label="الهاتف" error={errors.contactPhone?.message}>
                <input id="contactPhone" type="tel" dir="ltr" className={warmCodeInputCls} {...register('contactPhone')} />
              </Field>
              <div className="sm:col-span-2">
                <Field id="address" label="العنوان" error={errors.address?.message}>
                  <input id="address" className={warmInputCls} {...register('address')} />
                </Field>
              </div>
              <p className={`sm:col-span-2 ${cardHintCls}`}>
                تُضبط العملة وبداية السنة المالية والحسابات المحاسبية من إعدادات المحاسبة — لا توجد حقول مالية مستقلة هنا.
              </p>
            </div>
          </section>

          {/* Card 2: inventory */}
          <section aria-labelledby="general-inventory-heading" className={cardCls}>
            <div>
              <h2 id="general-inventory-heading" className={cardTitleCls}>
                <Warehouse className="h-5 w-5" aria-hidden="true" />
                المخزون
              </h2>
              <p className={`mt-1 ${cardHintCls}`}>
                القيم الافتراضية للمخازن والتنبيهات — وعلى أن العملة تُضبط من إعدادات المحاسبة
              </p>
            </div>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
              <Field
                id="defaultWarehouseId"
                label="المخزن الافتراضي"
                error={errors.defaultWarehouseId?.message}
              >
                {/*
                  C22: `SelectField`'s `className` lands on the CONTAINER, so the
                  native-input classes must move to `triggerClassName` — passing
                  them as `className` styled the wrapper as if it were a control
                  while the trigger kept its own border, doubling both.
                  F5: the outer `<Field>` label does not reach the trigger (the
                  trigger is a `<button>` whose id carries the `-button` suffix), so
                  the trigger had NO accessible name of its own; `ariaLabel` names
                  it. The `-button` suffix is deliberate — `SelectField` renders its
                  own `<label>` against it — so it must not be "simplified" away.
                */}
                <SelectField
                  id="defaultWarehouseId"
                  ariaLabel="المخزن الافتراضي"
                  triggerClassName={inputCls}
                  options={warehouseOptions}
                  placeholder="بدون مخزن افتراضي"
                  {...register('defaultWarehouseId')}
                />
              </Field>
              <Field
                id="expiryAlertDays"
                label="التنبيه على انتهاء الصلاحية (أيام)"
                error={errors.expiryAlertDays?.message}
              >
                <input
                  id="expiryAlertDays"
                  type="number"
                  min={0}
                  max={365}
                  dir="ltr"
                  className={warmCodeInputCls}
                  {...register('expiryAlertDays', registerNumber)}
                />
              </Field>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-gutter-sm sm:col-span-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-light-outline-variant text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-primary dark:focus-visible:ring-dark-primary"
                  {...register('allowNegativeStock')}
                />
                <span className="font-warm-body text-warm-body-md leading-snug">
                  السماح بكميات سالبة في المخزون
                </span>
              </label>
              {allowNegativeStock && (
                <div className="flex items-start gap-gutter-sm rounded-warm border border-light-warning/40 bg-light-warning-container p-3 font-warm-body text-warm-body-sm text-light-on-warning-container sm:col-span-2 dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                  <TriangleAlert className="mt-0.5 h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span>
                    تحذير: تفعيل هذا الخيار يبيح البيع بالزيادة وظهور أرصدة سالبة في المخزون — راجع الحركات قبل التفعيل.
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Card 3: periodic count ABC intervals */}
          <section aria-labelledby="general-cycle-count-heading" className={cardCls}>
            <div>
              <h2 id="general-cycle-count-heading" className={cardTitleCls}>
                <CalendarClock className="h-5 w-5" aria-hidden="true" />
                الجرد الدوري (تصنيف ABC)
              </h2>
              <p className={`mt-1 ${cardHintCls}`}>
                عدد الأيام بين كل جرد فعلي حسب تصنيف الصنف — يُستخدم في جدول الجرد المستحق
              </p>
            </div>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
              <Field
                id="cycleCountDaysA"
                label="الفئة A (أيام)"
                error={errors.cycleCountDaysA?.message}
              >
                <input
                  id="cycleCountDaysA"
                  type="number"
                  min={1}
                  max={3650}
                  dir="ltr"
                  className={warmCodeInputCls}
                  {...register('cycleCountDaysA', registerNumber)}
                />
              </Field>
              <Field
                id="cycleCountDaysB"
                label="الفئة B (أيام)"
                error={errors.cycleCountDaysB?.message}
              >
                <input
                  id="cycleCountDaysB"
                  type="number"
                  min={1}
                  max={3650}
                  dir="ltr"
                  className={warmCodeInputCls}
                  {...register('cycleCountDaysB', registerNumber)}
                />
              </Field>
              <Field
                id="cycleCountDaysC"
                label="الفئة C (أيام)"
                error={errors.cycleCountDaysC?.message}
              >
                <input
                  id="cycleCountDaysC"
                  type="number"
                  min={1}
                  max={3650}
                  dir="ltr"
                  className={warmCodeInputCls}
                  {...register('cycleCountDaysC', registerNumber)}
                />
              </Field>
            </div>
          </section>

          {/* Card 4: production cost reconciliation */}
          <section aria-labelledby="general-production-heading" className={cardCls}>
            <div>
              <h2 id="general-production-heading" className={cardTitleCls}>
                <Factory className="h-5 w-5" aria-hidden="true" />
                الإنتاج
              </h2>
              <p className={`mt-1 ${cardHintCls}`}>
                مقارنة تكلفة المواد القياسية في المسار بتكلفة قائمة المواد — تُظهر تنبيهًا عند تجاوز السماحية
              </p>
            </div>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
              <Field
                id="productionCostTolerancePct"
                label="سماحية فرق تكلفة المواد (%)"
                error={errors.productionCostTolerancePct?.message}
              >
                <input
                  id="productionCostTolerancePct"
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  dir="ltr"
                  className={warmCodeInputCls}
                  {...register('productionCostTolerancePct', registerNumber)}
                />
              </Field>
              <p className={`self-end ${cardHintCls}`}>
                عند إصدار أمر إنتاج: إذا اختلفت تكلفة المواد القياسية في المسار عن تكلفة قائمة المواد بنسبة أكبر من هذه القيمة يظهر تنبيه — لا يُمنع الحفظ. القيمة 0 تعني التنبيه عند أي فرق.
              </p>
            </div>
          </section>

          {settings && (
            <p className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {`أنشئ في: ${arDate(settings.createdAt)}`}
              {' · '}
              {`آخر تحديث: ${arDate(settings.updatedAt)}`}
            </p>
          )}
        </fieldset>

        {/* Action bar. `flex-wrap` on the button row: two Arabic buttons
            ≈300px with no way to reflow inside a 272px content column at 320px. */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span
            role="status"
            className="font-warm-body text-warm-body-sm text-light-success dark:text-dark-success"
          >
            {updateSettings.isSuccess ? 'تم حفظ الإعدادات بنجاح.' : ''}
          </span>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => reset()}
              disabled={updateSettings.isPending || !isDirty}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <RotateCcw className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>إعادة تعيين</span>
            </button>
            <button
              type="submit"
              disabled={!canWriteSettings || updateSettings.isPending || !isDirty || !isValid}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <Save className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>{updateSettings.isPending ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
