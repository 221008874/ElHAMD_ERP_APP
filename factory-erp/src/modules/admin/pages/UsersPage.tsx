import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, flexRender,
  type ColumnDef, type SortingState,
} from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { useUserList, useUser, useUpdateUser, useDeleteUser, useRestoreUser } from '../../../hooks/useUsers';
import { isDeletedUser } from '../../../services/UsersService';
import { useRoles } from '../../../hooks/useRoles';
import { userFormSchema, type UserFormData } from '../../../schemas/userSchema';
import { AdminSectionTabs } from '../components/AdminSectionTabs';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import { TextField } from '../../../components/forms/TextField';
import { SelectField, type SelectOption } from '../../../components/forms/SelectField';
import { auth } from '../../../lib/firebase';
import { AuthorizationService } from '../../../services/AuthorizationService';
import { arDate } from '../../../lib/arLocale';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';
import type { User } from '../../../types/firebase/users';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { PERMISSION_LABELS } from '../permissionLabels';
import { useToast } from '../../../components/feedback/toast/Toast';
import { translateError } from '../../../lib/errorMessages';
import { toUserMessage } from '../../../lib/errorMessages';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';

const PAGE_SIZE = 20;

/**
 * Warm action geometry. `min-h-[44px]` + `focus-visible:ring-2` + `px-2` +
 * `whitespace-nowrap` are behavioural (touch target, visible keyboard focus,
 * no mid-word wrapping) and are pinned by UsersPage.actions.test.tsx; only the
 * palette/radius changed with the warm redesign.
 */
const actionBase =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const actionDanger =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-error/40 bg-light-surface-container-lowest px-2 font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error/40 dark:bg-dark-surface-container-lowest dark:text-dark-error dark:hover:bg-dark-error-container dark:focus-visible:ring-dark-error';

const toolbarControl =
  'min-h-[44px] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';

function SortCaret({ direction }: { direction: false | 'asc' | 'desc' }) {
  if (!direction) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="opacity-40">
        <path d="m7 15 5 5 5-5" />
        <path d="m7 9 5-5 5 5" />
      </svg>
    );
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {direction === 'asc' ? <path d="m18 15-6-6-6 6" /> : <path d="m6 9 6 6 6-6" />}
    </svg>
  );
}

/**
 * Warm status pill: text + icon, never colour alone. Labels come from the shared
 * `statusLabelsAr` so this can never disagree with `StatusBadge` elsewhere.
 */
