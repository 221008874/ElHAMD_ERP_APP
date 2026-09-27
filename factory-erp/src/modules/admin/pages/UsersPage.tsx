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
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField, type SelectOption } from '../../../components/forms/SelectField';
import { auth } from '../../../lib/firebase';
import type { User } from '../../../types/firebase/users';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { PERMISSION_LABELS } from '../permissionLabels';
import { useToast } from '../../../components/feedback/toast/Toast';

export default function UsersPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [toggleId, setToggleId] = useState<string | null>(null);
  const [isTogglingActive, setIsTogglingActive] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;

  const { user: currentUser, hasPermission } = useAuthStore();
  const canWrite = hasPermission('users:write');
  const canDelete = hasPermission('users:delete');
  // Role assignment is a privilege, not a property of the role's name: only a
  // holder of `roles:write` may pick any role (mirrors api/_lib/roles.ts).
  const canAssignRoles = hasPermission('roles:write');

  const queryClient = useQueryClient();

  const { data: listData, isLoading, error, refetch } = useUserList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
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

  const roleOptions: SelectOption[] = useMemo(() => {
    // 'owner' is bootstrap-only (the API rejects it). Assigning ANY role
    // requires roles:write, so without it the picker only offers the role the
    // edited user already holds — there is no legitimate change to make.
    if (!canAssignRoles) {
      const current = roles?.find((r) => r.id === editingRoleId);
      return current ? [{ value: current.id, label: current.name }] : [];
    }
    return (roles ?? [])
      .filter((r) => r.id !== 'owner')
      .map((r) => ({ value: r.id, label: r.name }));
  }, [roles, canAssignRoles, editingRoleId]);

  const form = useForm<UserFormData>({
    resolver: zodResolver(userFormSchema),
    defaultValues: { email: '', password: '', displayName: '', roleId: '', phone: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    setEditingUid(null);
    setEditingRoleId(null);
    form.reset({ email: '', password: '', displayName: '', roleId: '', phone: '' });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((user: User) => {
    setEditingId(user.id);
    setEditingUid(user.firebaseUid);
    setEditingRoleId(user.roleId);
    form.reset({
      email: user.email,
      password: '',
      displayName: user.displayName,
      roleId: user.roleId,
      phone: user.phone ?? '',
    });
    setFormOpen(true);
  }, [form]);

  const [formError, setFormError] = useState<string | null>(null);

  const handleSave = useCallback(async () => {
    const values = form.getValues();
    const userId = currentUser?.id ?? '';
    const userEmail = currentUser?.email ?? '';

    if (editingId) {
      setFormError(null);
      const roleChanged = editingRoleId !== null && values.roleId !== editingRoleId;
      if (roleChanged && !canAssignRoles) {
        setFormError('لا تملك صلاحية تغيير أدوار المستخدمين.');
        return;
      }
      try {
        if (roleChanged) {
          if (!editingUid) {
            setFormError('لا يمكن تحديث الدور');
            return;
          }
          const token = await auth.currentUser?.getIdToken();
          if (!token) {
            setFormError('غير مسجل الدخول');
            return;
          }
          const res = await fetch('/api/users/update-role', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ uid: editingUid, roleId: values.roleId }),
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({ error: `فشل تحديث الدور (${res.status})` }));
            setFormError(err.error ?? 'فشل تحديث الدور');
            return;
          }
        }
        const payload: Record<string, unknown> = {
          displayName: values.displayName,
          phone: values.phone ?? '',
        };
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
        queryClient.invalidateQueries({ queryKey: ['users'] });
        setFormOpen(false);
        setEditingId(null);
        setEditingUid(null);
        setEditingRoleId(null);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'خطأ في تحديث المستخدم');
      }
    } else {
      setFormError(null);
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setFormError('غير مسجل الدخول');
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
          const err = await res.json().catch(() => ({ error: `فشل إنشاء المستخدم (${res.status})` }));
          setFormError(err.error ?? 'فشل إنشاء المستخدم');
          return;
        }
        queryClient.invalidateQueries({ queryKey: ['users'] });
        setFormOpen(false);
        setEditingId(null);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'خطأ في الشبكة');
      }
    }
  }, [form, editingId, editingUid, editingRoleId, currentUser, canAssignRoles, updateMutation, queryClient]);

  const { toast } = useToast();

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
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تحديث حالة المستخدم.' });
    } finally {
      setToggleId(null);
      setIsTogglingActive(false);
    }
  }, [toggleId, listData, updateMutation, currentUser, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: currentUser?.id ?? '', userEmail: currentUser?.email ?? '' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف المستخدم.' });
    }
  }, [deleteId, currentUser, deleteMutation, toast]);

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
            <button onClick={() => setDeleteId(row.original.id)} className="text-sm text-destructive hover:text-destructive/80">تعطيل</button>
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
    const role = roles?.find((r) => r.id === detailsUser.roleId);
    const roleName = role?.name ?? detailsUser.roleId;
    return [
      { label: 'الاسم', value: detailsUser.displayName },
      { label: 'البريد الإلكتروني', value: detailsUser.email },
      { label: 'الدور', value: roleName },
      {
        label: 'صلاحيات الدور',
        value: role ? (
          <span className="flex flex-wrap gap-1">
            {role.permissions.map((perm) => (
              <span key={perm} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                {PERMISSION_LABELS[perm] ?? perm}
              </span>
            ))}
          </span>
        ) : '—',
      },
      { label: 'الهاتف', value: detailsUser.phone ?? '-' },
      { label: 'الحالة', value: detailsUser.isActive ? 'نشط' : 'غير نشط' },
      { label: 'تاريخ الإنشاء', value: detailsUser.createdAt?.toDate?.()?.toLocaleDateString() ?? '-' },
      { label: 'تاريخ التحديث', value: detailsUser.updatedAt?.toDate?.()?.toLocaleDateString() ?? '-' },
    ];
  }, [detailsUser, roles]);

  const toggleUser = listData?.data.find((u) => u.id === toggleId);

  // Display-only: name the user + consequence in the delete dialog.
  const deleteUser = listData?.data.find((u) => u.id === deleteId);

  // Display-only: permission preview of the role selected in the form.
  const selectedRoleId = form.watch('roleId');
  const selectedRole = roles?.find((r) => r.id === selectedRoleId);

  return (
    <PageTemplate<User>
      title="المستخدمون"
      description="إدارة مستخدمي النظام"
      createLabel="إضافة مستخدم"
      dialogTitle={editingId ? 'تعديل مستخدم' : 'إضافة مستخدم'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={(open) => { setFormOpen(open); if (!open) { setEditingId(null); setEditingUid(null); setEditingRoleId(null); } }}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createError={formError}
      createSize="md"
      createChildren={
        <>
          <TextField label="البريد الإلكتروني" type="email" error={form.formState.errors.email?.message} {...form.register('email')} disabled={!!editingId} />
          {!editingId && (
            <TextField label="كلمة المرور" type="password" error={form.formState.errors.password?.message} {...form.register('password')} />
          )}
          <TextField label="الاسم المعروض" error={form.formState.errors.displayName?.message} {...form.register('displayName')} />
          <SelectField label="الدور" options={roleOptions} placeholder="اختر الدور..." error={form.formState.errors.roleId?.message} {...form.register('roleId')} />
          {selectedRole && (
            <div className="rounded-md bg-muted/50 p-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                صلاحيات الدور "{selectedRole.name}":
              </p>
              <span className="flex flex-wrap gap-1">
                {selectedRole.permissions.map((perm) => (
                  <span key={perm} className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                    {PERMISSION_LABELS[perm] ?? perm}
                  </span>
                ))}
              </span>
            </div>
          )}
          <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
        </>
      }
      confirmations={[
        {
          open: !!deleteId,
          title: 'تعطيل المستخدم',
          description: deleteUser
            ? `سيتم تعطيل حساب "${deleteUser.displayName}" (${deleteUser.email}). لن يتمكن من تسجيل الدخول مجدداً، وستُنهى جلسته الحالية عند تحديث الصفحة.`
            : 'سيتم تعطيل هذا الحساب. لن يتمكن من تسجيل الدخول مجدداً، وستُنهى جلسته الحالية عند تحديث الصفحة.',
          variant: 'destructive',
          confirmLabel: 'تعطيل',
          onConfirm: handleDelete,
          onClose: () => setDeleteId(null),
          isLoading: deleteMutation.isPending,
        },
        {
          open: !!toggleId,
          title: toggleUser?.isActive ? 'تعطيل المستخدم' : 'تفعيل المستخدم',
          description: toggleUser?.isActive ? `هل تريد تعطيل ${toggleUser?.displayName}؟` : `هل تريد تفعيل ${toggleUser?.displayName}؟`,
          variant: toggleUser?.isActive ? 'destructive' : 'default',
          confirmLabel: toggleUser?.isActive ? 'تعطيل' : 'تفعيل',
          onConfirm: handleToggleActive,
          onClose: () => setToggleId(null),
          isLoading: isTogglingActive,
        },
      ]}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في المستخدمين..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={setPage}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsUser?.displayName ?? 'تفاصيل المستخدم'}
          fields={detailsFields}
        />
      }
    />
  );
}
