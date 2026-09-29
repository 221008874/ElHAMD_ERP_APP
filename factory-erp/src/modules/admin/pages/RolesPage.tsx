import { useState, useCallback, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { rolesService } from '../../../services/RolesService';
import { useUserList } from '../../../hooks/useUsers';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useToast } from '../../../components/feedback/toast/Toast';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useTranslation } from '../../../i18n';
import type { Role } from '../../../types/firebase/roles';
import type { Permission } from '../../../types/firebase/roles';
import { ALL_PERMISSIONS } from '../../../types/firebase/roles';
import { PERMISSION_LABELS } from '../permissionLabels';

export default function RolesPage() {
  const { user: currentUser, hasPermission } = useAuthStore();
  const { toast } = useToast();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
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
      const message = err instanceof Error ? err.message : t('settings.error');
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
      const message = err instanceof Error ? err.message : t('settings.error');
      toast({ type: 'error', title: message });
    }
  }, [deleteId, deactivateMutation, toast, t]);

  const togglePermission = useCallback((perm: Permission) => {
    setFormPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  }, []);

  // Display-only: the role pending deletion + how many loaded users hold it.
  const deleteRole = (roles ?? []).find((r) => r.id === deleteId) ?? null;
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
    <EntityPageLayout title="الأدوار" description="إدارة أدوار النظام والصلاحيات">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={handleCreate}
          disabled={!canWrite}
          title={canWrite ? undefined : 'يتطلب صلاحية إدارة الأدوار (roles:write)'}
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
        >
          إضافة دور
        </button>
      </div>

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
              <div className="flex items-start justify-between">
                <div>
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
                {canWrite && !role.isSystem && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleEdit(role)}
                      className="text-sm font-medium text-primary hover:underline"
                    >
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteId(role.id)}
                      className="text-sm font-medium text-red-600 hover:underline"
                    >
                      تعطيل
                    </button>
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
                <span>أنشئ في: {role.createdAt?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</span>
                <span>آخر تحديث: {role.updatedAt?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—'}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {formOpen && (
        // `p-4` gutter + `max-h-[85dvh]` + `overflow-y-auto`. This dialog
        // renders ~50 permission checkboxes, so on a 768px-tall laptop the
        // "حفظ" button was pushed below the fold with no scrollbar and no way
        // to reach it. It also had no Escape handler, no backdrop click and no
        // close button, so the small footer Cancel was the only exit.
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-y-auto rounded-lg border bg-background p-6 shadow-lg"
            onKeyDown={(e) => { if (e.key === 'Escape') setFormOpen(false); }}
          >
            <h2 className="mb-4 text-lg font-semibold">
              {editingId ? 'تعديل الدور' : 'إنشاء دور'}
            </h2>
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium">الاسم</label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full rounded-md border px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium">الوصف</label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  className="w-full rounded-md border px-3 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium">الصلاحيات</label>
                <div className="flex flex-wrap gap-2">
                  {ALL_PERMISSIONS.map((perm) => (
                    <label key={perm} className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={formPermissions.includes(perm)}
                        onChange={() => togglePermission(perm)}
                      />
                      {PERMISSION_LABELS[perm] ?? perm}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-accent"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={!formName.trim() || createMutation.isPending || updateMutation.isPending}
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  حفظ
                </button>
              </div>
            </div>
          </div>
        </div>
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