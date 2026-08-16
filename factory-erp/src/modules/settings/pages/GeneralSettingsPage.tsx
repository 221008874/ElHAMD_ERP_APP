import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useGeneralSettings, useUpdateGeneralSettings } from '../hooks/useSettings';
import { generalSettingsSchema, type GeneralSettingsFormData } from '../schemas';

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
      <label htmlFor={id} className="text-sm font-medium leading-none">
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

  const defaults = useMemo<GeneralSettingsFormData>(
    () => ({
      companyName: settings?.companyName ?? '',
      companyNameEn: settings?.companyNameEn ?? '',
      taxId: settings?.taxId ?? '',
      currency: settings?.currency ?? 'SAR',
      defaultWarehouseId: settings?.defaultWarehouseId ?? '',
      lowStockThreshold: settings?.lowStockThreshold ?? 10,
      contactEmail: settings?.contactEmail ?? '',
      contactPhone: settings?.contactPhone ?? '',
      address: settings?.address ?? '',
      fiscalYear: settings?.fiscalYear ?? new Date().getFullYear().toString(),
      allowNegativeStock: settings?.allowNegativeStock ?? false,
      expiryAlertDays: settings?.expiryAlertDays ?? 30,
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
    values: defaults,
  });

  useEffect(() => {
    if (settings) reset(defaults);
  }, [settings, defaults, reset]);

  const onSubmit = async (data: GeneralSettingsFormData) => {
    try {
      await updateSettings.mutateAsync({
        companyName: data.companyName,
        companyNameEn: data.companyNameEn || undefined,
        taxId: data.taxId || undefined,
        currency: data.currency,
        defaultWarehouseId: data.defaultWarehouseId || undefined,
        lowStockThreshold: data.lowStockThreshold ?? undefined,
        contactEmail: data.contactEmail || undefined,
        contactPhone: data.contactPhone || undefined,
        address: data.address || undefined,
        fiscalYear: data.fiscalYear || undefined,
        allowNegativeStock: data.allowNegativeStock,
        expiryAlertDays: data.expiryAlertDays ?? undefined,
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
        {(error as Error)?.message ?? 'فشل تحميل الإعدادات.'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">الإعدادات العامة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          إعدادات النظام: بيانات الشركة، العملة، والمخزن الافتراضي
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

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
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
              <Field id="fiscalYear" label="السنة المالية" error={errors.fiscalYear?.message}>
                <input id="fiscalYear" className={inputCls} {...register('fiscalYear')} />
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
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">العملة والمخزون</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              القيم الافتراضية للمعاملات والتنبيهات
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="currency" label="رمز العملة" error={errors.currency?.message}>
                <input id="currency" className={inputCls} placeholder="SAR" {...register('currency')} />
              </Field>
              <Field
                id="defaultWarehouseId"
                label="المخزن الافتراضي"
                error={errors.defaultWarehouseId?.message}
              >
                <select id="defaultWarehouseId" className={inputCls} {...register('defaultWarehouseId')}>
                  <option value="">بدون مخزن افتراضي</option>
                  {(warehouses?.data ?? []).map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                id="lowStockThreshold"
                label="حد التنبيه عند انخفاض المخزون (%)"
                error={errors.lowStockThreshold?.message}
              >
                <input
                  id="lowStockThreshold"
                  type="number"
                  min={0}
                  max={100}
                  className={inputCls}
                  {...register('lowStockThreshold', { valueAsNumber: true })}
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
                  {...register('expiryAlertDays', { valueAsNumber: true })}
                />
              </Field>
              <label className="flex items-center gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-input text-primary"
                  {...register('allowNegativeStock')}
                />
                <span className="text-sm font-medium leading-none">
                  السماح بكميات سالبة في المخزون
                </span>
              </label>
            </div>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={updateSettings.isPending || !isDirty || !isValid}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {updateSettings.isPending ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </button>
          <button
            type="button"
            onClick={() => reset()}
            disabled={updateSettings.isPending || !isDirty}
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            إعادة تعيين
          </button>
        </div>
      </form>
    </div>
  );
}
