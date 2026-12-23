import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  flexRender,
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { ChevronDown, ChevronUp, Plus, RefreshCw, Search, TriangleAlert, UserPlus, Users, X } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import {
  useEmployeeList,
  useEmployee,
  useCreateEmployee,
  useUpdateEmployee,
  useDeleteEmployee,
} from '../../../hooks/useEmployees';
import { useUserList } from '../../../hooks/useUsers';
import { useChartOfAccounts } from '../../accounting/hooks/useAccounts';
import { employeeFormSchema, type EmployeeFormData } from '../../../schemas/employeeSchema';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { arDate, fmtNum as arNum } from '../../../lib/arLocale';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { accountOption, costCenterOption, ensureOption, userOption } from '../../../lib/selectLabels';
import { useCostCenterList } from '../../../hooks/useCostCenters';
import { isEmployeePayrollEligible, monthlyGross, type Employee, type EmployeeStatus } from '../../../types/firebase/employees';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

/** Employment status → Arabic label for the form select. The table cell and the
 *  details drawer pass the raw status to `StatusBadge`, which carries its own
 *  label + colour for each of these. */
const STATUS_LABEL: Record<EmployeeStatus, string> = {
  active: 'على رأس العمل',
  on_leave: 'في إجازة',
  inactive: 'غير نشط',
  terminated: 'منتهي الخدمة',
};

const EMPLOYMENT_TYPE_LABEL: Record<string, string> = {
  full_time: 'دوام كامل',
  part_time: 'دوام جزئي',
  contract: 'عقد',
  temporary: 'مؤقت',
};

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const EMPLOYEE_STATUS_PILL: Record<string, string> = {
  active: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  on_leave: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  inactive: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  terminated: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

/* ── Warm control classes ─────────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const tableHeadCell =
  'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant';
const tableCell = 'px-gutter-md py-gutter-md align-middle';
/** Colour overrides for the shared form controls (their own behaviour stays). */
const warmField =
  'border-light-outline-variant bg-light-surface text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary';
const warmTrigger =
  'border-light-outline-variant bg-light-surface text-light-on-surface focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus-visible:ring-dark-primary';
const groupLegend =
  'w-full border-b border-light-outline-variant pb-1 font-warm-headline text-warm-title-md text-light-on-surface dark:border-dark-outline-variant dark:text-dark-on-surface';

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return direction === 'asc'
    ? <ChevronUp className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />
    : <ChevronDown className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />;
}

const money = (value: number, currency?: string) =>
  // ar-EG via arLocale; this was 'en-US', so payroll figures rendered Latin digits
  // inside Arabic tables.
  `${arNum(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency ?? ''}`.trim();

/** A read that never resolves must not spin forever (shared DataTable contract). */
const LOADING_TIMEOUT_MS = 15_000;

