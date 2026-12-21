import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Timestamp } from 'firebase/firestore';
import { Percent, Plus, Tag, Wallet } from 'lucide-react';
import { taxCodeService } from '../../../services/TaxCodeService';
import { costCenterService } from '../../../services/CostCenterService';
import { fxRateService } from '../../../services/FxRateService';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtNum, fmtPct, toLocaleDateString } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

type Section = 'tax' | 'cost' | 'fx';

/* ── Warm design-system class shorthands (see docs/STITCH_WARM_UI_CONVENTIONS.md) ── */
const BTN_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const BTN_TAB_ACTIVE =
  'min-h-10 rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-md text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary';
const BTN_TAB_IDLE =
  'min-h-10 rounded-warm px-4 font-warm-label text-warm-label-md text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';
const CARD =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const TABLE_HEAD =
  'bg-light-surface-container font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';
const ROW_DIVIDER = 'border-b border-light-outline-variant last:border-0 dark:border-dark-outline-variant';
const ROW_HOVER = 'transition-colors duration-100 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container/60';
const TH = 'whitespace-nowrap px-4 py-3 text-start';
const TD = 'whitespace-nowrap px-4 py-3';
const ACTION_LINK =
  'inline-flex min-h-8 items-center justify-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-primary transition-colors duration-100 hover:bg-light-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:hover:bg-dark-primary/15 dark:focus-visible:ring-dark-primary';

const ACTIVE_PILL =
  'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container';
const INACTIVE_PILL =
  'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';

/** Arabic labels for the stored `TaxCodeType` tokens (same wording as the create form). */
const TAX_TYPE_LABELS: Record<string, string> = {
  vat: 'ضريبة القيمة المضافة',
  gst: 'ضريبة السلع والخدمات',
  sales_tax: 'ضريبة المبيعات',
  withholding: 'ضريبة الخصم',
  other: 'أخرى',
};

