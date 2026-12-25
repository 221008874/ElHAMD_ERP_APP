import { useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
} from '@tanstack/react-table';
import { useSparePartList, useCreateSparePart, useSparePartUsageList } from '../hooks/useAsset';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { nextCode } from '../../../lib/codeGenerator';
import { useAuthStore } from '../../../stores/authStore';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { supplierOption } from '../../../lib/selectLabels';
import { fmtCurrency, fmtNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';
import type { SparePart } from '../../../types/firebase';

const sparePartColumnHelper = createColumnHelper<SparePart>();

const categoryOptions = [
  { value: 'mechanical', label: 'ميكانيكي' },
  { value: 'electrical', label: 'كهربائي' },
  { value: 'hydraulic', label: 'هيدروليكي' },
  { value: 'pneumatic', label: 'هوائي' },
  { value: 'electronic', label: 'إلكتروني' },
  { value: 'consumable', label: 'مستهلك' },
  { value: 'other', label: 'أخرى' },
];

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100];

/**
 * Mirrors `DataTable`'s stalled-read guard: an offline `onSnapshot` against an
 * empty cache neither resolves nor rejects, so the skeleton must eventually
 * admit the load cannot proceed instead of animating forever.
 */
const LOADING_TIMEOUT_MS = 15_000;

// ── Warm design primitives ───────────────────────────────────────────────────

function PlusIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function WarnIcon({ size = 18 }: { size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={flip ? 'rtl:scale-x-[-1]' : undefined}>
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

export default function SparePartsPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const [showLowStock, setShowLowStock] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [form, setForm] = useState({
    code: '', name: '', description: '', category: 'mechanical',
    stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs',
    unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '',
  });
  const [formError, setFormError] = useState('');
  const pageSizeLabelId = useId();

  const { data: parts, isLoading, error: listError } = useSparePartList({ lowStock: showLowStock || undefined });
  const { data: supplierList } = useSupplierList({ pageSize: 500 });

  const supplierOptions = useMemo(() => {
    const rows = supplierList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((s) => supplierOption(s))];
  }, [supplierList]);

  const handleSupplierPick = (supplierId: string) => {
    const s = (supplierList?.data ?? []).find((x) => x.id === supplierId);
    setForm((f) => ({ ...f, supplierId, supplierName: s?.name ?? '' }));
  };
  const { data: allUsage } = useSparePartUsageList({ limit: 1000 });
  const createMutation = useCreateSparePart();

  const usageStats = useMemo(() => {
    const stats: Record<string, { totalUsed: number; workOrderCount: number }> = {};
    for (const u of allUsage ?? []) {
      const entry = stats[u.sparePartId] ?? (stats[u.sparePartId] = { totalUsed: 0, workOrderCount: 0 });
      entry.totalUsed += u.quantityUsed;
      entry.workOrderCount += 1;
    }
    return stats;
  }, [allUsage]);

  const openCreate = () => {
    const autoCode = nextCode((parts ?? []).map((p) => p.code), { prefix: 'SP' });
    setForm({ code: autoCode, name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    setFormError('');
    setFormOpen(true);
  };

  const handleCreate = async () => {
    if (!form.code || !form.name || !form.stockQuantity || !form.unitCost) {
      setFormError('الكود والاسم والكمية والتكلفة مطلوبة');
      return;
    }
    try {
      await createMutation.mutateAsync({
        code: form.code, name: form.name, description: form.description || undefined,
        category: form.category as SparePart['category'],
        stockQuantity: Number(form.stockQuantity), minimumStock: Number(form.minimumStock) || 0,
        reorderQuantity: Number(form.reorderQuantity) || 0, unit: form.unit,
        unitCost: Number(form.unitCost),
        supplierId: form.supplierId || undefined,
        supplierName: form.supplierName || undefined,
        leadTimeDays: form.leadTimeDays ? Number(form.leadTimeDays) : undefined,
        storageLocation: form.storageLocation || undefined,
      });
      setFormOpen(false);
      setForm({ code: '', name: '', description: '', category: 'mechanical', stockQuantity: '', minimumStock: '', reorderQuantity: '', unit: 'pcs', unitCost: '', supplierId: '', supplierName: '', leadTimeDays: '', storageLocation: '' });
    } catch { setFormError('فشل في إنشاء قطعة غيار'); }
  };

  const isLowStock = (p: SparePart) => p.stockQuantity <= p.minimumStock;

  // Stalled-read guard (same contract as DataTable): reset on the
  // loading -> not-loading transition during render, arm the timer otherwise.
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  const [stalled, setStalled] = useState(false);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  const effectiveError = listError ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const columns = [
    sparePartColumnHelper.accessor('code', {
      header: 'الكود',
      // C13: a Latin SKU in an RTL cell — isolated so the bidi algorithm cannot
      // reorder it against the neighbouring Arabic text.
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-label-md font-semibold">{info.getValue()}</bdi>,
    }),
    sparePartColumnHelper.accessor('name', {
      header: 'الاسم',
      cell: (info) => {
        const v = info.getValue();
        return <span className="block max-w-[180px] truncate font-warm-body text-warm-body-sm font-semibold" title={v}>{v}</span>;
      },
    }),
    // D — the cell rendered the raw English enum (`mechanical`, `electrical`)
    // with `capitalize` while the SAME file already declares the Arabic map
    // above, so the form dropdown and the table cell disagreed on the same
    // value. Using the existing map is a consistency fix, not a new feature.
    sparePartColumnHelper.accessor('category', {
      header: 'الفئة',
      cell: (info) => (
        <span className="font-warm-body text-warm-body-sm">{categoryOptions.find((o) => o.value === info.getValue())?.label ?? info.getValue()}</span>
      ),
      meta: { className: 'hidden md:table-cell' },
    }),
    sparePartColumnHelper.accessor('stockQuantity', {
      header: 'المخزون',
      // D21: `text-end tabular-nums whitespace-nowrap`, and the figure+unit pair
      // is isolated so the neutral space between a Latin numeral and an Arabic
      // unit word cannot migrate across the run.
      // D: the low-stock red had no `dark:` pair.
      cell: (info) => {
        const p = info.row.original;
        return (
          <bdi dir="ltr" className={cn('font-warm-mono text-warm-label-md whitespace-nowrap tabular-nums', isLowStock(p) ? 'font-bold text-light-error dark:text-dark-error' : '')}>
            {fmtNum(info.getValue())} {p.unit}
          </bdi>
        );
      },
      meta: { className: 'text-end' },
    }),
    sparePartColumnHelper.accessor('minimumStock', {
      header: 'الحد الأدنى',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm whitespace-nowrap tabular-nums">{fmtNum(info.getValue())} {info.row.original.unit}</bdi>,
      meta: { className: 'hidden md:table-cell text-end' },
    }),
    sparePartColumnHelper.accessor('reorderQuantity', {
      header: 'إعادة الطلب',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm whitespace-nowrap tabular-nums">{fmtNum(info.getValue())} {info.row.original.unit}</bdi>,
      meta: { className: 'hidden lg:table-cell text-end' },
    }),
    sparePartColumnHelper.accessor('unitCost', {
      header: 'تكلفة الوحدة',
      // C15: the bare `toLocaleString()` had NO locale, so this was the one
      // money cell in the module printing a different numeral system.
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{fmtCurrency(info.getValue())}</bdi>,
      meta: { className: 'text-end tabular-nums whitespace-nowrap' },
    }),
    sparePartColumnHelper.accessor((p) => p.supplierName ?? '', {
      id: 'supplier',
      header: 'المورد',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[160px] truncate font-warm-body text-warm-body-sm" title={v}>{v}</span> : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    sparePartColumnHelper.accessor((p) => p.storageLocation ?? '', {
      id: 'storageLocation',
      header: 'الموقع',
      cell: (info) => {
        const v = info.getValue();
        return v ? <span className="block max-w-[140px] truncate font-warm-mono text-warm-mono-sm" title={v}>{v}</span> : <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">-</span>;
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
    sparePartColumnHelper.display({
      id: 'usage',
      header: 'الاستهلاك',
      cell: (info) => {
        const p = info.row.original;
        const usage = usageStats[p.id];
        return usage ? (
          <div className="flex flex-wrap items-center gap-2">
            <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm font-medium whitespace-nowrap tabular-nums">{fmtNum(usage.totalUsed)} {p.unit}</bdi>
            <Link
              to="/assets/work-orders"
              className="whitespace-nowrap font-warm-body text-warm-body-sm text-light-info hover:underline dark:text-dark-info"
              title={`${usage.workOrderCount} أوامر عمل`}
            >
              <bdi dir="ltr">{fmtNum(usage.workOrderCount)}</bdi> أمر عمل
            </Link>
          </div>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        );
      },
      meta: { className: 'hidden lg:table-cell' },
    }),
    sparePartColumnHelper.display({
      id: 'generalStock',
      header: 'المخزون العام',
      cell: (info) => {
        const p = info.row.original;
        return p.linkedProductId ? (
          <Link
            to={`/inventory/stock-levels`}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-light-secondary-container px-2 py-0.5 font-warm-label text-warm-label-sm text-light-on-secondary-container transition-colors hover:brightness-95 dark:bg-dark-secondary-container dark:text-dark-on-secondary-container"
          >
            عرض المخزون
          </Link>
        ) : (
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">—</span>
        );
      },
      meta: { className: 'hidden xl:table-cell' },
    }),
  ];

  const table = useReactTable({
    data: parts ?? [],
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const rows = table.getRowModel().rows;
  const totalItems = (parts ?? []).length;
  const pageIndex = table.getState().pagination.pageIndex;
  const pageSize = table.getState().pagination.pageSize;
  const displayCount = Math.max(table.getPageCount(), 1);
  const rangeFrom = totalItems === 0 ? 0 : pageIndex * pageSize + 1;
  const rangeTo = totalItems === 0 ? 0 : Math.min((pageIndex + 1) * pageSize, totalItems);

  return (
    <div
      dir="rtl"
      className="stitch-warm flex flex-1 flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
    >
      {/* Page header */}
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">قطع الغيار</h1>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            مخزون قطع غيار الصيانة، مراقبة الحد الأدنى وإعادة الطلب، وربطها بالمخزون العام
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            onClick={() => setShowLowStock(!showLowStock)}
            aria-pressed={showLowStock}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm px-gutter-md font-warm-label text-warm-label-md transition-colors',
              showLowStock
                ? 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container'
                : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
            )}
          >
            <WarnIcon />
            <span>عرض المخزون المنخفض</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex min-h-[44px] items-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              <PlusIcon />
              <span>قطعة جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <div
          aria-busy="true"
          aria-label="جارٍ تحميل قطع الغيار"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-20 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-28 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </div>
      ) : effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error-container bg-light-error-container/40 p-section text-center dark:border-dark-error-container dark:bg-dark-error-container/30"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-error dark:text-dark-error">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">خطأ في تحميل البيانات</h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
            </p>
          </div>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </svg>
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">لم يتم العثور على قطع غيار.</h2>
            {showLowStock && (
              <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لا توجد قطع غيار تحت الحد الأدنى حالياً.
              </p>
            )}
          </div>
          {showLowStock && (
            <button
              type="button"
              onClick={() => setShowLowStock(false)}
              className="inline-flex min-h-[40px] items-center justify-center rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
            >
              عرض كل قطع الغيار
            </button>
          )}
        </div>
      ) : (
        <section className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-start" aria-label="جدول مخزون قطع الغيار">
              <caption className="sr-only">جدول مخزون قطع الغيار</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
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
                    className="bg-light-surface-container-lowest transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      return (
                        <td
                          key={cell.id}
                          className={cn('px-gutter-md py-gutter-md align-middle', metaClass)}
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
      {!isLoading && !effectiveError && (
        <nav
          aria-label="التنقل بين الصفحات"
          className="flex min-w-0 flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <span id={pageSizeLabelId}>صفوف لكل صفحة</span>
            <select
              value={pageSize}
              onChange={(e) => table.setPageSize(Number(e.target.value))}
              aria-labelledby={pageSizeLabelId}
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
              className={cn(
                'hidden h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary sm:inline-flex',
                pageIndex === 0
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon double flip="start" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(pageIndex - 1)}
              disabled={pageIndex === 0}
              aria-label="الصفحة السابقة"
              className={cn(
                'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                pageIndex === 0
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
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
              className={cn(
                'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
                pageIndex >= displayCount - 1
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon flip="end" />
            </button>
            <button
              type="button"
              onClick={() => table.setPageIndex(displayCount - 1)}
              disabled={pageIndex >= displayCount - 1}
              aria-label="الصفحة الأخيرة"
              className={cn(
                'hidden h-10 w-10 items-center justify-center rounded-warm text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary sm:inline-flex',
                pageIndex >= displayCount - 1
                  ? 'cursor-not-allowed text-light-on-surface-variant/50 dark:text-dark-on-surface-variant/50'
                  : 'text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container',
              )}
            >
              <ChevronIcon double flip="end" />
            </button>
          </div>
        </nav>
      )}

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="قطعة غيار جديدة" onSave={handleCreate} saveLabel="إنشاء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="كود القطعة" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} required disabled title="يُنشأ تلقائياً" />
        <TextField label="الاسم" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
        <TextField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="الفئة" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} options={categoryOptions} />
        <TextField label="كمية المخزون" type="number" value={form.stockQuantity} onChange={(e) => setForm((f) => ({ ...f, stockQuantity: e.target.value }))} required />
        <TextField label="الحد الأدنى للمخزون" type="number" value={form.minimumStock} onChange={(e) => setForm((f) => ({ ...f, minimumStock: e.target.value }))} />
        <TextField label="كمية إعادة الطلب" type="number" value={form.reorderQuantity} onChange={(e) => setForm((f) => ({ ...f, reorderQuantity: e.target.value }))} />
        <SelectField label="الوحدة" options={unitOptions} value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} />
        <TextField label="تكلفة الوحدة" type="number" value={form.unitCost} onChange={(e) => setForm((f) => ({ ...f, unitCost: e.target.value }))} required />
        <SelectField label="المورد" options={supplierOptions} value={form.supplierId} onChange={(e) => handleSupplierPick(e.target.value)} />
        <TextField label="مدة التسليم (أيام)" type="number" value={form.leadTimeDays} onChange={(e) => setForm((f) => ({ ...f, leadTimeDays: e.target.value }))} />
        <TextField label="موقع التخزين" value={form.storageLocation} onChange={(e) => setForm((f) => ({ ...f, storageLocation: e.target.value }))} />
      </FormDialog>
    </div>
  );
}
