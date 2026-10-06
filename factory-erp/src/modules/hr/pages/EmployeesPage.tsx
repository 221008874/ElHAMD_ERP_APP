import { useState, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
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
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { fmtNum as arNum } from '../../../lib/arLocale';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { accountOption, ensureOption, userOption } from '../../../lib/selectLabels';
import { arDate } from '../../../lib/arLocale';
import { monthlyGross, type Employee, type EmployeeStatus } from '../../../types/firebase/employees';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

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

const money = (value: number, currency?: string) =>
  // ar-EG via arLocale; this was 'en-US', so payroll figures rendered Latin digits
  // inside Arabic tables.
  `${arNum(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency ?? ''}`.trim();

export default function EmployeesPage() {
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
      endDate: values.endDate ?? undefined,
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

  const columns = useMemo<ColumnDef<Employee>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'fullName', header: 'الاسم', enableSorting: true },
    {
      id: 'jobTitle',
      header: 'المسمى الوظيفي',
      cell: ({ row }) => {
        const value = row.original.jobTitle ?? '';
        return value ? <span title={value} className="block max-w-[180px] truncate">{value}</span> : '-';
      },
    },
    {
      id: 'department',
      header: 'القسم',
      cell: ({ row }) => row.original.department ?? '-',
    },
    {
      id: 'gross',
      header: 'الراتب الشهري',
      cell: ({ row }) => money(monthlyGross(row.original.salary), row.original.currency),
    },
    {
      id: 'payrollExpenseAccountId',
      header: 'حساب مصروف الراتب',
      cell: ({ row }) => {
        const name = payrollAccountLabel(row.original.payrollExpenseAccountId);
        return (
          <span className={row.original.payrollExpenseAccountId ? 'block max-w-[180px] truncate' : 'text-destructive'}>
            {name}
          </span>
        );
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const employee = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(employee.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(employee) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(employee.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, payrollAccountLabel]);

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
    { label: 'الكود', value: detailsEmployee.code },
    { label: 'الاسم', value: detailsEmployee.fullName },
    { label: 'حساب الدخول', value: detailsEmployee.userId },
    { label: 'المسمى الوظيفي', value: detailsEmployee.jobTitle ?? '-' },
    { label: 'القسم', value: detailsEmployee.department ?? '-' },
    { label: 'نوع التعاقد', value: EMPLOYMENT_TYPE_LABEL[detailsEmployee.employmentType] ?? detailsEmployee.employmentType },
    { label: 'تاريخ التعيين', value: arDate(detailsEmployee.hireDate, '-') },
    { label: 'تاريخ انتهاء الخدمة', value: detailsEmployee.endDate ? arDate(detailsEmployee.endDate, '-') : '-' },
    { label: 'الراتب الأساسي', value: money(detailsEmployee.salary?.basic ?? 0, detailsEmployee.currency) },
    { label: 'بدل السكن', value: money(detailsEmployee.salary?.housingAllowance ?? 0, detailsEmployee.currency) },
    { label: 'بدل النقل', value: money(detailsEmployee.salary?.transportAllowance ?? 0, detailsEmployee.currency) },
    { label: 'بدلات أخرى', value: money(detailsEmployee.salary?.otherAllowances ?? 0, detailsEmployee.currency) },
    { label: 'الإجمالي الشهري', value: money(monthlyGross(detailsEmployee.salary), detailsEmployee.currency) },
    { label: 'حساب مصروف الراتب', value: payrollAccountLabel(detailsEmployee.payrollExpenseAccountId) },
    { label: 'الحالة', value: <StatusBadge status={detailsEmployee.status} /> },
    { label: 'أنشئ في', value: arDate(detailsEmployee.createdAt, '-') },
    { label: 'آخر تحديث', value: arDate(detailsEmployee.updatedAt, '-') },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  const deleteEmployee = (listData?.data ?? []).find((e) => e.id === deleteId) ?? null;
  const deleteDescription = deleteEmployee
    ? `سيتم حذف الموظف "${deleteEmployee.fullName}". لا يمكن حذف موظف على رأس العمل — أنهِ علاقة العمل أولاً (الحالة = منتهي الخدمة مع تاريخ انتهاء). يمكن استعادة السجل لاحقاً.`
    : 'سيتم حذف هذا الموظف. لا يمكن حذف موظف على رأس العمل — أنهِ علاقة العمل أولاً.';

  return (
    <PageTemplate<Employee>
      title="الموظفون"
      description="سجلات الموظفين وبيانات الرواتب الأساسية"
      createLabel="إضافة موظف"
      dialogTitle={editingId ? 'تعديل بيانات موظف' : 'إضافة موظف'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <TextField label="كود الموظف" error={form.formState.errors.code?.message} {...form.register('code')} />
          <TextField label="الاسم الكامل" error={form.formState.errors.fullName?.message} {...form.register('fullName')} />
          <SelectField
            label="حساب الدخول"
            options={accountOptions}
            placeholder="اختر حساب الدخول"
            error={form.formState.errors.userId?.message}
            {...form.register('userId')}
          />
          <SelectField
            label="نوع التعاقد"
            options={Object.entries(EMPLOYMENT_TYPE_LABEL).map(([value, label]) => ({ value, label }))}
            error={form.formState.errors.employmentType?.message}
            {...form.register('employmentType')}
          />
          <SelectField
            label="الحالة"
            options={Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))}
            error={form.formState.errors.status?.message}
            {...form.register('status')}
          />
          <TextField label="المسمى الوظيفي" {...form.register('jobTitle')} />
          <TextField label="القسم" {...form.register('department')} />
          <TextField label="تاريخ التعيين" type="date" error={form.formState.errors.hireDate?.message} {...form.register('hireDate', { valueAsDate: true })} />
          <TextField label="تاريخ انتهاء الخدمة" type="date" error={form.formState.errors.endDate?.message} {...form.register('endDate', { valueAsDate: true })} />
          <TextField label="البريد الإلكتروني" type="email" error={form.formState.errors.email?.message} {...form.register('email')} />
          <TextField label="الهاتف" {...form.register('phone')} />
          <TextField label="رقم الهوية / الإقامة" {...form.register('nationalId')} />
          <TextField label="الجنسية" {...form.register('nationality')} />
          <TextField label="الراتب الأساسي" type="number" error={form.formState.errors.salary?.basic?.message} {...form.register('salary.basic', { valueAsNumber: true })} />
          <TextField label="بدل السكن" type="number" {...form.register('salary.housingAllowance', { valueAsNumber: true })} />
          <TextField label="بدل النقل" type="number" {...form.register('salary.transportAllowance', { valueAsNumber: true })} />
          <TextField label="بدلات أخرى" type="number" {...form.register('salary.otherAllowances', { valueAsNumber: true })} />
          <TextField label="مركز التكلفة" {...form.register('costCenterId')} />
          <SelectField
            label="حساب مصروف الراتب"
            options={payrollAccountOptions}
            placeholder="اختر حساب المصروف الذي يُحمَّل عليه الراتب"
            error={form.formState.errors.payrollExpenseAccountId?.message}
            {...form.register('payrollExpenseAccountId')}
          />
          <TextField label="البنك" {...form.register('bankName')} />
          <TextField label="رقم الآيبان" {...form.register('iban')} />
          <TextAreaField label="ملاحظات" {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف الموظف"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في الموظفين..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={(pageIndex) => table.setPageIndex(pageIndex)}
      onPageSizeChange={(size) => table.setPageSize(size)}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsEmployee?.fullName ?? 'تفاصيل الموظف'}
          fields={detailsFields}
        />
      }
    />
  );
}