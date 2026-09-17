import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAssetList, useCreateAsset, useUpdateAssetStatus } from '../hooks/useAsset';
import { useWorkOrderList } from '../hooks/useMaintenance';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import type { Asset, AssetStatus, AssetCategory } from '../../../types/firebase';

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'active', label: 'نشط' },
  { value: 'inactive', label: 'غير نشط' },
  { value: 'maintenance', label: 'قيد الصيانة' },
  { value: 'breakdown', label: 'معطل' },
  { value: 'retired', label: 'متقاعد' },
];

const categoryOptions = [
  { value: 'equipment', label: 'معدات' },
  { value: 'tooling', label: 'أدوات' },
  { value: 'vehicle', label: 'مركبات' },
  { value: 'it', label: 'تكنولوجيا المعلومات' },
  { value: 'facility', label: 'مرافق' },
  { value: 'other', label: 'أخرى' },
];

const criticalityOptions = [
  { value: '1', label: '1 - منخفض جداً' },
  { value: '2', label: '2 - منخفض' },
  { value: '3', label: '3 - متوسط' },
  { value: '4', label: '4 - مرتفع' },
  { value: '5', label: '5 - حرج' },
];

// Display-only linkage: work-order counts for one asset via the existing
// useWorkOrderList assetId filter. No new params, no payload changes.
// The link opens the pre-filtered work-order list (?search=assetTag).
function AssetWorkOrdersCell({ assetId, assetTag }: { assetId: string; assetTag: string }) {
  const { data, isLoading } = useWorkOrderList({ assetId, limit: 500 });
  if (isLoading) return <span className="text-xs text-muted-foreground">...</span>;
  const total = data?.length ?? 0;
  if (total === 0) return <span className="text-xs text-muted-foreground">لا أوامر</span>;
  const open = (data ?? []).filter((w) => w.status === 'scheduled' || w.status === 'in_progress').length;
  return (
    <Link
      to={`/assets/work-orders?search=${encodeURIComponent(assetTag)}`}
      className="text-xs text-primary hover:underline"
      title={`${open} مفتوحة من ${total}`}
    >
      {total} {total === 1 ? 'أمر' : 'أوامر'} · {open} مفتوحة
    </Link>
  );
}

