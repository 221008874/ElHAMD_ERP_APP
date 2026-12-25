import { useState, useCallback, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { rolesService } from '../../../services/RolesService';
import { useUserList } from '../../../hooks/useUsers';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useToast } from '../../../components/feedback/toast/Toast';
import { AdminSectionTabs } from '../components/AdminSectionTabs';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useTranslation } from '../../../i18n';
import { arDate } from '../../../lib/arLocale';
import type { Role } from '../../../types/firebase/roles';
import type { Permission } from '../../../types/firebase/roles';
import { ALL_PERMISSIONS } from '../../../types/firebase/roles';
import { PERMISSION_LABELS } from '../permissionLabels';
import { toUserMessage } from '../../../lib/errorMessages';
import { roleFormSchema, type RoleFormData } from '../../../schemas/stocktakeRoleRequisitionSchema';

const cardAction =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const cardActionPrimary =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-primary/40 bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-primary transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-primary/40 dark:bg-dark-surface-container-lowest dark:text-dark-primary dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary';
const cardActionDanger =
  'inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-error/40 bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:border-dark-error/40 dark:bg-dark-surface-container-lowest dark:text-dark-error dark:hover:bg-dark-error-container dark:focus-visible:ring-dark-error';

export default function RolesPage() {
  const { user: currentUser, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [reactivateId, setReactivateId] = useState<string | null>(null);
  const form = useForm<RoleFormData>({
    resolver: zodResolver(roleFormSchema),
    defaultValues: { name: '', description: '', permissions: [] },
  });

  const canWrite = hasPermission('roles:write');
  const canReadUsers = hasPermission('users:read');
  const actorId = currentUser?.id ?? '';
  const actorEmail = currentUser?.email ?? '';

  const { data: roles, isLoading } = useQuery<Role[]>({
    queryKey: ['roles'],
    queryFn: () => rolesService.getAllRoles(),
    staleTime: 60 * 1000,
  });

  // Read-only display signal for the delete dialog: users holding each role.
  // Counting users needs `users:read`; without it the list query is not
  // permitted, so the count is unknown (NOT zero) and must not be shown.
  // `includeInactive`: a deactivated account still HOLDS the role, so a count
  // that dropped it would understate the blast radius of deactivating the role
  // (or of its deletion) and the per-role totals would disagree with the roster.
  const { data: userList, isError: userListFailed } = useUserList({
    pageSize: 500,
    enabled: canReadUsers,
    includeInactive: true,
  });

  const createMutation = useMutation({
    mutationFn: (input: { name: string; description: string; permissions: Permission[] }) =>
      rolesService.createRole(input, actorId, actorEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; name: string; description: string; permissions: Permission[] }) =>
      rolesService.updateRole(input.id, input, actorId, actorEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => rolesService.deactivateRole(id, actorId, actorEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  /**
   * PHASE 7: reactivation, the missing half of the role lifecycle.
   *
   * `RolesService.reactivateRole` has existed (and been covered since Phase 3),
   * and the rules permit it even for a SYSTEM role - that exemption is
   * deliberate, so a bootstrap role switched off by mistake is recoverable.
   * Without this control the UI offered deactivation only, making an inactive
   * role a one-way door from the interface even though the backend supports the
   * return trip - and inconsistent with UsersPage, which can reactivate.
   *
   * The permission and the `roles:write` floor are NOT re-implemented here:
   * `reactivateRole` calls `assertCanWriteRoles()` and the authority-floor check
   * itself, so the button is a convenience, never the boundary. Mirrors the
   * existing deactivate button so no new UI pattern is introduced.
   */
  const reactivateMutation = useMutation({
    mutationFn: (id: string) => rolesService.reactivateRole(id, actorId, actorEmail),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const handleCreate = useCallback(() => {
    setEditingId(null);
    form.reset({ name: '', description: '', permissions: [] });
    setFormOpen(true);
  }, [form, setFormOpen]);

  const handleEdit = useCallback((role: Role) => {
    setEditingId(role.id);
    form.reset({ name: role.name, description: role.description ?? '', permissions: role.permissions });
    setFormOpen(true);
  }, [form, setFormOpen]);

  const handleSubmit = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const { name, description, permissions } = form.getValues();
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, name, description, permissions });
      } else {
        await createMutation.mutateAsync({ name, description, permissions });
      }
      setFormOpen(false);
      setEditingId(null);
      toast({ type: 'success', title: editingId ? t('settings.roles.updatedSuccess') : t('settings.roles.createdSuccess') });
    } catch (err: unknown) {
      const message = toUserMessage(err);
      toast({ type: 'error', title: message });
    }
  }, [editingId, form, createMutation, updateMutation, toast, t, setFormOpen]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deactivateMutation.mutateAsync(deleteId);
      setDeleteId(null);
      toast({ type: 'success', title: t('settings.roles.deletedSuccess') });
    } catch (err: unknown) {
      const message = toUserMessage(err);
      toast({ type: 'error', title: message });
    }
  }, [deleteId, deactivateMutation, toast, t]);

  const handleReactivate = useCallback(async () => {
    if (!reactivateId) return;
    try {
      await reactivateMutation.mutateAsync(reactivateId);
      setReactivateId(null);
      toast({ type: 'success', title: 'تم تفعيل الدور' });
    } catch (err: unknown) {
      const message = toUserMessage(err);
      toast({ type: 'error', title: message });
    }
  }, [reactivateId, reactivateMutation, toast]);

  const togglePermission = useCallback((perm: Permission) => {
    form.setValue('permissions', (prev: Permission[]) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  }, [form]);

  // Display-only: the role pending deletion + how many loaded users hold it.
  const deleteRole = (roles ?? []).find((r) => r.id === deleteId) ?? null;
  const reactivateRole = (roles ?? []).find((r) => r.id === reactivateId) ?? null;
  const affectedUserCount = useMemo(
    () => (userList?.data ?? []).filter((u) => u.roleId === deleteRole?.id).length,
    [userList, deleteRole],
  );
  // Unknown, not zero: the count is only meaningful when the caller may read
  // users and the list query actually succeeded.
  const userCountKnown = canReadUsers && !userListFailed && userList !== undefined;

  // Display-only: users-per-role from the same loaded user list (reuses the
  // delete-dialog pattern for every card, so edit/delete impact is visible).
  const userCountByRole = useMemo(() => {
    const map: Record<string, number> = {};
    (userList?.data ?? []).forEach((u) => { map[u.roleId] = (map[u.roleId] ?? 0) + 1; });
    return map;
  }, [userList]);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header + primary action (kept in the header row, not orphaned
          below it) */}
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">الأدوار</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تحديد الصلاحيات المسموحة لكل دور وظيفي في وحدات النظام.
          </p>
        </div>
        <button
          type="button"
          onClick={handleCreate}
          disabled={!canWrite}
          title={canWrite ? undefined : 'يتطلب صلاحية إدارة الأدوار (roles:write)'}
          className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-warm bg-light-primary px-gutter-md font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
            <line x1="12" x2="12" y1="8" y2="14" />
            <line x1="9" x2="15" y1="11" y2="11" />
          </svg>
          <span>إضافة دور</span>
        </button>
      </div>

      <AdminSectionTabs />

      {/* Without this the "إضافة دور" button is permanently greyed out with no
          explanation anywhere on the page, which reads as a broken control
          rather than a permission boundary. Mirrors the read-only banner in
          GeneralSettingsPage. */}
      {!canWrite && (
        <div role="status" className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
          العرض للقراءة فقط. تحتاج صلاحية roles:write لإضافة أو تعديل الأدوار.
        </div>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل الأدوار"
          className="grid grid-cols-1 gap-gutter-md lg:grid-cols-2"
        >
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="h-5 w-40 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-4 w-full animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
            </div>
          ))}
        </div>
      ) : !roles || roles.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
          </svg>
          <div className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">لا توجد أدوار</div>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            أضف دوراً جديداً لتحديد صلاحياته.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-gutter-md lg:grid-cols-2">
          {roles.map((role) => (
            <article
              key={role.id}
              className="flex flex-col justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
            >
              <div className="flex flex-col gap-2">
                {/* `flex-wrap` + `min-w-0`: at 320px a long role name plus the
                    two actions overflowed the card and pushed "تعطيل" off the
                    edge - with no way to reach the destructive action at all. */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="min-w-0 font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                    {role.name}
                  </h2>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {role.isSystem && (
                      <span className="rounded-full bg-light-info-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container">
                        نظامي
                      </span>
                    )}
                    {role.isActive === false && (
                      <span className="rounded-full bg-light-warning-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                        معطّل
                      </span>
                    )}
                  </div>
                </div>

                <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {role.description}
                </p>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {role.permissions.map((perm) => (
                    <span
                      key={perm}
                      className="rounded-full bg-light-surface-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
                    >
                      {PERMISSION_LABELS[perm] ?? perm}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-light-outline-variant pt-3 dark:border-dark-outline-variant">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>
                    المستخدمون:{' '}
                    <bdi dir="ltr" className="font-warm-mono font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {userCountKnown ? (userCountByRole[role.id] ?? 0) : '…'}
                    </bdi>
                  </span>
                  <span>أنشئ في: <bdi dir="ltr">{arDate(role.createdAt)}</bdi></span>
                  <span>آخر تحديث: <bdi dir="ltr">{arDate(role.updatedAt)}</bdi></span>
                </div>

                {canWrite && (role.isActive === false || !role.isSystem) && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {/* Editing and deactivation are for non-system roles only, but
                        REACTIVATION is offered for any inactive role including a
                        system one, matching the Phase 3 rule that a system role may
                        be switched back on. */}
                    {role.isActive === false && (
                      <button type="button" onClick={() => setReactivateId(role.id)} className={cardActionPrimary}>
                        تفعيل
                      </button>
                    )}
                    {!role.isSystem && (
                      <>
                        <button type="button" onClick={() => handleEdit(role)} className={cardAction}>
                          تعديل
                        </button>
                        <button type="button" onClick={() => setDeleteId(role.id)} className={cardActionDanger}>
                          تعطيل
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/*
        F8 - this used to be a hand-rolled overlay with no focus trap, no
        initial focus, `role="dialog"` with NO accessible name (no
        `aria-labelledby`), no backdrop-click dismiss, and an Escape handler on
        the INNER div's `onKeyDown` - so Escape only fired when focus happened to
        be inside. Worse, the footer buttons lived INSIDE the `overflow-y-auto`
        panel, so with ~50 permission checkboxes the "حفظ" button scrolled out of
        reach entirely.

        It is now the shared `FormDialog size="lg"`, which supplies all of the
        above plus a `shrink-0` footer that stays reachable however long the
        permission list is, and registers in the shared modal stack so an Escape
        does not tear down a confirm opened above it.
      */}
      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editingId ? 'تعديل الدور' : 'إنشاء دور'}
        size="lg"
        onSave={handleSubmit}
        saveLabel="حفظ"
        cancelLabel="إلغاء"
        isLoading={createMutation.isPending || updateMutation.isPending}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="role-name" className="mb-1 block text-sm font-medium leading-snug">الاسم</label>
            <input
              id="role-name"
              type="text"
              {...form.register('name')}
              className="flex h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            {form.formState.errors.name && (
              <p className="text-xs text-light-error dark:text-dark-error mt-1">{form.formState.errors.name.message}</p>
            )}
          </div>
          <div>
            <label htmlFor="role-description" className="mb-1 block text-sm font-medium leading-snug">الوصف</label>
            <input
              id="role-description"
              type="text"
              {...form.register('description')}
              className="flex h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="block text-sm font-medium leading-snug">الصلاحيات</span>
              <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصلاحيات المعطّلة تتطلب صلاحية أعلى لمنحها
              </span>
            </div>
            {/* `flex flex-wrap gap-2` packed ~50 permission labels into ragged
                orphan lines at 320px (one chip per line, most of the row empty).
                A 1-then-2 column grid gives every permission the same width and
                a predictable second column from `sm` up. */}
            <div className="grid grid-cols-1 gap-2 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-3 sm:grid-cols-2 dark:border-dark-outline-variant dark:bg-dark-surface-container">
              {ALL_PERMISSIONS.map((perm) => {
                // `firestore.rules` refuses a role whose permissions are not a
                // SUBSET of the caller's own (roles create + update, the same
                // predicate `api/_lib/roles.ts` enforces), and `owner` is granted
                // everything by short-circuit. Offering a checkbox the database
                // will reject turned a delegated role manager's save into a raw
                // PERMISSION_DENIED with no explanation.
                //
                // This is a UX hint, NOT the boundary: the rules remain
                // authoritative, and an `owner` (who may grant anything) is not
                // restricted here.
                const actorMayGrant = currentUser?.roleId === 'owner' || hasPermission(perm);
                return (
                  <label
                    key={perm}
                    className={`flex min-w-0 items-center gap-2 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1.5 text-xs leading-snug dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest ${actorMayGrant ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 rounded border-light-outline-variant dark:border-dark-outline-variant text-light-primary dark:text-dark-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                      checked={form.watch('permissions').includes(perm)}
                      onChange={() => togglePermission(perm)}
                      disabled={!canWrite || !actorMayGrant}
                      title={actorMayGrant ? undefined : 'لا يمكنك منح صلاحية لا تملكها'}
                    />
                    <span className="min-w-0 truncate" title={PERMISSION_LABELS[perm] ?? perm}>
                      {PERMISSION_LABELS[perm] ?? perm}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </FormDialog>

      {reactivateId && (
        <ConfirmDialog
          open={!!reactivateId}
          onOpenChange={(open) => { if (!open) setReactivateId(null); }}
          title="تفعيل دور معطّل؟"
          description={
            reactivateRole
              ? `سيُعاد تفعيل الدور "${reactivateRole.name}". سيستعيد كل حامل له صلاحيات هذا الدور.`
              : 'سيُعاد تفعيل الدور المحدد.'
          }
          onConfirm={handleReactivate}
          isLoading={reactivateMutation.isPending}
        />
      )}

      {deleteId && (
        <ConfirmDialog
          open={!!deleteId}
          onOpenChange={(open) => { if (!open) setDeleteId(null); }}
          title="تعطيل الدور"
          description={
            deleteRole
              ? `هل أنت متأكد من تعطيل الدور "${deleteRole.name}"؟`
              : 'هل أنت متأكد من تعطيل هذا الدور؟'
          }
          onConfirm={handleDelete}
          isLoading={deactivateMutation.isPending}
        >
          {deleteRole && (
            <div className="space-y-2 text-sm">
              {userCountKnown ? (
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  المستخدمون المرتبطون بهذا الدور:{' '}
                  <span className="font-semibold text-light-on-surface dark:text-dark-on-surface">{affectedUserCount}</span>
                </p>
              ) : (
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  لا يمكن عرض عدد المستخدمين المرتبطين بهذا الدور (يتطلب صلاحية عرض المستخدمين).
                </p>
              )}
              {userCountKnown && affectedUserCount > 0 ? (
                <p className="font-medium text-light-error dark:text-dark-error">
                  بعد التعطيل سيفقد حاملو هذا الدور صلاحياته — أعد إسنادهم إلى دور آخر.
                </p>
              ) : (
                <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  لن يتم حذف الدور، لكن سيتوقف منح صلاحياته لحامليه فوراً.
                </p>
              )}
              <p className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لن يتم حذف الدور نهائياً؛ يمكنك إعادة تفعيله لاحقاً.
              </p>
            </div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
