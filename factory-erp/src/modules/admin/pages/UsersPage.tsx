import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel,
  type ColumnDef, type SortingState,
} from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { useUserList, useUser, useUpdateUser, useDeleteUser } from '../../../hooks/useUsers';
import { useRoles } from '../../../hooks/useRoles';
import { userFormSchema, type UserFormData } from '../../../schemas/userSchema';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { auth } from '../../../lib/firebase';
import type { User } from '../../../types/firebase/users';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';

interface SelectOption { value: string; label: string; }

export default function UsersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [toggleId, setToggleId] = useState<string | null>(null);
  const [isTogglingActive, setIsTogglingActive] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;

  const { user: currentUser, hasPermission } = useAuthStore();
  const canWrite = hasPermission('users:write');
  const canDelete = hasPermission('users:delete');

  const queryClient = useQueryClient();

  const { data: listData, isLoading, error, refetch } = useUserList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });
  const { data: detailsUser } = useUser(detailsId);
  const { data: roles } = useRoles();
  const updateMutation = useUpdateUser();
  const deleteMutation = useDeleteUser();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const roleOptions: SelectOption[] = useMemo(
    () => (roles ?? []).map((r) => ({ value: r.id, label: r.name })),
    [roles],
  );

  const form = useForm<UserFormData>({
    resolver: zodResolver(userFormSchema),
    defaultValues: { email: '', password: '', displayName: '', roleId: '', phone: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({ email: '', password: '', displayName: '', roleId: '', phone: '' });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((user: User) => {
    setEditingId(user.id);
    form.reset({
      email: user.email,
      password: '',
      displayName: user.displayName,
      roleId: user.roleId,
      phone: user.phone ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const [createError, setCreateError] = useState<string | null>(null);

  const handleSave = useCallback(async () => {
    const values = form.getValues();
    const userId = currentUser?.id ?? '';
    const userEmail = currentUser?.email ?? '';

    if (editingId) {
      const payload: Record<string, unknown> = {
        displayName: values.displayName,
        phone: values.phone ?? '',
      };
      await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
      setFormOpen(false);
      setEditingId(null);
    } else {
      setCreateError(null);
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setCreateError('غير مسجل الدخول');
        return;
      }
      try {
        const res = await fetch('/api/users/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            email: values.email,
            password: values.password,
            displayName: values.displayName,
            roleId: values.roleId,
            phone: values.phone ?? '',
          }),
        });
        if (!res.ok) {
          const err = await res.json();
          setCreateError(err.error ?? 'فشل إنشاء المستخدم');
          return;
        }
        queryClient.invalidateQueries({ queryKey: ['users'] });
        setFormOpen(false);
        setEditingId(null);
      } catch (err) {
        setCreateError(err instanceof Error ? err.message : 'خطأ في الشبكة');
      }
    }
  }, [form, editingId, currentUser, updateMutation, queryClient]);

  const handleToggleActive = useCallback(async () => {
    if (!toggleId) return;
    setIsTogglingActive(true);
    try {
      const user = listData?.data.find((u) => u.id === toggleId);
      if (user) {
        await updateMutation.mutateAsync({
          id: toggleId,
          values: { isActive: !user.isActive },
          userId: currentUser?.id ?? '',
          userEmail: currentUser?.email ?? '',
        });
      }
    } finally {
      setToggleId(null);
      setIsTogglingActive(false);
    }
  }, [toggleId, listData, updateMutation, currentUser]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    await deleteMutation.mutateAsync({ id: deleteId, userId: currentUser?.id ?? '', userEmail: currentUser?.email ?? '' });
    setDeleteId(null);
  }, [deleteId, currentUser, deleteMutation]);

  const mutationLoading = updateMutation.isPending;

  const columns = useMemo<ColumnDef<User>[]>(() => [
    {
      accessorKey: 'displayName',
      header: 'الاسم',
      enableSorting: true,
    },
    { accessorKey: 'email', header: 'البريد الإلكتروني', enableSorting: true },
    {
      id: 'role',
      header: 'الدور',
      cell: ({ row }) => {
        const role = roles?.find((r) => r.id === row.original.roleId);
        return role?.name ?? row.original.roleId;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <button onClick={() => setDetailsId(row.original.id)} className="text-sm text-muted-foreground hover:text-foreground">عرض</button>
          {canWrite && (
            <>
              <button onClick={() => openEdit(row.original)} className="text-sm text-muted-foreground hover:text-foreground">تعديل</button>
              <button onClick={() => setToggleId(row.original.id)} className="text-sm text-muted-foreground hover:text-foreground">
                {row.original.isActive ? 'تعطيل' : 'تفعيل'}
              </button>
            </>
          )}
          {canDelete && row.original.id !== currentUser?.id && (
            <button onClick={() => setDeleteId(row.original.id)} className="text-sm text-destructive hover:text-destructive/80">حذف</button>
          )}
        </div>
      ),
    },
  ], [canWrite, canDelete, currentUser, openEdit, roles]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? -1 : Math.max(1, Math.ceil((listData?.data?.length ?? 0) / pageSize));

  const detailsFields: DetailField[] = useMemo(() => {
    if (!detailsUser) return [];
    const roleName = roles?.find((r) => r.id === detailsUser.roleId)?.name ?? detailsUser.roleId;
    return [
      { label: 'الاسم', value: detailsUser.displayName },
      { label: 'البريد الإلكتروني', value: detailsUser.email },
      { label: 'الدور', value: roleName },
      { label: 'الهاتف', value: detailsUser.phone ?? '-' },
      { label: 'الحالة', value: detailsUser.isActive ? 'نشط' : 'غير نشط' },
      { label: 'تاريخ الإنشاء', value: detailsUser.createdAt?.toDate?.()?.toLocaleDateString() ?? '-' },
      { label: 'تاريخ التحديث', value: detailsUser.updatedAt?.toDate?.()?.toLocaleDateString() ?? '-' },
    ];
  }, [detailsUser, roles]);

  const toggleUser = listData?.data.find((u) => u.id === toggleId);

  return (
    <EntityPageLayout
      title="المستخدمون"
      description="إدارة مستخدمي النظام"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">إضافة مستخدم</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المستخدمين..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={(open) => { setFormOpen(open); if (!open) setEditingId(null); }}
        title={editingId ? 'تعديل مستخدم' : 'إضافة مستخدم'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="md"
      >
        {createError && (
          <div className="rounded-md bg-destructive/15 p-3 text-sm text-destructive">{createError}</div>
        )}
        <TextField label="البريد الإلكتروني" type="email" error={form.formState.errors.email?.message} {...form.register('email')} disabled={!!editingId} />
        {!editingId && (
          <TextField label="كلمة المرور" type="password" error={form.formState.errors.password?.message} {...form.register('password')} />
        )}
        <TextField label="الاسم المعروض" error={form.formState.errors.displayName?.message} {...form.register('displayName')} />
        <SelectField label="الدور" options={roleOptions} placeholder="اختر الدور..." error={form.formState.errors.roleId?.message} {...form.register('roleId')} />
        <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المستخدم"
        description="سيتم حذف هذا المستخدم. لن يتمكن من تسجيل الدخول بعد الآن."
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <ConfirmDialog
        open={!!toggleId}
        onOpenChange={() => setToggleId(null)}
        title={toggleUser?.isActive ? 'تعطيل المستخدم' : 'تفعيل المستخدم'}
        description={toggleUser?.isActive ? `هل تريد تعطيل ${toggleUser?.displayName}؟` : `هل تريد تفعيل ${toggleUser?.displayName}؟`}
        variant={toggleUser?.isActive ? 'destructive' : 'default'}
        confirmLabel={toggleUser?.isActive ? 'تعطيل' : 'تفعيل'}
        onConfirm={handleToggleActive}
        isLoading={isTogglingActive}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsUser?.displayName ?? 'تفاصيل المستخدم'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
