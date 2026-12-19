import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel,
  type ColumnDef, type SortingState,
} from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { useUserList, useUser, useUpdateUser, useDeleteUser, useRestoreUser } from '../../../hooks/useUsers';
import { isDeletedUser } from '../../../services/UsersService';
import { useRoles } from '../../../hooks/useRoles';
import { userFormSchema, type UserFormData } from '../../../schemas/userSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { AdminSectionTabs } from '../components/AdminSectionTabs';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField, type SelectOption } from '../../../components/forms/SelectField';
import { auth } from '../../../lib/firebase';
import { AuthorizationService } from '../../../services/AuthorizationService';
import { arDate } from '../../../lib/arLocale';
import type { User } from '../../../types/firebase/users';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { PERMISSION_LABELS } from '../permissionLabels';
import { useToast } from '../../../components/feedback/toast/Toast';
import { translateError } from '../../../lib/errorMessages';
import { toUserMessage } from '../../../lib/errorMessages';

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
  // PHASE 5: a soft-deleted account is restored, never toggled.
  const [restoreId, setRestoreId] = useState<string | null>(null);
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
    // PHASE 5: a soft-deleted account is shown in its own distinct 'deleted'
    // state with a restore action, never as an ordinary deactivation. Before
    // this, `includeInactive` also lifted the deletedAt constraint, so deleted
    // accounts appeared as plain 'inactive' rows and could not be brought back.
    includeDeleted: true,
  });
  const { data: detailsUser } = useUser(detailsId);
  const { data: roles } = useRoles();
  const updateMutation = useUpdateUser();
  const deleteMutation = useDeleteUser();
  const restoreMutation = useRestoreUser();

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
    // edited user already holds ? there is no legitimate change to make.
    if (!canAssignRoles) {
      const current = roles?.find((r) => r.id === editingRoleId);
      return current ? [{ value: current.id, label: current.name }] : [];
    }
    // PHASE 3: a deactivated role grants nothing, so it is not a legitimate
    // NEW assignment and is not offered. UX only — api/_lib/roles.ts
    // evaluateRoleAssignment rejects an inactive target with a strict
    // `isActive === true`, which is the actual control.
    //
    // The edited user's CURRENT role is always kept selectable, even when
    // inactive, so an administrator inspecting an account that holds a
    // deactivated role still sees what it holds (marked) instead of the picker
    // silently showing an empty or wrong value.
    const isActiveRole = (r: { isActive?: boolean }) => r.isActive !== false;
    return (roles ?? [])
      .filter((r) => r.id !== 'owner')
      .filter((r) => isActiveRole(r) || r.id === editingRoleId)
      .map((r) => ({
        value: r.id,
        label: isActiveRole(r) ? r.name : `${r.name} (معطّل)`,
      }));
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
    // PHASE 7: the Zod resolver is attached to `useForm`, but a resolver only
    // runs when the form is SUBMITTED - i.e. through `handleSubmit`/`trigger`.
    // This handler called `form.getValues()` directly, which returns raw values
    // with no validation at all, so the schema was decorative: an empty email or
    // a blank display name reached `updateMutation` / the /api/users/create
    // fetch. `trigger()` runs the resolver over every field and focuses the
    // first error, so invalid input can no longer reach a mutation.
    //
    // Safe in edit mode too: `password` is `.optional().or(z.literal(''))`, so an
    // untouched (empty) password passes.
    const isValid = await form.trigger();
    if (!isValid) {
      setFormError('يرجى تصحيح الحقول المطلوبة.');
      return;
    }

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
            setFormError(translateError(err.error) ?? err.error ?? 'فشل تحديث الدور');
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
        setFormError(toUserMessage(err, { fallback: 'خطأ في تحديث المستخدم' }));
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
          setFormError(translateError(err.error) ?? err.error ?? 'فشل إنشاء المستخدم');
          return;
        }
        queryClient.invalidateQueries({ queryKey: ['users'] });
        setFormOpen(false);
        setEditingId(null);
      } catch (err) {
        setFormError(toUserMessage(err, { fallback: 'خطأ في الشبكة' }));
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
        // PHASE 2: drop the subject's cached activation/permission verdict.
        // The Firestore rules and the API refuse a deactivated caller on the
        // very next request regardless, so this is not the security boundary —
        // it stops THIS browser from continuing to serve a stale verdict. It
        // only has an effect for a self-deactivation, because the cache is
        // per-browser; the subject's own device is handled by
        // AuthorizationService.init()'s token listener and by authStore's
        // session check on their next navigation.
        AuthorizationService.invalidateCache(toggleId);
      }
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث حالة المستخدم.' }) });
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
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف المستخدم.' }) });
    }
  }, [deleteId, currentUser, deleteMutation, toast]);

  const handleRestore = useCallback(async () => {
    if (!restoreId) return;
    try {
      await restoreMutation.mutateAsync({ id: restoreId, userId: currentUser?.id ?? '', userEmail: currentUser?.email ?? '' });
      setRestoreId(null);
    } catch (e) {
      // The service refuses a restore whose role is missing or deactivated, and
      // that refusal is the point: surface it instead of failing silently.
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل استرجاع المستخدم.' }) });
    }
  }, [restoreId, currentUser, restoreMutation, toast]);

  const mutationLoading = updateMutation.isPending;

  const columns = useMemo<ColumnDef<User>[]>(() => [
    {
      accessorKey: 'displayName',
      header: 'الاسم',
      enableSorting: true,
    },
    {
      accessorKey: 'email',
      header: 'البريد الإلكتروني',
      enableSorting: true,
      // E2: identity + status + actions stay visible at every width; the email
      // steps in only when there is room for it.
      meta: { className: 'hidden lg:table-cell' } as unknown as Record<string, unknown>,
      // C13: a Latin address in an RTL cell. `dir="ltr"` anchors it against the
      // correct edge; `block max-w truncate` is what actually makes `truncate`
      // engage (a `truncate`d inline `<span>` in an auto-layout `<td>` is never
      // constrained, so the cell grew instead of ellipsising); `title` (D5) keeps
      // the full address recoverable.
      cell: (info) => {
        const email = (info.getValue() as string | undefined) ?? '';
        if (!email) return '—';
        return <span dir="ltr" title={email} className="block max-w-[200px] truncate">{email}</span>;
      },
    },
    {
      id: 'role',
      header: 'الدور',
      cell: ({ row }) => {
        const role = roles?.find((r) => r.id === row.original.roleId);
        // C14: a missing role document used to print its raw Firestore id as if
        // it were the role's NAME. The id stays in the tooltip.
        if (role?.name) return role.name;
        return <span title={row.original.roleId}>—</span>;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      // PHASE 5: a soft-deleted account is a DIFFERENT state from a deactivated
      // one, and it used to render with the same 'inactive' badge - so a deleted
      // account looked like a switch that could simply be flipped back. It is
      // now labelled 'محذوف' and only a restore (never the isActive toggle) can
      // bring it back.
      cell: ({ row }) => (
        <StatusBadge status={isDeletedUser(row.original) ? 'deleted' : row.original.isActive ? 'active' : 'inactive'} />
      ),
    },
    {
      id: 'actions',
      header: '',
      // The four controls here used to be bare text nodes with no padding, no
      // height and no hit area (~20px x 30px) and NO `focus-visible` ring — the
      // only interactive elements in the row had invisible keyboard focus.
      //
      // They are deliberately NOT an `ActionsMenu` here: the delete action and
      // the status toggle carry the SAME label ('تعطيل' — a pre-existing copy/IA
      // problem, reported and left unchanged), and `ActionsMenu` keys its items
      // by `label`, so two identically-labelled items would collide as React
      // keys and one could be dropped. Fixing the label is a content change and
      // out of scope for this sweep, so the buttons stay and get real geometry
      // instead. `min-h-[44px]` + `focus-visible:ring-2` is the same target the
      // shared menu uses.
      cell: ({ row }) => {
        const target = row.original;
        const deleted = isDeletedUser(target);
        const base = 'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-md px-2 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8';
        return (
          <div className="flex flex-wrap justify-end gap-1">
            <button
              onClick={() => setDetailsId(target.id)}
              className={`${base} text-muted-foreground hover:text-foreground`}
            >
              عرض
            </button>
            {/* A deleted account is restored, not edited and not toggled: the
                rules already freeze roleId on a users update, and restoring an
                account whose role is gone would hand back a session with no
                legitimate authority. */}
            {canWrite && deleted && (
              <button
                onClick={() => setRestoreId(target.id)}
                disabled={restoreMutation.isPending}
                className={`${base} text-muted-foreground hover:text-foreground`}
              >
                استرجاع
              </button>
            )}
            {canWrite && !deleted && (
              <>
                <button
                  onClick={() => openEdit(target)}
                  className={`${base} text-muted-foreground hover:text-foreground`}
                >
                  تعديل
                </button>
                <button
                  onClick={() => setToggleId(target.id)}
                  className={`${base} text-muted-foreground hover:text-foreground`}
                >
                  {target.isActive ? 'تعطيل' : 'تفعيل'}
                </button>
              </>
            )}
            {canDelete && !deleted && target.id !== currentUser?.id && (
              <button
                onClick={() => setDeleteId(target.id)}
                className={`${base} text-destructive hover:bg-destructive/10`}
              >
                تعطيل
              </button>
            )}
          </div>
        );
      },
    },
  ], [canWrite, canDelete, currentUser, openEdit, roles, restoreMutation.isPending]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? -1 : Math.max(1, Math.ceil((listData?.data?.length ?? 0) / pageSize));

  const detailsFields: DetailField[] = useMemo(() => {
    if (!detailsUser) return [];
    const role = roles?.find((r) => r.id === detailsUser.roleId);
    // C14: no raw role document id in place of a human-readable role name.
    const roleName = role?.name ?? '—';
    return [
      { label: 'الاسم', value: detailsUser.displayName },
      { label: 'البريد الإلكتروني', value: <span dir="ltr" className="break-all">{detailsUser.email}</span> },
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
      { label: 'تاريخ الإنشاء', value: arDate(detailsUser.createdAt, '-') },
      { label: 'تاريخ التحديث', value: arDate(detailsUser.updatedAt, '-') },
    ];
  }, [detailsUser, roles]);

  const toggleUser = listData?.data.find((u) => u.id === toggleId);

  // Display-only: name the user + consequence in the delete dialog.
  const deleteUser = listData?.data.find((u) => u.id === deleteId);
  const restoreUser = listData?.data.find((u) => u.id === restoreId);

  // Display-only: permission preview of the role selected in the form.
  const selectedRoleId = form.watch('roleId');
  const selectedRole = roles?.find((r) => r.id === selectedRoleId);

  return (
    <PageTemplate<User>
      title="المستخدمون والصلاحيات"
      description="إدارة حسابات موظفي المصنع، مصفوفة الصلاحيات (RBAC)، وسجلات التدقيق."
      headerExtra={<AdminSectionTabs />}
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
        {
          open: !!restoreId,
          title: 'استرجاع حساب محذوف؟',
          description: restoreUser
            ? `سيُعاد تفعيل حساب "${restoreUser.displayName}" (${restoreUser.email}). لن ينجح الاسترجاع إذا كان دوره محذوفاً أو معطّلاً.`
            : 'سيُعاد تفعيل الحساب المحدد.',
          confirmLabel: 'استرجاع',
          onConfirm: handleRestore,
          onClose: () => setRestoreId(null),
          isLoading: restoreMutation.isPending,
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
