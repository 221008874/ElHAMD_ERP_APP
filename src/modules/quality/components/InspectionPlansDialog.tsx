import { useState } from 'react';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList } from '../../../hooks/useProducts';
import { productOption } from '../../../lib/selectLabels';
import { toUserMessage } from '../../../lib/errorMessages';
import {
  useCreateInspectionPlan,
  useInspectionPlans,
  useSetInspectionPlanActive,
} from '../hooks/useQuality';
import type { InspectionType } from '../../../types/firebase/quality_inspections';
import type { InspectionPlan } from '../../../types/firebase/inspection_plans';

const INSPECTION_TYPE_LABELS: Record<InspectionType, string> = {
  incoming: 'وارد',
  in_process: 'تحت التشغيل',
  final: 'نهائي',
  periodic: 'دوري',
  customer_return: 'مرتجع عميل',
};

const INSPECTION_TYPE_OPTIONS = (Object.keys(INSPECTION_TYPE_LABELS) as InspectionType[])
  .map((type) => ({ value: type, label: INSPECTION_TYPE_LABELS[type] }));

const SAMPLING_LABELS = { full: 'كل الكمية', percent: 'نسبة %', fixed: 'عدد ثابت' } as const;
const SAMPLING_OPTIONS = (Object.keys(SAMPLING_LABELS) as Array<keyof typeof SAMPLING_LABELS>)
  .map((method) => ({ value: method, label: SAMPLING_LABELS[method] }));

interface CheckDraft {
  parameter: string;
  expectedValue: string;
  unit: string;
  required: boolean;
}

const emptyCheck = (): CheckDraft => ({ parameter: '', expectedValue: '', unit: '', required: true });

const sectionTitle = 'font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface';
const hint = 'font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const rowAction =
  'inline-flex min-h-[36px] items-center rounded-warm border border-light-outline-variant px-2.5 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container';

/**
 * Inspection-plan configuration.
 *
 * A plan is the switch for the finished-goods quality gate: an ACTIVE `final`
 * plan for a product makes every completion of that product land in quarantine
 * and raise one final inspection. This was the missing half of the feature --
 * `InspectionPlanService` existed with no screen at all, so the gate could
 * never be configured by a user.
 */
