import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useCategoryList, useCategory, useCreateCategory, useUpdateCategory, useDeleteCategory, useCategoryOptions, useSetCategoryActive } from '../../../hooks/useCategories';
import { CATEGORY_PICKER_MAX_LIMIT } from '../../../services/CategoriesService';
import { categoryFormSchema, type CategoryFormData } from '../../../schemas/categorySchema';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { arDate } from '../../../lib/arLocale';
import type { Category } from '../../../types/firebase/categories';

import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared DataTable / TableToolbar / PaginationControls are cool-toned and
 * app-wide; the warm design applies only to the redesigned screens, so the warm
 * table, toolbar and pagination live here instead of restyling shared
 * infrastructure every other page depends on. The create/edit dialog, the
 * delete confirm and the details drawer keep the shared, behaviour-tested
 * primitives exactly as before.
 * ------------------------------------------------------------------------- */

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

function RefreshIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function CategoryIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
      <path d="M3 11h18" />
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

/** Sorted-column marker (the state is also exposed via `aria-sort`). */
function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return (
    <svg {...iconProps} className="ms-1 h-3.5 w-3.5">
      {direction === 'asc' ? <polyline points="18 15 12 9 6 15" /> : <polyline points="6 9 12 15 18 9" />}
    </svg>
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

/**
 * Warm palette for the two category states. Applied as a `className` override
 * on `StatusBadge`, which keeps the canonical Arabic label as the only thing
 * that carries the status meaning - colour is decoration on top of the text.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  active:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  inactive:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

export default function CategoriesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  /** Category whose active/inactive status is being toggled (confirm dialog). */
  const [activeTarget, setActiveTarget] = useState<Category | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('categories:write');

  const { data: listData, isLoading, isFetching, error, refetch } = useCategoryList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsCategory } = useCategory(detailsId);

  const createMutation = useCreateCategory();
  const updateMutation = useUpdateCategory();
  const deleteMutation = useDeleteCategory();
  const setActiveMutation = useSetCategoryActive();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePaginationChange = useCallback((updater: Updater<PaginationState>) => {
    const previous = { pageIndex: page, pageSize };
    const next = typeof updater === 'function' ? updater(previous) : updater;
    if (next.pageSize !== previous.pageSize) {
      setPageSize(next.pageSize);
      setPage(0);
      setPageCursors({});
      return;
    }
    if (next.pageIndex > previous.pageIndex && listData?.lastCursor) {
      setPageCursors((current) => ({ ...current, [previous.pageIndex]: listData.lastCursor }));
    }
    setPage(next.pageIndex);
  }, [listData?.lastCursor, page, pageSize]);

  const form = useForm<CategoryFormData>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: { name: '', description: '', parentId: '' },
  });

  // The parent picker (create only) and the parent column both read this one
  // capped page; a parent outside it falls back to its id in a tooltip.
  const { data: categoryOptionsPage } = useCategoryOptions({ pageSize: CATEGORY_PICKER_MAX_LIMIT });
  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categoryOptionsPage?.data ?? []) map.set(c.id, c.name);
    return map;
  }, [categoryOptionsPage]);
  const parentOptions = useMemo(
    () => [...categoryNameById.entries()].map(([value, label]) => ({ value, label })),
    [categoryNameById],
  );
  const parentLabelOf = useCallback((parentId: string | undefined) => {
    if (!parentId) return { label: '—', title: undefined as string | undefined };
    const known = categoryNameById.get(parentId);
    return known ? { label: known, title: undefined } : { label: '—', title: parentId };
  }, [categoryNameById]);

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({ name: '', description: '', parentId: '' });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((cat: Category) => {
    setEditingId(cat.id);
    form.reset({ name: cat.name, description: cat.description ?? '', parentId: cat.parentId ?? '' });
    setFormOpen(true);
  }, [form]);

  const { toast } = useToast();

  const [searchParams, setSearchParams] = useSearchParams();

  /**
   * Closes the form and consumes the `?create=1` deep link on the way out
   * (the same contract `PageTemplate` provided).
   */
  const clearCreateParam = useCallback(() => {
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  }, [setSearchParams]);

  const handleFormOpenChange = useCallback((open: boolean) => {
    if (!open) clearCreateParam();
    setFormOpen(open);
  }, [clearCreateParam]);

  const createRequested = searchParams.get('create') === '1';

  // Deep link (quick-create FAB, dashboard): ?create=1 opens the same create
  // dialog as the page's own create button, then the param is consumed.
  useEffect(() => {
    if (createRequested && canWrite && !formOpen) {
      openCreate();
      setFormOpen(true);
      clearCreateParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canWrite]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    // An EMPTY parent is omitted entirely: `parentId: ''` would make the service
    // validate a category with an empty id (and on edit, differ from the stored
    // `undefined` and be refused as a parent change).
    const { parentId, ...rest } = values;
    const payload = { ...rest, ...(parentId ? { parentId } : {}) };
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';

    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: payload as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم الحفظ', description: `تم تحديث الفئة "${values.name}" بنجاح.` });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ الفئة.' }) });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...payload, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم الحفظ', description: `تمت إضافة الفئة "${values.name}" بنجاح.` });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ الفئة.' }) });
        return;
      }
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation, toast]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    const name = (listData?.data ?? []).find((c) => c.id === deleteId)?.name ?? '';
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الحذف', description: name ? `تم حذف الفئة "${name}" بنجاح.` : 'تم حذف الفئة بنجاح.' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف الفئة.' }) });
    }
  }, [deleteId, user, deleteMutation, toast, listData]);

  const handleSetActive = useCallback(async () => {
    if (!activeTarget) return;
    const next = !activeTarget.isActive;
    try {
      await setActiveMutation.mutateAsync({
        id: activeTarget.id,
        isActive: next,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      toast({
        type: 'success',
        title: next ? 'تم التفعيل' : 'تم التعطيل',
        description: next
          ? `تم تفعيل الفئة "${activeTarget.name}".`
          : `تم تعطيل الفئة "${activeTarget.name}" — لن تظهر في قوائم الاختيار.`,
      });
      setActiveTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تغيير حالة الفئة.' }) });
    }
  }, [activeTarget, setActiveMutation, user, toast]);

  const columns = useMemo<ColumnDef<Category>[]>(() => [
    {
      accessorKey: 'name',
      header: 'الاسم',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-semibold" title={row.original.name}>{row.original.name}</span>
      ),
    },
    {
      id: 'description',
      header: 'الوصف',
      // E7: a free-text column with no width bound lets ONE long description
      // set the width of the whole table. `block` + `max-w` + `truncate` on the
      // container (a `truncate`d inline `<span>` inside an auto-layout `<td>`
      // never engages) and `title` (D5) to keep the full text recoverable.
      cell: ({ row }) => {
        const description = row.original.description ?? '';
        if (!description) return '—';
        return <span title={description} className="block max-w-[220px] truncate">{description}</span>;
      },
    },
    {
      id: 'parent',
      header: 'الفئة الأعلى',
      cell: ({ row }) => {
        const { label, title } = parentLabelOf(row.original.parentId);
        return title
          ? <span title={title} className="block max-w-[160px] truncate">{label}</span>
          : label;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.isActive ? 'active' : 'inactive'}
          className={STATUS_PILL_CLASSES[row.original.isActive ? 'active' : 'inactive']}
        />
      ),
    },
    {
      id: 'actions',
      header: 'إجراءات',
      // E3: three inline `h-8` text buttons ≈150px in a non-wrapping row → the
      // shared, portalled `ActionsMenu` (one 40px trigger, one menu item each).
      cell: ({ row }) => {
        const category = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(category.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(category) });
          items.push({
            label: category.isActive ? 'تعطيل' : 'تفعيل',
            onClick: () => setActiveTarget(category),
          });
          items.push({ label: 'حذف', onClick: () => setDeleteId(category.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, parentLabelOf]);

  const displayPageCount = Math.max(page + 1, ...Object.keys(pageCursors).map((key) => Number(key) + 2));
  const pageCount = Math.max(displayPageCount, listData?.hasMore ? page + 2 : page + 1);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting, pagination: { pageIndex: page, pageSize } },
    onSortingChange: setSorting,
    onPaginationChange: handlePaginationChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount,
    manualPagination: true,
    autoResetPageIndex: false,
  });

  const rows = table.getRowModel().rows;

  // A read that never settles (offline against an empty cache) stays `pending`
  // forever, so the error branch would be unreachable. Same guard DataTable
  // applied: after LOADING_TIMEOUT_MS the stall is reported as an error.
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
      setStalled(false);
    };
  }, [isLoading]);

  const effectiveError = error
    ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const detailsFields: DetailField[] = detailsCategory ? [
    { label: 'الاسم', value: detailsCategory.name },
    { label: 'الوصف', value: detailsCategory.description ?? '-' },
    { label: 'الفئة الأعلى', value: parentLabelOf(detailsCategory.parentId).label },
    { label: 'الحالة', value: <StatusBadge status={detailsCategory.isActive ? 'active' : 'inactive'} /> },
    { label: 'أنشئ في', value: arDate(detailsCategory.createdAt, '-') },
    { label: 'آخر تحديث', value: arDate(detailsCategory.updatedAt, '-') },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // The service refuses the delete while products or child categories still
  // reference this category, so the dialog states the check instead of asking
  // the user to perform it.
  const deleteCategory = (listData?.data ?? []).find((c) => c.id === deleteId) ?? null;
  const deleteDescription = deleteCategory
    ? `سيتم حذف الفئة "${deleteCategory.name}". لن يتم الحذف إذا كانت تحتوي فئات فرعية أو مرتبطة بمنتجات. يمكن استعادتها لاحقاً.`
    : 'سيتم حذف هذه الفئة. يمكن استعادتها لاحقاً.';

  const rangeFrom = rows.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الفئات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            تصنيف المواد الخام والمنتجات نصف المصنّعة والتامة لتسهيل الجرد والتقارير
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => { openCreate(); handleFormOpenChange(true); }}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <span>إضافة فئة</span>
          </button>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md md:grid-cols-12 dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-col gap-1 md:col-span-8">
          <label htmlFor="categories-search" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            بحث
          </label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-[20px] w-[20px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <input
              id="categories-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في الفئات..."
              className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-gutter-md ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-2">
          <label htmlFor="categories-page-size" className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            صفوف لكل صفحة
          </label>
          <select
            id="categories-page-size"
            value={pageSize}
            onChange={(e) => table.setPageSize(Number(e.target.value))}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-mono text-warm-mono-md text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
            dir="ltr"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </div>
        <div className="md:col-span-2">
          <button
            type="button"
            onClick={() => { void refetch(); }}
            aria-label="تحديث القائمة"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
          >
            <RefreshIcon className={cn('h-4 w-4', isLoading && 'animate-spin')} />
            <span>تحديث</span>
          </button>
        </div>
      </section>

      {/* Error card */}
      {effectiveError ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl text-center sm:flex-row sm:text-start dark:border-dark-error dark:bg-dark-error-container/30"
        >
          <div className="flex flex-col items-center gap-gutter-md sm:flex-row">
            <AlertIcon className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" />
            <div>
              <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                تعذّر تحميل قائمة الفئات
              </h2>
              <p className="mt-1 font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {toUserMessage(effectiveError, { fallback: 'حدث خطأ مؤقت أثناء الاتصال بخادم البيانات الأساسية. يرجى المحاولة مرة أخرى.' })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : (
        <section
          aria-label="جدول الفئات"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-start" aria-label="جدول البيانات">
              <caption className="sr-only">جدول البيانات</caption>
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
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {isLoading && !stalled ? (
                  Array.from({ length: 5 }).map((_, rowIndex) => (
                    <tr key={`skeleton-${rowIndex}`} className="animate-pulse">
                      {table.getVisibleLeafColumns().map((column) => {
                        const metaClass = (column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                        return (
                          <td key={column.id} className={cn('px-gutter-md py-gutter-md', metaClass)}>
                            <div className="h-4 w-full max-w-[140px] rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                          </td>
                        );
                      })}
                    </tr>
                  ))
                ) : (
                  rows.map((row) => (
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
                              'px-gutter-md py-gutter-md align-middle font-warm-body text-warm-body-md',
                              metaClass,
                              sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                            )}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Empty state */}
          {!isLoading && rows.length === 0 && (
            <div className="flex flex-col items-center justify-center gap-gutter-sm p-section text-center">
              <CategoryIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                لا توجد فئات مطابقة
              </h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على فئات تطابق عبارة البحث الحالية.
              </p>
              {search && (
                <button
                  type="button"
                  onClick={() => handleSearch('')}
                  className="mt-2 inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
                >
                  مسح البحث
                </button>
              )}
            </div>
          )}

          {/* Pagination footer */}
          <nav
            aria-label="التنقل بين الصفحات"
            className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-md py-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              عرض{' '}
              <bdi dir="ltr" className="font-warm-mono font-semibold">
                {rows.length === 0 ? '0' : `${rangeFrom}–${rangeTo}`}
              </bdi>{' '}
              فئة
            </span>

            <div className="flex flex-wrap items-center justify-center gap-1">
              <span role="status" className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                الصفحة <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong> من{' '}
                <strong className="text-light-on-surface dark:text-dark-on-surface">{displayPageCount}</strong> صفحات محملة
              </span>
              <button
                type="button"
                onClick={() => table.setPageIndex(0)}
                disabled={page === 0}
                aria-label="الصفحة الأولى"
                className={warmPagerButton(page === 0)}
              >
                <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="11 17 6 12 11 7" /><polyline points="18 17 13 12 18 7" /></svg>
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(page - 1)}
                disabled={page === 0}
                aria-label="الصفحة السابقة"
                className={warmPagerButton(page === 0)}
              >
                <ChevronIcon direction="start" />
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(page + 1)}
                disabled={!listData?.hasMore || isFetching}
                aria-label="الصفحة التالية"
                className={warmPagerButton(!listData?.hasMore || isFetching)}
              >
                <ChevronIcon direction="end" />
              </button>
              <button
                type="button"
                onClick={() => table.setPageIndex(displayPageCount - 1)}
                disabled={page >= displayPageCount - 1}
                aria-label="آخر صفحة محملة"
                className={warmPagerButton(page >= displayPageCount - 1)}
              >
                <svg {...iconProps} className="rtl:scale-x-[-1]"><polyline points="13 17 18 12 13 7" /><polyline points="6 17 11 12 6 7" /></svg>
              </button>
            </div>
          </nav>
        </section>
      )}

      {/* Create / edit dialog */}
      <FormDialog
        open={formOpen}
        onOpenChange={handleFormOpenChange}
        title={editingId ? 'تعديل فئة' : 'إضافة فئة'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="md"
      >
        <>
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          {/* The category tree was unreachable from the UI: `parentId` existed in
              the model, the service and the rules, but no screen ever set it.
              The parent is immutable after creation (the service refuses a move
              and the rules pin the field), so the edit dialog shows it locked. */}
          <SelectField
            label={editingId ? 'الفئة الأعلى (لا يمكن تغييرها)' : 'الفئة الأعلى (اختياري)'}
            options={parentOptions}
            placeholder="بدون فئة أعلى"
            disabled={!!editingId}
            {...form.register('parentId')}
          />
          {!editingId && (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              الفئة الأعلى تُنشئ تصنيفاً هرمياً (فئة داخلها فئات). لا يمكن تغييرها بعد الإنشاء.
            </p>
          )}
          <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
        </>
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف الفئة"
        description={deleteDescription}
        confirmLabel="حذف"
        variant="destructive"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      {/* Activate / deactivate confirm */}
      <ConfirmDialog
        open={!!activeTarget}
        onOpenChange={(open) => { if (!open) setActiveTarget(null); }}
        title={activeTarget?.isActive ? 'تعطيل الفئة' : 'تفعيل الفئة'}
        description={
          !activeTarget
            ? ''
            : activeTarget.isActive
              ? `سيتم تعطيل الفئة "${activeTarget.name}". لن تظهر في قوائم اختيار الفئات (مثل نموذج المنتج)، وتبقى بياناتها ومنتجاتها كما هي. يمكن تفعيلها لاحقاً.`
              : `سيتم تفعيل الفئة "${activeTarget.name}". يجب أن تكون الفئة الأعلى (إن وجدت) نشطة.`
        }
        confirmLabel={activeTarget?.isActive ? 'تعطيل' : 'تفعيل'}
        variant={activeTarget?.isActive ? 'destructive' : 'default'}
        onConfirm={handleSetActive}
        isLoading={setActiveMutation.isPending}
      />

      {/* Details drawer */}
      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsCategory?.name ?? 'تفاصيل الفئة'}
        fields={detailsFields}
      />
    </div>
  );
}
