import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useAssetList, useCreateAsset, useUpdateAssetStatus } from '../hooks/useAsset';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useWorkOrderList } from '../hooks/useMaintenance';
import { useChartOfAccounts } from '../../../modules/accounting/hooks/useAccounts';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { nextCode } from '../../../lib/codeGenerator';
import { fmtCurrency, fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import type { Asset, AssetStatus, AssetCategory, DepreciationMethod } from '../../../types/firebase';
import { toUserMessage } from '../../../lib/errorMessages';

const assetColumnHelper = createColumnHelper<Asset>();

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
  const canWrite = hasPermission('assets:write');
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // URL-search-param support (navigation/display only): `?search=` seeds the
  // local search box, e.g. from the maintenance dashboard identity links.
  // Filtering is client-side over the loaded rows; no payload changes.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState('');
   const [formOpen, setFormOpen] = useCreateQueryParam();
   const { data: accounts, isLoading: accountsIsLoading } = useChartOfAccounts();
   const [form, setForm] = useState({
    assetTag: '', name: '', description: '', category: 'equipment' as AssetCategory,
    serialNumber: '', manufacturer: '', model: '', criticality: '3',
    location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '',
    salvageValue: '', depreciationMethod: 'straight_line' as DepreciationMethod,
    depreciationStartDate: '', linkedAccountId: '',
  });
  const [formError, setFormError] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [statusTarget, setStatusTarget] = useState<{ id: string; status: AssetStatus; assetTag: string } | null>(null);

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
    setForm({ assetTag: autoTag, name: '', description: '', category: 'equipment', serialNumber: '', manufacturer: '', model: '', criticality: '3', location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '', salvageValue: '', depreciationMethod: 'straight_line', depreciationStartDate: '', linkedAccountId: '' });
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
        salvageValue: form.salvageValue ? Number(form.salvageValue) : undefined,
        depreciationMethod: form.depreciationMethod || 'straight_line',
        depreciationStartDate: form.depreciationStartDate ? new Date(form.depreciationStartDate) : undefined,
        linkedAccountId: form.linkedAccountId || undefined,
      });
      setFormOpen(false);
      setForm({ assetTag: '', name: '', description: '', category: 'equipment', serialNumber: '', manufacturer: '', model: '', criticality: '3', location: '', warehouseName: '', purchaseCost: '', usefulLifeYears: '', salvageValue: '', depreciationMethod: 'straight_line', depreciationStartDate: '', linkedAccountId: '' });
    } catch { setFormError('فشل في إنشاء الأصل'); }
  };

  const statusChangeCopy: Record<string, { title: string; description: string; detail: string; confirmLabel: string; variant: 'default' | 'destructive' }> = {
    maintenance: { title: 'إرسال الأصل للصيانة', description: `سيتم نقل الأصل "${statusTarget?.assetTag ?? ''}" إلى الصيانة؟`, detail: 'لن يكون متاحاً للإنتاج حتى استعادته.', confirmLabel: 'إرسال للصيانة', variant: 'default' },
    breakdown: { title: 'تسجيل عطل', description: `سيتم تسجيل عطل للأصل "${statusTarget?.assetTag ?? ''}"؟`, detail: 'لن يكون متاحاً للإنتاج حتى إصلاحه.', confirmLabel: 'تسجيل العطل', variant: 'destructive' },
    active: { title: 'إعادة الأصل للخدمة', description: `سيتم إعادة الأصل "${statusTarget?.assetTag ?? ''}" إلى الخدمة؟`, detail: 'سيصبح متاحاً للإنتاج.', confirmLabel: 'إعادة للخدمة', variant: 'default' },
  };
  const statusChange = statusTarget ? (statusChangeCopy[statusTarget.status] ?? { title: 'تغيير حالة الأصل', description: `سيتم تغيير حالة الأصل "${statusTarget.assetTag}".`, detail: '', confirmLabel: 'تأكيد', variant: 'default' as const }) : null;

  const handleConfirmStatusChange = async () => {
    if (!statusTarget) return;
    try {
      await updateStatusMutation.mutateAsync({ id: statusTarget.id, status: statusTarget.status });
      toast({ type: 'success', title: 'تم تحديث حالة الأصل', description: `تم "${statusChange?.title ?? ''}" للأصل "${statusTarget.assetTag}".` });
      setStatusTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث حالة الأصل.' }) });
    }
  };

