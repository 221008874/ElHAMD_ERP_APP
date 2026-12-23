import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronLeft,
  ChevronsDown,
  ChevronsDownUp,
  CircleAlert,
  Download,
  Inbox,
  Plus,
  Search,
  TreePine,
} from 'lucide-react';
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

interface AccountRow {
  account: Account;
  depth: number;
  hasChildren: boolean;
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
  isActive: true,
});

/* ── Warm design-system class shorthands (see docs/STITCH_WARM_UI_CONVENTIONS.md) ── */
const BTN_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const BTN_OUTLINE =
  'inline-flex min-h-10 items-center justify-center gap-1 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const BTN_GHOST =
  'inline-flex min-h-8 items-center justify-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const BTN_GHOST_PRIMARY =
  'inline-flex min-h-8 items-center justify-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-primary transition-colors duration-100 hover:bg-light-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-primary dark:hover:bg-dark-primary/15 dark:focus-visible:ring-dark-primary';
const BTN_GHOST_DANGER =
  'inline-flex min-h-8 items-center justify-center rounded-warm px-2 font-warm-label text-warm-label-sm text-light-error transition-colors duration-100 hover:bg-light-error-container/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:text-dark-error dark:hover:bg-dark-error-container/40 dark:focus-visible:ring-dark-error';

const CARD =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';
const TABLE_HEAD =
  'bg-light-surface-container font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';
const ROW_DIVIDER = 'border-b border-light-outline-variant last:border-0 dark:border-dark-outline-variant';
const ROW_HOVER = 'transition-colors duration-100 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container/60';
const TH = 'whitespace-nowrap px-4 py-3 text-start';
const TD = 'whitespace-nowrap px-4 py-3';

const GROUP_PILL =
  'inline-flex shrink-0 items-center rounded-full bg-light-secondary-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container';
const LEAF_PILL =
  'inline-flex shrink-0 items-center rounded-full bg-light-surface-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';
const ACTIVE_PILL =
  'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container';
