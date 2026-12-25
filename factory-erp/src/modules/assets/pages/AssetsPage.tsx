import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import { useAssetList, useCreateAsset, useUpdateAssetStatus } from '../hooks/useAsset';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useWorkOrderList } from '../hooks/useMaintenance';
import { useChartOfAccounts } from '../../../modules/accounting/hooks/useAccounts';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { nextCode } from '../../../lib/codeGenerator';
import { fmtCurrency, fmtDateShort, fmtNum } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { statusLabelsAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';
import { toUserMessage } from '../../../lib/errorMessages';
import type { Asset, AssetStatus, AssetCategory, DepreciationMethod } from '../../../types/firebase';

const assetColumnHelper = createColumnHelper<Asset>();

const statusFilters = [
  { value: '', label: 'الكل' },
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

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100];

// ── Warm design primitives ───────────────────────────────────────────────────

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'primary';

const toneClasses: Record<Tone, string> = {
  neutral:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  success:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error:
    'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  primary:
    'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
};

function assetStatusTone(status: string): Tone {
  switch (status) {
    case 'active':
      return 'success';
    case 'maintenance':
      return 'warning';
    case 'breakdown':
      return 'error';
    case 'inactive':
      return 'neutral';
    case 'retired':
      return 'neutral';
    default:
      return 'neutral';
  }
}

/**
 * The shared `StatusBadge` vocabulary (Arabic label + unlabelled fallback)
 * restyled with the warm container tokens. A status is never conveyed by
 * colour alone: the Arabic label is always rendered, and an unknown token keeps
 * the warning glyph plus its `dir="ltr"` isolate.
 */
function StatusPill({ status, tone }: { status: string; tone: Tone }) {
  const label = statusLabelsAr[status] ?? statusLabelsAr[status.toLowerCase()];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-gutter-xs whitespace-nowrap rounded-full px-gutter-sm py-0.5 font-warm-label text-warm-label-sm',
        toneClasses[tone],
      )}
    >
      {label ?? (
        <>
          <WarnIcon />
          <bdi dir="ltr">{status}</bdi>
        </>
      )}
    </span>
  );
}

function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ size = 14 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function WarnIcon({ size = 12 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="inline-block align-[-1px]">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ms-1">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
  );
}

function ChevronIcon({ double, flip }: { double?: boolean; flip?: 'start' | 'end' }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {double ? (
        flip === 'start' ? (
          <>
            <polyline points="11 17 6 12 11 7" />
            <polyline points="18 17 13 12 18 7" />
          </>
        ) : (
          <>
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </>
        )
      ) : flip === 'start' ? (
        <polyline points="15 18 9 12 15 6" />
      ) : (
        <polyline points="9 18 15 12 9 6" />
      )}
    </svg>
  );
}

function EmptyTableIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
    </svg>
  );
}

function ErrorIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-error dark:text-dark-error">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

