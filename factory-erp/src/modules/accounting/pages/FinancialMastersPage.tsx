import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Timestamp } from 'firebase/firestore';
import { taxCodeService } from '../../../services/TaxCodeService';
import { costCenterService } from '../../../services/CostCenterService';
import { fxRateService } from '../../../services/FxRateService';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { SelectField } from '../../../components/forms/SelectField';
import { TextField } from '../../../components/forms/TextField';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
// C15: one numeral system for the whole module — see CustomerInvoicesPage.
import { fmtNum, fmtPct, toLocaleDateString } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

type Section = 'tax' | 'cost' | 'fx';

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
  const tabs: { key: Section; label: string }[] = [
    { key: 'tax', label: 'الأكواد الضريبية' },
    { key: 'cost', label: 'مراكز التكلفة' },
    { key: 'fx', label: 'أسعار الصرف' },
  ];

  return (
    <EntityPageLayout
      title="البيانات المالية الأساسية"
      description="الأكواد الضريبية بنوافذ سريان، مراكز التكلفة، وأسعار الصرف بتاريخ سريان"
      actions={canWrite ? (
        <button onClick={() => { setF({}); setFormOpen(true); }} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
          إضافة
        </button>
      ) : undefined}
    >
      {/* `flex-wrap` + `w-full sm:w-fit`: three Arabic tab labels on one
          `w-fit` line is ~300px, wider than the 272px content column at 320px,
          and with no wrap the last tab was pushed off the row. */}
      <div className="flex w-full flex-wrap gap-1 rounded-lg border bg-muted p-1 sm:w-fit">
        {tabs.map((t) => (
          <button key={t.key} onClick={() => setSection(t.key)} className={`whitespace-nowrap rounded-md px-4 py-1.5 text-sm ${section === t.key ? 'bg-background shadow font-medium' : 'text-muted-foreground'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {isLoading ? <LoadingState /> : section === 'tax' ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الكود</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الاسم</th>
              <th className="hidden px-3 py-2 text-start font-medium text-muted-foreground lg:table-cell">النوع</th>
              <th className="px-3 py-2 text-end font-medium text-muted-foreground">النسبة</th>
              <th className="hidden px-3 py-2 text-start font-medium text-muted-foreground md:table-cell">السريان</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الحالة</th>
              {canWrite && <th className="px-3 py-2 text-start font-medium text-muted-foreground">إجراء</th>}
            </tr></thead>
            <tbody>
              {(taxQuery.data ?? []).map((t) => (
                <tr key={t.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{t.code}</bdi></td>
                  <td className="max-w-[220px] truncate px-3 py-2" title={t.name}>{t.name}</td>
                  <td className="hidden px-3 py-2 text-xs lg:table-cell">{t.type}</td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtNum((t.rate * 100), { maximumFractionDigits: 4 })}٪</bdi></td>
                  {/* `·` instead of `←`: a bidi-neutral arrow between two Latin
                      date runs is reordered by the surrounding Arabic and points
                      the wrong way in RTL anyway. */}
                  <td className="hidden whitespace-nowrap px-3 py-2 text-xs md:table-cell">
                    <bdi dir="ltr">{t.effectiveFrom?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                    {' · '}
                    <bdi dir="ltr">{t.effectiveTo?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</bdi>
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={t.isActive === false ? 'inactive' : 'active'} /></td>
                  {canWrite && <td className="px-3 py-2">
                    <button onClick={() => setPendingToggle({ kind: 'tax', id: t.id, label: `${t.code} — ${t.name}`, toActive: t.isActive === false })} className="whitespace-nowrap text-xs text-blue-600 hover:underline">
                      {t.isActive === false ? 'تفعيل' : 'إيقاف'}
                    </button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
          {(taxQuery.data ?? []).length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">لا توجد أكواد ضريبية — أضف VAT15 مثلاً بنسبة 0.15.</p>}
        </div>
      ) : section === 'cost' ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[420px] text-sm">
            <thead><tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الكود</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الاسم</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">الحالة</th>
              {canWrite && <th className="px-3 py-2 text-start font-medium text-muted-foreground">إجراء</th>}
            </tr></thead>
            <tbody>
              {(ccQuery.data ?? []).map((c) => (
                <tr key={c.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{c.code}</bdi></td>
                  <td className="max-w-[220px] truncate px-3 py-2" title={c.name}>{c.name}</td>
                  <td className="px-3 py-2"><StatusBadge status={c.isActive === false ? 'inactive' : 'active'} /></td>
                  {canWrite && <td className="px-3 py-2">
                    <button onClick={() => setPendingToggle({ kind: 'cc', id: c.id, label: `${c.code} — ${c.name}`, toActive: c.isActive === false })} className="whitespace-nowrap text-xs text-blue-600 hover:underline">
                      {c.isActive === false ? 'تفعيل' : 'إيقاف'}
                    </button>
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
          {(ccQuery.data ?? []).length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">لا توجد مراكز تكلفة بعد.</p>}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[480px] text-sm">
            <thead><tr className="border-b bg-muted/50">
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">من</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">إلى</th>
              <th className="px-3 py-2 text-end font-medium text-muted-foreground">السعر</th>
              <th className="px-3 py-2 text-start font-medium text-muted-foreground">ساري من</th>
            </tr></thead>
            <tbody>
              {(fxQuery.data ?? []).map((r) => (
                <tr key={r.id} className="border-b hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono"><bdi dir="ltr">{r.baseCurrency}</bdi></td>
                  <td className="px-3 py-2 font-mono"><bdi dir="ltr">{r.targetCurrency}</bdi></td>
                  <td className="px-3 py-2 text-end font-mono font-medium tabular-nums whitespace-nowrap"><bdi dir="ltr">{fmtNum(r.rate, { maximumFractionDigits: 6 })}</bdi></td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs"><bdi dir="ltr">{toLocaleDateString(r.effectiveDate?.toDate?.() ?? null)}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
          {(fxQuery.data ?? []).length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">لا توجد أسعار صرف — أضف سعر SAR←USD بتاريخ سريان.</p>}
        </div>
      )}

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={section === 'tax' ? 'إضافة كود ضريبي' : section === 'cost' ? 'إضافة مركز تكلفة' : 'إضافة سعر صرف'}
        onSave={() => { if (section === 'tax') createTax.mutate(); else if (section === 'cost') createCc.mutate(); else createFx.mutate(); }}
        isLoading={createTax.isPending || createCc.isPending || createFx.isPending}
      >
        {section === 'tax' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="الكود *" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} placeholder="VAT15" />
            <TextField label="الاسم *" value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="ضريبة القيمة المضافة 15%" />
            <SelectField label="النوع" options={[{ value: 'vat', label: 'ضريبة القيمة المضافة' }, { value: 'gst', label: 'ضريبة السلع والخدمات' }, { value: 'sales_tax', label: 'ضريبة المبيعات' }, { value: 'withholding', label: 'ضريبة الخصم' }, { value: 'other', label: 'أخرى' }]} value={f.type ?? 'vat'} onChange={(e) => set('type', e.target.value)} />
            <TextField label="النسبة (عشرية) *" type="number" value={f.rate ?? ''} onChange={(e) => set('rate', e.target.value)} placeholder="0.15" />
            {taxRateNum !== null && (
              <div className="sm:col-span-2 rounded-md bg-muted/50 px-3 py-2 text-sm">
                المعاينة: <span className="font-mono font-medium">{fmtPct(taxRateNum)}</span>
                {taxRateNum > 1 && (
                  <span className="text-amber-700"> — ⚠ القيمة أكبر من 1 وستُحتسب {fmtPct(taxRateNum)}. للحصول على 15% أدخل 0.15.</span>
                )}
              </div>
            )}
            <TextField label="ساري من" type="date" value={f.effectiveFrom ?? ''} onChange={(e) => set('effectiveFrom', e.target.value)} />
            <TextField label="ساري حتى" type="date" value={f.effectiveTo ?? ''} onChange={(e) => set('effectiveTo', e.target.value)} />
            <div className="sm:col-span-2"><TextField label="ملاحظات" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
        {section === 'cost' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="الكود *" value={f.code ?? ''} onChange={(e) => set('code', e.target.value)} placeholder="CC-01" />
            <TextField label="الاسم *" value={f.name ?? ''} onChange={(e) => set('name', e.target.value)} placeholder="الإنتاج" />
            <div className="sm:col-span-2"><TextField label="الوصف" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
        {section === 'fx' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="من عملة *" value={f.base ?? ''} onChange={(e) => set('base', e.target.value)} placeholder="SAR" />
            <TextField label="إلى عملة *" value={f.target ?? ''} onChange={(e) => set('target', e.target.value)} placeholder="USD" />
            <TextField label="السعر *" type="number" value={f.rate ?? ''} onChange={(e) => set('rate', e.target.value)} placeholder="0.27" />
            <TextField label="ساري من *" type="date" value={f.effectiveDate ?? ''} onChange={(e) => set('effectiveDate', e.target.value)} />
            <div className="sm:col-span-2"><TextField label="ملاحظات" value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></div>
          </div>
        )}
      </FormDialog>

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
    </EntityPageLayout>
  );
}
