import { cloneElement, isValidElement, useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Coins,
  Lock,
  ReceiptText,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import {
  useAccountingSettings,
  usePostingAccounts,
  useSaveAccountingSettings,
} from '../hooks/useAccounts';
import { accountOption } from '../../../lib/selectLabels';
import { SelectField } from '../../../components/forms/SelectField';
import { cn } from '../../../lib/utils';
import {
  accountingSettingsSchema,
  monthsAr,
  type AccountingSettingsFormData,
} from '../schemas/accountingSettingsSchema';
import type { Account } from '../../../types/firebase';
import type { AccountingSettingsUpdate } from '../../../types/firebase/accounting_settings';
import { registerNumber } from '../../../lib/formNumber';
import { toUserMessage } from '../../../lib/errorMessages';

const inputCls =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

const monoInputCls = cn(inputCls, 'font-warm-mono text-warm-mono-md');

const selectTriggerCls =
  'min-h-[44px] rounded-warm border-light-outline-variant bg-light-surface font-warm-body text-warm-body-md text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface';

const fieldLabelCls =
  'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const checkboxCls =
  'h-5 w-5 shrink-0 rounded-warm-sm border-light-outline-variant text-light-primary focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-primary dark:focus-visible:ring-dark-primary';

const CURRENCY_OPTIONS = [
  { value: 'SAR', label: 'SAR — ريال سعودي' },
  { value: 'USD', label: 'USD — دولار أمريكي' },
  { value: 'EUR', label: 'EUR — يورو' },
  { value: 'AED', label: 'AED — درهم إماراتي' },
  { value: 'KWD', label: 'KWD — دينار كويتي' },
  { value: 'BHD', label: 'BHD — دينار بحريني' },
  { value: 'QAR', label: 'QAR — ريال قطري' },
  { value: 'OMR', label: 'OMR — ريال عماني' },
  { value: 'EGP', label: 'EGP — جنيه مصري' },
  { value: 'JOD', label: 'JOD — دينار أردني' },
];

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
  // SelectField renders its own trigger button with id `${id}-button`, so a
  // wrapper `<label htmlFor={id}>` cannot name it. Pass the visible label down
  // as the accessible name instead (see SelectField's `ariaLabel` docs).
  const child =
    isValidElement(children) && children.type === SelectField
      ? cloneElement(children as React.ReactElement<{ ariaLabel?: string }>, { ariaLabel: label })
      : children;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={fieldLabelCls}>
        {label}
      </label>
      {child}
      {error && (
        <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
          {error}
        </p>
      )}
    </div>
  );
}

function SettingsCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low',
        className,
      )}
    >
      <div className="flex flex-col gap-1">
        <h2 className="flex items-center gap-gutter-sm font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
          {title}
        </h2>
        {description && (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {description}
          </p>
        )}
      </div>
      {children}
    </section>
  );
}