// Display-only linkage: work-order counts for one asset via the existing
// useWorkOrderList assetId filter. No new params, no payload changes.
// The link opens the pre-filtered work-order list (?search=assetTag).
function AssetWorkOrdersCell({ assetId, assetTag }: { assetId: string; assetTag: string }) {
  const { data, isLoading } = useWorkOrderList({ assetId, limit: 500 });
  if (isLoading) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">...</span>;
  const total = data?.length ?? 0;
  if (total === 0) return <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا أوامر</span>;
  const open = (data ?? []).filter((w) => w.status === 'scheduled' || w.status === 'in_progress').length;
  return (
    <Link
      to={`/assets/work-orders?search=${encodeURIComponent(assetTag)}`}
      className="whitespace-nowrap font-warm-label text-warm-label-sm text-light-primary hover:underline dark:text-dark-primary"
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

  const { data: assets, isLoading, error, refetch } = useAssetList({ status: (statusFilter || undefined) as AssetStatus | undefined });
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
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-md font-medium text-light-on-surface dark:text-dark-on-surface">{info.getValue()}</bdi>,
    }),
    assetColumnHelper.accessor('name', {
      header: 'الاسم',
      cell: (info) => {
        const v = info.getValue();
        return <span className="block max-w-[180px] truncate font-warm-body text-warm-body-sm font-semibold text-light-on-surface dark:text-dark-on-surface" title={v}>{v}</span>;
      },
    }),
    // D — the cell rendered the raw English enum (`equipment`, `tooling`) with
    // `capitalize` while the SAME file already declares the Arabic map above,
    // so the filter dropdown and the table cell disagreed on the same value.
    // Using the existing map is a consistency fix, not a new feature.
    assetColumnHelper.accessor('category', {
      header: 'الفئة',
      cell: (info) => (
        <span className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">{categoryOptions.find((o) => o.value === info.getValue())?.label ?? info.getValue()}</span>
      ),
      meta: { className: 'hidden md:table-cell' },
    }),
    assetColumnHelper.accessor((a) => a.manufacturer ?? '', {
      id: 'manufacturer',
      header: 'الشركة المصنعة',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[160px] truncate font-warm-body text-warm-body-sm" title={v}>{v}</span> : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    assetColumnHelper.accessor((a) => a.location ?? '', {
      id: 'location',
      header: 'الموقع',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[140px] truncate font-warm-body text-warm-body-sm" title={v}>{v}</span> : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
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
          <bdi dir="ltr" className={`whitespace-nowrap font-warm-label text-warm-label-sm ${c >= 4 ? 'text-light-error dark:text-dark-error' : c >= 3 ? 'text-light-warning dark:text-dark-warning' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}`}>
            {c} — {criticalityLabel(c)}
          </bdi>
        );
      },
      meta: { className: 'hidden sm:table-cell' },
    }),
    assetColumnHelper.accessor('operatingHours', {
      header: 'الساعات',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtNum(info.getValue())}</bdi>,
      meta: { className: 'hidden xl:table-cell text-end whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('purchaseCost', {
      header: 'تكلفة الشراء',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('currentValue', {
      header: 'القيمة الدفترية',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end whitespace-nowrap' },
    }),
    assetColumnHelper.accessor('accumulatedDepreciation', {
      header: 'الإهلاك المتراكم',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtMoney(info.getValue())}</bdi>,
      meta: { className: 'hidden xl:table-cell text-end whitespace-nowrap' },
    }),
    assetColumnHelper.display({
      id: 'lastPreventiveMaintenance',
      header: 'آخر صيانة وقائية',
      cell: (info) => <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{fmtServiceDate(info.row.original.lastPreventiveMaintenance)}</bdi>,
      meta: { className: 'hidden xl:table-cell' },
    }),
    assetColumnHelper.display({
      id: 'lastCorrectiveMaintenance',
      header: 'آخر صيانة تصحيحية',
      cell: (info) => <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums">{fmtServiceDate(info.row.original.lastCorrectiveMaintenance)}</bdi>,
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
      cell: (info) => <StatusPill status={info.getValue()} tone={assetStatusTone(info.getValue())} />,
    }),
    assetColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const a = info.row.original;
        if (!canWrite || a.status === 'retired') return null;
        /* E11: up to two bare `text-xs … hover:underline` buttons ≈14px tall
           with no padding and no touch target, in a non-wrapping cell.
           `flex-wrap` + 44px targets fix both. D: the "عطل" red had no
           `dark:` pair beside a paired emerald. */
        return (
          <div className="flex flex-wrap items-center gap-x-1">
            {a.status === 'active' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'maintenance', assetTag: a.assetTag })} className={cn(rowActionBase, 'text-light-warning hover:bg-light-warning-container dark:text-dark-warning dark:hover:bg-dark-warning-container')}>صيانة</button>
            )}
            {a.status === 'maintenance' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'active', assetTag: a.assetTag })} className={cn(rowActionBase, 'text-light-success hover:bg-light-success-container dark:text-dark-success dark:hover:bg-dark-success-container')}>استعادة</button>
            )}
            {a.status === 'active' && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'breakdown', assetTag: a.assetTag })} className={cn(rowActionBase, 'text-light-error hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container')}>عطل</button>
            )}
            {(a.status === 'breakdown' || a.status === 'maintenance') && (
              <button onClick={() => setStatusTarget({ id: a.id, status: 'active', assetTag: a.assetTag })} className={cn(rowActionBase, 'text-light-success hover:bg-light-success-container dark:text-dark-success dark:hover:bg-dark-success-container')}>إصلاح</button>
            )}
          </div>
        );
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

  const rows = table.getRowModel().rows;
  const totalItems = (visibleAssets ?? []).length;
  const pageIndex = table.getState().pagination.pageIndex;
  const pageSize = table.getState().pagination.pageSize;
  const displayCount = Math.max(table.getPageCount(), 1);
  const rangeFrom = totalItems === 0 ? 0 : pageIndex * pageSize + 1;
  const rangeTo = totalItems === 0 ? 0 : Math.min((pageIndex + 1) * pageSize, totalItems);

  return (
    <div
      dir="rtl"
      className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">سجل الأصول</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">حصر المعدات والآلات، تتبع ساعات التشغيل، القيمة الدفترية وحالات الصيانة والأعطال</p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openCreate}
            disabled={isLoading}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <PlusIcon />
            <span>أصل جديد</span>
          </button>
        )}
      </div>

      {/* Filter & search bar */}
      <section
        aria-label="البحث والتصفية"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative flex w-full items-center sm:w-[320px]">
          <SearchIcon className="pointer-events-none absolute start-gutter-md text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالرمز، الاسم أو الموقع..."
            aria-label="بحث في الأصول"
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-low pe-gutter-md ps-[38px] font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs inline-flex h-8 w-8 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <CloseIcon />
            </button>
          )}
        </div>

        <div role="group" aria-label="تصفية حسب حالة الأصل" className="flex flex-wrap items-center gap-gutter-xs">
          {statusFilters.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.value || 'all'}
                type="button"
                onClick={() => setStatusFilter(f.value)}
                aria-pressed={active}
                className={cn(
                  'min-h-[40px] rounded-full px-gutter-md font-warm-label text-warm-label-sm transition-colors',
                  active
                    ? 'bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary'
                    : 'border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل سجل الأصول"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-32 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <ErrorIcon />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(error, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { void refetch?.(); }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            حاول مرة أخرى
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <EmptyTableIcon />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على أصول.</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جرّب مسح المرشحات أو تسجيل أصل جديد.</p>
          </div>
          {(search.trim().length > 0 || statusFilter.length > 0) && (
            <button
              type="button"
              onClick={() => { setSearch(''); setStatusFilter(''); }}
              className="inline-flex min-h-[40px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              إعادة تعيين البحث
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] border-collapse text-start" aria-label="جدول سجل الأصول">
              <caption className="sr-only">جدول سجل الأصول</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : (
                            headerContent
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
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
        </section>
      )}

      {/* Pagination */}
      {!isLoading && !error && (
        <nav
          aria-label="التنقل بين الصفحات"
          className="flex min-w-0 flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>صفوف لكل صفحة</span>
            <select
              value={pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              aria-label="صفوف لكل صفحة"
              className="h-9 min-w-[4.5rem] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 font-warm-mono text-warm-mono-sm text-light-on-surface focus:border-light-primary focus:outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus:border-dark-primary"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
            <span>
              <bdi dir="ltr">{rangeFrom}–{rangeTo}</bdi>
              {` من ${totalItems}`}
            </span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => table.setPageIndex(0)}
              disabled={pageIndex === 0}
              aria-label="الصفحة الأولى"
              className={cn(pagerButton, pageIndex === 0 ? pagerDisabled : pagerEnabled, 'hidden sm:inline-flex')}
            >
              <ChevronIcon double flip="start" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex - 1)}
              disabled={pageIndex === 0}
              aria-label="الصفحة السابقة"
              className={cn(pagerButton, pageIndex === 0 ? pagerDisabled : pagerEnabled)}
            >
              <ChevronIcon flip="start" />
            </button>

            <span role="status" className="flex items-center gap-1 px-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant sm:px-2">
              الصفحة
              <strong className="text-light-on-surface dark:text-dark-on-surface">{pageIndex + 1}</strong>
              من
              <strong className="text-light-on-surface dark:text-dark-on-surface">{displayCount}</strong>
            </span>

            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex + 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة التالية"
              className={cn(pagerButton, pageIndex >= displayCount - 1 ? pagerDisabled : pagerEnabled)}
            >
              <ChevronIcon flip="end" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(displayCount - 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة الأخيرة"
              className={cn(pagerButton, pageIndex >= displayCount - 1 ? pagerDisabled : pagerEnabled, 'hidden sm:inline-flex')}
            >
              <ChevronIcon double flip="end" />
            </button>
          </div>
        </nav>
      )}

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
          // Only the methods the type, firestore.rules and calculateLines
          // actually support. sum_of_years_digits / units_of_production were
          // offered here but silently depreciated as declining balance.
          { value: 'straight_line', label: 'القسط الثابت' },
          { value: 'declining_balance', label: 'القسط المتناقص' },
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
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1 font-warm-body text-warm-body-md sm:grid-cols-[auto_1fr]">
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">رمز الأصل</dt>
            <dd className="min-w-0 break-words"><bdi dir="ltr">{statusTarget.assetTag}</bdi></dd>
            <dt className="text-light-on-surface-variant dark:text-dark-on-surface-variant">النتيجة</dt>
            <dd className="min-w-0 break-words text-light-on-surface-variant dark:text-dark-on-surface-variant">{statusChange.detail}</dd>
          </dl>
        )}
      </ConfirmDialog>
    </div>
  );
}

const rowActionBase =
  'inline-flex min-h-[44px] items-center whitespace-nowrap rounded-warm-sm px-2 font-warm-label text-warm-label-sm transition-colors disabled:opacity-50 sm:min-h-8';

const pagerButton =
  'inline-flex h-10 w-10 items-center justify-center rounded-warm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const pagerDisabled = 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50';
const pagerEnabled =
  'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';
