import { useState, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { rolesService } from '../../../services/RolesService';
import { useUserList } from '../../../hooks/useUsers';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useToast } from '../../../components/feedback/toast/Toast';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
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

export default function RolesPage() {
  const { user: currentUser, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [reactivateId, setReactivateId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formPermissions, setFormPermissions] = useState<Permission[]>([]);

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
  const { data: userList, isError: userListFailed } = useUserList({
    pageSize: 500,
    enabled: canReadUsers,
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
    setFormName('');
    setFormDescription('');
    setFormPermissions([]);
    setFormOpen(true);
  }, [setFormOpen]);

  const handleEdit = useCallback((role: Role) => {
    setEditingId(role.id);
    setFormName(role.name);
    setFormDescription(role.description);
    setFormPermissions(role.permissions);
    setFormOpen(true);
  }, [setFormOpen]);

  const handleSubmit = useCallback(async () => {
    if (!formName.trim()) return;
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, name: formName.trim(), description: formDescription.trim(), permissions: formPermissions });
      } else {
        await createMutation.mutateAsync({ name: formName.trim(), description: formDescription.trim(), permissions: formPermissions });
      }
      setFormOpen(false);
      setEditingId(null);
      toast({ type: 'success', title: editingId ? t('settings.roles.updatedSuccess') : t('settings.roles.createdSuccess') });
    } catch (err: unknown) {
      const message = toUserMessage(err);
      toast({ type: 'error', title: message });
    }
  }, [editingId, formName, formDescription, formPermissions, createMutation, updateMutation, toast, t, setFormOpen]);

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
  }, [reactivateId, reactivateMutation, toast, t]);

  const togglePermission = useCallback((perm: Permission) => {
    setFormPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  }, []);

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
    <EntityPageLayout
      title="الأدوار"
      description="مصفوفة الصلاحيات (RBAC) لكل دور وظيفي وأثرها على وصول المستخدمين."
      // The "إضافة دور" button used to be the FIRST CHILD of the layout, not
      // its `actions` slot, so it rendered orphaned below the header instead of
      // in the header action row (where every other page puts its primary
      // action) and could not be reached by the shared header layout.
      actions={
        <button
          type="button"
          onClick={handleCreate}
          disabled={!canWrite}
          title={canWrite ? undefined : 'يتطلب صلاحية إدارة الأدوار (roles:write)'}
          className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          إضافة دور
        </button>
      }
    >
      <AdminSectionTabs />

      {/* Without this the "إضافة دور" button is permanently greyed out with no
          explanation anywhere on the page, which reads as a broken control
          rather than a permission boundary. Mirrors the read-only banner in
          GeneralSettingsPage. */}
      {!canWrite && (
        <div role="status" className="mb-4 rounded-md bg-muted p-3 text-sm text-muted-foreground">
          العرض للقراءة فقط. تحتاج صلاحية roles:write لإضافة أو تعديل الأدوار.
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : !roles || roles.length === 0 ? (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          لا توجد أدوار
        </div>
      ) : (
        <div className="space-y-4">
          {roles.map((role) => (
            <div key={role.id} className="rounded-lg border p-4">
              {/* `flex-wrap` + `min-w-0`: at 320px a long role name plus the
                  two actions overflowed the card and pushed "تعطيل" off the
                  edge — with no way to reach the destructive action at all. */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-semibold">{role.name}</h3>
                  <p className="text-sm text-muted-foreground">{role.description}</p>
                  {role.isSystem && (
                    <span className="mt-1 inline-block rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      نظامي
                    </span>
                  )}
                  {role.isActive === false && (
                    <span className="mt-1 ms-2 inline-block rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                      معطّل
                    </span>
                  )}
                </div>
                {canWrite && (role.isActive === false || !role.isSystem) && (
                  <div className="flex shrink-0 items-center gap-2">
                    {/* Editing and deactivation are for non-system roles only, but
                        REACTIVATION is offered for any inactive role including a
                        system one, matching the Phase 3 rule that a system role may
                        be switched back on. */}
                    {role.isActive === false && (
                      <button
                        type="button"
                        onClick={() => setReactivateId(role.id)}
                        className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        تفعيل
                      </button>
                    )}
                    {!role.isSystem && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleEdit(role)}
                          className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          تعديل
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteId(role.id)}
                          className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm font-medium text-red-600 hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          تعطيل
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                {role.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
                  >
                    {PERMISSION_LABELS[perm] ?? perm}
                  </span>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>
                  المستخدمون:{' '}
                  <span className="font-semibold text-foreground">
                    {userCountKnown ? (userCountByRole[role.id] ?? 0) : '…'}
                  </span>
                </span>
                <span>أنشئ في: {arDate(role.createdAt)}</span>
                <span>آخر تحديث: {arDate(role.updatedAt)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/*
        F8 — this used to be a hand-rolled overlay with no focus trap, no
        initial focus, `role="dialog"` with NO accessible name (no
        `aria-labelledby`), no backdrop-click dismiss, and an Escape handler on
        the INNER div's `onKeyDown` — so Escape only fired when focus happened to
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
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>
          <div>
            <label htmlFor="role-description" className="mb-1 block text-sm font-medium leading-snug">الوصف</label>
            <input
              id="role-description"
              type="text"
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
          </div>
          <div>
            <span className="mb-2 block text-sm font-medium leading-snug">الصلاحيات</span>
            {/* `flex flex-wrap gap-2` packed ~50 permission labels into ragged
                orphan lines at 320px (one chip per line, most of the row empty).
                A 1-then-2 column grid gives every permission the same width and
                a predictable second column from `sm` up. */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  className={`flex min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 text-xs leading-snug ${actorMayGrant ? '' : 'opacity-50'}`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 rounded border-input text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
                    checked={formPermissions.includes(perm)}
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
              ? `سيُعاد تفعيل الدور "${reactivateRole.name}". سيستعيد كل حامل لهصلاحيات هذا الدور.`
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
                <p className="text-muted-foreground">
                  المستخدمون المرتبطون بهذا الدور:{' '}
                  <span className="font-semibold text-foreground">{affectedUserCount}</span>
                </p>
              ) : (
                <p className="text-muted-foreground">
                  لا يمكن عرض عدد المستخدمين المرتبطين بهذا الدور (يتطلب صلاحية عرض المستخدمين).
                </p>
              )}
              {userCountKnown && affectedUserCount > 0 ? (
                <p className="font-medium text-destructive">
                  بعد التعطيل سيفقد حاملو هذا الدور صلاحياته — أعد إسنادهم إلى دور آخر.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  لن يتم حذف الدور،이지만 سيتوقف منح صلاحياته لحامليه فوراً.
                </p>
              )}
              <p className="text-muted-foreground">
                لن يتم حذف الدور نهائياً؛ يمكنك إعادة تفعيله لاحقاً.
              </p>
            </div>
          )}
        </ConfirmDialog>
      )}
    </EntityPageLayout>
  );
}