const INACTIVE_PILL =
  'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';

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
    // `findAccountUsages` also reports business documents (payments, bank
    // transactions, employees...). Leaving them out offered a "delete" for an
    // account the service then refuses, so every refusal reason is listed.
    return [
      ...deleteUsages.settings,
      ...deleteUsages.assets.map((t) => `الأصل ${t}`),
      ...deleteUsages.documents,
    ];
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
    // A parent must be a GROUP account: the service refuses a leaf, so offering
    // one was a selection that could only fail on save.
    return (accounts ?? [])
      .filter((a) => a.id !== editingId && a.isGroup)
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
      isActive: account.isActive,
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
      // Only meaningful on update; createAccount always starts active.
      ...(editingId ? { isActive: values.isActive !== false } : {}),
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

  /**
   * Depth-first flattening of the tree honouring the expanded set. The tree used
   * to be rendered as nested `<div>`s; the warm mockup renders it as table rows,
   * so the same visible sequence is produced here and drawn as `<tr>`s.
   */
  const treeRows = useMemo(() => {
    const out: AccountRow[] = [];
    const walk = (nodes: AccountTreeNode[], depth: number) => {
      for (const node of nodes) {
        out.push({
          account: node.account,
          depth,
          hasChildren: node.children.length > 0,
        });
        if (node.children.length > 0 && expanded.has(node.account.id)) {
          walk(node.children, depth + 1);
        }
      }
    };
    walk(tree, 1);
    return out;
  }, [tree, expanded]);

  const rows: AccountRow[] = searchActive
    ? filteredFlat.map((a) => ({ account: a, depth: 1, hasChildren: false }))
    : treeRows;

  const detailsAccount = detailsId ? (accounts ?? []).find((a) => a.id === detailsId) : undefined;
  const deleteAccount = deleteId ? (accounts ?? []).find((a) => a.id === deleteId) : undefined;
  const deleteChildCount = deleteId ? (accounts ?? []).filter((a) => a.parentId === deleteId).length : 0;

  const detailsFields: DetailField[] = detailsAccount
    ? [
        { label: 'رقم الحساب', value: <bdi dir="ltr" className="font-warm-mono">{detailsAccount.code}</bdi> },
        { label: 'اسم الحساب', value: detailsAccount.name },
        {
          label: 'الحساب الأب',
          value: detailsAccount.parentName
            ? `${detailsAccount.parentCode ?? ''} — ${detailsAccount.parentName}`
            : 'حساب رئيسي',
        },
        { label: 'النوع', value: accountTypeLabels[detailsAccount.accountType] },
        { label: 'المستوى', value: <bdi dir="ltr">{detailsAccount.level}</bdi> },
        {
          label: 'النوع المحاسبي',
          value: detailsAccount.isGroup ? 'مجموعة (لا يقبل ترحيل)' : 'تفصيلي',
        },
        { label: 'يسمح بالترحيل', value: detailsAccount.allowPosting ? 'نعم' : 'لا' },
        {
          label: 'تصنيف القوائم المالية',
          value:
            accountCategoryOptions.find((o) => o.value === (detailsAccount.category ?? ''))?.label ??
            'غير محدد',
        },
        {
          label: 'تصنيف التدفقات النقدية',
          value:
            cashFlowCategoryOptions.find((o) => o.value === (detailsAccount.cashFlowCategory ?? ''))?.label ??
            'مستبعد من قائمة التدفقات النقدية',
        },
        { label: 'حساب مخزون', value: detailsAccount.isInventory ? 'نعم' : 'لا' },
        {
          label: 'الحالة',
          value: (
            <StatusBadge
              status={detailsAccount.isActive ? 'active' : 'inactive'}
              className={detailsAccount.isActive ? ACTIVE_PILL : INACTIVE_PILL}
            />
          ),
        },
        { label: 'الوصف', value: detailsAccount.description || 'لا يوجد وصف مسجل.' },
        { label: 'أنشئ في', value: arDate(detailsAccount.createdAt, '-') },
      ]
    : [];

  const mutationLoading =
    createMutation.isPending || updateMutation.isPending || deleteMutation.isPending || seedMutation.isPending;

  const accountsEmpty = !isLoading && !error && (accounts?.length ?? 0) === 0;

  const renderRow = (row: AccountRow) => {
    const { account, depth, hasChildren } = row;
    const isOpen = expanded.has(account.id);
    return (
      <tr key={account.id} className={`${ROW_DIVIDER} ${ROW_HOVER}`}>
        <td className={`${TD} font-warm-mono text-warm-mono-md text-light-on-surface-variant dark:text-dark-on-surface-variant`}>
          <bdi dir="ltr">{account.code}</bdi>
        </td>
        <td className={TD}>
          <div
            className="flex items-center gap-1"
            style={{ paddingInlineStart: searchActive ? 0 : (depth - 1) * 24 }}
          >
            {!searchActive && hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpanded(account.id)}
                aria-label={isOpen ? 'طي الفرع' : 'توسيع الفرع'}
                aria-expanded={isOpen}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                {isOpen ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronLeft className="h-4 w-4" aria-hidden="true" />}
              </button>
            ) : (
              <span className="inline-block w-7 shrink-0" aria-hidden="true" />
            )}
            <span
              className={
                account.isGroup
                  ? 'min-w-0 truncate font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface'
                  : 'min-w-0 truncate font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface'
              }
              title={account.name}
            >
              {account.name}
            </span>
          </div>
        </td>
        <td className={TD}>
          <span className={account.isGroup ? GROUP_PILL : LEAF_PILL}>
            {account.isGroup ? 'تجميعي' : 'تفصيلي'}
          </span>
        </td>
        <td className={`${TD} font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant`}>
          {accountTypeLabels[account.accountType]}
        </td>
        <td className={TD}>
          <StatusBadge status={account.isActive ? 'active' : 'inactive'} className={account.isActive ? ACTIVE_PILL : INACTIVE_PILL} />
        </td>
        <td className={`${TD} sticky left-0 bg-light-surface-container-lowest dark:bg-dark-surface-container-low`}>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => setDetailsId(account.id)} className={BTN_GHOST_PRIMARY}>
              عرض
            </button>
            {canWrite && (
              <>
                <button type="button" onClick={() => openEdit(account)} className={BTN_GHOST}>
                  تعديل
                </button>
                <button type="button" onClick={() => setDeleteId(account.id)} className={BTN_GHOST_DANGER}>
                  حذف
                </button>
              </>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            دليل الحسابات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            شجرة الحسابات المحاسبية وتصنيفاتها وربطها بالقوائم المالية والتدفقات النقدية
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          {!searchActive && (accounts?.length ?? 0) > 0 && (
            <>
              <button type="button" onClick={expandAll} className={BTN_OUTLINE}>
                <ChevronsDown className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>توسيع الكل</span>
              </button>
              <button type="button" onClick={collapseAll} className={BTN_OUTLINE}>
                <ChevronsDownUp className="h-[18px] w-[18px]" aria-hidden="true" />
                <span>طي الكل</span>
              </button>
            </>
          )}
          {(accounts?.length ?? 0) === 0 && (
            <button
              type="button"
              onClick={handleSeed}
              disabled={seedMutation.isPending}
              className="inline-flex min-h-10 items-center gap-1 rounded-warm border border-light-secondary bg-light-secondary-container/40 px-gutter-md font-warm-label text-warm-label-md text-light-secondary transition-colors duration-100 hover:bg-light-secondary-container/70 disabled:pointer-events-none disabled:opacity-50 dark:border-dark-secondary dark:bg-dark-secondary-container/40 dark:text-dark-secondary"
            >
              <TreePine className="h-[18px] w-[18px]" aria-hidden="true" />
              <span>{seedMutation.isPending ? 'جاري التحميل...' : 'تحميل الدليل الافتراضي'}</span>
            </button>
          )}
          {canWrite && (
            <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
              <Plus className="h-5 w-5" aria-hidden="true" />
              <span>إضافة حساب</span>
            </button>
          )}
        </div>
      </header>

      {/* Search & view mode bar */}
      <section
        aria-label="بحث وعرض دليل الحسابات"
        className={`${CARD} flex flex-wrap items-end justify-between gap-gutter-md p-gutter-md`}
      >
        <div className="flex min-w-[240px] flex-1 flex-col gap-1">
          <label
            htmlFor="coa-search"
            className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            بحث في دليل الحسابات (يعرض النتائج كقائمة مسطحة)
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
            <input
              id="coa-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم الحساب أو الاسم..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface ps-10 pe-3 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant/70 focus-visible:border-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:border-dark-primary dark:focus-visible:ring-dark-primary/40"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="rounded-full bg-light-surface-container px-3 py-1.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
            {searchActive ? 'نتائج بحث مسطحة' : 'عرض شجري هرمي'}
          </span>
          {searchActive && (
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <bdi dir="ltr">{filteredFlat.length}</bdi> نتيجة
            </span>
          )}
        </div>
      </section>

      {formError && !formOpen && (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      {/* Empty state */}
      {accountsEmpty && (
        <section className="flex flex-col items-center gap-gutter-md rounded-warm-md border-2 border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-xl text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <TreePine className="h-10 w-10 text-light-primary dark:text-dark-primary" aria-hidden="true" />
          <div className="flex max-w-md flex-col gap-1">
            <h2 className="font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
              دليل الحسابات فارغ حالياً
            </h2>
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              يمكنك تحميل الدليل المحاسبي الافتراضي للصناعات التحويلية أو البدء بإضافة الحسابات الرئيسية يدوياً.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seedMutation.isPending}
              className={BTN_PRIMARY}
            >
              <Download className="h-5 w-5" aria-hidden="true" />
              <span>{seedMutation.isPending ? 'جاري التحميل...' : 'تحميل الدليل الافتراضي'}</span>
            </button>
            {canWrite && (
              <button type="button" onClick={openCreate} className={BTN_OUTLINE}>
                إضافة حساب يدوياً
              </button>
            )}
          </div>
        </section>
      )}

      {/* Account tree table */}
      {!accountsEmpty && (
        <section className={`${CARD} overflow-hidden`} aria-label="شجرة الحسابات">
          {isLoading ? (
            <div className="flex items-center justify-center py-section">
              <div
                role="status"
                aria-label="جارٍ تحميل دليل الحسابات"
                className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
              />
            </div>
          ) : error ? (
            <div className="flex flex-wrap items-center justify-between gap-gutter-md p-gutter-xl">
              <p className="flex items-start gap-gutter-sm font-warm-body text-warm-body-md text-light-error dark:text-dark-error">
                <CircleAlert className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{toUserMessage(error, { fallback: 'فشل تحميل دليل الحسابات' })}</span>
              </p>
              <button type="button" onClick={() => refetch()} className={BTN_OUTLINE}>
                إعادة المحاولة
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-gutter-sm px-6 py-12 text-center">
              <Inbox className="h-6 w-6 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
              <p className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                {searchActive ? 'لا توجد نتائج مطابقة' : 'لا توجد حسابات بعد'}
              </p>
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {searchActive
                  ? 'جرّب رقم حساب أو اسماً آخر.'
                  : 'ابدأ بتحميل دليل الحسابات الافتراضي أو أضف حساباتك يدوياً.'}
              </p>
              {!searchActive && (
                <button
                  type="button"
                  onClick={handleSeed}
                  disabled={seedMutation.isPending}
                  className={`${BTN_PRIMARY} mt-gutter-sm`}
                >
                  {seedMutation.isPending ? 'جاري التحميل...' : 'تحميل دليل الحسابات الافتراضي'}
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start">
                <thead className={`${TABLE_HEAD} border-b border-light-outline-variant dark:border-dark-outline-variant`}>
                  <tr>
                    <th className={TH}>رمز الحساب</th>
                    <th className={TH}>اسم الحساب</th>
                    <th className={TH}>التصنيف</th>
                    <th className={TH}>النوع</th>
                    <th className={TH}>الحالة</th>
                    <th className={`${TH} sticky left-0 bg-light-surface-container dark:bg-dark-surface-container`}>
                      إجراءات
                    </th>
                  </tr>
                </thead>
                <tbody className="font-warm-body text-warm-body-md">{rows.map(renderRow)}</tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Create / edit account dialog */}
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
        <div className="grid gap-gutter-md sm:grid-cols-2">
          <SelectField
            label="الحساب الأب"
            options={parentOptions}
            value={watchParentId}
            onChange={(e) => form.setValue('parentId', e.target.value)}
            placeholder="حساب رئيسي (بدون أب)"
          />
          <TextField label="رقم الحساب" error={form.formState.errors.code?.message} {...form.register('code')} placeholder="مثال: 1110" />
          <div className="sm:col-span-2">
            <TextField label="اسم الحساب" error={form.formState.errors.name?.message} {...form.register('name')} placeholder="مثال: النقدية" />
          </div>
          <SelectField
            label="نوع الحساب"
            options={accountTypeOptions}
            value={form.watch('accountType')}
            onChange={(e) => form.setValue('accountType', e.target.value as AccountType)}
            disabled={!!parentAccount}
          />
          <SelectField
            label="تصنيف الحساب في القوائم المالية"
            options={accountCategoryOptions}
            value={form.watch('category') ?? ''}
            onChange={(e) => form.setValue('category', (e.target.value || undefined) as AccountFormData['category'])}
            placeholder="غير محدد"
          />
          <div className="sm:col-span-2">
            <SelectField
              label="تصنيف قائمة التدفق النقدي"
              options={cashFlowCategoryOptions}
              value={form.watch('cashFlowCategory') ?? ''}
              onChange={(e) => form.setValue('cashFlowCategory', (e.target.value || undefined) as AccountFormData['cashFlowCategory'])}
              placeholder="مستبعد من قائمة التدفق النقدي"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-gutter-lg rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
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
          <CheckboxField
            label="حساب المخزون (لتقييم المخزون)"
            checked={form.watch('isInventory') === true}
            onChange={(e) => form.setValue('isInventory', e.target.checked)}
          />
          {editingId && (
            <CheckboxField
              label="الحساب نشط"
              checked={form.watch('isActive') !== false}
              onChange={(e) => form.setValue('isActive', e.target.checked)}
            />
          )}
        </div>

        <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="تأكيد حذف الحساب"
        description={deleteAccount ? `الحساب: ${deleteAccount.code} — ${deleteAccount.name} (${accountTypeLabels[deleteAccount.accountType]}، ${deleteAccount.isGroup ? 'مجموعة' : 'تفصيلي'}). يمكن استعادته لاحقاً.` : 'سيتم حذف هذا الحساب. يمكن استعادته لاحقاً.'}
        confirmLabel="حذف نهائي"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
        confirmDisabled={deleteRefs.length > 0 || deleteChildCount > 0}
      >
        {(deleteRefs.length > 0 || deleteChildCount > 0) && (
          <div
            role="alert"
            className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              لا يمكن حذف هذا الحساب للأسباب التالية:
              {deleteChildCount > 0 && ` يحتوي الحساب على ${deleteChildCount} حسابات فرعية مرتبطة به.`}
              {deleteRefs.length > 0 && ` مضبوط ضمن بنية الترحيل التلقائي (${deleteRefs.join('، ')}). غيّر الإعدادات أولاً.`}
            </span>
          </div>
        )}
      </ConfirmDialog>

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsAccount?.name ?? 'تفاصيل الحساب'}
        fields={detailsFields}
      />
    </div>
  );
}