function UserStatusPill({ status }: { status: 'active' | 'inactive' | 'deleted' }) {
  const tone =
    status === 'active'
      ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
      : status === 'deleted'
        ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
        : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container';
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 font-warm-label text-warm-label-sm', tone)}>
      {status === 'active' ? (
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21.8 10A10 10 0 1 1 17 3.34" />
          <path d="m9 11 3 3L22 4" />
        </svg>
      ) : status === 'deleted' ? (
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
        </svg>
      ) : (
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <line x1="10" x2="10" y1="15" y2="9" />
          <line x1="14" x2="14" y1="15" y2="9" />
        </svg>
      )}
      {statusLabelsAr[status] ?? status}
    </span>
  );
}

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
  // One save at a time. The create path is a raw fetch to /api/users/create
  // (the Auth account is minted server-side) and the edit path may first call
  // /api/users/update-role, so neither is covered by `updateMutation.isPending`.
  // Without this flag the save button stayed enabled mid-request and a double
  // click fired the request twice.
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = PAGE_SIZE;

  const { user: currentUser, hasPermission } = useAuthStore();
  const canWrite = hasPermission('users:write');
  const canDelete = hasPermission('users:delete');
  // Role assignment is a privilege, not a property of the role's name: only a
  // holder of `roles:write` may pick any role (mirrors api/_lib/roles.ts).
  const canAssignRoles = hasPermission('roles:write');
  // Creating an account always assigns its first role, and
  // `/api/users/create` refuses ANY role assignment without `roles:write`
  // (evaluateRoleAssignment). Offering the dialog without it produced a form
  // whose role picker had no options and could never be saved - a dead end,
  // not merely a disabled control.
  const canCreate = canWrite && canAssignRoles;
  // `/api/users/update-role` refuses a self-assignment for everyone (including
  // the owner: losing `owner` is unrecoverable). Locking the picker states that
  // up front instead of letting the operator fill the form and hit the error.
  // Declared before `handleSave`, which lists it as a dependency.
  const isEditingSelf = editingId !== null && editingId === currentUser?.id;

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
    // edited user already holds - there is no legitimate change to make.
    if (!canAssignRoles) {
      const current = roles?.find((r) => r.id === editingRoleId);
      return current ? [{ value: current.id, label: current.name }] : [];
    }
    // PHASE 3: a deactivated role grants nothing, so it is not a legitimate
    // NEW assignment and is not offered. UX only - api/_lib/roles.ts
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

  // Deep link (?create=1 from the quick-create FAB / dashboard): open the same
  // create dialog as the page's own button, then consume the parameter. Same
  // contract the shared PageTemplate used to provide.
  const [searchParams, setSearchParams] = useSearchParams();
  const createRequested = searchParams.get('create') === '1';
  useEffect(() => {
    if (!createRequested || !canCreate || formOpen) return;
    openCreate();
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  }, [createRequested, canCreate, formOpen, openCreate, setSearchParams]);

  const [formError, setFormError] = useState<string | null>(null);
  const { toast } = useToast();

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

    // A save already in flight must not be started twice: the create path mints
    // a Firebase Auth account and the update path writes an audit entry.
    if (isSubmitting || updateMutation.isPending) return;

    const values = form.getValues();
    const userId = currentUser?.id ?? '';
    const userEmail = currentUser?.email ?? '';
    // The schema validates the trimmed value (api/users/create does the same),
    // but react-hook-form's getValues() returns RAW input - resolver transforms
    // never reach it - so the trim has to be applied here as well.
    const displayName = values.displayName.trim();
    const phone = values.phone?.trim() ?? '';

    if (editingId) {
      setFormError(null);
      const roleChanged = editingRoleId !== null && values.roleId !== editingRoleId;
      if (roleChanged && !canAssignRoles) {
        setFormError('لا تملك صلاحية تغيير أدوار المستخدمين.');
        return;
      }
      if (roleChanged && isEditingSelf) {
        setFormError('لا يمكنك تغيير دور حسابك بنفسك.');
        return;
      }
      setIsSubmitting(true);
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
          // The role is committed at this point. Record it BEFORE the profile
          // write so that a retry after a profile failure does not re-send the
          // role change (which the API would audit as a second update).
          setEditingRoleId(values.roleId);
          queryClient.invalidateQueries({ queryKey: ['users'] });
        }
        const payload: Record<string, unknown> = { displayName, phone };
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
        queryClient.invalidateQueries({ queryKey: ['users'] });
        setFormOpen(false);
        setEditingId(null);
        setEditingUid(null);
        setEditingRoleId(null);
        toast({ type: 'success', title: 'تم الحفظ', description: 'تم تحديث بيانات المستخدم.' });
      } catch (err) {
        setFormError(toUserMessage(err, { fallback: 'خطأ في تحديث المستخدم' }));
      } finally {
        setIsSubmitting(false);
      }
    } else {
      setFormError(null);
      // `password` is optional in the shared schema because the EDIT dialog has
      // no password field, but creating an account without one is refused by
      // /api/users/create. Surface it as a field error instead of sending an
      // empty password and reading the server's generic rejection.
      if (!values.password) {
        form.setError('password', { message: 'كلمة المرور مطلوبة لإنشاء الحساب' });
        setFormError('يرجى تصحيح الحقول المطلوبة.');
        return;
      }
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        setFormError('غير مسجل الدخول');
        return;
      }
      setIsSubmitting(true);
      try {
        const res = await fetch('/api/users/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            email: values.email,
            password: values.password,
            displayName,
            roleId: values.roleId,
            phone,
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `فشل إنشاء المستخدم (${res.status})` }));
          setFormError(translateError(err.error) ?? err.error ?? 'فشل إنشاء المستخدم');
          return;
        }
        queryClient.invalidateQueries({ queryKey: ['users'] });
        // Cursor pagination: the new account is ordered by name, so it can land
        // BEFORE the cursor of the page the operator happens to be on, and the
        // next page would then skip a row. Back to the first page, where the
        // newly created account is actually discoverable.
        setPage(0);
        setPageCursors({});
        setFormOpen(false);
        setEditingId(null);
        toast({ type: 'success', title: 'تم الإنشاء', description: 'تم إنشاء حساب المستخدم بنجاح.' });
      } catch (err) {
        setFormError(toUserMessage(err, { fallback: 'خطأ في الشبكة' }));
      } finally {
        setIsSubmitting(false);
      }
    }
  }, [form, editingId, editingUid, editingRoleId, currentUser, canAssignRoles, isEditingSelf, updateMutation, queryClient, isSubmitting, toast]);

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
        // very next request regardless, so this is not the security boundary -
        // it stops THIS browser from continuing to serve a stale verdict. It
        // only has an effect for a self-deactivation, because the cache is
        // per-browser; the subject's own device is handled by
        // AuthorizationService.init()'s token listener and by authStore's
        // session check on their next navigation.
        AuthorizationService.invalidateCache(toggleId);
        toast({
          type: 'success',
          title: 'تم التحديث',
          description: user.isActive ? 'تم تعطيل المستخدم.' : 'تم تفعيل المستخدم.',
        });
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
      // A soft delete is reversible, and saying so is what makes the action
      // distinguishable from the isActive toggle in the operator's mind.
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف المستخدم. يمكن استرجاعه من نفس الصفحة.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف المستخدم.' }) });
    }
  }, [deleteId, currentUser, deleteMutation, toast]);

  const handleRestore = useCallback(async () => {
    if (!restoreId) return;
    try {
      await restoreMutation.mutateAsync({ id: restoreId, userId: currentUser?.id ?? '', userEmail: currentUser?.email ?? '' });
      setRestoreId(null);
      toast({ type: 'success', title: 'تم الاسترجاع', description: 'أُعيد تفعيل الحساب.' });
    } catch (e) {
      // The service refuses a restore whose role is missing or deactivated, and
      // that refusal is the point: surface it instead of failing silently.
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل استرجاع المستخدم.' }) });
    }
  }, [restoreId, currentUser, restoreMutation, toast]);

  // The create path is a raw fetch and the edit path may do a role call first,
  // so neither is covered by the mutation's own pending flag.
  const mutationLoading = updateMutation.isPending || isSubmitting;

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
        <UserStatusPill status={isDeletedUser(row.original) ? 'deleted' : row.original.isActive ? 'active' : 'inactive'} />
      ),
    },
    {
      id: 'actions',
      header: 'إجراءات',
      // The four controls here used to be bare text nodes with no padding, no
      // height and no hit area (~20px x 30px) and NO `focus-visible` ring - the
      // only interactive elements in the row had invisible keyboard focus.
      //
      // They stay inline buttons rather than an `ActionsMenu`: the row already
      // shows every action at once (a menu would add a click), and the geometry
      // asserted by UsersPage.actions.test.tsx is the treatment that fixed the
      // invisible-focus defect.
      cell: ({ row }) => {
        const target = row.original;
        const deleted = isDeletedUser(target);
        // Named group: the controls repeat on every row, so a screen reader
        // moving button-to-button heard 'عرض', 'تعديل', 'تعطيل' with no idea
        // WHICH user. The group announces the row's identity without renaming
        // the buttons (and so without breaking the visible-label contract).
        return (
          <div
            role="group"
            aria-label={`إجراءات ${target.displayName}`}
            className="flex flex-wrap justify-end gap-1"
          >
            <button onClick={() => setDetailsId(target.id)} className={actionBase}>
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
                className={actionBase}
              >
                استرجاع
              </button>
            )}
            {canWrite && !deleted && (
              <>
                <button onClick={() => openEdit(target)} className={actionBase}>
                  تعديل
                </button>
                <button onClick={() => setToggleId(target.id)} className={actionBase}>
                  {target.isActive ? 'تعطيل' : 'تفعيل'}
                </button>
              </>
            )}
            {canDelete && !deleted && target.id !== currentUser?.id && (
              // Labelled 'حذف', not 'تعطيل': this is the SOFT DELETE
              // (`softDeleteWithAudit` sets `deletedAt`), and the row then shows
              // the distinct 'محذوف' state. Sharing the toggle's label made two
              // different lifecycle operations - one reversible with a switch,
              // one only by restoring - read as the same action.
              <button onClick={() => setDeleteId(target.id)} className={actionDanger}>
                حذف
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
              <span key={perm} className="rounded-full bg-light-surface-container px-2 py-0.5 text-xs font-medium text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                {PERMISSION_LABELS[perm] ?? perm}
              </span>
            ))}
          </span>
        ) : '—',
      },
      { label: 'الهاتف', value: detailsUser.phone ?? '-' },
      // Same three-state vocabulary as the row pill. Reading only `isActive`
      // showed a soft-deleted account as 'نشط' (its isActive can stay true),
      // i.e. the drawer contradicted the very row it was opened from.
      {
        label: 'الحالة',
        value: isDeletedUser(detailsUser) ? 'محذوف' : detailsUser.isActive ? 'نشط' : 'غير نشط',
      },
      ...(isDeletedUser(detailsUser)
        ? [{ label: 'تاريخ الحذف', value: arDate(detailsUser.deletedAt, '-') }]
        : []),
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

  const rows = table.getRowModel().rows;
  const loadFailed = !!error && !isLoading;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            المستخدمون والصلاحيات
          </h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة حسابات موظفي المصنع، مصفوفة الصلاحيات (RBAC)، وسجلات التدقيق.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <line x1="19" x2="19" y1="8" y2="14" />
              <line x1="22" x2="16" y1="11" y2="11" />
            </svg>
            <span>إضافة مستخدم</span>
          </button>
        )}
      </div>

      <AdminSectionTabs />

      {/* Search + view-state toolbar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-end justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex min-w-[240px] flex-1 flex-col gap-1">
          <label htmlFor="user-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              id="user-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في المستخدمين..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-10 ps-3 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void refetch()} className={cn(toolbarControl, 'inline-flex items-center gap-1.5')}>
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
              <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
              <path d="M8 16H3v5" />
            </svg>
            <span>تحديث القائمة</span>
          </button>
        </div>
      </section>

      {/* Error banner - a failed read is not an empty result */}
      {loadFailed && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-lg dark:border-dark-error/40 dark:bg-dark-error-container/25"
        >
          <div className="flex items-center gap-gutter-sm">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-error dark:text-dark-error">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
            <div>
              <div className="font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">تعذر تحميل قائمة المستخدمين</div>
              <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(error, { fallback: 'حدث انقطاع مؤقت في الاتصال بخادم الصلاحيات. يرجى المحاولة مرة أخرى.' })}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-warm bg-light-error px-gutter-md font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
            <span>إعادة المحاولة</span>
          </button>
        </div>
      )}

      {/* Users table card */}
      <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse text-start">
            <caption className="sr-only">قائمة المستخدمين</caption>
            <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sorted = header.column.getIsSorted();
                    const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                    const isActions = header.column.id === 'actions';
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                        className={cn(
                          'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                          metaClass,
                          isActions && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container text-end dark:border-dark-outline-variant dark:bg-dark-surface-container',
                        )}
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex cursor-pointer select-none items-center gap-1 rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                          >
                            {flexRender(header.column.columnDef.header, header.getContext())}
                            <SortCaret direction={sorted} />
                          </button>
                        ) : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {isLoading && rows.length === 0
                ? Array.from({ length: 3 }).map((_, i) => (
                  <tr key={`skeleton-${i}`} aria-hidden="true">
                    <td className="px-gutter-md py-gutter-md"><div className="h-4 w-36 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" /></td>
                    <td className="hidden px-gutter-md py-gutter-md lg:table-cell"><div className="h-4 w-44 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" /></td>
                    <td className="px-gutter-md py-gutter-md"><div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" /></td>
                    <td className="px-gutter-md py-gutter-md"><div className="h-5 w-16 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" /></td>
                    <td className="px-gutter-md py-gutter-md"><div className="ms-auto h-8 w-28 animate-pulse rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high" /></td>
                  </tr>
                ))
                : rows.map((row) => (
                  <tr key={row.id} className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container">
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const isActions = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            isActions && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        {/* Empty state (kept outside the table so it never counts as a data row) */}
        {!isLoading && !loadFailed && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
            <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <line x1="17" x2="22" y1="11" y2="11" />
            </svg>
            <div className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">لا يوجد مستخدمون مطابقون</div>
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              جرّب تعديل عبارة البحث أو إضافة حساب مستخدم جديد.
            </p>
          </div>
        )}

        {/* Pagination footer */}
        <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-4 py-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            عرض <bdi dir="ltr" className="font-warm-mono font-semibold">{rows.length}</bdi> مستخدم في هذه الصفحة
          </div>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              صفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi>
            </div>
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0 || isLoading}
              className={cn(toolbarControl, 'disabled:cursor-not-allowed disabled:opacity-50')}
            >
              السابق
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => p + 1)}
              disabled={!listData?.hasMore || isLoading}
              className={cn(toolbarControl, 'disabled:cursor-not-allowed disabled:opacity-50')}
            >
              التالي
            </button>
          </div>
        </footer>
      </section>

      {/* Create / edit user dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) {
            setEditingId(null);
            setEditingUid(null);
            setEditingRoleId(null);
            // Otherwise the next open (create or another user) still shows the
            // previous attempt's error banner over a freshly reset form.
            setFormError(null);
          }
        }}
        title={editingId ? 'تعديل مستخدم' : 'إضافة مستخدم'}
        onSave={handleSave}
        isLoading={mutationLoading}
        error={formError}
        size="md"
      >
        <TextField label="البريد الإلكتروني" type="email" error={form.formState.errors.email?.message} {...form.register('email')} disabled={!!editingId} />
        {!editingId && (
          <TextField label="كلمة المرور" type="password" error={form.formState.errors.password?.message} {...form.register('password')} />
        )}
        <TextField label="الاسم المعروض" error={form.formState.errors.displayName?.message} {...form.register('displayName')} />
        <SelectField
          label="الدور"
          options={roleOptions}
          placeholder="اختر الدور..."
          error={form.formState.errors.roleId?.message}
          // Self-assignment is refused by the API for everyone, so the picker
          // is locked rather than offering a change that can only fail.
          disabled={isEditingSelf}
          {...form.register('roleId')}
        />
        {isEditingSelf && (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا يمكنك تغيير دور حسابك بنفسك — يلزم أن يقوم بذلك مستخدم آخر يملك صلاحية إدارة الأدوار.
          </p>
        )}
        {selectedRole && (
          <div className="flex flex-col gap-2 rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              صلاحيات الدور "{selectedRole.name}":
            </p>
            <span className="flex flex-wrap gap-1.5">
              {selectedRole.permissions.map((perm) => (
                <span key={perm} className="rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface">
                  {PERMISSION_LABELS[perm] ?? perm}
                </span>
              ))}
            </span>
          </div>
        )}
        <TextField label="الهاتف" error={form.formState.errors.phone?.message} {...form.register('phone')} />
      </FormDialog>

      {/* Confirmations */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => { if (!open) setDeleteId(null); }}
        title="حذف المستخدم"
        // The action is a SOFT delete (`deletedAt`), so the copy must promise
        // exactly that: the account stops working immediately but can be
        // restored from this page. It used to say 'تعطيل', which described the
        // isActive toggle instead and hid the fact that the row becomes 'محذوف'.
        description={
          deleteUser
            ? `سيتم حذف حساب "${deleteUser.displayName}" (${deleteUser.email}) ولن يتمكن من تسجيل الدخول بعدها. الحذف قابل للاسترجاع من هذه الصفحة.`
            : 'سيتم حذف هذا الحساب ولن يتمكن من تسجيل الدخول بعدها. الحذف قابل للاسترجاع من هذه الصفحة.'
        }
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <ConfirmDialog
        open={!!toggleId}
        onOpenChange={(open) => { if (!open) setToggleId(null); }}
        title={toggleUser?.isActive ? 'تعطيل المستخدم' : 'تفعيل المستخدم'}
        description={toggleUser?.isActive ? `هل تريد تعطيل ${toggleUser?.displayName}؟` : `هل تريد تفعيل ${toggleUser?.displayName}؟`}
        variant={toggleUser?.isActive ? 'destructive' : 'default'}
        confirmLabel={toggleUser?.isActive ? 'تعطيل' : 'تفعيل'}
        onConfirm={handleToggleActive}
        isLoading={isTogglingActive}
      />

      <ConfirmDialog
        open={!!restoreId}
        onOpenChange={(open) => { if (!open) setRestoreId(null); }}
        title="استرجاع حساب محذوف؟"
        description={
          restoreUser
            ? `سيُعاد تفعيل حساب "${restoreUser.displayName}" (${restoreUser.email}). لن ينجح الاسترجاع إذا كان دوره محذوفاً أو معطّلاً.`
            : 'سيُعاد تفعيل الحساب المحدد.'
        }
        confirmLabel="استرجاع"
        onConfirm={handleRestore}
        isLoading={restoreMutation.isPending}
      />

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsUser?.displayName ?? 'تفاصيل المستخدم'}
        fields={detailsFields}
      />
    </div>
  );
}