const criticalityLabel = (c: number) => ['', 'منخفض جداً', 'منخفض', 'متوسط', 'مرتفع', 'حرج'][c] ?? 'غير معروف';

// C15 — the shared `ar-EG` formatter. The local `v.toLocaleString()` had NO
// locale, so the same money figure printed Latin digits on one screen and
// Arabic-Indic on another.
const fmtMoney = (v?: number) => (v === undefined || v === null ? '—' : fmtCurrency(v));

// The last-service dates are written by the maintenance lifecycle; a dash
// means "never serviced" rather than a blank cell.
function fmtServiceDate(value: unknown): string {
  if (value == null) return '—';
  const candidate = value as { toDate?: () => Date; seconds?: number };
  let date: Date;
  if (typeof candidate.toDate === 'function') {
    date = candidate.toDate();
  } else if (typeof candidate.seconds === 'number') {
    date = new Date(candidate.seconds * 1000);
  } else {
    date = value instanceof Date ? value : new Date(value as string | number);
  }
  return Number.isNaN(date.getTime()) ? '—' : fmtDateShort(date);
}

  const columns = [
    assetColumnHelper.accessor('assetTag', {
      header: 'رمز الأصل',
      // C13: a Latin asset tag in an RTL cell — isolated so the bidi algorithm
      // cannot reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-medium">{info.getValue()}</bdi>,
    }),
    assetColumnHelper.accessor('name', {
      header: 'الاسم',
      cell: (info) => {
        const v = info.getValue();
        return <span className="max-w-[180px] truncate" title={v}>{v}</span>;
      },
    }),
    // D — the cell rendered the raw English enum (`equipment`, `tooling`) with
    // `capitalize` while the SAME file already declares the Arabic map above,
    // so the filter dropdown and the table cell disagreed on the same value.
    // Using the existing map is a consistency fix, not a new feature.
    assetColumnHelper.accessor('category', {
      header: 'الفئة',
      cell: (info) => (
        <span>{categoryOptions.find((o) => o.value === info.getValue())?.label ?? info.getValue()}</span>
      ),
      meta: { className: 'hidden md:table-cell' },
    }),
    assetColumnHelper.accessor((a) => a.manufacturer ?? '', {
      id: 'manufacturer',
      header: 'الشركة المصنعة',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="max-w-[160px] truncate" title={v}>{v}</span> : '-';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    assetColumnHelper.accessor((a) => a.location ?? '', {
      id: 'location',
      header: 'الموقع',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="max-w-[140px] truncate" title={v}>{v}</span> : '-';
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    assetColumnHelper.accessor('criticality', {
      header: 'الأولوية',
      cell: (info) => {
        const c = info.getValue();
        return (
          // D: the `c >= 4` red had no `dark:` pair, so the two criticality
          // bands behaved differently in dark theme side by side.
          <bdi dir="ltr" className={`text-xs font-medium whitespace-nowrap ${c >= 4 ? 'text-red-600 dark:text-red-400' : c >= 3 ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
            {c} — {criticalityLabel(c)}
          </bdi>
        );
      },
      meta: { className: 'hidden sm:table-cell' },
    }),
    assetColumnHelper.accessor('operatingHours', {
      header: 'الساعات',
      cell: (info) => <bdi dir="ltr">{fmtNum(info.getValue())}</bdi>,
      meta: { className: 'hidden xl:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('purchaseCost', {
      header: 'تكلفة الشراء',
      cell: (info) => <bdi dir="ltr">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('currentValue', {
      header: 'القيمة الدفترية',
      cell: (info) => <bdi dir="ltr">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('accumulatedDepreciation', {
      header: 'الإهلاك المتراكم',
      cell: (info) => <bdi dir="ltr">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden xl:table-cell text-end tabular-nums whitespace-nowrap' },
    }),
    assetColumnHelper.display({
      id: 'lastPreventiveMaintenance',
      header: 'آخر صيانة وقائية',
      cell: (info) => <bdi dir="ltr" className="whitespace-nowrap">{fmtServiceDate(info.row.original.lastPreventiveMaintenance)}</bdi>,
      meta: { className: 'hidden xl:table-cell' },
    }),
    assetColumnHelper.display({
      id: 'lastCorrectiveMaintenance',
      header: 'آخر صيانة تصحيحية',
      cell: (info) => <bdi dir="ltr" className="whitespace-nowrap">{fmtServiceDate(info.row.original.lastCorrectiveMaintenance)}</bdi>,
      meta: { className: 'hidden xl:table-cell' },
    }),
    assetColumnHelper.display({
      id: 'workOrders',
      header: 'أوامر العمل',
      cell: (info) => {
        const a = info.row.original;
        return <AssetWorkOrdersCell assetId={a.id} assetTag={a.assetTag} />;
      },
      meta: { className: 'hidden md:table-cell' },
    }),
    assetColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    assetColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const a = info.row.original;
        return canWrite && a.status !== 'retired' ? (
          /* E11: up to two bare `text-xs … hover:underline` buttons ≈14px tall
             with no padding and no touch target, in a non-wrapping cell.
             `flex-wrap` + 44px targets fix both. D: the "عطل" red had no
             `dark:` pair beside a paired emerald. */
          <div className="flex flex-wrap items-center gap-x-2">
            {a.status === 'active' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'maintenance', assetTag: a.assetTag })} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-amber-700 hover:bg-amber-500/10 hover:underline dark:text-amber-400 dark:hover:bg-amber-500/20 sm:min-h-8">صيانة</button>
            )}
            {a.status === 'maintenance' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'active', assetTag: a.assetTag })} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8">استعادة</button>
            )}
            {a.status === 'active' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'breakdown', assetTag: a.assetTag })} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-red-600 hover:bg-red-500/10 hover:underline dark:text-red-400 dark:hover:bg-red-500/20 sm:min-h-8">عطل</button>
            )}
            {(a.status === 'breakdown' || a.status === 'maintenance') && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'active', assetTag: a.assetTag })} className="min-h-[44px] whitespace-nowrap rounded-md px-2 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:underline dark:text-emerald-400 dark:hover:bg-emerald-500/20 sm:min-h-8">إصلاح</button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  const table = useReactTable({
    data: visibleAssets ?? [],
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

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
          {/* F5: the picker had neither `label` nor `ariaLabel`, so its only
              accessible name was the placeholder — which the chosen value
              replaces the instant one is selected. */}
          <SelectField ariaLabel="تصفية حسب حالة الأصل" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <TextField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالرمز أو الاسم…" className="w-64" aria-label="بحث في الأصول" />
        </div>

        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول سجل الأصول"
          emptyMessage="لم يتم العثور على أصول."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(visibleAssets ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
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
        <TextField label="قيمة الخردة" type="number" value={form.salvageValue} onChange={(e) => setForm((f) => ({ ...f, salvageValue: e.target.value }))} />
        <SelectField label="طريقة الإهلاك" value={form.depreciationMethod} onChange={(e) => setForm((f) => ({ ...f, depreciationMethod: e.target.value as DepreciationMethod }))} options={[
          { value: 'straight_line', label: 'القسط الثابت' },
          { value: 'declining_balance', label: 'القسط المتناقص' },
          { value: 'sum_of_years_digits', label: 'مجموع أرقام السنين' },
          { value: 'units_of_production', label: 'وحدات الإنتاج' },
        ]} />
        <TextField label="تاريخ بدء الإهلاك" type="date" value={form.depreciationStartDate} onChange={(e) => setForm((f) => ({ ...f, depreciationStartDate: e.target.value }))} />
         <SelectField 
           label="الحساب المحاسبي المرتبط" 
           value={form.linkedAccountId} 
           onChange={(e) => setForm((f) => ({ ...f, linkedAccountId: e.target.value }))} 
           options={accounts?.map(acc => ({
             value: acc.id,
             label: `${acc.code} - ${acc.name}`
           })) ?? []}
           disabled={accountsIsLoading}
           placeholder="اختر حساب"
         />
      </FormDialog>

      <ConfirmDialog
        open={statusTarget !== null}
        onOpenChange={(open) => { if (!open) setStatusTarget(null); }}
        title={statusChange?.title ?? ''}
        description={statusChange?.description ?? ''}
        confirmLabel={statusChange?.confirmLabel ?? 'تأكيد'}
        variant={statusChange?.variant ?? 'default'}
        onConfirm={handleConfirmStatusChange}
        isLoading={updateStatusMutation.isPending}
      >
        {/* A5: the asset identity and the consequence moved out of the
            non-scrolling header into the scrolling body. No information was
            removed — the header keeps the action, the body keeps the detail. */}
        {statusTarget && statusChange && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">رمز الأصل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{statusTarget.assetTag}</bdi></dd>
            <dt className="text-muted-foreground">النتيجة</dt>
            <dd className="min-w-0 break-words text-muted-foreground">{statusChange.detail}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