export default function AccountingSettingsPage() {
  const { hasPermission } = useAuthStore();
  const { data: settings, isLoading, isError, error } = useAccountingSettings();
  const { data: postingAccounts, isLoading: accountsLoading } = usePostingAccounts();
  const saveSettings = useSaveAccountingSettings();

  // `AccountingService.saveSettings` requires ACCOUNTING_WRITE. The page had no
  // permission check at all, so an `accounting:read`-only account — which the
  // parent route guard admits — was handed a fully editable form whose save threw
  // a typed AuthorizationError. Mirrors the gate and read-only banner already
  // used by GeneralSettingsPage and RolesPage.
  const canWriteSettings = hasPermission('accounting:write');

  const accountOptions = useMemo(
    () => (postingAccounts ?? []).map((a: Account) => accountOption(a)),
    [postingAccounts],
  );

  const defaults = useMemo<AccountingSettingsFormData>(
    () => ({
      // Empty until the administrator picks one. It was `'SAR'`, which meant the
      // very control that SETS the company currency pre-filled it with a guess —
      // and that guess then propagated into every document the app created.
      currency: settings?.currency ?? '',
      fiscalYearStartMonth: settings?.fiscalYearStartMonth ?? 1,
      defaultCashAccountId: settings?.defaultCashAccountId ?? '',
      defaultBankAccountId: settings?.defaultBankAccountId ?? '',
      defaultReceivablesAccountId: settings?.defaultReceivablesAccountId ?? '',
      defaultPayablesAccountId: settings?.defaultPayablesAccountId ?? '',
      defaultInventoryAccountId: settings?.defaultInventoryAccountId ?? '',
      defaultInventoryAdjustmentAccountId: settings?.defaultInventoryAdjustmentAccountId ?? '',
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
      defaultExchangeGainLossAccountId: settings?.defaultExchangeGainLossAccountId ?? '',
      defaultPayrollExpenseAccountId: settings?.defaultPayrollExpenseAccountId ?? '',
      defaultPayrollBenefitsExpenseAccountId: settings?.defaultPayrollBenefitsExpenseAccountId ?? '',
      defaultPayrollPayableAccountId: settings?.defaultPayrollPayableAccountId ?? '',
      payrollSocialInsuranceEmployeeRate: settings?.payrollSocialInsuranceEmployeeRate ?? undefined,
      payrollSocialInsuranceEmployerRate: settings?.payrollSocialInsuranceEmployerRate ?? undefined,
      payrollDeductAbsence: settings?.payrollDeductAbsence ?? false,
      payrollOvertimeMultiplier: settings?.payrollOvertimeMultiplier ?? undefined,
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
    if (!canWriteSettings) return;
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
        defaultInventoryAdjustmentAccountId: data.defaultInventoryAdjustmentAccountId || null,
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
        // Required by FxRevaluationService and AccountingEventHandler
        // (FX_REVALUATION posts the unrealized movement against it), so it has
        // to be saveable from here or revaluation can never run.
        defaultExchangeGainLossAccountId: data.defaultExchangeGainLossAccountId || null,
        // HR / payroll mapping. Null (not undefined) clears a mapping when the
        // select is emptied — `saveSettings` filters undefined but keeps null,
        // so an explicit clear actually persists.
        defaultPayrollExpenseAccountId: data.defaultPayrollExpenseAccountId || null,
        defaultPayrollBenefitsExpenseAccountId: data.defaultPayrollBenefitsExpenseAccountId || null,
        defaultPayrollPayableAccountId: data.defaultPayrollPayableAccountId || null,
        // Rates: undefined means "leave whatever is stored", because the form
        // starts empty when no rate is configured and blanking it must not
        // silently mean 0% on a company that HAS a rate set.
        ...(data.payrollSocialInsuranceEmployeeRate !== undefined &&
        !Number.isNaN(data.payrollSocialInsuranceEmployeeRate)
          ? { payrollSocialInsuranceEmployeeRate: data.payrollSocialInsuranceEmployeeRate }
          : {}),
        ...(data.payrollSocialInsuranceEmployerRate !== undefined &&
        !Number.isNaN(data.payrollSocialInsuranceEmployerRate)
          ? { payrollSocialInsuranceEmployerRate: data.payrollSocialInsuranceEmployerRate }
          : {}),
        payrollDeductAbsence: data.payrollDeductAbsence ?? false,
        ...(data.payrollOvertimeMultiplier !== undefined && !Number.isNaN(data.payrollOvertimeMultiplier)
          ? { payrollOvertimeMultiplier: data.payrollOvertimeMultiplier }
          : {}),
      };
      await saveSettings.mutateAsync(payload as AccountingSettingsUpdate);
    } catch {
      // error handled by mutation state
    }
  };

  if (isLoading || accountsLoading) {
    return (
      <div className="stitch-warm flex items-center justify-center py-section">
        <div
          role="status"
          aria-label="جارٍ تحميل إعدادات المحاسبة"
          className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
        />
      </div>
    );
  }

  if (isError) {
    return (
      <div
        role="alert"
        className="stitch-warm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-lg font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
      >
        {toUserMessage(error, { fallback: 'فشل تحميل إعدادات المحاسبة.' })}
      </div>
    );
  }

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            إعدادات المحاسبة
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تهيئة العملة الأساسية، السنة المالية، حسابات الترحيل الافتراضية، وإعدادات الرواتب
          </p>
        </div>
        {/* The configured currency is the value everything is posted in; show
            the persisted one so a not-yet-saved edit is never mistaken for it. */}
        {settings?.currency && (
          <span className="inline-flex items-center gap-gutter-xs rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-1 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <Coins className="h-4 w-4" aria-hidden="true" />
            العملة المحفوظة: <bdi dir="ltr" className="font-warm-mono">{settings.currency}</bdi>
          </span>
        )}
      </header>

      {!canWriteSettings && (
        <div
          role="status"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container p-gutter-md font-warm-body text-warm-body-md text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container"
        >
          <Lock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            وضع القراءة فقط: لا تملك صلاحية تعديل إعدادات المحاسبة
            (<bdi dir="ltr" className="font-warm-mono">accounting:write</bdi>). تم تعطيل جميع الحقول.
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-gutter-lg">
        {/* A disabled fieldset, not per-control guards: without it a read-only
            account could type into fields that never save, and the failure would
            only surface on submit. */}
        <fieldset
          disabled={!canWriteSettings}
          className="m-0 flex flex-col gap-gutter-lg border-0 p-0 disabled:opacity-70"
        >
          {/* 1. Currency & fiscal year */}
          <SettingsCard
            title="العملة والسنة المالية"
            description="الأساسيات التي تعتمد عليها القيود والتقارير"
          >
            <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2">
              <Field id="currency" label="العملة الأساسية" error={errors.currency?.message}>
                <SelectField
                  id="currency"
                  className="w-full"
                  options={CURRENCY_OPTIONS}
                  placeholder="اختر العملة"
                  triggerClassName={selectTriggerCls}
                  {...register('currency')}
                />
                <div className="mt-gutter-xs flex items-start gap-2 rounded-warm border border-light-warning/40 bg-light-warning-container/60 p-3 font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/50 dark:text-dark-on-warning-container">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    تنبيه: تغيير العملة الأساسية بعد ترحيل قيود يؤثر على تقارير التقييم التاريخية وأسعار
                    الصرف والأرصدة الافتتاحية — راجع القيود المرحلة قبل الحفظ.
                  </span>
                </div>
              </Field>
              <Field
                id="fiscalYearStartMonth"
                label="بداية السنة المالية"
                error={errors.fiscalYearStartMonth?.message}
              >
                <div className="relative">
                  <select
                    id="fiscalYearStartMonth"
                    className={cn(inputCls, 'appearance-none pe-10')}
                    {...register('fiscalYearStartMonth', registerNumber)}
                  >
                    {monthsAr.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <CalendarDays
                    className="pointer-events-none absolute end-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  يحدد بداية السنة المالية في التقارير والجرد والإهلاك. تغييره لا يعيد ترتيب
                  الفترات المحاسبية المنشأة مسبقاً — راجعها من صفحة الفترات المحاسبية.
                </p>
              </Field>
            </div>
          </SettingsCard>

          {/* 2. Default accounts */}
          <SettingsCard
            title="الحسابات الافتراضية"
            description="تُستخدم تلقائياً عند ترحيل المعاملات التشغيلية (مبيعات، مشتريات، إنتاج، مخزون)"
          >
            <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2 lg:grid-cols-3">
              <Field id="defaultCashAccountId" label="حساب النقدية">
                <SelectField
                  id="defaultCashAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultCashAccountId')}
                />
              </Field>
              <Field id="defaultBankAccountId" label="حساب البنك">
                <SelectField
                  id="defaultBankAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultBankAccountId')}
                />
              </Field>
              <Field id="defaultReceivablesAccountId" label="حساب العملاء (قبض)">
                <SelectField
                  id="defaultReceivablesAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultReceivablesAccountId')}
                />
              </Field>
              <Field id="defaultPayablesAccountId" label="حساب الموردين (دفع)">
                <SelectField
                  id="defaultPayablesAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultPayablesAccountId')}
                />
              </Field>
              <Field id="defaultVatReceivableAccountId" label="حساب ضريبة المدخلات (مستردة)">
                <SelectField
                  id="defaultVatReceivableAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultVatReceivableAccountId')}
                />
              </Field>
              <Field id="defaultVatPayableAccountId" label="حساب ضريبة المخرجات (مستحقة)">
                <SelectField
                  id="defaultVatPayableAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultVatPayableAccountId')}
                />
              </Field>
              <Field id="defaultInventoryAccountId" label="حساب المخزون">
                <SelectField
                  id="defaultInventoryAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultInventoryAccountId')}
                />
              </Field>
              <Field id="defaultInventoryAdjustmentAccountId" label="حساب تسوية المخزون">
                <SelectField
                  id="defaultInventoryAdjustmentAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultInventoryAdjustmentAccountId')}
                />
              </Field>
              <Field id="defaultRetainedEarningsAccountId" label="حساب الأرباح المحتجزة">
                <SelectField
                  id="defaultRetainedEarningsAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultRetainedEarningsAccountId')}
                />
              </Field>
              <Field id="defaultRevenueAccountId" label="حساب الإيرادات (المبيعات)">
                <SelectField
                  id="defaultRevenueAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultRevenueAccountId')}
                />
              </Field>
              <Field id="defaultCostOfGoodsSoldAccountId" label="حساب تكلفة البضاعة المباعة">
                <SelectField
                  id="defaultCostOfGoodsSoldAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultCostOfGoodsSoldAccountId')}
                />
              </Field>
            </div>
          </SettingsCard>

          {/* 3. Production accounts */}
          <SettingsCard
            title="حسابات الإنتاج"
            description="الحسابات المرتبطة بالدورة الإنتاجية — صرف المواد، تكلفة التحويل، البضائع التامة"
          >
            <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2 lg:grid-cols-3">
              <Field id="defaultWorkInProgressAccountId" label="حساب المخزون تحت التشغيل (WIP)">
                <SelectField
                  id="defaultWorkInProgressAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultWorkInProgressAccountId')}
                />
              </Field>
              <Field id="defaultFinishedGoodsAccountId" label="حساب البضائع التامة الصنع">
                <SelectField
                  id="defaultFinishedGoodsAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultFinishedGoodsAccountId')}
                />
              </Field>
              <Field id="defaultManufacturingOverheadAccountId" label="حساب مصروفات التصنيع">
                <SelectField
                  id="defaultManufacturingOverheadAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultManufacturingOverheadAccountId')}
                />
              </Field>
              <Field id="defaultLaborClearingAccountId" label="حساب تسوية أجور التحويلات">
                <SelectField
                  id="defaultLaborClearingAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultLaborClearingAccountId')}
                />
              </Field>
              <Field id="defaultScrapAccountId" label="حساب البواقي الإنتاجية">
                <SelectField
                  id="defaultScrapAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultScrapAccountId')}
                />
              </Field>
              <Field id="defaultProductionVarianceAccountId" label="حساب فروقات التكلفة الإنتاجية">
                <SelectField
                  id="defaultProductionVarianceAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultProductionVarianceAccountId')}
                />
              </Field>
            </div>
          </SettingsCard>

          {/* 4. Fixed-asset & FX accounts */}
          <div className="grid grid-cols-1 gap-gutter-lg lg:grid-cols-2">
            <SettingsCard
              title="حسابات الأصول الثابتة"
              description="حسابات الإهلاك والتخلص من الأصول — الإهلاك التراكمي ومصروف الإهلاك وربح/خسارة التخلص"
            >
              <div className="grid grid-cols-1 gap-gutter-md">
                <Field id="defaultAccumulatedDepreciationAccountId" label="حساب الإهلاك التراكمي">
                  <SelectField
                    id="defaultAccumulatedDepreciationAccountId"
                    className="w-full"
                    options={accountOptions}
                    placeholder="غير محدد"
                    triggerClassName={selectTriggerCls}
                    {...register('defaultAccumulatedDepreciationAccountId')}
                  />
                </Field>
                <Field id="defaultDepreciationExpenseAccountId" label="حساب مصروف الإهلاك">
                  <SelectField
                    id="defaultDepreciationExpenseAccountId"
                    className="w-full"
                    options={accountOptions}
                    placeholder="غير محدد"
                    triggerClassName={selectTriggerCls}
                    {...register('defaultDepreciationExpenseAccountId')}
                  />
                </Field>
                <Field id="defaultDisposalGainLossAccountId" label="حساب ربح/خسارة التخلص">
                  <SelectField
                    id="defaultDisposalGainLossAccountId"
                    className="w-full"
                    options={accountOptions}
                    placeholder="غير محدد"
                    triggerClassName={selectTriggerCls}
                    {...register('defaultDisposalGainLossAccountId')}
                  />
                </Field>
              </div>
            </SettingsCard>

            {/* FX revaluation target. Deliberately a separate card from the
                disposal account: it serves a different movement. At period end
                this account absorbs the unrealized difference between an
                invoice's carrying value and its value at the closing rate.
                FxRevaluationService refuses to post without it. */}
            <SettingsCard
              title="حسابات العملات الأجنبية"
              description="يُستخدم في قيد إعادة تقييم العملة عند إقفال الفترة، لتسجيل الفرق بين القيمة الدفترية للفاتورة وقيمتها بسعر الإقفال. بدونه لا يمكن إعادة التقييم."
            >
              <div className="grid grid-cols-1 gap-gutter-md">
                <Field
                  id="defaultExchangeGainLossAccountId"
                  label="حساب الربح/الخسارة من فروق الصرف"
                >
                  <SelectField
                    id="defaultExchangeGainLossAccountId"
                    className="w-full"
                    options={accountOptions}
                    placeholder="غير محدد"
                    triggerClassName={selectTriggerCls}
                    {...register('defaultExchangeGainLossAccountId')}
                  />
                </Field>
              </div>
            </SettingsCard>
          </div>

          {/* 5. Payroll & HR. The two rates are left BLANK by default on
              purpose: they are statutory policy that differs by country and by
              employee nationality, so this form must not ship a guessed
              percentage. Blank means no contribution is deducted. */}
          <SettingsCard
            title="الرواتب والموارد البشرية"
            description="تُستخدم في قيد كشوف الرواتب المعتمدة: رواتب مستحقة (دائن)، ومزايا الموظفين لحصة صاحب العمل من الاشتراكات. بدون حساب الرواتب المستحقة لن يمكن ترحيل كشف رواتب."
          >
            <p className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-3 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
              <span className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface">
                مصروف الراتب يُحدَّد لكل موظف على حدة.
              </span>{' '}
              كل موظف يحمل حساب المصروف الذي يُحمَّل عليه راتبه — مصروف تصنيع لعمالة الإنتاج، أو
              مصروف تشغيل للإداريين — ويظهر القيد بمدين مستقل لكل حساب. الحقل أدناه هو الحساب
              الافتراضي فقط، ويمكنك تعديل حساب أي موظف لاحقاً من صفحة الموظفين.
            </p>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-3">
              <Field id="defaultPayrollExpenseAccountId" label="حساب مصروف الرواتب الافتراضي">
                <SelectField
                  id="defaultPayrollExpenseAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultPayrollExpenseAccountId')}
                />
              </Field>
              <Field id="defaultPayrollPayableAccountId" label="حساب رواتب مستحقة">
                <SelectField
                  id="defaultPayrollPayableAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultPayrollPayableAccountId')}
                />
              </Field>
              <Field id="defaultPayrollBenefitsExpenseAccountId" label="حساب مصروف مزايا الموظفين">
                <SelectField
                  id="defaultPayrollBenefitsExpenseAccountId"
                  className="w-full"
                  options={accountOptions}
                  placeholder="غير محدد"
                  triggerClassName={selectTriggerCls}
                  {...register('defaultPayrollBenefitsExpenseAccountId')}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
              <Field
                id="payrollSocialInsuranceEmployeeRate"
                label="نسبة اشتراك الموظف %"
                error={errors.payrollSocialInsuranceEmployeeRate?.message}
              >
                <input
                  id="payrollSocialInsuranceEmployeeRate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  dir="ltr"
                  className={monoInputCls}
                  placeholder="غير محدد"
                  {...register('payrollSocialInsuranceEmployeeRate', { valueAsNumber: true })}
                />
              </Field>
              <Field
                id="payrollSocialInsuranceEmployerRate"
                label="نسبة اشتراك صاحب العمل %"
                error={errors.payrollSocialInsuranceEmployerRate?.message}
              >
                <input
                  id="payrollSocialInsuranceEmployerRate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  dir="ltr"
                  className={monoInputCls}
                  placeholder="غير محدد"
                  {...register('payrollSocialInsuranceEmployerRate', { valueAsNumber: true })}
                />
              </Field>
              <Field
                id="payrollOvertimeMultiplier"
                label="معامل العمل الإضافي (مثال 1.5)"
                error={errors.payrollOvertimeMultiplier?.message}
              >
                <input
                  id="payrollOvertimeMultiplier"
                  type="number"
                  step="0.25"
                  min="0"
                  max="100"
                  dir="ltr"
                  className={monoInputCls}
                  placeholder="غير محدد"
                  {...register('payrollOvertimeMultiplier', { valueAsNumber: true })}
                />
              </Field>
              <label
                htmlFor="payrollDeductAbsence"
                className="flex min-h-[44px] cursor-pointer items-center justify-between gap-gutter-sm self-end rounded-warm border border-light-outline-variant bg-light-surface px-3 dark:border-dark-outline-variant dark:bg-dark-surface"
              >
                <span className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
                  خصم أيام الغياب من الراتب
                </span>
                <input
                  id="payrollDeductAbsence"
                  type="checkbox"
                  className={checkboxCls}
                  {...register('payrollDeductAbsence')}
                />
              </label>
            </div>
          </SettingsCard>

          {/* 6. Auto-posting */}
          <SettingsCard
            title="الترحيل التلقائي للقيود"
            description="عند التفعيل، تُنشأ القيود تلقائياً عند اكتمال المعاملات التشغيلية"
          >
            <label
              htmlFor="autoPostEnabled"
              className="flex cursor-pointer items-center justify-between gap-gutter-md rounded-warm border border-light-outline-variant p-gutter-md transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container"
            >
              <span className="flex items-center gap-gutter-sm font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
                <ReceiptText className="h-5 w-5 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
                ترحيل تلقائي للمعاملات المكتملة
              </span>
              <input
                id="autoPostEnabled"
                type="checkbox"
                className={checkboxCls}
                {...register('autoPostEnabled')}
              />
            </label>
          </SettingsCard>
        </fieldset>

        {/* Save / reset footer */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="min-w-0 flex-1" aria-live="polite">
            {saveSettings.isSuccess && (
              <span
                role="status"
                className="inline-flex items-center gap-1 font-warm-body text-warm-body-sm text-light-success dark:text-dark-success"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                تم حفظ إعدادات المحاسبة بنجاح.
              </span>
            )}
            {saveSettings.isError && (
              <span role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                {toUserMessage(saveSettings.error, { fallback: 'فشل حفظ إعدادات المحاسبة.' })}
              </span>
            )}
            {!saveSettings.isSuccess && !saveSettings.isError && isDirty && (
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                توجد تغييرات غير محفوظة.
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => reset()}
              disabled={saveSettings.isPending || !isDirty}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              إعادة تعيين
            </button>
            <button
              type="submit"
              disabled={saveSettings.isPending || !isDirty || !isValid || !canWriteSettings}
              title={canWriteSettings ? undefined : 'يتطلب صلاحية accounting:write'}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary/90 dark:focus-visible:ring-dark-primary"
            >
              {canWriteSettings ? (
                <Save className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Lock className="h-4 w-4" aria-hidden="true" />
              )}
              {saveSettings.isPending ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </div>
      </form>

      {/* Permission reminder in the page footer, mirroring the module's other
          screens: it explains WHY the form is inert, not just that it is. */}
      <p className="flex items-center gap-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        {canWriteSettings
          ? 'لديك صلاحية تعديل إعدادات المحاسبة (accounting:write).'
          : 'العرض للقراءة فقط. تحتاج صلاحية accounting:write لحفظ إعدادات المحاسبة.'}
      </p>
    </div>
  );
}