export default function EmployeesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(20);

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('hr:write');

  const { data: listData, isLoading, error, refetch } = useEmployeeList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });
  const { data: detailsEmployee } = useEmployee(detailsId);
  // Every employee must be bound to a login account, so the form offers the
  // real account list rather than asking for a raw document id.
  const { data: userOptions } = useUserList({ pageSize: 200, includeInactive: false });
  // The salary-expense picker offers EXPENSE accounts only. Offering the whole
  // chart would let someone charge payroll to a revenue or liability account and
  // the mistake would only surface at approval, when the balance is wrong.
  // `EmployeesService` refuses anything else; filtering here means the wrong
  // choice is not offerable in the first place.
  const { data: chart } = useChartOfAccounts();
  // Cost centres are a real reference collection, so the form offers them
  // instead of asking for a raw document id. The read shape is the bounded
  // picker page (single-field `name` index), the same one every other dropdown
  // uses.
  const { data: costCenterList } = useCostCenterList({ pageSize: 200 });

  const createMutation = useCreateEmployee();
  const updateMutation = useUpdateEmployee();
  const deleteMutation = useDeleteEmployee();

  // A factory, not a shared object: the hire date must be "today" at the moment
  // the dialog opens, and a module-level constant would freeze it at import time.
  const emptyForm = useCallback((): EmployeeFormData => ({
    code: '',
    userId: '',
    fullName: '',
    email: '',
    phone: '',
    nationalId: '',
    nationality: '',
    jobTitle: '',
    department: '',
    employmentType: 'full_time',
    hireDate: new Date(),
    status: 'active',
    salary: { basic: 0 },
    costCenterId: '',
    payrollExpenseAccountId: '',
    bankName: '',
    iban: '',
    notes: '',
  }), []);

  const form = useForm<EmployeeFormData>({
    resolver: zodResolver(employeeFormSchema),
    defaultValues: emptyForm(),
  });

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePaginationChange = useCallback((updater: Updater<PaginationState>) => {
    const previous = { pageIndex: page, pageSize };
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (next.pageSize !== previous.pageSize) {
      setPageSize(next.pageSize);
      setPage(0);
      setPageCursors({});
      return;
    }
    if (next.pageIndex > previous.pageIndex && listData?.lastCursor) {
      setPageCursors((current) => ({ ...current, [previous.pageIndex]: listData.lastCursor }));
    }
    setPage(next.pageIndex);
  }, [listData?.lastCursor, page, pageSize]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset(emptyForm());
    setFormOpen(true);
  }, [form, emptyForm]);

  const openEdit = useCallback((employee: Employee) => {
    setEditingId(employee.id);
    form.reset({
      code: employee.code,
      userId: employee.userId,
      fullName: employee.fullName,
      email: employee.email ?? '',
      phone: employee.phone ?? '',
      nationalId: employee.nationalId ?? '',
      nationality: employee.nationality ?? '',
      jobTitle: employee.jobTitle ?? '',
      department: employee.department ?? '',
      employmentType: employee.employmentType,
      hireDate: employee.hireDate instanceof Date ? employee.hireDate : new Date(employee.hireDate),
      endDate: employee.endDate ? (employee.endDate instanceof Date ? employee.endDate : new Date(employee.endDate)) : undefined,
      status: employee.status,
      salary: employee.salary,
      costCenterId: employee.costCenterId ?? '',
      payrollExpenseAccountId: employee.payrollExpenseAccountId ?? '',
      bankName: employee.bankName ?? '',
      iban: employee.iban ?? '',
      notes: employee.notes ?? '',
    });
    setFormOpen(true);
  }, [form]);

  // Deep link (?create=1 from the quick-create FAB / dashboard) opens the same
  // create dialog as the page's own button, then the param is consumed. This was
  // previously provided by `PageTemplate`; the warm layout renders its own
  // header, so the behaviour is preserved here explicitly.
  const createRequested = searchParams.get('create') === '1';
  useEffect(() => {
    if (!createRequested || !canWrite || formOpen) return;
    openCreate();
    setSearchParams((prev) => {
      if (!prev.has('create')) return prev;
      const cleaned = new URLSearchParams(prev);
      cleaned.delete('create');
      return cleaned;
    }, { replace: true });
  }, [createRequested, canWrite, formOpen, openCreate, setSearchParams]);

  const { toast } = useToast();

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';

    // The login binding is immutable after creation, so it is never sent on an
    // edit — the rules reject a changed `userId` and the service refuses it too.
    const payload: Record<string, unknown> = {
      ...values,
      email: values.email || undefined,
      phone: values.phone || undefined,
      nationalId: values.nationalId || undefined,
      nationality: values.nationality || undefined,
      jobTitle: values.jobTitle || undefined,
      department: values.department || undefined,
      costCenterId: values.costCenterId || undefined,
      bankName: values.bankName || undefined,
      iban: values.iban || undefined,
      notes: values.notes || undefined,
      endDate: values.endDate ?? null,
      salary: {
        basic: values.salary.basic,
        ...(values.salary.housingAllowance ? { housingAllowance: values.salary.housingAllowance } : {}),
        ...(values.salary.transportAllowance ? { transportAllowance: values.salary.transportAllowance } : {}),
        ...(values.salary.otherAllowances ? { otherAllowances: values.salary.otherAllowances } : {}),
      },
    };
    if (!editingId) payload.isActive = true;

    try {
      if (editingId) {
        delete payload.code;
        delete payload.userId;
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
        toast({ type: 'success', title: 'تم الحفظ', description: `تم تحديث بيانات "${values.fullName}" بنجاح.` });
      } else {
        await createMutation.mutateAsync({ values: payload, userId, userEmail });
        toast({ type: 'success', title: 'تم الحفظ', description: `تمت إضافة الموظف "${values.fullName}" بنجاح.` });
      }
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ بيانات الموظف.' }) });
      return;
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف الموظف بنجاح.' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف الموظف.' }) });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const accountOptions = (userOptions?.data ?? []).map((account) =>
    userOption({
      id: account.id,
      displayName: account.displayName ?? account.id,
      email: account.email ?? '',
      ...(account.isActive === false ? { isActive: false } : {}),
    }),
  );

  // Postable leaf expense accounts only — the only accounts a payroll debit is
  // allowed to land in. `ensureOption` keeps the account the open form currently
  // holds visible even after it stops qualifying (deactivated, retyped,
  // soft-deleted): without it the select renders its placeholder, which reads as
  // "nothing is selected" and silently drops the stored value on the next save.
  const expenseAccounts = (chart ?? []).filter(
    (a) => a.accountType === 'expense' && a.isGroup !== true && a.allowPosting !== false,
  );
  const selectedAccountId = form.watch('payrollExpenseAccountId');
  const selectedAccount = (chart ?? []).find((a) => a.id === selectedAccountId) ?? null;
  const payrollAccountOptions = ensureOption(
    expenseAccounts.map((a) => accountOption(a)),
    selectedAccount ? accountOption(selectedAccount) : undefined,
  );
  // Resolved against the WHOLE chart, not just the qualifying list, so an
  // employee still points at something readable after its account stops
  // qualifying. An id that resolves to nothing at all is reported as such
  // rather than rendered blank — a silent blank here is indistinguishable from
  // "unassigned", which is the state payroll refuses to approve.
  const payrollAccountLabel = useCallback(
    (id: string | undefined): string => {
      if (!id) return 'غير محدد';
      return (chart ?? []).find((a) => a.id === id)?.name ?? 'حساب غير متاح';
    },
    [chart],
  );

  // Keep the stored centre visible even when it no longer qualifies (inactive or
  // outside the picker page): dropping it would render the placeholder, which
  // reads as "nothing selected" and would clear the field on the next save.
  const selectedCostCenterId = form.watch('costCenterId');
  const costCenterOptions = useMemo(() => {
    const options = (costCenterList?.data ?? []).map(costCenterOption);
    const selected = selectedCostCenterId
      ? options.find((option) => option.value === selectedCostCenterId)
        ?? { value: selectedCostCenterId, label: selectedCostCenterId }
      : undefined;
    return ensureOption(options, selected);
  }, [costCenterList, selectedCostCenterId]);

  const costCenterLabel = useCallback(
    (id: string | undefined): string => {
      if (!id) return '—';
      return (costCenterList?.data ?? []).find((center) => center.id === id)?.name ?? id;
    },
    [costCenterList],
  );

  const openDetails = useCallback((id: string) => setDetailsId(id), []);

  const columns = useMemo<ColumnDef<Employee>[]>(() => [
    {
      accessorKey: 'code',
      header: 'الكود',
      enableSorting: true,
      cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{row.original.code}</bdi>,
    },
    {
      accessorKey: 'fullName',
      header: 'الاسم',
      enableSorting: true,
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => openDetails(row.original.id)}
          className="rounded-warm-sm text-start font-warm-label text-warm-label-md hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary"
        >
          {row.original.fullName}
        </button>
      ),
    },
    {
      id: 'jobTitle',
      header: 'المسمى الوظيفي',
      cell: ({ row }) => {
        const value = row.original.jobTitle ?? '';
        return value ? <span title={value} className="block max-w-[180px] truncate">{value}</span> : '—';
      },
    },
    {
      id: 'department',
      header: 'القسم',
      cell: ({ row }) => row.original.department ?? '—',
    },
    {
      id: 'gross',
      header: 'الراتب الشهري',
      cell: ({ row }) => (
        <bdi dir="ltr" className="font-warm-mono tabular-nums">
          {money(monthlyGross(row.original.salary), row.original.currency)}
        </bdi>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    },
    {
      id: 'payrollExpenseAccountId',
      header: 'حساب مصروف الراتب',
      cell: ({ row }) => {
        const id = row.original.payrollExpenseAccountId;
        if (!id) {
          return (
            <span className="inline-flex items-center gap-1 font-warm-label text-warm-label-sm text-light-error dark:text-dark-error">
              <TriangleAlert className="h-4 w-4" aria-hidden="true" />
              غير معيّن
            </span>
          );
        }
        const name = payrollAccountLabel(id);
        const unavailable = name === 'حساب غير متاح';
        return (
          <span
            title={name}
            className={cn(
              'flex max-w-[180px] items-center gap-1 truncate font-warm-body text-warm-body-sm',
              unavailable ? 'text-light-error dark:text-dark-error' : 'text-light-on-surface dark:text-dark-on-surface',
            )}
          >
            {unavailable && <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />}
            {name}
          </span>
        );
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => (
        <StatusBadge status={row.original.status} className={EMPLOYEE_STATUS_PILL[row.original.status] ?? ''} />
      ),
    },
    {
      id: 'actions',
      header: 'إجراءات',
      cell: ({ row }) => {
        const employee = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(employee.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(employee) });
          // The service refuses to delete anyone still on the payroll
          // (active/on_leave). Offering it anyway turned a guard into a
          // post-click error.
          if (!isEmployeePayrollEligible(employee.status)) {
            items.push({ label: 'حذف', onClick: () => setDeleteId(employee.id), variant: 'destructive' });
          }
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, payrollAccountLabel, openDetails]);

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting, pagination: { pageIndex: page, pageSize } },
    onSortingChange: setSorting,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount,
    manualPagination: true,
    autoResetPageIndex: false,
  });

  const detailsFields: DetailField[] = detailsEmployee ? [
    { label: 'الكود', value: <bdi dir="ltr" className="font-warm-mono">{detailsEmployee.code}</bdi> },
    { label: 'الاسم', value: detailsEmployee.fullName },
    { label: 'حساب الدخول', value: <bdi dir="ltr" className="font-warm-mono">{detailsEmployee.userId}</bdi> },
    { label: 'المسمى الوظيفي', value: detailsEmployee.jobTitle ?? '—' },
    { label: 'القسم', value: detailsEmployee.department ?? '—' },
    { label: 'نوع التعاقد', value: EMPLOYMENT_TYPE_LABEL[detailsEmployee.employmentType] ?? detailsEmployee.employmentType },
    { label: 'تاريخ التعيين', value: arDate(detailsEmployee.hireDate, '—') },
    { label: 'تاريخ انتهاء الخدمة', value: detailsEmployee.endDate ? arDate(detailsEmployee.endDate, '—') : '—' },
    { label: 'مركز التكلفة', value: costCenterLabel(detailsEmployee.costCenterId) },
    { label: 'البنك', value: detailsEmployee.bankName ?? '—' },
    { label: 'رقم الآيبان', value: <bdi dir="ltr" className="font-warm-mono">{detailsEmployee.iban ?? '—'}</bdi> },
    { label: 'الراتب الأساسي', value: money(detailsEmployee.salary?.basic ?? 0, detailsEmployee.currency) },
    { label: 'بدل السكن', value: money(detailsEmployee.salary?.housingAllowance ?? 0, detailsEmployee.currency) },
    { label: 'بدل النقل', value: money(detailsEmployee.salary?.transportAllowance ?? 0, detailsEmployee.currency) },
    { label: 'بدلات أخرى', value: money(detailsEmployee.salary?.otherAllowances ?? 0, detailsEmployee.currency) },
    { label: 'الإجمالي الشهري', value: money(monthlyGross(detailsEmployee.salary), detailsEmployee.currency) },
    { label: 'حساب مصروف الراتب', value: payrollAccountLabel(detailsEmployee.payrollExpenseAccountId) },
    { label: 'الحالة', value: <StatusBadge status={detailsEmployee.status} className={EMPLOYEE_STATUS_PILL[detailsEmployee.status] ?? ''} /> },
    { label: 'أنشئ في', value: arDate(detailsEmployee.createdAt, '—') },
    { label: 'آخر تحديث', value: arDate(detailsEmployee.updatedAt, '—') },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
  const [stalled, setStalled] = useState(false);
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled && isLoading ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const deleteEmployee = (listData?.data ?? []).find((e) => e.id === deleteId) ?? null;
  const deleteDescription = deleteEmployee
    ? `سيتم حذف الموظف "${deleteEmployee.fullName}". لا يمكن حذف موظف على رأس العمل — أنهِ علاقة العمل أولاً (الحالة = منتهي الخدمة مع تاريخ انتهاء). يمكن استعادة السجل لاحقاً.`
    : 'سيتم حذف هذا الموظف. لا يمكن حذف موظف على رأس العمل — أنهِ علاقة العمل أولاً.';

  const rows = table.getRowModel().rows;
  const rowCount = rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">الموظفون</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            سجلات الموظفين وبيانات الرواتب الأساسية
          </p>
        </div>
        {canWrite && (
          <button type="button" onClick={openCreate} className={headerPrimary}>
            <UserPlus className="h-5 w-5" aria-hidden="true" />
            إضافة موظف
          </button>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="بحث الموظفين"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
      >
        <div className="relative min-w-[240px] flex-1">
          <label htmlFor="emp-search" className="sr-only">بحث في الموظفين</label>
          <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
          <input
            id="emp-search"
            type="search"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="بحث في الموظفين..."
            className={cn(toolbarControl, 'ps-10 pe-10 [&::-webkit-search-cancel-button]:appearance-none')}
          />
          {search && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <span className="rounded bg-light-surface-container px-3 py-1.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
          <bdi dir="ltr" className="font-warm-mono tabular-nums">{rowCount}</bdi> موظف
        </span>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل سجلات الموظفين"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-20 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-28 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : effectiveError ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <TriangleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">تعذّر تحميل سجلات الموظفين</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rowCount === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Users className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد سجلات موظفين مطابقة</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {search
              ? 'لم يتم العثور على موظفين وفق معايير البحث الحالية.'
              : 'لم يتم العثور على موظفين بعد، أو يمكنك إضافة موظف جديد.'}
          </p>
          <div className="mt-gutter-xs flex flex-wrap items-center justify-center gap-gutter-sm">
            {search && (
              <button type="button" onClick={() => handleSearch('')} className={headerButton}>
                إعادة تعيين البحث
              </button>
            )}
            {canWrite && (
              <button type="button" onClick={openCreate} className={headerPrimary}>
                <Plus className="h-5 w-5" aria-hidden="true" />
                إضافة موظف
              </button>
            )}
          </div>
        </section>
      ) : (
        <section
          aria-label="جدول الموظفين"
          className="flex flex-col overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-start" aria-label="جدول الموظفين">
              <caption className="sr-only">جدول الموظفين</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={tableHeadCell}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-warm-body text-warm-body-md dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low/60 dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container/60"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      return (
                        <td key={cell.id} className={cn(tableCell, metaClass)}>
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination footer */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض <bdi dir="ltr" className="font-warm-mono tabular-nums">{rowCount}</bdi> موظف في هذه الصفحة
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
                className={cn(headerButton, 'min-h-10 px-3 disabled:opacity-40')}
              >
                السابق
              </button>
              <span className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-warm bg-light-primary px-2 font-warm-mono text-warm-mono-sm text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
                {page + 1}
              </span>
              <button
                type="button"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
                className={cn(headerButton, 'min-h-10 px-3 disabled:opacity-40')}
              >
                التالي
              </button>
            </div>
          </div>
        </section>
      )}

      {!isLoading && !effectiveError && (
        <PaginationControls
          pageIndex={page}
          pageCount={pageCount}
          totalItems={-1}
          pageSize={pageSize}
          onPageChange={(pageIndex) => table.setPageIndex(pageIndex)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      )}

      {/* Create / edit dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editingId ? 'تعديل بيانات موظف' : 'إضافة موظف'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <fieldset className="flex flex-col gap-gutter-md">
          <legend className={groupLegend}>1. بيانات الموظف</legend>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField label="كود الموظف" placeholder="EMP-1088" disabled={!!editingId} error={form.formState.errors.code?.message} className={warmField} {...form.register('code')} />
            <TextField label="الاسم الكامل" placeholder="مثال: م. خالد عبد الله" error={form.formState.errors.fullName?.message} className={warmField} {...form.register('fullName')} />
            <SelectField
              label="حساب الدخول"
              options={accountOptions}
              placeholder="اختر حساب الدخول"
              disabled={!!editingId}
              error={form.formState.errors.userId?.message}
              triggerClassName={warmTrigger}
              {...form.register('userId')}
            />
            <SelectField
              label="نوع التعاقد"
              options={Object.entries(EMPLOYMENT_TYPE_LABEL).map(([value, label]) => ({ value, label }))}
              error={form.formState.errors.employmentType?.message}
              triggerClassName={warmTrigger}
              {...form.register('employmentType')}
            />
            <SelectField
              label="الحالة"
              options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
              error={form.formState.errors.status?.message}
              triggerClassName={warmTrigger}
              {...form.register('status')}
            />
            <TextField label="المسمى الوظيفي" placeholder="مهندس إنتاج أول" className={warmField} {...form.register('jobTitle')} />
            <TextField label="القسم" placeholder="الإنتاج والتصنيع" className={warmField} {...form.register('department')} />
            <TextField label="تاريخ التعيين" type="date" error={form.formState.errors.hireDate?.message} className={warmField} {...form.register('hireDate', { valueAsDate: true })} />
            <div className="sm:col-span-2">
              <TextField label="تاريخ انتهاء الخدمة" type="date" error={form.formState.errors.endDate?.message} className={warmField} {...form.register('endDate', { valueAsDate: true })} />
            </div>
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-gutter-md">
          <legend className={groupLegend}>2. بيانات الاتصال</legend>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField label="البريد الإلكتروني" type="email" placeholder="name@elhamd-erp.eg" error={form.formState.errors.email?.message} className={cn(warmField, 'font-warm-mono')} {...form.register('email')} />
            <TextField label="الهاتف" type="tel" placeholder="+20 100 555 0192" className={cn(warmField, 'font-warm-mono')} {...form.register('phone')} />
            <TextField label="رقم الهوية / الإقامة" placeholder="29104151200891" className={cn(warmField, 'font-warm-mono')} {...form.register('nationalId')} />
            <TextField label="الجنسية" placeholder="مصري" className={warmField} {...form.register('nationality')} />
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-gutter-md">
          <legend className={groupLegend}>3. الراتب والبدلات</legend>
          <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2">
            <TextField label="الراتب الأساسي" type="number" placeholder="14000" error={form.formState.errors.salary?.basic?.message} className={warmField} {...form.register('salary.basic', { valueAsNumber: true })} />
            <TextField label="بدل السكن" type="number" placeholder="0" className={warmField} {...form.register('salary.housingAllowance', { valueAsNumber: true })} />
            <TextField label="بدل النقل" type="number" placeholder="0" className={warmField} {...form.register('salary.transportAllowance', { valueAsNumber: true })} />
            <TextField label="بدلات أخرى" type="number" placeholder="0" className={warmField} {...form.register('salary.otherAllowances', { valueAsNumber: true })} />
            <SelectField
              label="مركز التكلفة"
              options={costCenterOptions}
              placeholder="بدون مركز تكلفة"
              triggerClassName={warmTrigger}
              {...form.register('costCenterId')}
            />
            <SelectField
              label="حساب مصروف الراتب"
              options={payrollAccountOptions}
              placeholder="اختر حساب المصروف الذي يُحمَّل عليه الراتب"
              error={form.formState.errors.payrollExpenseAccountId?.message}
              triggerClassName={warmTrigger}
              {...form.register('payrollExpenseAccountId')}
            />
            <TextField label="البنك" placeholder="البنك التجاري الدولي CIB" className={warmField} {...form.register('bankName')} />
            <TextField label="رقم الآيبان" placeholder="EG380019000500000000263180002" className={cn(warmField, 'font-warm-mono')} {...form.register('iban')} />
          </div>
        </fieldset>

        <fieldset className="flex flex-col gap-2">
          <legend className={groupLegend}>4. ملاحظات</legend>
          <TextAreaField label="ملاحظات" placeholder="أي ملاحظات تعاقدية أو إدارية إضافية..." className={warmField} {...form.register('notes')} />
        </fieldset>
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف الموظف"
        description={deleteDescription}
        confirmLabel="تأكيد الحذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsEmployee?.fullName ?? 'تفاصيل الموظف'}
        fields={detailsFields}
      />
    </div>
  );
}
