import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { arDate } from '../../../lib/arLocale';
import { useAuthStore } from '../../../stores/authStore';
import { accountingService } from '../../../services/AccountingService';
import {
  useChartOfAccounts,
  useCreateAccount,
  useUpdateAccount,
  useDeleteAccount,
  useSeedDefaultChart,
} from '../hooks/useAccounts';
import {
  accountFormSchema,
  accountTypeOptions,
  accountTypeLabels,
  accountCategoryOptions,
  cashFlowCategoryOptions,
  type AccountFormData,
} from '../schemas/accountSchema';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { CheckboxField } from '../../../components/forms/CheckboxField';
import { accountOption } from '../../../lib/selectLabels';
import type { Account, AccountType } from '../../../types/firebase';
import { toUserMessage } from '../../../lib/errorMessages';

interface AccountTreeNode {
  account: Account;
  children: AccountTreeNode[];
}

function buildTree(accounts: Account[]): AccountTreeNode[] {
  const byId = new Map<string, Account>();
  for (const a of accounts) byId.set(a.id, a);

  const roots: AccountTreeNode[] = [];
  const nodes = new Map<string, AccountTreeNode>();
  for (const a of accounts) {
    nodes.set(a.id, { account: a, children: [] });
  }
  for (const a of accounts) {
    const node = nodes.get(a.id)!;
    const parent = a.parentId ? byId.get(a.parentId) : undefined;
    if (parent && nodes.has(parent.id)) {
      nodes.get(parent.id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

const emptyDefaults = (): AccountFormData => ({
  code: '',
  name: '',
  parentId: '',
  accountType: 'asset',
  isGroup: true,
  allowPosting: false,
  description: '',
  // PHASE 4: unset by default, which persists as `null` and keeps the
  // documented "absent means excluded / fall back by accountType" behaviour.
  category: undefined,
  cashFlowCategory: undefined,
  isInventory: false,
});

export default function ChartOfAccountsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('accounting:write');

  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const { data: accounts, isLoading, error, refetch } = useChartOfAccounts();
  const createMutation = useCreateAccount();
  const updateMutation = useUpdateAccount();
  const deleteMutation = useDeleteAccount();
  const seedMutation = useSeedDefaultChart();

  // WI-3: wired-infrastructure pre-check — a default/asset-linked account
  // cannot be deleted (server hard-blocks too); explain + disable instead.
  const { data: deleteUsages } = useQuery({
    queryKey: ['account-usages', deleteId],
    queryFn: () => accountingService.findAccountUsages(deleteId!),
    enabled: deleteId !== null,
    staleTime: 30 * 1000,
  });
  const deleteRefs = useMemo(() => {
    if (!deleteUsages) return [];
    return [...deleteUsages.settings, ...deleteUsages.assets.map((t) => `الأصل ${t}`)];
  }, [deleteUsages]);

  const form = useForm<AccountFormData>({
    resolver: zodResolver(accountFormSchema),
    defaultValues: emptyDefaults(),
  });

  const watchParentId = form.watch('parentId');
  const watchIsGroup = form.watch('isGroup');

  const parentAccount = useMemo(() => {
    if (!watchParentId || !accounts) return undefined;
    return accounts.find((a) => a.id === watchParentId);
  }, [watchParentId, accounts]);

  useEffect(() => {
    if (parentAccount) {
      form.setValue('accountType', parentAccount.accountType);
    }
  }, [parentAccount, form]);

  const tree = useMemo(() => buildTree(accounts ?? []), [accounts]);

  const parentOptions = useMemo(() => {
    return (accounts ?? [])
      .filter((a) => a.id !== editingId)
      .map((a) => accountOption(a));
  }, [accounts, editingId]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    setFormError(null);
    form.reset(emptyDefaults());
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((account: Account) => {
    setEditingId(account.id);
    setFormError(null);
    form.reset({
      code: account.code,
      name: account.name,
      parentId: account.parentId ?? '',
      accountType: account.accountType,
      isGroup: account.isGroup,
      allowPosting: account.allowPosting,
      description: account.description ?? '',
      // PHASE 4: pre-fill the stored classifications so an edit round-trips them
      // instead of silently writing `null` over a configured value. A missing or
      // null value stays undefined (the "unset" state), so historical accounts
      // are unchanged by opening and saving the dialog.
      category: account.category ?? undefined,
      cashFlowCategory: account.cashFlowCategory ?? undefined,
      isInventory: account.isInventory === true,
    });
    setFormOpen(true);
  }, [form]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();

    const payload = {
      code: values.code,
      name: values.name,
      parentId: values.parentId || undefined,
      accountType: values.accountType,
      isGroup: values.isGroup,
      allowPosting: values.isGroup ? false : values.allowPosting,
      description: values.description || undefined,
      // PHASE 4: the reporting classifications. AccountingService already
      // persisted all three; they were simply unreachable from the UI, so every
      // user-created account landed with `null` and was excluded from the
      // cash-flow statement and inventory valuation. An empty string means
      // "not set" and is sent as undefined, which the service stores as null.
      category: values.category || undefined,
      cashFlowCategory: values.cashFlowCategory || undefined,
      isInventory: values.isInventory === true,
    };

    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, data: payload });
      } else {
        await createMutation.mutateAsync(payload);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل حفظ الحساب' }));
    }
  }, [form, editingId, createMutation, updateMutation]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync(deleteId);
      setDeleteId(null);
    } catch (e) {
      // surface through the dialog
      setFormError(toUserMessage(e, { fallback: 'فشل حذف الحساب' }));
      setDeleteId(null);
    }
  }, [deleteId, deleteMutation]);

  const handleSeed = useCallback(async () => {
    try {
      await seedMutation.mutateAsync();
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل تحميل الدليل الافتراضي' }));
    }
  }, [seedMutation]);

  const toggleExpanded = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => {
    setExpanded(new Set((accounts ?? []).map((a) => a.id)));
  }, [accounts]);

  const collapseAll = useCallback(() => {
    setExpanded(new Set());
  }, []);

  const searchActive = search.trim().length > 0;

  const filteredFlat = useMemo(() => {
    if (!accounts || !searchActive) return [];
    const q = search.trim().toLowerCase();
    return accounts.filter(
      (a) =>
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q),
    );
  }, [accounts, search, searchActive]);

  const renderRow = useCallback((node: AccountTreeNode, level: number): ReactNode => {
    const account = node.account;
    const hasChildren = node.children.length > 0;
    const isOpen = expanded.has(account.id);

    return (
      <div key={account.id}>
        <div
          className={`flex items-center gap-2 border-b px-3 py-2 text-sm transition-colors hover:bg-muted/40 ${
            account.isGroup ? 'bg-muted/20 font-semibold' : ''
          }`}
          style={{ marginInlineStart: (level - 1) * 24 }}
        >
          <button
            onClick={() => hasChildren && toggleExpanded(account.id)}
            disabled={!hasChildren}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-transform disabled:opacity-0"
            aria-label={isOpen ? 'طي' : 'توسيع'}
          >
            {hasChildren && (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={`transition-transform ${isOpen ? 'rotate-90' : ''}`}
              >
                <path d="M9 18l6-6-6-6" />
              </svg>
            )}
          </button>

          <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{account.code}</span>
          <span className="min-w-0 flex-1 truncate" title={account.name}>
            {account.name}
          </span>
          <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
            {accountTypeLabels[account.accountType]}
          </span>
          {account.isGroup ? (
            <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/30 dark:text-blue-400">
              مجموعة
            </span>
          ) : (
            <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-900/30 dark:text-violet-400">
              تفصيلي
            </span>
          )}
          <StatusBadge status={account.isActive ? 'active' : 'inactive'} />
          <div className="flex shrink-0 justify-end gap-1">
            <button
              onClick={() => setDetailsId(account.id)}
              className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              عرض
            </button>
            {canWrite && (
              <>
                <button
                  onClick={() => openEdit(account)}
                  className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                >
                  تعديل
                </button>
                <button
                  onClick={() => setDeleteId(account.id)}
                  className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10"
                >
                  حذف
                </button>
              </>
            )}
          </div>
        </div>
        {hasChildren && isOpen && node.children.map((child) => renderRow(child, level + 1))}
      </div>
    );
  }, [expanded, toggleExpanded, canWrite, openEdit]);

  const rows = searchActive
    ? filteredFlat.map((a) => (
        <div key={a.id} className="flex items-center gap-2 border-b px-3 py-2 text-sm hover:bg-muted/40">
          <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{a.code}</span>
          <span className="min-w-0 flex-1 truncate">{a.name}</span>
          <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
            {accountTypeLabels[a.accountType]}
          </span>
          {a.isGroup ? (
            <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/30 dark:text-blue-400">
              مجموعة
            </span>
          ) : (
            <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-xs font-medium text-violet-800 dark:bg-violet-900/30 dark:text-violet-400">
              تفصيلي
            </span>
          )}
          <StatusBadge status={a.isActive ? 'active' : 'inactive'} />
          <div className="flex shrink-0 justify-end gap-1">
            <button
              onClick={() => setDetailsId(a.id)}
              className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              عرض
            </button>
            {canWrite && (
              <>
                <button
                  onClick={() => openEdit(a)}
                  className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                >
                  تعديل
                </button>
                <button
                  onClick={() => setDeleteId(a.id)}
                  className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10"
                >
                  حذف
                </button>
              </>
            )}
          </div>
        </div>
      ))
    : tree.map((node) => renderRow(node, 1));

  const detailsAccount = detailsId ? (accounts ?? []).find((a) => a.id === detailsId) : undefined;
  const deleteAccount = deleteId ? (accounts ?? []).find((a) => a.id === deleteId) : undefined;
  const deleteChildCount = deleteId ? (accounts ?? []).filter((a) => a.parentId === deleteId).length : 0;

  const detailsFields: DetailField[] = detailsAccount
    ? [
        { label: 'رقم الحساب', value: detailsAccount.code },
        { label: 'اسم الحساب', value: detailsAccount.name },
        {
          label: 'الحساب الأب',
          value: detailsAccount.parentName
            ? `${detailsAccount.parentCode ?? ''} — ${detailsAccount.parentName}`
            : '-',
        },
        { label: 'النوع', value: accountTypeLabels[detailsAccount.accountType] },
        { label: 'المستوى', value: String(detailsAccount.level) },
        {
          label: 'النوع المحاسبي',
          value: detailsAccount.isGroup ? 'مجموعة (لا يقبل ترحيل)' : 'تفصيلي',
        },
        { label: 'يسمح بالترحيل', value: detailsAccount.allowPosting ? 'نعم' : 'لا' },
        {
          label: 'الحالة',
          value: <StatusBadge status={detailsAccount.isActive ? 'active' : 'inactive'} />,
        },
        { label: 'الوصف', value: detailsAccount.description ?? '-' },
        { label: 'أنشئ في', value: arDate(detailsAccount.createdAt, '-') },
      ]
    : [];

  const mutationLoading =
    createMutation.isPending || updateMutation.isPending || deleteMutation.isPending || seedMutation.isPending;

  return (
    <EntityPageLayout
      title="دليل الحسابات"
      description="البنية الهرمية للحسابات: المجموعات (لا تقبل ترحيل) والحسابات التفصيلية (تقبل ترحيل القيود)"
      actions={
        <>
          {!searchActive && (accounts?.length ?? 0) > 0 && (
            <>
              <button
                onClick={expandAll}
                className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                توسيع الكل
              </button>
              <button
                onClick={collapseAll}
                className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                طي الكل
              </button>
            </>
          )}
          {(accounts?.length ?? 0) === 0 && (
            <button
              onClick={handleSeed}
              disabled={seedMutation.isPending}
              className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              {seedMutation.isPending ? 'جاري التحميل...' : 'تحميل دليل الحسابات الافتراضي'}
            </button>
          )}
          {canWrite && (
            <button
              onClick={() => { openCreate(); }}
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              إضافة حساب
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث برقم الحساب أو الاسم..."
          className="h-9 w-full rounded-md border bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:w-64"
        />
        {searchActive && (
          <span className="text-sm text-muted-foreground">
            {filteredFlat.length} نتيجة
          </span>
        )}
      </div>

      {formError && !formOpen && (
        <div className="mb-4 rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border bg-card">
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        ) : error ? (
          <div className="flex items-center justify-between gap-3 px-4 py-8">
            <p className="text-sm text-destructive">
              {toUserMessage(error, { fallback: 'فشل تحميل دليل الحسابات' })}
            </p>
            <button
              onClick={() => refetch()}
              className="inline-flex h-8 items-center justify-center rounded-md border border-input bg-background px-3 text-sm font-medium hover:bg-accent"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-lg font-semibold">لا توجد حسابات بعد</p>
            <p className="mt-1 text-sm text-muted-foreground">
              ابدأ بتحميل دليل الحسابات الافتراضي أو أضف حساباتك يدوياً.
            </p>
            {!searchActive && (
              <button
                onClick={handleSeed}
                disabled={seedMutation.isPending}
                className="mt-4 inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {seedMutation.isPending ? 'جاري التحميل...' : 'تحميل دليل الحسابات الافتراضي'}
              </button>
            )}
          </div>
        ) : (
          <div className="max-h-[70vh] overflow-y-auto">{rows}</div>
        )}
      </div>

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) { setEditingId(null); setFormError(null); } }}
        title={editingId ? 'تعديل حساب' : 'إضافة حساب'}
        description="حسابات المجموعة لا تقبل ترحيل القيود؛ الحسابات التفصيلية هي ما يقبل الترحيل"
        onSave={handleSave}
        isLoading={mutationLoading}
        error={formError}
        size="md"
      >
        <SelectField
          label="الحساب الأب"
          options={parentOptions}
          value={watchParentId}
          onChange={(e) => form.setValue('parentId', e.target.value)}
          placeholder="حساب رئيسي (بدون أب)"
        />
        <TextField label="رقم الحساب" error={form.formState.errors.code?.message} {...form.register('code')} placeholder="مثال: 1110" />
        <TextField label="اسم الحساب" error={form.formState.errors.name?.message} {...form.register('name')} placeholder="مثال: النقدية" />
        <SelectField
          label="نوع الحساب"
          options={accountTypeOptions}
          value={form.watch('accountType')}
          onChange={(e) => form.setValue('accountType', e.target.value as AccountType)}
          disabled={!!parentAccount}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <CheckboxField
            label="حساب مجموعة"
            checked={watchIsGroup}
            onChange={(e) => {
              form.setValue('isGroup', e.target.checked);
              form.setValue('allowPosting', !e.target.checked);
            }}
          />
          <CheckboxField
            label="يسمح بالترحيل"
            checked={!watchIsGroup && form.watch('allowPosting')}
            onChange={(e) => form.setValue('allowPosting', e.target.checked)}
            disabled={watchIsGroup}
          />
        </div>
        {/* PHASE 4: the three reporting classifications. They were already part of
            the domain (Account / AccountCreate) and already persisted by
            AccountingService, but unreachable from the UI, so every
            user-created account was stored with null and silently dropped out of
            the cash-flow statement and inventory valuation. Nothing is inferred
            from the code or the name: an unset value stays unset, and the
            reports' documented fallbacks apply. */}
        <SelectField
          label="تصنيف الحساب في القوائم المالية"
          options={accountCategoryOptions}
          value={form.watch('category') ?? ''}
          onChange={(e) => form.setValue('category', (e.target.value || undefined) as AccountFormData['category'])}
          placeholder="غير محدد"
        />
        <SelectField
          label="تصنيف قائمة التدفق النقدي"
          options={cashFlowCategoryOptions}
          value={form.watch('cashFlowCategory') ?? ''}
          onChange={(e) => form.setValue('cashFlowCategory', (e.target.value || undefined) as AccountFormData['cashFlowCategory'])}
          placeholder="مستبعد من قائمة التدفق النقدي"
        />
        <CheckboxField
          label="حساب المخزون (لتقييم المخزون)"
          checked={form.watch('isInventory') === true}
          onChange={(e) => form.setValue('isInventory', e.target.checked)}
        />
        <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف الحساب"
        description={deleteAccount ? `سيتم حذف الحساب ${deleteAccount.code} — ${deleteAccount.name} (${accountTypeLabels[deleteAccount.accountType]}، ${deleteAccount.isGroup ? 'مجموعة' : 'تفصيلي'}).${deleteChildCount > 0 ? ` له ${deleteChildCount} حسابات فرعية — لا يمكن حذف حساب له فروع.` : ' لا يمكن حذف حساب له فروع.'} يمكن استعادته لاحقاً.` : 'سيتم حذف هذا الحساب. لا يمكن حذف حساب له فروع. يمكن استعادته لاحقاً.'}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
        confirmDisabled={deleteRefs.length > 0 || deleteChildCount > 0}
      >
        {deleteRefs.length > 0 && (
          <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            لا يمكن حذف هذا الحساب لأنه مضبوط ضمن بنية الترحيل التلقائي ({deleteRefs.join('، ')}). غيّر الإعدادات أولاً.
          </div>
        )}
      </ConfirmDialog>

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsAccount?.name ?? 'تفاصيل الحساب'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
