import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import {
  useAccountingSettings,
  usePostingAccounts,
  useSaveAccountingSettings,
} from '../hooks/useAccounts';
import {
  accountingSettingsSchema,
  monthsAr,
  type AccountingSettingsFormData,
} from '../schemas/accountingSettingsSchema';
import type { Account } from '../../../types/firebase';
import type { AccountingSettingsUpdate } from '../../../types/firebase/accounting_settings';
import { registerNumber } from '../../../lib/formNumber';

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

export default function AccountingSettingsPage() {
  const { user } = useAuthStore();
  const { data: settings, isLoading, isError, error } = useAccountingSettings();
  const { data: postingAccounts, isLoading: accountsLoading } = usePostingAccounts();
  const saveSettings = useSaveAccountingSettings();

  const accountOptions = useMemo(
    () =>
      (postingAccounts ?? []).map((a: Account) => ({
        value: a.id,
        label: `${a.code} — ${a.name}`,
      })),
    [postingAccounts],
  );

  const defaults = useMemo<AccountingSettingsFormData>(
    () => ({
      currency: settings?.currency ?? 'SAR',
      fiscalYearStartMonth: settings?.fiscalYearStartMonth ?? 1,
      defaultCashAccountId: settings?.defaultCashAccountId ?? '',
      defaultBankAccountId: settings?.defaultBankAccountId ?? '',
      defaultReceivablesAccountId: settings?.defaultReceivablesAccountId ?? '',
      defaultPayablesAccountId: settings?.defaultPayablesAccountId ?? '',
      defaultInventoryAccountId: settings?.defaultInventoryAccountId ?? '',
      defaultRetainedEarningsAccountId: settings?.defaultRetainedEarningsAccountId ?? '',
      defaultRevenueAccountId: settings?.defaultRevenueAccountId ?? '',
      defaultCostOfGoodsSoldAccountId: settings?.defaultCostOfGoodsSoldAccountId ?? '',
      defaultWorkInProgressAccountId: settings?.defaultWorkInProgressAccountId ?? '',
      defaultFinishedGoodsAccountId: settings?.defaultFinishedGoodsAccountId ?? '',
      defaultManufacturingOverheadAccountId: settings?.defaultManufacturingOverheadAccountId ?? '',
      defaultScrapAccountId: settings?.defaultScrapAccountId ?? '',
      defaultProductionVarianceAccountId: settings?.defaultProductionVarianceAccountId ?? '',
      defaultAccumulatedDepreciationAccountId: settings?.defaultAccumulatedDepreciationAccountId ?? '',
      defaultDepreciationExpenseAccountId: settings?.defaultDepreciationExpenseAccountId ?? '',
      defaultDisposalGainLossAccountId: settings?.defaultDisposalGainLossAccountId ?? '',
      defaultLaborClearingAccountId: settings?.defaultLaborClearingAccountId ?? '',
      defaultVatReceivableAccountId: settings?.defaultVatReceivableAccountId ?? '',
      defaultVatPayableAccountId: settings?.defaultVatPayableAccountId ?? '',
      autoPostEnabled: settings?.autoPostEnabled ?? true,
    }),
    [settings],
  );

  const {
    register,
    handleSubmit,
    formState: { errors, isDirty, isValid },
    reset,
  } = useForm<AccountingSettingsFormData>({
    resolver: zodResolver(accountingSettingsSchema),
    mode: 'onTouched',
    values: defaults,
  });

  useEffect(() => {
    if (settings) reset(defaults);
  }, [settings, defaults, reset]);

  const onSubmit = async (data: AccountingSettingsFormData) => {
    try {
      const payload: Record<string, unknown> = {
        currency: data.currency,
        fiscalYearStartMonth: data.fiscalYearStartMonth,
        autoPostEnabled: data.autoPostEnabled,
        defaultCashAccountId: data.defaultCashAccountId || null,
        defaultBankAccountId: data.defaultBankAccountId || null,
        defaultReceivablesAccountId: data.defaultReceivablesAccountId || null,
        defaultPayablesAccountId: data.defaultPayablesAccountId || null,
        defaultInventoryAccountId: data.defaultInventoryAccountId || null,
        defaultRetainedEarningsAccountId: data.defaultRetainedEarningsAccountId || null,
        defaultRevenueAccountId: data.defaultRevenueAccountId || null,
        defaultCostOfGoodsSoldAccountId: data.defaultCostOfGoodsSoldAccountId || null,
        defaultWorkInProgressAccountId: data.defaultWorkInProgressAccountId || null,
        defaultFinishedGoodsAccountId: data.defaultFinishedGoodsAccountId || null,
        defaultManufacturingOverheadAccountId: data.defaultManufacturingOverheadAccountId || null,
        defaultScrapAccountId: data.defaultScrapAccountId || null,
        defaultProductionVarianceAccountId: data.defaultProductionVarianceAccountId || null,
        defaultAccumulatedDepreciationAccountId: data.defaultAccumulatedDepreciationAccountId || null,
        defaultDepreciationExpenseAccountId: data.defaultDepreciationExpenseAccountId || null,
        defaultDisposalGainLossAccountId: data.defaultDisposalGainLossAccountId || null,
        defaultLaborClearingAccountId: data.defaultLaborClearingAccountId || null,
        defaultVatReceivableAccountId: data.defaultVatReceivableAccountId || null,
        defaultVatPayableAccountId: data.defaultVatPayableAccountId || null,
      };
      if (user?.email) payload.updatedBy = user.email;
      await saveSettings.mutateAsync(payload as AccountingSettingsUpdate);
    } catch {
      // error handled by mutation state
    }
  };

  if (isLoading || accountsLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">
        {(error as Error)?.message ?? 'فشل تحميل إعدادات المحاسبة.'}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">إعدادات المحاسبة</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          العملة، السنة المالية، والحسابات الافتراضية التي ترتبط بها المعاملات التشغيلية
        </p>
      </div>

      {saveSettings.isSuccess && (
        <div className="rounded-md bg-primary/10 p-3 text-sm text-primary">
          تم حفظ إعدادات المحاسبة بنجاح.
        </div>
      )}
      {saveSettings.isError && (
        <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">
          {saveSettings.error instanceof Error
            ? saveSettings.error.message
            : 'فشل حفظ إعدادات المحاسبة.'}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">العملة والسنة المالية</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              الأساسيات التي تعتمد عليها القيود والتقارير
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="currency" label="رمز العملة" error={errors.currency?.message}>
                <input
                  id="currency"
                  className={inputCls}
                  placeholder="SAR"
                  {...register('currency')}
                />
              </Field>
              <Field
                id="fiscalYearStartMonth"
                label="بداية السنة المالية"
                error={errors.fiscalYearStartMonth?.message}
              >
                <select
                  id="fiscalYearStartMonth"
                  className={inputCls}
                  {...register('fiscalYearStartMonth', registerNumber)}
                >
                  {monthsAr.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">الحسابات الافتراضية</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              تُستخدم تلقائياً عند ترحيل المعاملات التشغيلية (مبيعات، مشتريات، إنتاج، مخزون)
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="defaultCashAccountId" label="حساب النقدية">
                <select id="defaultCashAccountId" className={inputCls} {...register('defaultCashAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultBankAccountId" label="حساب البنك">
                <select id="defaultBankAccountId" className={inputCls} {...register('defaultBankAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultReceivablesAccountId" label="حساب العملاء (قبض)">
                <select id="defaultReceivablesAccountId" className={inputCls} {...register('defaultReceivablesAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultPayablesAccountId" label="حساب الموردين (دفع)">
                <select id="defaultPayablesAccountId" className={inputCls} {...register('defaultPayablesAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultVatReceivableAccountId" label="حساب ضريبة المدخلات (مستردة)">
                <select id="defaultVatReceivableAccountId" className={inputCls} {...register('defaultVatReceivableAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultVatPayableAccountId" label="حساب ضريبة المخرجات (مستحقة)">
                <select id="defaultVatPayableAccountId" className={inputCls} {...register('defaultVatPayableAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultInventoryAccountId" label="حساب المخزون">
                <select id="defaultInventoryAccountId" className={inputCls} {...register('defaultInventoryAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultRetainedEarningsAccountId" label="حساب الأرباح المحتجزة">
                <select id="defaultRetainedEarningsAccountId" className={inputCls} {...register('defaultRetainedEarningsAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultRevenueAccountId" label="حساب الإيرادات (المبيعات)">
                <select id="defaultRevenueAccountId" className={inputCls} {...register('defaultRevenueAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="defaultCostOfGoodsSoldAccountId" label="حساب تكلفة البضاعة المباعة">
                <select id="defaultCostOfGoodsSoldAccountId" className={inputCls} {...register('defaultCostOfGoodsSoldAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">حسابات الإنتاج</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              الحسابات المرتبطة بالدورة الإنتاجية — صرف المواد، تكلفة التحويل، البضائع التامة
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="defaultWorkInProgressAccountId" label="حساب المخزون تحت التشغيل (WIP)">
                <select id="defaultWorkInProgressAccountId" className={inputCls} {...register('defaultWorkInProgressAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultFinishedGoodsAccountId" label="حساب البضائع التامة الصنع">
                <select id="defaultFinishedGoodsAccountId" className={inputCls} {...register('defaultFinishedGoodsAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultManufacturingOverheadAccountId" label="حساب مصروفات التصنيع">
                <select id="defaultManufacturingOverheadAccountId" className={inputCls} {...register('defaultManufacturingOverheadAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultLaborClearingAccountId" label="حساب تسوية أجور التحويلات">
                <select id="defaultLaborClearingAccountId" className={inputCls} {...register('defaultLaborClearingAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultScrapAccountId" label="حساب البواقي الإنتاجية">
                <select id="defaultScrapAccountId" className={inputCls} {...register('defaultScrapAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultProductionVarianceAccountId" label="حساب فروقات التكلفة الإنتاجية">
                <select id="defaultProductionVarianceAccountId" className={inputCls} {...register('defaultProductionVarianceAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">حسابات الأصول الثابتة</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              حسابات الإهلاك والتخلص من الأصول — الإهلاك التراكمي ومصروف الإهلاك وربح/خسارة التخلص
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="defaultAccumulatedDepreciationAccountId" label="حساب الإهلاك التراكمي">
                <select id="defaultAccumulatedDepreciationAccountId" className={inputCls} {...register('defaultAccumulatedDepreciationAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultDepreciationExpenseAccountId" label="حساب مصروف الإهلاك">
                <select id="defaultDepreciationExpenseAccountId" className={inputCls} {...register('defaultDepreciationExpenseAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
              <Field id="defaultDisposalGainLossAccountId" label="حساب ربح/خسارة التخلص">
                <select id="defaultDisposalGainLossAccountId" className={inputCls} {...register('defaultDisposalGainLossAccountId')}>
                  <option value="">غير محدد</option>
                  {accountOptions.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </Field>
            </div>
          </div>
        </div>

        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">الترحيل التلقائي</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              عند التفعيل، تُنشأ القيود تلقائياً عند اكتمال المعاملات التشغيلية
            </p>
            <label className="mt-4 flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input text-primary"
                {...register('autoPostEnabled')}
              />
              <span className="text-sm font-medium leading-none">
                ترحيل تلقائي للمعاملات المكتملة
              </span>
            </label>
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={saveSettings.isPending || !isDirty || !isValid}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground ring-offset-background transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            {saveSettings.isPending ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </button>
          <button
            type="button"
            onClick={() => reset()}
            disabled={saveSettings.isPending || !isDirty}
            className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          >
            إعادة تعيين
          </button>
        </div>
      </form>
    </div>
  );
}