export default function FinancialMastersPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('accounting:write');
  const qc = useQueryClient();
  const { toast } = useToast();
  const [section, setSection] = useState<Section>('tax');
  const [formOpen, setFormOpen] = useState(false);

  const taxQuery = useQuery({ queryKey: ['taxCodes'], queryFn: () => taxCodeService.getAll() });
  const ccQuery = useQuery({ queryKey: ['costCenters'], queryFn: () => costCenterService.getAll() });
  const fxQuery = useQuery({ queryKey: ['fxRates'], queryFn: () => fxRateService.getAll() });

  const [f, setF] = useState<Record<string, string>>({});
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const [pendingToggle, setPendingToggle] = useState<{
    kind: 'tax' | 'cc';
    id: string;
    label: string;
    toActive: boolean;
  } | null>(null);

  const taxRateNum = f.rate !== undefined && f.rate !== '' && !isNaN(Number(f.rate)) ? Number(f.rate) : null;

  const createTax = useMutation({
    mutationFn: () => {
      if (!f.code || !f.name || !(Number(f.rate) >= 0)) throw new Error('الكود والاسم والنسبة مطلوبة');
      if (f.effectiveFrom && f.effectiveTo && new Date(f.effectiveTo) <= new Date(f.effectiveFrom)) throw new Error('تاريخ الانتهاء يجب أن يكون بعد البداية');
      return taxCodeService.create({
        code: f.code.trim(), name: f.name.trim(), type: (f.type || 'vat') as 'vat' | 'gst' | 'sales_tax' | 'withholding' | 'other',
        rate: Number(f.rate),
        effectiveFrom: f.effectiveFrom ? Timestamp.fromDate(new Date(f.effectiveFrom)) : undefined,
        effectiveTo: f.effectiveTo ? Timestamp.fromDate(new Date(f.effectiveTo)) : undefined,
        isActive: true, notes: f.notes || undefined,
      } as Parameters<typeof taxCodeService.create>[0]);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['taxCodes'] }); setFormOpen(false); setF({}); },
    onError: (e) => toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإنشاء' }) }),
  });
  const toggleTax = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => taxCodeService.update(id, { isActive } as Parameters<typeof taxCodeService.update>[1]),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['taxCodes'] }),
    onError: (e) => toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التغيير' }) }),
  });
  const createCc = useMutation({
    mutationFn: () => {
      if (!f.code || !f.name) throw new Error('الكود والاسم مطلوبان');
      return costCenterService.create({ code: f.code.trim(), name: f.name.trim(), description: f.notes || undefined } as Parameters<typeof costCenterService.create>[0]);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['costCenters'] }); setFormOpen(false); setF({}); },
    onError: (e) => toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإنشاء' }) }),
  });
  const toggleCc = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => costCenterService.update(id, { isActive } as Parameters<typeof costCenterService.update>[1]),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['costCenters'] }),
    onError: (e) => toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل التغيير' }) }),
  });
  const createFx = useMutation({
    mutationFn: () => {
      if (!f.base || !f.target || !(Number(f.rate) > 0) || !f.effectiveDate) throw new Error('العملتان والسعر وتاريخ السريان مطلوبة');
      return fxRateService.create({
        baseCurrency: f.base.trim().toUpperCase(), targetCurrency: f.target.trim().toUpperCase(),
        rate: Number(f.rate), effectiveDate: Timestamp.fromDate(new Date(f.effectiveDate)), notes: f.notes || undefined,
      } as Parameters<typeof fxRateService.create>[0]);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fxRates'] }); setFormOpen(false); setF({}); },
    onError: (e) => toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل الإنشاء' }) }),
  });

  const isLoading = taxQuery.isLoading || ccQuery.isLoading || fxQuery.isLoading;
  const tabs: { key: Section; label: string; icon: typeof Tag }[] = [
    { key: 'tax', label: 'الأكواد الضريبية', icon: Percent },
    { key: 'cost', label: 'مراكز التكلفة', icon: Tag },
    { key: 'fx', label: 'أسعار الصرف', icon: Wallet },
  ];
  const activeTabLabel = tabs.find((t) => t.key === section)?.label ?? '';

  const emptyRow = (message: string) => (
    <div className="flex flex-col items-center gap-gutter-sm px-6 py-12 text-center">
      <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{message}</p>
    </div>
  );

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            البيانات المالية الأساسية
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة الأكواد الضريبية ومراكز التكلفة وأسعار صرف العملات الأجنبية
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={() => { setF({}); setFormOpen(true); }} className={BTN_PRIMARY}>
            <Plus className="h-5 w-5" aria-hidden="true" />
            <span>إضافة</span>
          </button>
        )}
      </header>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="أقسام البيانات المالية الأساسية"
        className="flex flex-wrap gap-2 border-b border-light-outline-variant pb-2 dark:border-dark-outline-variant"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const selected = section === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={`tab-${t.key}`}
              aria-selected={selected}
              aria-controls={`panel-${t.key}`}
              onClick={() => setSection(t.key)}
              className={`inline-flex items-center gap-1 ${selected ? BTN_TAB_ACTIVE : BTN_TAB_IDLE}`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-section">
          <div
            role="status"
            aria-label="جارٍ تحميل البيانات المالية الأساسية"
            className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
          />
        </div>
      ) : section === 'tax' ? (
        <section id="panel-tax" role="tabpanel" aria-labelledby="tab-tax" className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-start text-warm-body-md">
              <thead className={`${TABLE_HEAD} border-b border-light-outline-variant dark:border-dark-outline-variant`}>
                <tr>
                  <th className={TH}>الكود</th>
                  <th className={TH}>الاسم</th>
                  <th className={`${TH} hidden lg:table-cell`}>النوع</th>
                  <th className={`${TH} text-end`}>النسبة</th>
                  <th className={`${TH} hidden md:table-cell`}>فترة السريان</th>
                  <th className={TH}>الحالة</th>
                  {canWrite && <th className={TH}>إجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {(taxQuery.data ?? []).map((t) => (
                  <tr key={t.id} className={`${ROW_DIVIDER} ${ROW_HOVER}`}>
                    <td className={`${TD} font-warm-mono text-warm-mono-sm`}><bdi dir="ltr">{t.code}</bdi></td>
                    <td className={`${TD} max-w-[220px] truncate font-warm-label text-warm-label-md`} title={t.name}>{t.name}</td>
                    <td className={`${TD} hidden font-warm-body text-warm-body-sm lg:table-cell`}>
                      {TAX_TYPE_LABELS[t.type] ?? <bdi dir="ltr">{t.type}</bdi>}
                    </td>
                    <td className={`${TD} text-end font-warm-mono text-warm-mono-md tabular-nums`}>
                      <bdi dir="ltr">{fmtNum((t.rate * 100), { maximumFractionDigits: 4 })}٪</bdi>
                    </td>
                    {/* `·` instead of `←`: a bidi-neutral arrow between two Latin
                        date runs is reordered by the surrounding Arabic and points
                        the wrong way in RTL anyway. */}
                    <td className={`${TD} hidden font-warm-mono text-warm-mono-sm md:table-cell`}>
                      <bdi dir="ltr">{t.effectiveFrom?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                      {' · '}
                      <bdi dir="ltr">{t.effectiveTo?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                    </td>
                    <td className={TD}>
                      <StatusBadge status={t.isActive === false ? 'inactive' : 'active'} className={t.isActive === false ? INACTIVE_PILL : ACTIVE_PILL} />
                    </td>
                    {canWrite && (
                      <td className={TD}>
                        <button
                          type="button"
                          onClick={() => setPendingToggle({ kind: 'tax', id: t.id, label: `${t.code} — ${t.name}`, toActive: t.isActive === false })}
                          className={ACTION_LINK}
                        >
                          {t.isActive === false ? 'تفعيل' : 'إيقاف'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(taxQuery.data ?? []).length === 0 && emptyRow('لا توجد أكواد ضريبية — أضف VAT15 مثلاً بنسبة 0.15.')}
        </section>
      ) : section === 'cost' ? (
        <section id="panel-cost" role="tabpanel" aria-labelledby="tab-cost" className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] border-collapse text-start text-warm-body-md">
              <thead className={`${TABLE_HEAD} border-b border-light-outline-variant dark:border-dark-outline-variant`}>
                <tr>
                  <th className={TH}>الكود</th>
                  <th className={TH}>الاسم</th>
                  <th className={TH}>الحالة</th>
                  {canWrite && <th className={TH}>إجراءات</th>}
                </tr>
              </thead>
              <tbody>
                {(ccQuery.data ?? []).map((c) => (
                  <tr key={c.id} className={`${ROW_DIVIDER} ${ROW_HOVER}`}>
                    <td className={`${TD} font-warm-mono text-warm-mono-sm`}><bdi dir="ltr">{c.code}</bdi></td>
                    <td className={`${TD} max-w-[220px] truncate font-warm-label text-warm-label-md`} title={c.name}>{c.name}</td>
                    <td className={TD}>
                      <StatusBadge status={c.isActive === false ? 'inactive' : 'active'} className={c.isActive === false ? INACTIVE_PILL : ACTIVE_PILL} />
                    </td>
                    {canWrite && (
                      <td className={TD}>
                        <button
                          type="button"
                          onClick={() => setPendingToggle({ kind: 'cc', id: c.id, label: `${c.code} — ${c.name}`, toActive: c.isActive === false })}
                          className={ACTION_LINK}
                        >
                          {c.isActive === false ? 'تفعيل' : 'إيقاف'}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(ccQuery.data ?? []).length === 0 && emptyRow('لا توجد مراكز تكلفة بعد.')}
        </section>
      ) : (
        <section id="panel-fx" role="tabpanel" aria-labelledby="tab-fx" className={`${CARD} overflow-hidden`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] border-collapse text-start text-warm-body-md">
              <thead className={`${TABLE_HEAD} border-b border-light-outline-variant dark:border-dark-outline-variant`}>
                <tr>
                  <th className={TH}>من عملة</th>
                  <th className={TH}>إلى عملة</th>
                  <th className={`${TH} text-end`}>سعر الصرف</th>
                  <th className={TH}>تاريخ السريان</th>
                </tr>
              </thead>
              <tbody>
                {(fxQuery.data ?? []).map((r) => (
                  <tr key={r.id} className={`${ROW_DIVIDER} ${ROW_HOVER}`}>
                    <td className={`${TD} font-warm-mono text-warm-mono-md`}><bdi dir="ltr">{r.baseCurrency}</bdi></td>
                    <td className={`${TD} font-warm-mono text-warm-mono-md`}><bdi dir="ltr">{r.targetCurrency}</bdi></td>
                    <td className={`${TD} text-end font-warm-mono text-warm-mono-md font-medium tabular-nums`}><bdi dir="ltr">{fmtNum(r.rate, { maximumFractionDigits: 6 })}</bdi></td>
                    <td className={`${TD} font-warm-mono text-warm-mono-sm`}><bdi dir="ltr">{toLocaleDateString(r.effectiveDate?.toDate?.() ?? null)}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(fxQuery.data ?? []).length === 0 && emptyRow('لا توجد أسعار صرف — أضف سعر SAR←USD بتاريخ سريان.')}
        </section>
      )}

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={section === 'tax' ? 'إضافة كود ضريبي' : section === 'cost' ? 'إضافة مركز تكلفة' : 'إضافة سعر صرف'}
        description={activeTabLabel}
        onSave={() => { if (section === 'tax') createTax.mutate(); else if (section === 'cost') createCc.mutate(); else createFx.mutate(); }}
        isLoading={createTax.isPending || createCc.isPending || createFx.isPending}
      >
        {section === 'tax' && (
          <div className="grid gap-gutter-md sm:grid-cols-2">
            <TextField label="الكود *" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} placeholder="VAT15" />
            <TextField label="الاسم *" value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="ضريبة القيمة المضافة 15%" />
            <SelectField label="النوع" options={[{ value: 'vat', label: 'ضريبة القيمة المضافة' }, { value: 'gst', label: 'ضريبة السلع والخدمات' }, { value: 'sales_tax', label: 'ضريبة المبيعات' }, { value: 'withholding', label: 'ضريبة الخصم' }, { value: 'other', label: 'أخرى' }]} value={f.type ?? 'vat'} onChange={(e) => set('type', e.target.value)} />
            <TextField label="النسبة (عشرية) *" type="number" value={f.rate ?? ''} onChange={(e) => set('rate', e.target.value)} placeholder="0.15" />
            {taxRateNum !== null && (
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm rounded-warm border border-light-outline-variant bg-light-surface-container-low px-gutter-md py-2 dark:border-dark-outline-variant dark:bg-dark-surface-container sm:col-span-2">
                <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  المعاينة المباشرة:
                </span>
                <span className="font-warm-mono text-warm-mono-md tabular-nums text-light-primary dark:text-dark-primary" dir="ltr">
                  {fmtPct(taxRateNum)}
                </span>
                {taxRateNum > 1 && (
                  <div
                    role="alert"
                    className="w-full rounded-warm bg-light-warning-container p-2 font-warm-body text-warm-body-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container"
                  >
                    ⚠ القيمة أكبر من 1 وستُحتسب {fmtPct(taxRateNum)}. للحصول على 15% أدخل 0.15.
                  </div>
                )}
              </div>
            )}
            <TextField label="ساري من" type="date" value={f.effectiveFrom ?? ''} onChange={(e) => set('effectiveFrom', e.target.value)} />
            <TextField label="ساري حتى" type="date" value={f.effectiveTo ?? ''} onChange={(e) => set('effectiveTo', e.target.value)} />
            <div className="sm:col-span-2"><TextField label="ملاحظات" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
        {section === 'cost' && (
          <div className="grid gap-gutter-md sm:grid-cols-2">
            <TextField label="الكود *" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} placeholder="CC-01" />
            <TextField label="الاسم *" value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="الإنتاج" />
            <div className="sm:col-span-2"><TextField label="الوصف" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
        {section === 'fx' && (
          <div className="grid gap-gutter-md sm:grid-cols-2">
            <TextField label="من عملة *" value={f.base ?? ''} onChange={(e) => set('base', e.target.value)} placeholder="SAR" />
            <TextField label="إلى عملة *" value={f.target ?? ''} onChange={(e) => set('target', e.target.value)} placeholder="USD" />
            <TextField label="السعر *" type="number" value={f.rate ?? ''} onChange={(e) => set('rate', e.target.value)} placeholder="0.27" />
            <TextField label="ساري من *" type="date" value={f.effectiveDate ?? ''} onChange={(e) => set('effectiveDate', e.target.value)} />
            <div className="sm:col-span-2"><TextField label="ملاحظات" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
      </FormDialog>

      {/* Activate / deactivate confirm */}
      <ConfirmDialog
        open={!!pendingToggle}
        onOpenChange={() => setPendingToggle(null)}
        title={pendingToggle?.toActive ? 'تفعيل البيان المالي' : 'إيقاف البيان المالي'}
        description={pendingToggle ? `سيتم ${pendingToggle.toActive ? 'تفعيل' : 'إيقاف'} ${pendingToggle.kind === 'tax' ? 'الكود الضريبي' : 'مركز التكلفة'} ${pendingToggle.label}. ${pendingToggle.toActive ? 'سيصبح متاحاً للاستخدام في الفواتير والقيود الجديدة.' : 'لن يُستخدم في الفواتير والقيود الجديدة، وتبقى القيود المرحلة سابقاً دون تغيير.'}` : ''}
        confirmLabel={pendingToggle?.toActive ? 'تفعيل' : 'إيقاف'}
        variant={pendingToggle?.toActive ? undefined : 'destructive'}
        onConfirm={() => {
          if (!pendingToggle) return;
          if (pendingToggle.kind === 'tax') toggleTax.mutate({ id: pendingToggle.id, isActive: pendingToggle.toActive });
          else toggleCc.mutate({ id: pendingToggle.id, isActive: pendingToggle.toActive });
          setPendingToggle(null);
        }}
        isLoading={toggleTax.isPending || toggleCc.isPending}
      />
    </div>
  );
}