export function InspectionPlansDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('quality:write');
  const { data: plans, isLoading } = useInspectionPlans();
  const { data: productList } = useProductList({ pageSize: 200 });
  const createPlan = useCreateInspectionPlan();
  const setActive = useSetInspectionPlanActive();

  const [name, setName] = useState('');
  const [productId, setProductId] = useState('');
  const [inspectionType, setInspectionType] = useState<InspectionType>('final');
  const [samplingMethod, setSamplingMethod] = useState<'full' | 'percent' | 'fixed'>('full');
  const [samplingValue, setSamplingValue] = useState('100');
  const [checks, setChecks] = useState<CheckDraft[]>([emptyCheck()]);
  const [error, setError] = useState<string | null>(null);

  const productOptions = (productList?.data ?? []).map((p) => productOption(p));

  const reset = () => {
    setName('');
    setProductId('');
    setInspectionType('final');
    setSamplingMethod('full');
    setSamplingValue('100');
    setChecks([emptyCheck()]);
    setError(null);
  };

  const handleCreate = async () => {
    if (!user) {
      setError('تعذّر تحديد المستخدم الحالي. أعد تحميل الصفحة.');
      return;
    }
    if (!name.trim()) {
      setError('اسم الخطة مطلوب');
      return;
    }
    if (!productId) {
      setError('المنتج مطلوب');
      return;
    }
    const usable = checks.filter((c) => c.parameter.trim());
    if (usable.length === 0) {
      setError('أضف معيار قياس واحداً على الأقل');
      return;
    }
    const product = productList?.data.find((p) => p.id === productId);
    setError(null);
    try {
      await createPlan.mutateAsync({
        data: {
          name: name.trim(),
          productId,
          productCode: product?.code,
          productName: product?.name,
          inspectionType,
          samplingMethod,
          samplingValue: Math.max(1, Number(samplingValue) || 1),
          checks: usable.map((c) => ({
            parameter: c.parameter.trim(),
            expectedValue: c.expectedValue.trim() || undefined,
            unit: c.unit.trim() || undefined,
            required: c.required,
          })),
        },
        createdBy: user.id,
      });
      reset();
    } catch (e) {
      setError(toUserMessage(e));
    }
  };

  const updateCheck = (index: number, patch: Partial<CheckDraft>) =>
    setChecks((prev) => prev.map((check, i) => (i === index ? { ...check, ...patch } : check)));

  const togglePlan = (plan: InspectionPlan) => {
    setActive.mutate({ id: plan.id, isActive: !plan.isActive });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="خطط الفحص"
      description="الخطة النهائية النشطة لمنتج هي ما يفعّل الحجر الصحي على الناتج عند إتمام أمر الإنتاج."
      size="lg"
      onSave={canWrite ? handleCreate : undefined}
      saveLabel="إضافة الخطة"
      isLoading={createPlan.isPending}
      error={error}
    >
      <section className="flex flex-col gap-2" aria-label="الخطط الحالية">
        <h3 className={sectionTitle}>الخطط الحالية</h3>
        {isLoading ? (
          <p className={hint}>جارٍ تحميل الخطط…</p>
        ) : (plans ?? []).length === 0 ? (
          <p className={hint}>لا توجد خطط فحص بعد.</p>
        ) : (
          <ul className="overflow-hidden rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
            {(plans ?? []).map((plan) => (
              <li
                key={plan.id}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant/70 px-3 py-2 last:border-b-0 dark:border-dark-outline-variant/70"
              >
                <div className="min-w-0">
                  <p className="truncate font-warm-label text-warm-label-md" title={plan.name}>{plan.name}</p>
                  <p className={hint}>
                    {plan.productName ?? 'كل المنتجات'} · {INSPECTION_TYPE_LABELS[plan.inspectionType] ?? plan.inspectionType}
                    {' · '}عينات: {SAMPLING_LABELS[plan.samplingMethod]} {plan.samplingMethod === 'full' ? '' : plan.samplingValue}
                    {' · '}{plan.checks.length} معيار
                  </p>
                </div>
                <div className="flex-wrap items-center gap-2 flex">
                  <span className={
                    plan.isActive
                      ? 'inline-flex items-center rounded-full bg-light-success-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                      : 'inline-flex items-center rounded-full bg-light-surface-container-high px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant'
                  }>
                    {plan.isActive ? 'نشطة' : 'موقوفة'}
                  </span>
                  {canWrite && (
                    <button type="button" onClick={() => togglePlan(plan)} disabled={setActive.isPending} className={rowAction}>
                      {plan.isActive ? 'إيقاف' : 'تفعيل'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canWrite && (
        <section className="flex flex-col gap-3 border-t border-light-outline-variant pt-4 dark:border-dark-outline-variant" aria-label="خطة جديدة">
          <h3 className={sectionTitle}>خطة جديدة</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField label="اسم الخطة" value={name} onChange={(e) => setName(e.target.value)} />
            <SelectField
              label="المنتج"
              options={productOptions}
              placeholder="اختر المنتج"
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
            />
            <SelectField
              label="نوع الفحص"
              options={INSPECTION_TYPE_OPTIONS}
              value={inspectionType}
              onChange={(e) => setInspectionType(e.target.value as InspectionType)}
            />
            <div className="grid grid-cols-2 gap-2">
              <SelectField
                label="طريقة العينات"
                options={SAMPLING_OPTIONS}
                value={samplingMethod}
                onChange={(e) => setSamplingMethod(e.target.value as 'full' | 'percent' | 'fixed')}
              />
              <TextField
                label="القيمة"
                type="number"
                min={1}
                value={samplingValue}
                disabled={samplingMethod === 'full'}
                onChange={(e) => setSamplingValue(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-warm-label text-warm-label-lg">معايير القياس</h4>
              <button type="button" onClick={() => setChecks((prev) => [...prev, emptyCheck()])} className={rowAction}>
                + إضافة معيار
              </button>
            </div>
            {checks.map((check, index) => (
              <div
                key={index}
                className="grid grid-cols-1 gap-2 rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant sm:grid-cols-2"
              >
                <TextField
                  label="المعيار"
                  value={check.parameter}
                  onChange={(e) => updateCheck(index, { parameter: e.target.value })}
                />
                <TextField
                  label="القيمة المتوقعة"
                  value={check.expectedValue}
                  onChange={(e) => updateCheck(index, { expectedValue: e.target.value })}
                />
                <TextField
                  label="الوحدة"
                  value={check.unit}
                  onChange={(e) => updateCheck(index, { unit: e.target.value })}
                />
                <div className="flex items-end justify-between gap-2">
                  <label className="inline-flex items-center gap-2 font-warm-body text-warm-body-sm">
                    <input
                      type="checkbox"
                      checked={check.required}
                      onChange={(e) => updateCheck(index, { required: e.target.checked })}
                    />
                    إلزامي
                  </label>
                  {checks.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setChecks((prev) => prev.filter((_, i) => i !== index))}
                      className="inline-flex min-h-[36px] items-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/40"
                    >
                      حذف
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </FormDialog>
  );
}
