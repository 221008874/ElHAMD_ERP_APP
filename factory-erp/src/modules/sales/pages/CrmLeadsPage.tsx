import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, UserPlus, Trash2 } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { useToast } from '../../../components/feedback/toast/Toast';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { toUserMessage } from '../../../lib/errorMessages';
import { fmtNum } from '../../../lib/arLocale';
import {
  crmLeadService,
  LEAD_STATUS_LABELS,
  leadStatusOptions,
} from '../../../services/CrmLeadService';
import { LEAD_TRANSITIONS, type CrmLead, type LeadStatus } from '../../../types/firebase/crm_leads';

const EMPTY_FORM = {
  name: '',
  company: '',
  phone: '',
  email: '',
  source: 'manual',
  estimatedValue: '',
  notes: '',
};

const STATUS_CHIP: Record<LeadStatus, string> = {
  new: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  contacted: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  qualified: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  proposal: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  won: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  lost: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/**
 * CRM leads -- the commercial funnel.
 *
 * A lead is not a customer: only "تحويل إلى عميل" creates the customer record
 * (through CustomersService, with its own permission, validation and audit) and
 * links it back here. Status moves are transition-checked in the service, so the
 * UI only offers the legal next steps.
 */
export default function CrmLeadsPage() {
  const { toast } = useToast();
  const { user, hasPermission } = useAuthStore();
  const queryClient = useQueryClient();
  // Same capabilities the services enforce: sales:write for the funnel, and
  // customers:write additionally for the conversion (it creates a customer).
  const canWrite = hasPermission('sales:write');
  const canConvert = canWrite && hasPermission('customers:write');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<LeadStatus | ''>('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [convertLead, setConvertLead] = useState<CrmLead | null>(null);
  const [address, setAddress] = useState({ line1: '', city: '', country: 'مصر' });
  const [deleteTarget, setDeleteTarget] = useState<CrmLead | null>(null);

  const actor = { userId: user?.id ?? '', userEmail: user?.email ?? '' };

  const debouncedSearch = useDebouncedValue(search, 300);
  const leadsQuery = useQuery({
    queryKey: ['crm-leads', statusFilter, debouncedSearch],
    // The filter is passed to the service so it searches the whole bounded
    // collection, not just the first page; the local filter below keeps typing
    // responsive while the debounced read is in flight.
    queryFn: () => crmLeadService.listLeads({ status: statusFilter || undefined, search: debouncedSearch || undefined, limit: 100 }),
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['crm-leads'] });

  // Converting creates a customer, so every customer picker/list must refetch
  // too - otherwise the new customer is missing from them until a reload.
  const invalidateCustomers = () => void queryClient.invalidateQueries({
    predicate: (q) => String(q.queryKey[0] ?? '').toLowerCase().includes('customer'),
  });

  const createMutation = useMutation({
    mutationFn: () => crmLeadService.createLead({
      name: form.name,
      company: form.company,
      phone: form.phone,
      email: form.email || undefined,
      source: form.source as never,
      estimatedValue: form.estimatedValue ? Number(form.estimatedValue) : undefined,
      notes: form.notes || undefined,
    }, actor),
    onSuccess: () => {
      toast({ title: 'تمت الإضافة', description: 'تم تسجيل العميل المحتمل.', type: 'success' });
      setFormOpen(false);
      setForm(EMPTY_FORM);
      invalidate();
    },
    onError: (err) => toast({ title: 'تعذّرت الإضافة', description: toUserMessage(err), type: 'error' }),
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: LeadStatus }) => crmLeadService.changeStatus(id, status, actor),
    onSuccess: () => { toast({ title: 'تم تحديث الحالة', type: 'success' }); invalidate(); },
    onError: (err) => toast({ title: 'تعذّر تحديث الحالة', description: toUserMessage(err), type: 'error' }),
  });

  const convertMutation = useMutation({
    mutationFn: (lead: CrmLead) => crmLeadService.convertToCustomer(lead.id, actor, address),
    onSuccess: (result) => {
      toast({ title: 'تم التحويل', description: `تم إنشاء العميل ${result.customerName}.`, type: 'success' });
      setConvertLead(null);
      setAddress({ line1: '', city: '', country: 'مصر' });
      invalidate();
      invalidateCustomers();
    },
    onError: (err) => toast({ title: 'تعذّر التحويل', description: toUserMessage(err), type: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (lead: CrmLead) => crmLeadService.softDeleteWithAudit(lead.id, actor.userId, actor.userEmail),
    onSuccess: () => { toast({ title: 'تم الحذف', type: 'success' }); setDeleteTarget(null); invalidate(); },
    onError: (err) => toast({ title: 'تعذّر الحذف', description: toUserMessage(err), type: 'error' }),
  });

  const leads = (leadsQuery.data?.data ?? []).filter((lead) => {
    const term = search.trim().toLowerCase();
    if (!term) return true;
    return lead.name.toLowerCase().includes(term)
      || lead.company.toLowerCase().includes(term)
      || lead.phone.includes(term);
  });

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg">العملاء المحتملون (CRM)</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تتبّع العملاء المحتملين من أول اتصال حتى التحويل إلى عميل.
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            عميل محتمل جديد
          </button>
        )}
      </header>

      <section className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          aria-pressed={statusFilter === ''}
          className={`min-h-[36px] rounded-warm px-3 font-warm-label text-warm-label-sm ${statusFilter === '' ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary' : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'}`}
        >
          الكل
        </button>
        {leadStatusOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setStatusFilter(option.value)}
            aria-pressed={statusFilter === option.value}
            className={`min-h-[36px] rounded-warm px-3 font-warm-label text-warm-label-sm ${statusFilter === option.value ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary' : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container'}`}
          >
            {option.label}
          </button>
        ))}
        <label className="relative ms-auto flex min-h-[36px] w-full max-w-xs items-center">
          <Search className="pointer-events-none absolute start-3 h-4 w-4 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <span className="sr-only">بحث</span>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو الشركة أو الهاتف"
            className="h-9 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest ps-9 pe-3 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
          />
        </label>
      </section>

      <section className="overflow-x-auto rounded-warm-lg border border-light-outline-variant dark:border-dark-outline-variant">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
              {['الاسم', 'الشركة', 'الهاتف', 'الحالة', 'القيمة المتوقعة', 'الإجراءات'].map((h) => (
                <th key={h} className="px-3 py-2 text-start font-warm-label text-warm-label-sm">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {leadsQuery.isLoading && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">جارٍ التحميل…</td></tr>
            )}
            {leadsQuery.isError && (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center">
                  <p className="text-light-error dark:text-dark-error">تعذّر تحميل العملاء المحتملين.</p>
                  <button
                    type="button"
                    onClick={() => void leadsQuery.refetch()}
                    className="mt-2 rounded-warm border border-light-outline-variant px-3 py-1.5 font-warm-label text-warm-label-sm hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
                  >
                    إعادة المحاولة
                  </button>
                </td>
              </tr>
            )}
            {!leadsQuery.isLoading && !leadsQuery.isError && leads.length === 0 && (
              <tr><td colSpan={6} className="px-3 py-8 text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد نتائج.</td></tr>
            )}
            {leads.map((lead) => (
              <tr key={lead.id} className="border-b border-light-outline-variant/60 last:border-0 hover:bg-light-surface-container dark:border-dark-outline-variant/60 dark:hover:bg-dark-surface-container">
                <td className="px-3 py-2 font-medium">{lead.name}</td>
                <td className="px-3 py-2">{lead.company}</td>
                <td className="px-3 py-2 font-warm-mono text-warm-mono-sm" dir="ltr">{lead.phone}</td>
                <td className="px-3 py-2">
                  <span className={`inline-block rounded-warm px-2 py-0.5 font-warm-label text-warm-label-sm ${STATUS_CHIP[lead.status]}`}>
                    {LEAD_STATUS_LABELS[lead.status]}
                  </span>
                </td>
                <td className="px-3 py-2 font-warm-mono text-warm-mono-sm" dir="ltr">
                  {lead.estimatedValue != null ? fmtNum(lead.estimatedValue) : '—'}
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {canWrite && (LEAD_TRANSITIONS[lead.status] ?? [])
                      .filter((next) => next !== 'won')
                      .map((next) => (
                        <button
                          key={next}
                          type="button"
                          onClick={() => statusMutation.mutate({ id: lead.id, status: next })}
                          disabled={statusMutation.isPending}
                          className="rounded-warm border border-light-outline-variant px-2 py-1 font-warm-label text-warm-label-sm transition-colors hover:bg-light-surface-container disabled:opacity-50 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
                        >
                          {LEAD_STATUS_LABELS[next]}
                        </button>
                      ))}
                    {canConvert && (lead.status === 'qualified' || lead.status === 'proposal') && !lead.customerId && (
                      <button
                        type="button"
                        onClick={() => setConvertLead(lead)}
                        className="inline-flex items-center gap-1 rounded-warm bg-light-primary px-2 py-1 font-warm-label text-warm-label-sm text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary"
                      >
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                        تحويل إلى عميل
                      </button>
                    )}
                    {lead.customerId && (
                      <span className="font-warm-body text-warm-body-sm text-light-success dark:text-dark-success">
                        عميل: {lead.customerName ?? lead.customerId}
                      </span>
                    )}
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(lead)}
                        aria-label={`حذف ${lead.name}`}
                        className="rounded-warm p-1 text-light-error transition-colors hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="عميل محتمل جديد"
        onSave={() => createMutation.mutate()}
        isLoading={createMutation.isPending}
        saveLabel="إضافة"
      >
        <TextField label="الاسم" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <TextField label="الشركة" required value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
        <TextField label="الهاتف" required type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <TextField label="البريد الإلكتروني" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <SelectField
          label="المصدر"
          value={form.source}
          onChange={(e) => setForm({ ...form, source: e.target.value })}
          options={[
            { value: 'manual', label: 'إدخال يدوي' },
            { value: 'referral', label: 'توصية' },
            { value: 'website', label: 'الموقع' },
            { value: 'phone', label: 'هاتف' },
            { value: 'exhibition', label: 'معرض' },
            { value: 'other', label: 'أخرى' },
          ]}
        />
        <TextField label="القيمة المتوقعة" type="number" value={form.estimatedValue} onChange={(e) => setForm({ ...form, estimatedValue: e.target.value })} />
        <TextAreaField label="ملاحظات" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </FormDialog>

      <ConfirmDialog
        open={!!convertLead}
        onOpenChange={(open) => { if (!open) setConvertLead(null); }}
        title="تحويل إلى عميل"
        description={convertLead ? `سيتم إنشاء سجل عميل من «${convertLead.company}» وربطه بهذا العميل المحتمل.` : ''}
        confirmLabel="تحويل"
        onConfirm={() => convertLead && convertMutation.mutate(convertLead)}
        isLoading={convertMutation.isPending}
        confirmDisabled={!address.line1.trim() || !address.city.trim() || !address.country.trim()}
      >
        <div className="space-y-3">
          <TextField label="عنوان العميل" required value={address.line1} onChange={(e) => setAddress({ ...address, line1: e.target.value })} />
          <TextField label="المدينة" required value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} />
          <TextField label="الدولة" required value={address.country} onChange={(e) => setAddress({ ...address, country: e.target.value })} />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
        title="حذف العميل المحتمل"
        description={deleteTarget ? `سيتم حذف «${deleteTarget.name}» (حذف ناعم، يبقى السجل في التدقيق).` : ''}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget)}
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}
