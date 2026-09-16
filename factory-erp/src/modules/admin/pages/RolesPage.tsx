import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { rolesService } from '../../../services/RolesService';
import { useToast } from '../../../components/feedback/toast/Toast';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useTranslation } from '../../../i18n';
import type { Role } from '../../../types/firebase/roles';
import type { Permission } from '../../../types/firebase/roles';
import { ALL_PERMISSIONS } from '../../../types/firebase/roles';

const PERMISSION_LABELS: Record<Permission, string> = {
  'accounting:write': 'كتابة المحاسبة',
  'accounting:post': 'ترحيل المحاسبة',
  'accounting:read': 'قراءة المحاسبة',
  'procurement:write': 'كتابة المشتريات',
  'procurement:read': 'قراءة المشتريات',
  'procurement:approve': 'اعتماد المشتريات',
  'sales:write': 'كتابة المبيعات',
  'sales:read': 'قراءة المبيعات',
  'sales:approve': 'اعتماد المبيعات',
  'inventory:write': 'كتابة المخزون',
  'inventory:read': 'قراءة المخزون',
  'inventory:transfer': 'نقل المخزون',
  'production:write': 'كتابة الإنتاج',
  'production:read': 'قراءة الإنتاج',
  'production:approve': 'اعتماد الإنتاج',
  'quality:write': 'كتابة الجودة',
  'quality:read': 'قراءة الجودة',
  'assets:write': 'كتابة الأصول',
  'assets:read': 'قراءة الأصول',
  'maintenance:write': 'كتابة الصيانة',
  'maintenance:read': 'قراءة الصيانة',
  'reports:read': 'قراءة التقارير',
  'reports:export': 'تصدير التقارير',
  'admin:write': 'كتابة الإعدادات',
  'admin:read': 'قراءة الإعدادات',
  'users:write': 'كتابة المستخدمين',
  'users:read': 'قراءة المستخدمين',
  'users:delete': 'حذف المستخدمين',
  'roles:write': 'كتابة الأدوار',
  'roles:read': 'قراءة الأدوار',
  'audit:read': 'قراءة سجلات التدقيق',
  'documents:write': 'كتابة المستندات',
  'documents:read': 'قراءة المستندات',
  'settings:write': 'كتابة الإعدادات العامة',
  'settings:read': 'قراءة الإعدادات العامة',
  'products:read': 'قراءة المنتجات',
  'products:write': 'كتابة المنتجات',
  'products:delete': 'حذف المنتجات',
  'categories:read': 'قراءة الفئات',
  'categories:write': 'كتابة الفئات',
  'suppliers:read': 'قراءة الموردين',
  'suppliers:write': 'كتابة الموردين',
  'suppliers:delete': 'حذف الموردين',
  'customers:read': 'قراءة العملاء',
  'customers:write': 'كتابة العملاء',
  'customers:delete': 'حذف العملاء',
  'warehouses:read': 'قراءة المستودعات',
  'warehouses:write': 'كتابة المستودعات',
  'locations:read': 'قراءة المواقع',
  'locations:write': 'كتابة المواقع',
};

export default function RolesPage() {
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formPermissions, setFormPermissions] = useState<Permission[]>([]);

  const canWrite = hasPermission('roles:write');

  const { data: roles, isLoading } = useQuery<Role[]>({
    queryKey: ['roles'],
    queryFn: () => rolesService.getAllRoles(),
    staleTime: 60 * 1000,
  });

  const createMutation = useMutation({
    mutationFn: (input: { name: string; description: string; permissions: Permission[] }) =>
      rolesService.create({ ...input, isSystem: false }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; name: string; description: string; permissions: Permission[] }) =>
      rolesService.update(input.id, {
        name: input.name,
        description: input.description,
        permissions: input.permissions,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => rolesService.delete(id),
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
  }, []);

  const handleEdit = useCallback((role: Role) => {
    setEditingId(role.id);
    setFormName(role.name);
    setFormDescription(role.description);
    setFormPermissions(role.permissions);
    setFormOpen(true);
  }, []);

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
  }, [editingId, formName, formDescription, formPermissions, createMutation, updateMutation, toast, t]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync(deleteId);
      setDeleteId(null);
      toast({ type: 'success', title: t('settings.roles.deletedSuccess') });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('settings.error');
      toast({ type: 'error', title: message });
    }
  }, [deleteId, deleteMutation, toast, t]);

  const togglePermission = useCallback((perm: Permission) => {
    setFormPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm],
    );
  }, []);

  return (
    <EntityPageLayout title="الأدوار" description="إدارة أدوار النظام والصلاحيات">
      <div className="mb-6 flex items-center gap-3">
        <button
          type="button"
          onClick={handleCreate}
          disabled={!canWrite}
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground shadow-sm hover:bg-primary/90 disabled:opacity-50"
        >
          إضافة دور
        </button>
      </div>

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
                      حذف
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
            </div>
          ))}
        </div>
      )}

      {formOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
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
          title="حذف الدور"
          description="هل أنت متأكد من حذف هذا الدور؟"
          onConfirm={handleDelete}
          isLoading={deleteMutation.isPending}
        />
      )}
    </EntityPageLayout>
  );
}