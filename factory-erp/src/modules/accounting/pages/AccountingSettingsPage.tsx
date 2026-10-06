import { cloneElement, isValidElement, useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuthStore } from '../../../stores/authStore';
import {
  useAccountingSettings,
  usePostingAccounts,
  useSaveAccountingSettings,
} from '../hooks/useAccounts';
import { accountOption } from '../../../lib/selectLabels';
import { SelectField } from '../../../components/forms/SelectField';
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
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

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
  const child =
    isValidElement(children) && children.type === SelectField
      ? cloneElement(children as React.ReactElement<{ ariaLabel?: string }>, { ariaLabel: label })
      : children;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium leading-none">
        {label}
      </label>
      {child}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export default function AccountingSettingsPage() {
  const { user, hasPermission } = useAuthStore();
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
    () =>
      (postingAccounts ?? []).map((a: Account) => accountOption(a)),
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
        ...(data.payrollSocialInsuranceEmployeeRate !== undefined && !Number.isNaN(data.payrollSocialInsuranceEmployeeRate)
          ? { payrollSocialInsuranceEmployeeRate: data.payrollSocialInsuranceEmployeeRate }
          : {}),
        ...(data.payrollSocialInsuranceEmployerRate !== undefined && !Number.isNaN(data.payrollSocialInsuranceEmployerRate)
          ? { payrollSocialInsuranceEmployerRate: data.payrollSocialInsuranceEmployerRate }
          : {}),
        payrollDeductAbsence: data.payrollDeductAbsence ?? false,
        ...(data.payrollOvertimeMultiplier !== undefined && !Number.isNaN(data.payrollOvertimeMultiplier)
          ? { payrollOvertimeMultiplier: data.payrollOvertimeMultiplier }
          : {}),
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
        {toUserMessage(error, { fallback: 'فشل تحميل إعدادات المحاسبة.' })}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">إعدادات المحاسبة</h1>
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

      {!canWriteSettings && (
        <div role="status" className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
          العرض للقراءة فقط. تحتاج صلاحية accounting:write لحفظ إعدادات المحاسبة.
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        {/* A disabled fieldset, not per-control guards: without it a
            read-only account could type into fields that never save, and the
            failure would only surface on submit. */}
        <fieldset disabled={!canWriteSettings} className="m-0 space-y-6 border-0 p-0">
        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">العملة والسنة المالية</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              الأساسيات التي تعتمد عليها القيود والتقارير
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <Field id="currency" label="رمز العملة" error={errors.currency?.message}>
                <SelectField
                  id="currency"
                  className={inputCls}
                  options={CURRENCY_OPTIONS}
                  placeholder="اختر العملة"
                  {...register('currency')}
                />
                <p className="text-xs text-amber-700">
                  ⚠ تغيير عملة الأساس بعد ترحيل قيود يؤثر على أرصدة التقارير والأرصدة الافتتاحية — راجع القيود المرحلة قبل الحفظ.
                </p>
                {settings && (
                  <p className="text-xs text-muted-foreground">العملة المحفوظة حالياً: {settings.currency}</p>
                )}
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
                <SelectField
                  id="defaultCashAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultCashAccountId')}
                />
              </Field>
              <Field id="defaultBankAccountId" label="حساب البنك">
                <SelectField
                  id="defaultBankAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultBankAccountId')}
                />
              </Field>
              <Field id="defaultReceivablesAccountId" label="حساب العملاء (قبض)">
                <SelectField
                  id="defaultReceivablesAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultReceivablesAccountId')}
                />
              </Field>
              <Field id="defaultPayablesAccountId" label="حساب الموردين (دفع)">
                <SelectField
                  id="defaultPayablesAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultPayablesAccountId')}
                />
              </Field>
              <Field id="defaultVatReceivableAccountId" label="حساب ضريبة المدخلات (مستردة)">
                <SelectField
                  id="defaultVatReceivableAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultVatReceivableAccountId')}
                />
              </Field>
              <Field id="defaultVatPayableAccountId" label="حساب ضريبة المخرجات (مستحقة)">
                <SelectField
                  id="defaultVatPayableAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultVatPayableAccountId')}
                />
              </Field>
              <Field id="defaultInventoryAccountId" label="حساب المخزون">
                <SelectField
                  id="defaultInventoryAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultInventoryAccountId')}
                />
              </Field>
              <Field id="defaultRetainedEarningsAccountId" label="حساب الأرباح المحتجزة">
                <SelectField
                  id="defaultRetainedEarningsAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultRetainedEarningsAccountId')}
                />
              </Field>
              <Field id="defaultRevenueAccountId" label="حساب الإيرادات (المبيعات)">
                <SelectField
                  id="defaultRevenueAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultRevenueAccountId')}
                />
              </Field>
              <Field id="defaultCostOfGoodsSoldAccountId" label="حساب تكلفة البضاعة المباعة">
                <SelectField
                  id="defaultCostOfGoodsSoldAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultCostOfGoodsSoldAccountId')}
                />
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
                <SelectField
                  id="defaultWorkInProgressAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultWorkInProgressAccountId')}
                />
              </Field>
              <Field id="defaultFinishedGoodsAccountId" label="حساب البضائع التامة الصنع">
                <SelectField
                  id="defaultFinishedGoodsAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultFinishedGoodsAccountId')}
                />
              </Field>
              <Field id="defaultManufacturingOverheadAccountId" label="حساب مصروفات التصنيع">
                <SelectField
                  id="defaultManufacturingOverheadAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultManufacturingOverheadAccountId')}
                />
              </Field>
              <Field id="defaultLaborClearingAccountId" label="حساب تسوية أجور التحويلات">
                <SelectField
                  id="defaultLaborClearingAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultLaborClearingAccountId')}
                />
              </Field>
              <Field id="defaultScrapAccountId" label="حساب البواقي الإنتاجية">
                <SelectField
                  id="defaultScrapAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultScrapAccountId')}
                />
              </Field>
              <Field id="defaultProductionVarianceAccountId" label="حساب فروقات التكلفة الإنتاجية">
                <SelectField
                  id="defaultProductionVarianceAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultProductionVarianceAccountId')}
                />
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
                <SelectField
                  id="defaultAccumulatedDepreciationAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultAccumulatedDepreciationAccountId')}
                />
              </Field>
              <Field id="defaultDepreciationExpenseAccountId" label="حساب مصروف الإهلاك">
                <SelectField
                  id="defaultDepreciationExpenseAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultDepreciationExpenseAccountId')}
                />
              </Field>
              <Field id="defaultDisposalGainLossAccountId" label="حساب ربح/خسارة التخلص">
                <SelectField
                  id="defaultDisposalGainLossAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultDisposalGainLossAccountId')}
                />
              </Field>
            </div>
          </div>
        </div>

        {/* FX revaluation target. Deliberately a separate card from the disposal
            account: it serves a different movement. At period end this account
            absorbs the unrealized difference between an invoice's carrying value
            and its value at the closing rate. FxRevaluationService refuses to
            post without it, and it was not on this form at all, so revaluation
            could never be enabled. */}
        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">حساب فروق أسعار الصرف</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              يُستخدم في قيد إعادة تقييم العملة عند إقفال الفترة، لتسجيل الفرق بين
              القيمة الدفترية للفاتورة وقيمتها بسعر الإقفال. بدونه لا يمكن إعادة
              التقييم.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                id="defaultExchangeGainLossAccountId"
                label="حساب الربح/الخسارة من فروق الصرف"
              >
                <SelectField
                  id="defaultExchangeGainLossAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultExchangeGainLossAccountId')}
                />
              </Field>
            </div>
          </div>
        </div>

        {/* HR / payroll mapping. The two rates are left BLANK by default on
            purpose: they are statutory policy that differs by country and by
            employee nationality, so this form must not ship a guessed
            percentage. Blank means no contribution is deducted — the payslip
            then shows a zero contribution line rather than a fabricated one. */}
        <div className="rounded-lg border bg-card">
          <div className="p-6">
            <h2 className="text-lg font-semibold">الرواتب والموارد البشرية</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              تُستخدم في قيد كشوف الرواتب المعتمدة: رواتب مستحقة (دائن)، ومزايا
              الموظفين لحصة صاحب العمل من الاشتراكات. بدون حساب الرواتب المستحقة
              لن يمكن ترحيل كشف رواتب.
            </p>
            <p className="mt-2 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">مصروف الراتب يُحدَّد لكل موظف على حدة.</span>{' '}
              كل موظف يحمل حساب المصروف الذي يُحمَّل عليه راتبه — مصروف تصنيع
              لعمالة الإنتاج، أو مصروف تشغيل للإداريين — ويظهر القيد بمدين مستقل
              لكل حساب. الحقل أدناه هو الحساب الافتراضي فقط، ويمكنك تعديل حساب أي
              موظف لاحقاً من صفحة الموظفين.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                id="defaultPayrollExpenseAccountId"
                label="حساب مصروف الرواتب الافتراضي"
              >
                <SelectField
                  id="defaultPayrollExpenseAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultPayrollExpenseAccountId')}
                />
              </Field>
              <Field id="defaultPayrollPayableAccountId" label="حساب رواتب مستحقة">
                <SelectField
                  id="defaultPayrollPayableAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultPayrollPayableAccountId')}
                />
              </Field>
              <Field
                id="defaultPayrollBenefitsExpenseAccountId"
                label="حساب مصروف مزايا الموظفين"
              >
                <SelectField
                  id="defaultPayrollBenefitsExpenseAccountId"
                  className={inputCls}
                  options={accountOptions}
                  placeholder="غير محدد"
                  {...register('defaultPayrollBenefitsExpenseAccountId')}
                />
              </Field>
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
                  className={inputCls}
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
                  className={inputCls}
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
                  className={inputCls}
                  placeholder="غير محدد"
                  {...register('payrollOvertimeMultiplier', { valueAsNumber: true })}
                />
              </Field>
            </div>
            <label className="mt-4 flex items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input text-primary"
                {...register('payrollDeductAbsence')}
              />
              <span className="text-sm font-medium leading-none">
                خصم أيام الغياب من الراتب
              </span>
            </label>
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
        </fieldset>

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={saveSettings.isPending || !isDirty || !isValid || !canWriteSettings}
            title={canWriteSettings ? undefined : 'يتطلب صلاحية accounting:write'}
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
