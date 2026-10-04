import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useGeneralSettings, useUpdateGeneralSettings } from '../hooks/useSettings';
import { generalSettingsSchema, type GeneralSettingsFormData } from '../schemas';
import { registerNumber } from '../../../lib/formNumber';
import { arDate } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { SelectField } from '../../../components/forms/SelectField';
import { warehouseOption } from '../../../lib/selectLabels';

const inputCls =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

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
    <div className="space-y-2">
      {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
          descenders (ر، و، ي) and stacked diacritics. */}
      <label htmlFor={id} className="text-sm font-medium leading-snug">
        {label}
      </label>
      {children}
      {error && <p className="text-sm text-destructive">{error}</p>}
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
    }),
    [settings],
  );

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty, isValid },
    reset,
  } = useForm<GeneralSettingsFormData>({
    resolver: zodResolver(generalSettingsSchema),
    mode: 'onTouched',
    values: defaults,
  });

  useEffect(() => {
    if (settings) reset(defaults);
  }, [settings, defaults, reset]);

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
      });
    } catch {
      // error handled by mutation state
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">
        {toUserMessage(error, { fallback: 'فشل تحميل الإعدادات.' })}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        {/* No `tracking-tight`: Arabic is a cursive script and negative
            letter-spacing compresses the space between glyphs, visibly
            degrading the joins. */}
        <h1 className="text-2xl font-bold">الإعدادات العامة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          إعدادات النظام: بيانات الشركة والمخزن الافتراضي — والعمليات المالية تُضبط من إعدادات المحاسبة
        </p>
      </div>

      {updateSettings.isSuccess && (
        <div className="rounded-md bg-primary/10 p-3 text-sm text-primary">
          تم حفظ الإعدادات بنجاح.
        </div>
      )}
      {updateSettings.isError && (
        <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">
          {updateSettings.error instanceof Error
            ? updateSettings.error.message
            : 'فشل حفظ الإعدادات.'}
        </div>
      )}
      {!canWriteSettings && (
        <div role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          لديك صلاحية قراءة الإعدادات فقط — الحفظ يتطلب صلاحية settings:write.
        </div>
      )}
      {writeDenied && (
        <div role="alert" className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">
          لا تملك صلاحية حفظ الإعدادات.
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <fieldset disabled={!canWriteSettings} className="m-0 space-y-6 border-0 p-0">
        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">بيانات الشركة</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              تظهر في المستندات والتقارير
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="companyName" label="اسم الشركة" error={errors.companyName?.message}>
                <input id="companyName" className={inputCls} {...register('companyName')} />
              </Field>
              <Field id="companyNameEn" label="اسم الشركة (إنجليزي)" error={errors.companyNameEn?.message}>
                <input id="companyNameEn" className={inputCls} {...register('companyNameEn')} />
              </Field>
              <Field id="taxId" label="السجل التجاري / الرقم الضريبي" error={errors.taxId?.message}>
                <input id="taxId" className={inputCls} {...register('taxId')} />
              </Field>
              <Field id="contactEmail" label="البريد الإلكتروني" error={errors.contactEmail?.message}>
                <input id="contactEmail" type="email" className={inputCls} {...register('contactEmail')} />
              </Field>
              <Field id="contactPhone" label="الهاتف" error={errors.contactPhone?.message}>
                <input id="contactPhone" className={inputCls} {...register('contactPhone')} />
              </Field>
              <div className="sm:col-span-2">
                <Field id="address" label="العنوان" error={errors.address?.message}>
                  <input id="address" className={inputCls} {...register('address')} />
                </Field>
              </div>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                تُضبط العملة وبداية السنة المالية والحسابات المحاسبية من إعدادات المحاسبة — لا توجد حقول مالية مستقلة هنا.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">المخزون</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              القيم الافتراضية للمخازن والتنبيهات — وعلى أن العملة تُضبط من إعدادات المحاسبة
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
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
                  className={inputCls}
                  {...register('expiryAlertDays', registerNumber)}
                />
              </Field>
              <label className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input text-primary"
                  {...register('allowNegativeStock')}
                />
                <span className="text-sm font-medium leading-snug">
                  السماح بكميات سالبة في المخزون
                </span>
              </label>
              <p className="text-xs text-amber-600 dark:text-amber-400 sm:col-span-2">
                تحذير: تفعيل هذا الخيار يبيح البيع بالزيادة وظهور أرصدة سالبة في المخزون — راجع الحركات قبل التفعيل.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">الجرد الدوري (تصنيف ABC)</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              عدد الأيام بين كل جرد فعلي حسب تصنيف الصنف — يُستخدم في جدول الجرد المستحق
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-3">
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
                  className={inputCls}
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
                  className={inputCls}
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
                  className={inputCls}
                  {...register('cycleCountDaysC', registerNumber)}
                />
              </Field>
            </div>
          </div>
        </div>

        {settings && (
          <p className="text-xs text-muted-foreground">
            {`أنشئ في: ${arDate(settings.createdAt)}`}
            {' · '}
            {`آخر تحديث: ${arDate(settings.updatedAt)}`}
          </p>
        )}
        </fieldset>

        {/* `flex-wrap`: two Arabic buttons ≈300px with no way to reflow inside
            a 272px content column at 320px. */}
        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={!canWriteSettings || updateSettings.isPending || !isDirty || !isValid}
            className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {updateSettings.isPending ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </button>
          <button
            type="button"
            onClick={() => reset()}
            disabled={updateSettings.isPending || !isDirty}
            className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            إعادة تعيين
          </button>
        </div>
      </form>
    </div>
  );
}