export default function AssetsPage() {
  const { hasPermission } = useAuthStore();
  const { toast } = useToast();
  const canWrite = hasPermission('assets:write');
  const [searchParams] = useSearchParams();
  // URL-search-param support (navigation/display only): `?search=` seeds the
  // local search box, e.g. from the maintenance dashboard identity links.
  // Filtering is client-side over the loaded rows; no payload changes.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({
    assetTag: '', name: '', description: '', category: 'equipment' as AssetCategory,
    serialNumber: '', manufacturer: '', model: '', criticality: '3',
    location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '',
  });
  const [formError, setFormError] = useState('');

  const { data: assets, isLoading } = useAssetList({ status: (statusFilter || undefined) as AssetStatus | undefined });
  const createMutation = useCreateAsset();
  const updateStatusMutation = useUpdateAssetStatus();

  // Client-side search over the loaded rows (space-separated tokens, OR-matched
  // so dashboard links can pre-filter several identities at once).
  const visibleAssets = useMemo(() => {
    const tokens = search.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
    if (tokens.length === 0) return assets;
    return (assets ?? []).filter((a) => {
      const hay = `${a.assetTag} ${a.name} ${a.manufacturer ?? ''} ${a.location ?? ''} ${a.serialNumber ?? ''}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
  }, [assets, search]);

  const openCreate = () => {
    // Tag from the loaded list only (see LotsPage.openCreate).
    if (isLoading || !assets) return;
    const autoTag = nextCode((assets ?? []).map((a) => a.assetTag), { prefix: 'AST' });
    setForm({ assetTag: autoTag, name: '', description: '', category: 'equipment', serialNumber: '', manufacturer: '', model: '', criticality: '3', location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '' });
    setFormError('');
    setFormOpen(true);
  };

  const handleCreate = async () => {
    if (!form.assetTag || !form.name) { setFormError('رمز الأصل ومسمى الأصل مطلوبان'); return; }
    try {
      await createMutation.mutateAsync({
        assetTag: form.assetTag, name: form.name, description: form.description || undefined,
        category: form.category, serialNumber: form.serialNumber || undefined,
        manufacturer: form.manufacturer || undefined, model: form.model || undefined,
        criticality: Number(form.criticality), location: form.location || undefined,
        warehouseName: form.warehouseName || undefined,
        purchaseCost: form.purchaseCost ? Number(form.purchaseCost) : undefined,
        usefulLifeYears: form.usefulLifeYears ? Number(form.usefulLifeYears) : undefined,
      });
      setFormOpen(false);
      setForm({ assetTag: '', name: '', description: '', category: 'equipment', serialNumber: '', manufacturer: '', model: '', criticality: '3', location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '' });
    } catch { setFormError('فشل في إنشاء الأصل'); }
  };

  const handleStatusChange = (id: string, status: AssetStatus) => {
    updateStatusMutation.mutate({ id, status });
  };

  const criticalityLabel = (c: number) => ['', 'منخفض جداً', 'منخفض', 'متوسط', 'مرتفع', 'حرج'][c] ?? 'غير معروف';

  const fmtMoney = (v?: number) => (v === undefined || v === null ? '—' : v.toLocaleString());

  return (
    <EntityPageLayout
      title="سجل الأصول"
      description="إدارة معدات ومعدات المصنع"
      actions={canWrite && (
        <button onClick={openCreate} disabled={isLoading} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">أصل جديد</button>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SelectField value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <TextField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالرمز أو الاسم…" className="w-64" aria-label="بحث في الأصول" />
        </div>

        {isLoading ? <LoadingState /> : visibleAssets && visibleAssets.length > 0 ? (
          <div className="rounded-lg border overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">رمز الأصل</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاسم</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الفئة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الشركة المصنعة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الموقع</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الأولوية</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الساعات</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة الشراء</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">القيمة الدفترية</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإهلاك المتراكم</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">أوامر العمل</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                  <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {visibleAssets.map((a: Asset) => (
                  <tr key={a.id} className="border-b hover:bg-muted/50">
                    <td className="px-4 py-2 font-medium">{a.assetTag}</td>
                    <td className="px-4 py-2">{a.name}</td>
                    <td className="px-4 py-2 capitalize">{a.category}</td>
                    <td className="px-4 py-2">{a.manufacturer || '-'}</td>
                    <td className="px-4 py-2">{a.location || '-'}</td>
                    <td className="px-4 py-2">
                      <span className={`text-xs font-medium ${a.criticality >= 4 ? 'text-red-600' : a.criticality >= 3 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                        {a.criticality} — {criticalityLabel(a.criticality)}
                      </span>
                    </td>
                    <td className="px-4 py-2">{a.operatingHours.toLocaleString()}</td>
                    <td className="px-4 py-2">{fmtMoney(a.purchaseCost)}</td>
                    <td className="px-4 py-2">{fmtMoney(a.currentValue)}</td>
                    <td className="px-4 py-2">{fmtMoney(a.accumulatedDepreciation)}</td>
                    <td className="px-4 py-2"><AssetWorkOrdersCell assetId={a.id} assetTag={a.assetTag} /></td>
                    <td className="px-4 py-2"><StatusBadge status={a.status} /></td>
                    <td className="px-4 py-2">
                      {canWrite && a.status !== 'retired' && (
                        <div className="flex gap-2">
                          {a.status === 'active' && (
                            <button onClick={() => handleStatusChange(a.id, 'maintenance')} className="text-xs text-amber-700 dark:text-amber-400 hover:underline">صيانة</button>
                          )}
                          {a.status === 'maintenance' && (
                            <button onClick={() => handleStatusChange(a.id, 'active')} className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline">استعادة</button>
                          )}
                          {a.status === 'active' && (
                            <button onClick={() => handleStatusChange(a.id, 'breakdown')} className="text-xs text-red-600 hover:underline">عطل</button>
                          )}
                          {(a.status === 'breakdown' || a.status === 'maintenance') && (
                            <button onClick={() => handleStatusChange(a.id, 'active')} className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline">إصلاح</button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-muted-foreground">لم يتم العثور على أصول.</p>}
      </div>

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="أصل جديد" onSave={handleCreate} saveLabel="إنشاء أصل" isLoading={createMutation.isPending} error={formError}>
        <TextField label="رمز الأصل" value={form.assetTag} onChange={(e) => setForm((f) => ({ ...f, assetTag: e.target.value }))} required disabled title="يُنشأ تلقائياً" />
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="الفئة" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as AssetCategory }))} options={categoryOptions} />
        <TextField label="الرقم التسلسلي" value={form.serialNumber} onChange={(e) => setForm((f) => ({ ...f, serialNumber: e.target.value }))} />
        <TextField label="الشركة المصنعة" value={form.manufacturer} onChange={(e) => setForm((f) => ({ ...f, manufacturer: e.target.value }))} />
        <TextField label="الموديل" value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} />
        <SelectField label="الأولوية" value={form.criticality} onChange={(e) => setForm((f) => ({ ...f, criticality: e.target.value }))} options={criticalityOptions} />
        <TextField label="الموقع" value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} />
        <TextField label="تكلفة الشراء" type="number" value={form.purchaseCost} onChange={(e) => setForm((f) => ({ ...f, purchaseCost: e.target.value }))} />
        <TextField label="العمر الإنتاجي (سنوات)" type="number" value={form.usefulLifeYears} onChange={(e) => setForm((f) => ({ ...f, usefulLifeYears: e.target.value }))} />
      </FormDialog>
    </EntityPageLayout>
  );
}
