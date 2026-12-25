import { useState, useMemo, useEffect, useCallback } from 'react';
import { useReactTable, getCoreRowModel, flexRender, type ColumnDef, type Table } from '@tanstack/react-table';
import { useWarehouseZoneList, useWarehouseBinList, useCreateWarehouseZone, useCreateWarehouseBin } from '../hooks/useInventory';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { warehouseOption, zoneOption } from '../../../lib/selectLabels';
import { statusLabelAr } from '../../../components/data-display/statusLabelsAr';
import { cn } from '../../../lib/utils';
import { toUserMessage } from '../../../lib/errorMessages';
import type { WarehouseZone, WarehouseBin, ZoneType } from '../../../types/firebase';

const zoneTypeOptions = [
  { value: 'storage', label: 'تخزين' },
  { value: 'receiving', label: 'استلام' },
  { value: 'shipping', label: 'شحن' },
  { value: 'quarantine', label: 'حجر صحي' },
  { value: 'picking', label: 'التقاط' },
  { value: 'staging', label: 'تحضير' },
];

/** Mirrors `DataTable`'s stall guard: a read that never resolves must surface. */
const LOADING_TIMEOUT_MS = 15_000;

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const;

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function SearchIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function CloseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function GridIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  );
}

function ShelvesIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M4 4h16v16H4z" />
      <path d="M4 10h16" />
      <path d="M4 16h16" />
      <path d="M9 4v6" />
      <path d="M15 10v6" />
      <path d="M9 16v4" />
    </svg>
  );
}

function CloudOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m2 2 20 20" />
      <path d="M5.78 5.78A7 7 0 0 0 9 19h8a5 5 0 0 0 4.24-2.36" />
      <path d="M18 14a5 5 0 0 0-3.5-4.77" />
    </svg>
  );
}

function ChevronIcon({ direction, className = '' }: { direction: 'start' | 'end'; className?: string }) {
  return (
    <svg {...iconProps} className={cn('rtl:scale-x-[-1]', className)}>
      {direction === 'start' ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  );
}

/** The Arabic name of a zone type (shared with the create form's own options). */
function zoneTypeLabel(type: string): string {
  return zoneTypeOptions.find((o) => o.value === type)?.label ?? type;
}

/**
 * Active / inactive pill. Text label + dot, never colour alone; the label comes
 * from the shared status vocabulary so it cannot drift from every other screen.
 */
function ActivePill({ active }: { active: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm',
        active
          ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
          : 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'h-1.5 w-1.5 rounded-full',
          active ? 'bg-light-success dark:bg-dark-success' : 'bg-light-outline dark:bg-dark-outline',
        )}
      />
      {statusLabelAr(active ? 'active' : 'inactive')}
    </span>
  );
}

/**
 * Capacity is READ from the record (`capacity` / `currentOccupancy`); nothing is
 * invented. A zone with no configured capacity says so instead of showing 0%.
 */
function CapacityCell({ zone }: { zone: WarehouseZone }) {
  const capacity = zone.capacity ?? 0;
  const occupancy = zone.currentOccupancy ?? 0;
  if (capacity <= 0) {
    return <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">غير محدود</span>;
  }
  const percent = Math.min(100, Math.max(0, Math.round((occupancy / capacity) * 100)));
  const nearFull = percent >= 90;
  return (
    <div className="flex min-w-[128px] flex-col gap-1">
      <span className="flex items-center gap-1 font-warm-mono text-warm-mono-sm tabular-nums">
        <bdi dir="ltr">{occupancy} / {capacity}</bdi>
        <span
          className={cn(
            'font-warm-label text-warm-label-sm',
            nearFull
              ? 'text-light-warning dark:text-dark-warning'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
          )}
        >
          (<bdi dir="ltr">{percent}%</bdi>)
        </span>
      </span>
      <span
        aria-hidden="true"
        className="h-1.5 w-full overflow-hidden rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high"
      >
        <span
          className={cn('block h-full rounded-full', nearFull ? 'bg-light-warning dark:bg-dark-warning' : 'bg-light-primary dark:bg-dark-primary')}
          style={{ width: `${percent}%` }}
        />
      </span>
    </div>
  );
}

/**
 * Header row for either tab. Generic so each instantiation stays concrete:
 * `flexRender` cannot unify the header context of `WarehouseZone` and
 * `WarehouseBin` through a `Table<A> | Table<B>` union.
 */
function WarmTableHead<T>({ table }: { table: Table<T> }) {
  return (
    <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
      {table.getHeaderGroups().map((headerGroup) => (
        <tr key={headerGroup.id}>
          {headerGroup.headers.map((header) => (
            <th
              key={header.id}
              scope="col"
              className="whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
            >
              {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
            </th>
          ))}
        </tr>
      ))}
    </thead>
  );
}

/** Pager button: warm outline, 40px square, disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex h-10 w-10 items-center justify-center rounded-warm border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

export default function WarehouseLayoutPage() {
  const [activeTab, setActiveTab] = useState<'zones' | 'bins'>('zones');
  // Per-tab search: each tab keeps its own term across a switch (the mockup's
  // behaviour), instead of one box shared by two different result sets.
  const [zoneSearch, setZoneSearch] = useState('');
  const [binSearch, setBinSearch] = useState('');
  const [page, setPage] = useState(0);
  const [, setPageCursors] = useState<Record<number, unknown>>({});
  const [pageSize, setPageSize] = useState(20);
  const [zoneFormOpen, setZoneFormOpen] = useState(false);
  const [binFormOpen, setBinFormOpen] = useState(false);
  const [zoneForm, setZoneForm] = useState({ name: '', code: '', warehouseId: '', type: '', description: '' });
  const [binForm, setBinForm] = useState({ name: '', code: '', zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' });
  const [formError, setFormError] = useState('');

  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('warehouses:write');

  const { data: zonesData, isLoading: zonesLoading, error: zonesError, refetch: refetchZones } = useWarehouseZoneList({
    search: zoneSearch || undefined,
    limit: pageSize,
  });

  const { data: binsData, isLoading: binsLoading, error: binsError, refetch: refetchBins } = useWarehouseBinList({
    search: binSearch || undefined,
    limit: pageSize,
  });

  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });

  const createZoneMutation = useCreateWarehouseZone();
  const createBinMutation = useCreateWarehouseBin();

  useEffect(() => {
    if (zonesData?.lastCursor && !zonesLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: zonesData.lastCursor }));
    }
  }, [zonesData?.lastCursor, page, zonesLoading]);

  const handleSearch = useCallback((value: string) => {
    if (activeTab === 'zones') setZoneSearch(value);
    else setBinSearch(value);
    setPage(0);
    setPageCursors({});
  }, [activeTab]);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleCreateZone = async () => {
    if (!zoneForm.name || !zoneForm.code || !zoneForm.warehouseId || !zoneForm.type) {
      setFormError('الاسم والكود والمستودع والنوع مطلوبون');
      return;
    }
    try {
      await createZoneMutation.mutateAsync({
        name: zoneForm.name,
        code: zoneForm.code,
        warehouseId: zoneForm.warehouseId,
        type: zoneForm.type as ZoneType,
        description: zoneForm.description || undefined,
      });
      setZoneFormOpen(false);
      setZoneForm({ name: '', code: '', warehouseId: '', type: '', description: '' });
      setFormError('');
    } catch (e) {
      setFormError(toUserMessage(e, { fallback: 'فشل في إنشاء المنطقة' }));
    }
  };

  const handleCreateBin = async () => {
    if (!binForm.name || !binForm.code || !binForm.zoneId || !binForm.warehouseId) {
      setFormError('الاسم والكود والمنطقة والمستودع مطلوبون');
      return;
    }
    try {
      await createBinMutation.mutateAsync({
        name: binForm.name,
        code: binForm.code,
        zoneId: binForm.zoneId,
        warehouseId: binForm.warehouseId,
        aisle: binForm.aisle || undefined,
        rack: binForm.rack || undefined,
        shelf: binForm.shelf || undefined,
      });
      setBinFormOpen(false);
      setBinForm({ name: '', code: '', zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' });
      setFormError('');
    } catch {
      setFormError('فشل في إنشاء الرف');
    }
  };

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const zoneOptions = useMemo(() => (zonesData?.data ?? []).map((z) => zoneOption(z)), [zonesData]);

  const warehouseNameById = useMemo(() => new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const)), [warehousesData]);

  const zoneNameById = useMemo(() => new Map((zonesData?.data ?? []).map((z) => [z.id, z.name] as const)), [zonesData]);

  const zoneColumns = useMemo<ColumnDef<WarehouseZone>[]>(() => [
    { accessorKey: 'code', header: 'الكود', cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono font-semibold text-light-primary dark:text-dark-primary">{row.original.code}</bdi> },
    { accessorKey: 'name', header: 'الاسم', cell: ({ row }) => <span className="font-warm-label text-warm-label-md">{row.original.name}</span> },
    { accessorKey: 'warehouseId', header: 'المستودع', cell: ({ row }) => warehouseNameById.get(row.original.warehouseId) ?? '—' },
    { accessorKey: 'type', header: 'النوع', cell: ({ row }) => <span className="whitespace-nowrap">{zoneTypeLabel(row.original.type)}</span> },
    { accessorKey: 'capacity', header: 'السعة', cell: ({ row }) => <CapacityCell zone={row.original} /> },
    { accessorKey: 'isActive', header: 'الحالة', cell: ({ row }) => <ActivePill active={row.original.isActive !== false} /> },
  ], [warehouseNameById]);

  const binColumns = useMemo<ColumnDef<WarehouseBin>[]>(() => [
    { accessorKey: 'code', header: 'الكود', cell: ({ row }) => <bdi dir="ltr" className="font-warm-mono font-semibold text-light-primary dark:text-dark-primary">{row.original.code}</bdi> },
    { accessorKey: 'name', header: 'الاسم', cell: ({ row }) => <span className="font-warm-label text-warm-label-md">{row.original.name}</span> },
    { accessorKey: 'warehouseId', header: 'المستودع', cell: ({ row }) => warehouseNameById.get(row.original.warehouseId) ?? '—' },
    { accessorKey: 'zoneId', header: 'المنطقة', cell: ({ row }) => zoneNameById.get(row.original.zoneId) ?? '—' },
    {
      id: 'location', header: 'الممر / الحامل / الرف',
      cell: ({ row }) => {
        const location = [row.original.aisle, row.original.rack, row.original.shelf].filter(Boolean).join(' / ');
        return location
          ? <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm">{location}</bdi>
          : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">غير متوفر</span>;
      },
    },
    { accessorKey: 'isActive', header: 'الحالة', cell: ({ row }) => <ActivePill active={row.original.isActive !== false} /> },
  ], [warehouseNameById, zoneNameById]);

  const zoneTable = useReactTable({
    data: zonesData?.data ?? [],
    columns: zoneColumns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: zonesData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const binTable = useReactTable({
    data: binsData?.data ?? [],
    columns: binColumns,
    getCoreRowModel: getCoreRowModel(),
    pageCount: binsData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = (activeTab === 'zones' ? zonesData?.hasMore : binsData?.hasMore) ? page + 2 : page + 1;
  const displayPageCount = Math.max(pageCount, 1);

  const isZones = activeTab === 'zones';
  const activeLoading = isZones ? zonesLoading : binsLoading;
  const activeError = isZones ? zonesError : binsError;
  const activeRefetch = isZones ? refetchZones : refetchBins;
  const searchValue = isZones ? zoneSearch : binSearch;
  const zonesCount = zonesData?.data?.length ?? 0;
  const binsCount = binsData?.data?.length ?? 0;
  const zoneRows = zoneTable.getRowModel().rows;
  const columnCount = isZones ? zoneTable.getAllLeafColumns().length : binTable.getAllLeafColumns().length;

  // A read that never settles (offline against an empty cache) stays `pending`
  // forever, so the error branch would be unreachable. Same guard DataTable
  // applied: after LOADING_TIMEOUT_MS the stall is reported as an error.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!activeLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      setStalled(false);
    };
  }, [activeLoading]);

  const effectiveError = activeError ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  // The bin service ignores `search`, so the term is also applied client-side
  // over the loaded page (code / name / zone / aisle-rack-shelf).
  const displayedBins = useMemo(() => {
    const rows = binsData?.data ?? [];
    const term = binSearch.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((b) =>
      [b.code, b.name, zoneNameById.get(b.zoneId) ?? '', b.aisle ?? '', b.rack ?? '', b.shelf ?? '']
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [binsData, binSearch, zoneNameById]);

  const visibleRowCount = isZones ? zoneRows.length : displayedBins.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            خريطة المستودع
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تنظيم مناطق التخزين والأرفف والممرات والسعات الاستيعابية لكل مستودع
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => { const autoCode = nextCode((zonesData?.data ?? []).map((z) => z.code), { prefix: 'Z' }); setZoneForm({ name: '', code: autoCode, warehouseId: '', type: '', description: '' }); setFormError(''); setZoneFormOpen(true); }}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
            >
              <GridIcon className="h-[18px] w-[18px]" />
              إضافة منطقة
            </button>
            <button
              type="button"
              onClick={() => { const autoCode = nextCode((binsData?.data ?? []).map((b) => b.code), { prefix: 'BIN' }); setBinForm({ name: '', code: autoCode, zoneId: '', warehouseId: '', aisle: '', rack: '', shelf: '' }); setFormError(''); setBinFormOpen(true); }}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <ShelvesIcon className="h-[18px] w-[18px]" />
              إضافة رف
            </button>
          </div>
        )}
      </header>

      {/* Zones / bins tabs with live counts */}
      <div
        role="tablist"
        aria-label="أقسام خريطة المستودع"
        className="flex items-center gap-gutter-xs border-b border-light-outline-variant dark:border-dark-outline-variant"
      >
        <button
          type="button"
          role="tab"
          id="tab-zones"
          aria-selected={isZones}
          aria-controls="panel-layout"
          onClick={() => setActiveTab('zones')}
          className={cn(
            'min-h-[44px] px-gutter-lg font-warm-label text-warm-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
            isZones
              ? 'border-b-2 border-light-primary text-light-primary dark:border-dark-primary dark:text-dark-primary'
              : 'border-b-2 border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface',
          )}
        >
          المناطق (<bdi dir="ltr">{zonesCount}</bdi>)
        </button>
        <button
          type="button"
          role="tab"
          id="tab-bins"
          aria-selected={!isZones}
          aria-controls="panel-layout"
          onClick={() => setActiveTab('bins')}
          className={cn(
            'min-h-[44px] px-gutter-lg font-warm-label text-warm-label-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
            !isZones
              ? 'border-b-2 border-light-primary text-light-primary dark:border-dark-primary dark:text-dark-primary'
              : 'border-b-2 border-transparent text-light-on-surface-variant hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface',
          )}
        >
          الأرفف (<bdi dir="ltr">{binsCount}</bdi>)
        </button>
      </div>

      {/* Per-tab search toolbar */}
      <section
        aria-label="بحث الخريطة"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            value={searchValue}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder={isZones ? 'بحث في المناطق بالكود أو الاسم...' : 'بحث في الأرفف بالكود أو الاسم أو المنطقة أو الموقع...'}
            aria-label={isZones ? 'بحث في المناطق' : 'بحث في الأرفف'}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest pe-gutter-md ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
          />
          {searchValue && (
            <button
              type="button"
              onClick={() => handleSearch('')}
              aria-label="مسح البحث"
              className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Table card with shared pagination */}
      <section
        id="panel-layout"
        role="tabpanel"
        aria-labelledby={isZones ? 'tab-zones' : 'tab-bins'}
        className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        {effectiveError ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-gutter-md border-b border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
          >
            <CloudOffIcon className="h-10 w-10 text-light-error dark:text-dark-error" />
            <div>
              <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
                تعذّر تحميل خريطة المستودع
              </h2>
              <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {effectiveError instanceof Error ? effectiveError.message : String(effectiveError)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void activeRefetch()}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:bg-light-error/90 dark:bg-dark-error dark:text-dark-on-error"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-start" aria-label={isZones ? 'مناطق التخزين' : 'أرفف التخزين'}>
              <caption className="sr-only">{isZones ? 'مناطق التخزين' : 'أرفف التخزين'}</caption>
              {isZones ? <WarmTableHead table={zoneTable} /> : <WarmTableHead table={binTable} />}
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {activeLoading && !stalled ? (
                  Array.from({ length: 5 }).map((_, rowIndex) => (
                    <tr key={`skeleton-${rowIndex}`} aria-hidden="true">
                      {Array.from({ length: columnCount }).map((__, cellIndex) => (
                        <td key={`skeleton-${rowIndex}-${cellIndex}`} className="px-gutter-md py-gutter-md">
                          <span className="block h-4 w-full max-w-[140px] animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : isZones ? (
                  zoneRows.length === 0 ? (
                    <tr>
                      <td colSpan={columnCount} className="px-gutter-md py-section text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        لا توجد مناطق مطابقة.
                      </td>
                    </tr>
                  ) : (
                    zoneRows.map((row) => (
                      <tr key={row.id} className="transition-colors hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/50">
                        {row.getVisibleCells().map((cell) => (
                          <td key={cell.id} className="px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md">
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        ))}
                      </tr>
                    ))
                  )
                ) : displayedBins.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="px-gutter-md py-section text-center text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      لا توجد أرفف مطابقة.
                    </td>
                  </tr>
                ) : (
                  displayedBins.map((bin) => (
                    <tr key={bin.id} className="transition-colors hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/50">
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">
                        <bdi dir="ltr" className="font-warm-mono font-semibold text-light-primary dark:text-dark-primary">{bin.code}</bdi>
                      </td>
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">
                        <span className="font-warm-label text-warm-label-md">{bin.name}</span>
                      </td>
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">{warehouseNameById.get(bin.warehouseId) ?? '—'}</td>
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">{zoneNameById.get(bin.zoneId) ?? '—'}</td>
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">
                        {[bin.aisle, bin.rack, bin.shelf].filter(Boolean).length > 0 ? (
                          <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-sm">
                            {[bin.aisle, bin.rack, bin.shelf].filter(Boolean).join(' / ')}
                          </bdi>
                        ) : (
                          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">غير متوفر</span>
                        )}
                      </td>
                      <td className="px-gutter-md py-gutter-md font-warm-body text-warm-body-md">
                        <ActivePill active={bin.isActive !== false} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Shared pagination footer (one pager for both tabs) */}
        <nav
          aria-label="التنقل بين الصفحات"
          className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
        >
          <div className="flex flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span>
              عرض <bdi dir="ltr" className="font-warm-mono font-semibold">{visibleRowCount}</bdi>{' '}
              {isZones ? 'مناطق' : 'أرفف'}
            </span>
            <span id="warehouse-layout-page-size">صفوف لكل صفحة</span>
            <select
              aria-labelledby="warehouse-layout-page-size"
              value={pageSize}
              onChange={(e) => handlePageSizeChange(Number(e.target.value))}
              className="min-h-[36px] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1">
            <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
              <strong className="text-light-on-surface dark:text-dark-on-surface">{displayPageCount}</strong>
            </span>
            <button type="button" onClick={() => setPage(0)} disabled={page === 0} aria-label="الصفحة الأولى" className={warmPagerButton(page === 0)}>
              <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
            </button>
            <button type="button" onClick={() => setPage(page - 1)} disabled={page === 0} aria-label="الصفحة السابقة" className={warmPagerButton(page === 0)}>
              <ChevronIcon direction="start" />
            </button>
            <button type="button" onClick={() => setPage(page + 1)} disabled={page >= displayPageCount - 1} aria-label="الصفحة التالية" className={warmPagerButton(page >= displayPageCount - 1)}>
              <ChevronIcon direction="end" />
            </button>
            <button type="button" onClick={() => setPage(displayPageCount - 1)} disabled={page >= displayPageCount - 1} aria-label="الصفحة الأخيرة" className={warmPagerButton(page >= displayPageCount - 1)}>
              <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
            </button>
          </div>
        </nav>
      </section>

      {/* Create zone dialog */}
      <FormDialog
        open={zoneFormOpen}
        onOpenChange={(open) => { setZoneFormOpen(open); if (!open) setFormError(''); }}
        title="إضافة منطقة تخزين"
        onSave={handleCreateZone}
        saveLabel="حفظ المنطقة"
        isLoading={createZoneMutation.isPending}
      >
        <TextField label="اسم المنطقة" value={zoneForm.name} onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })} placeholder="مثال: التخزين الرئيسي" />
        <TextField label="كود المنطقة" value={zoneForm.code} onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value })} placeholder="مثال: A" disabled title="يُنشأ تلقائياً" />
        <SelectField label="المستودع" options={warehouseOptions} value={zoneForm.warehouseId} onChange={(e) => setZoneForm({ ...zoneForm, warehouseId: e.target.value })} placeholder="اختر المستودع" />
        <SelectField label="نوع المنطقة" options={zoneTypeOptions} value={zoneForm.type} onChange={(e) => setZoneForm({ ...zoneForm, type: e.target.value })} placeholder="اختر النوع" />
        <TextField label="الوصف" value={zoneForm.description} onChange={(e) => setZoneForm({ ...zoneForm, description: e.target.value })} placeholder="الوصف (اختياري)" />
        {formError && <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{formError}</p>}
      </FormDialog>

      {/* Create bin dialog */}
      <FormDialog
        open={binFormOpen}
        onOpenChange={(open) => { setBinFormOpen(open); if (!open) setFormError(''); }}
        title="إضافة رف تخزين"
        onSave={handleCreateBin}
        saveLabel="حفظ الرف"
        isLoading={createBinMutation.isPending}
      >
        <TextField label="اسم الرف" value={binForm.name} onChange={(e) => setBinForm({ ...binForm, name: e.target.value })} placeholder="مثال: A-01-03" />
        <TextField label="كود الرف" value={binForm.code} onChange={(e) => setBinForm({ ...binForm, code: e.target.value })} placeholder="مثال: A0103" disabled title="يُنشأ تلقائياً" />
        <SelectField
          label="المنطقة"
          options={zoneOptions}
          value={binForm.zoneId}
          onChange={(e) => {
            const zoneId = e.target.value;
            const zone = (zonesData?.data ?? []).find((z) => z.id === zoneId);
            // A bin lives INSIDE a zone, so its warehouse is derived from the
            // zone and never picked independently (the service refuses a bin
            // filed under another warehouse's zone).
            setBinForm({ ...binForm, zoneId, warehouseId: zone?.warehouseId ?? '' });
          }}
          placeholder="اختر المنطقة"
        />
        <SelectField
          label="المستودع (يُحدَّد من المنطقة)"
          options={warehouseOptions}
          value={binForm.warehouseId}
          onChange={() => {}}
          disabled
          placeholder="اختر المنطقة أولاً"
        />
        {/* B38: `grid-cols-3` (الممر / الحامل / الرف) had no responsive variant.
            Inside a `max-w-lg` FormDialog at a 320px viewport each track was 69px,
            leaving ~45px of usable typing space per field, and the native text
            input clipped its own value. One column per field below `sm`. */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label="الممر" value={binForm.aisle} onChange={(e) => setBinForm({ ...binForm, aisle: e.target.value })} />
          <TextField label="الحامل" value={binForm.rack} onChange={(e) => setBinForm({ ...binForm, rack: e.target.value })} />
          <TextField label="الرف" value={binForm.shelf} onChange={(e) => setBinForm({ ...binForm, shelf: e.target.value })} />
        </div>
        {formError && <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{formError}</p>}
      </FormDialog>
    </div>
  );
}
