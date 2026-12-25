import { useState, useMemo, useCallback, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { deleteField } from 'firebase/firestore';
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
import { useProductList, useProduct, useCreateProduct, useUpdateProduct, useDeleteProduct, useSetProductActive } from '../../../hooks/useProducts';
import { useCategory, useCategoryOptions } from '../../../hooks/useCategories';
import { useSuppliersMap } from '../../../hooks/useReferenceData';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { CATEGORY_PICKER_MAX_LIMIT, CATEGORY_PICKER_PAGE_LIMIT } from '../../../services/CategoriesService';
import { productFormSchema, type ProductFormData } from '../../../schemas/productSchema';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { BulkImportLink } from '../components/BulkImportLink';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { translateError } from '../../../lib/surfaceError';
import { registerNumber } from '../../../lib/formNumber';
import type { Product, ProductItemType } from '../../../types/firebase/products';
import { PRODUCT_ITEM_TYPES, PRODUCT_ITEM_TYPE_LABELS } from '../../../types/firebase/products';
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
 * primitives (modal stack, focus trap, Escape handling) exactly as before.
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

function BoxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
      <path d="m3.3 7 8.7 5 8.7-5" />
      <path d="M12 22V12" />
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
 * Warm palette for the two product states. Applied as a `className` override on
 * `StatusBadge`, which keeps the canonical Arabic label as the only thing that
 * carries the status meaning - colour is decoration on top of the text.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  active:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  inactive:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/**
 * Products needs `categories:read` on top of `products:read`.
 *
 * The category picker is read UNCONDITIONALLY: `useCategoryOptions` defaults to
 * `enabled: true` (see `hooks/useCategories.ts`), so this page issues a
 * `categories` query on every load, and the category column resolves through
 * it. But the route guard in `app/routes/index.tsx` declares only
 * `products:read`, while `categories` has its own screen and its own guard
 * (`categories:read`). A role holding `products:read` without
 * `categories:read` therefore passes the guard, loads the product table, and
 * is then refused by `firestore.rules`
 * `match /categories/{categoryId} { allow read: if hasPerm('categories:read'); }`.
 *
 * The dependency is declared here instead of staying implicit. The guard is
 * deliberately NOT widened: adding `categories:read` to it would lock out a
 * role that can still browse the product list, and that is a product decision
 * about role design, not an authorization correction.
 */
const CATEGORY_READ_PERMISSION = 'categories:read';

/**
 * Name the actual reason, following `DashboardPage.kpiErrorMessage`.
 *
 * This used to render the raw Firestore message, so a clerk saw
 * "Missing or insufficient permissions" with no indication of WHICH read failed
 * or WHICH permission was missing, which points support at the account instead
 * of at the missing grant.
 */
function categoryErrorMessage(error: unknown): string {
  const raw = toUserMessage(error);
  const code =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : '';
  if (code.includes('permission-denied')) {
    return `تعذّر تحميل الفئات: لا يملك حسابك صلاحية «${CATEGORY_READ_PERMISSION}». راجع الأدوار الممنوحة لك.`;
  }
  return `تعذّر تحميل الفئات: ${translateError(raw) ?? raw}`;
}

export default function ProductsPage() {
  const [search, setSearch] = useState('');
  // Which field the search box targets. Both choices ride a deployed composite
  // (`products(deletedAt, name)` / `products(deletedAt, code)`); a clerk holding
  // a labelled part looks it up by code far more often than by name.
  const [searchField, setSearchField] = useState<'name' | 'code'>('name');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  /** Row whose active/inactive status is being toggled (confirm dialog). */
  const [activeTarget, setActiveTarget] = useState<Product | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('products:write');
  // The company's configured currency, not a hard-coded 'ج.م': the ledger can
  // be kept in any currency and every other money column in the app uses this.
  const fmtMoney = useFormatCurrency();
  const { toast } = useToast();

  const [searchParams, setSearchParams] = useSearchParams();

  /**
   * Type filter for the list, and the default for a new item.
   *
   * Seeded from `?itemType=` so the two "add places" (raw materials / finished
   * products) can be linked to directly from anywhere in the app.
   *
   * NOTE ON SCOPE: filtering happens on the LOADED PAGE, because
   * `where('itemType', '==', …)` alongside `deletedAt` + `orderBy(name)` needs a
   * `products(deletedAt, itemType, name)` composite that is not deployed (a
   * missing index fails the whole read, i.e. an empty list). The page says so
   * when a filter is active instead of pretending the list is complete.
   */
  const initialTypeFilter = (() => {
    const raw = searchParams.get('itemType');
    if (raw === 'unclassified') return 'unclassified' as const;
    if (raw && (PRODUCT_ITEM_TYPES as readonly string[]).includes(raw)) return raw as ProductItemType;
    return 'all' as const;
  })();
  const [typeFilter, setTypeFilter] = useState<'all' | ProductItemType | 'unclassified'>(initialTypeFilter);

  const { data: listData, isLoading, isFetching, error, refetch } = useProductList({
    search: search || undefined,
    searchField,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsProduct } = useProduct(detailsId);

  const categoryMapQuery = useCategoryOptions({ pageSize: CATEGORY_PICKER_MAX_LIMIT });
  const categorySearchQuery = useCategoryOptions({
    search: categorySearch,
    pageSize: CATEGORY_PICKER_PAGE_LIMIT,
    enabled: formOpen && categorySearch.trim().length > 0,
  });

  const createMutation = useCreateProduct();
  const updateMutation = useUpdateProduct();
  const deleteMutation = useDeleteProduct();
  const setActiveMutation = useSetProductActive();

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

  const form = useForm<ProductFormData>({
    resolver: zodResolver(productFormSchema),
    defaultValues: { code: '', name: '', categoryId: '', unit: '', baseUnit: '', uomConversions: [], supplierId: '', abcClass: undefined, itemType: undefined, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' },
  });
  const suppliersMap = useSuppliersMap();
  const supplierOptions = useMemo(
    () => [...suppliersMap.entries()].map(([value, label]) => ({ value, label })),
    [suppliersMap],
  );
  // Dynamic conversion rows: the same field array the import/validation
  // contract describes, so add/remove cannot leave stale registrations.
  const { fields: uomFields, append: appendUom, remove: removeUom } = useFieldArray({
    control: form.control,
    name: 'uomConversions',
  });

  const selectedCategoryId = form.watch('categoryId') || null;
  const { data: selectedCategory } = useCategory(selectedCategoryId);
  /**
   * Only a purchased item can have a supplier. A semi-finished or finished
   * product is produced by the factory itself, so the picker is replaced by an
   * explanation. `undefined` (legacy row, or a new form before the type is
   * chosen) keeps the picker, since nothing says it is produced.
   */
  const selectedItemType = form.watch('itemType');
  const supplierApplies = selectedItemType === undefined || selectedItemType === 'raw_material';

  const categoryRows = useMemo(
    () => (categorySearch.trim() ? categorySearchQuery.data?.data : categoryMapQuery.data?.data) ?? [],
    [categorySearch, categorySearchQuery.data?.data, categoryMapQuery.data?.data],
  );

  const categoryOptions = useMemo(() => {
    const rows = [...categoryRows];
    if (selectedCategory && !rows.some((c) => c.id === selectedCategory.id)) rows.push(selectedCategory);
    return rows.map((c) => ({ value: c.id, label: c.name }));
  }, [categoryRows, selectedCategory]);

  const categoryMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of categoryMapQuery.data?.data ?? []) map[c.id] = c.name;
    if (selectedCategory) map[selectedCategory.id] = selectedCategory.name;
    return map;
  }, [categoryMapQuery.data?.data, selectedCategory]);

  const categoryOptionsError = (categorySearch.trim() ? categorySearchQuery.error : categoryMapQuery.error) ?? null;

  /**
   * C14 — never show a raw Firestore document id as cell content.
   *
   * `categoryMap` is built from a CAPPED page (`CATEGORY_PICKER_MAX_LIMIT`), so a
   * product in a category beyond that page used to render its 20-character id
   * (`QpWWjAnT3J1XpVlNMoOf`) where a category name belonged — a Latin token in an
   * Arabic cell that also widened the whole table. The id stays recoverable in
   * the `title` tooltip; the cell itself says "unknown".
   */
  const categoryLabelOf = useCallback(
    (id: string | undefined | null): { label: string; title: string | undefined } => {
      const known = id ? categoryMap[id] : undefined;
      if (known) return { label: known, title: undefined };
      return { label: '—', title: id || undefined };
    },
    [categoryMap],
  );

  const openCreate = useCallback((presetType?: ProductItemType) => {
    setEditingId(null);
    setCategorySearch('');
    const autoCode = nextCode((listData?.data ?? []).map((p) => p.code), { prefix: 'PRD' });
    form.reset({ code: autoCode, name: '', categoryId: '', unit: '', baseUnit: '', uomConversions: [], supplierId: '', abcClass: undefined, itemType: presetType, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' });
    setFormOpen(true);
  }, [form, listData, setFormOpen]);

  const openEdit = useCallback((prod: Product) => {
    setEditingId(prod.id);
    setCategorySearch('');
    // `unitPrice` / `costPrice` are REQUIRED by `productFormSchema` and have no
    // entry in the `useForm` defaultValues, so leaving them out of this reset
    // left both inputs BLANK on every edit. The user then had to retype two
    // prices to change an unrelated field — and any path that let the form
    // submit would write a default over the stored price.
    //
    // Hydration only: `prod`'s own values are passed through verbatim. In
    // particular a DECLARED `costPrice: 0` stays `0` (a free give-away is a
    // real cost, not a missing one) and no default is invented here — the
    // schema's own rules decide what an absent value does.
    form.reset({
      code: prod.code,
      name: prod.name,
      categoryId: prod.categoryId,
      unit: prod.unit,
      baseUnit: prod.baseUnit ?? '',
      uomConversions: prod.uomConversions ?? [],
      supplierId: prod.supplierId ?? '',
      unitPrice: prod.unitPrice,
      costPrice: prod.costPrice,
      abcClass: prod.abcClass,
      itemType: prod.itemType,
      description: prod.description ?? '',
      barcode: prod.barcode ?? '',
      notes: prod.notes ?? '',
      packageSize: prod.packageSize,
      packageUnit: prod.packageUnit ?? '',
    });
    setFormOpen(true);
  }, [form, setFormOpen]);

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
  // dialog as the page's own create button, then the param is consumed. A type
  // filter in the URL pre-selects that type in the form.
  useEffect(() => {
    if (createRequested && canWrite && !formOpen) {
      openCreate(typeFilter === 'all' || typeFilter === 'unclassified' ? undefined : typeFilter);
      setFormOpen(true);
      clearCreateParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canWrite]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    /**
     * Optional fields whose PRESENCE must be meaningful.
     *
     * `firestore.rules` accepts an absent key or a non-empty value for these
     * (`validOptionalNonEmptyString`), never `''`. The pickers submit `''` when
     * nothing is chosen, so a product without a supplier or a base unit was
     * refused with a bare permission-denied. On edit, clearing one has to
     * DELETE the stored key (`undefined` is dropped by
     * `ignoreUndefinedProperties`).
     */
    const nullableRefs = ['supplierId', 'baseUnit'] as const;
    const createPayload: Record<string, unknown> = { ...values, isActive: true };
    for (const field of nullableRefs) {
      if (!createPayload[field]) delete createPayload[field];
    }
    // Produced items have no supplier: the picker is hidden for them, but a
    // value chosen before the type was switched would otherwise be saved.
    const supplierApplies = values.itemType === undefined || values.itemType === 'raw_material';
    if (!supplierApplies) delete createPayload.supplierId;
    if (values.abcClass) createPayload.abcClass = values.abcClass; else delete createPayload.abcClass;
    if (values.packageSize == null) delete createPayload.packageSize;
    if (!values.packageUnit) delete createPayload.packageUnit;

    try {
      if (editingId) {
        const payload = {
          ...values,
          ...(supplierApplies && values.supplierId ? {} : { supplierId: deleteField() }),
          ...(values.baseUnit ? {} : { baseUnit: deleteField() }),
          ...(values.abcClass ? {} : { abcClass: deleteField() }),
          ...(values.packageSize == null ? { packageSize: deleteField() } : {}),
          ...(values.packageUnit ? {} : { packageUnit: deleteField() }),
        } as unknown as Record<string, unknown>;
        await updateMutation.mutateAsync({ id: editingId, values: payload, userId, userEmail });
        toast({ type: 'success', title: 'تم التحديث', description: 'تم تحديث بيانات المنتج بنجاح.' });
      } else {
        await createMutation.mutateAsync({ values: createPayload, userId, userEmail });
        toast({ type: 'success', title: 'تم الإضافة', description: 'تم إضافة المنتج بنجاح.' });
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      if (!editingId && isCodeTakenError(e)) {
        form.setError('code', { message: toUserMessage(e, { fallback: 'الكود مستخدم بالفعل.' }) });
        return;
      }
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشلت العملية.' }) });
    }
  }, [form, editingId, user, createMutation, updateMutation, toast, setFormOpen]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف المنتج بنجاح.' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حذف المنتج.' }) });
    }
  }, [deleteId, user, deleteMutation, toast]);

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
          ? `تم تفعيل المنتج "${activeTarget.name}".`
          : `تم تعطيل المنتج "${activeTarget.name}" — لن يظهر في قوائم الاختيار.`,
      });
      setActiveTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تغيير حالة المنتج.' }) });
    }
  }, [activeTarget, setActiveMutation, user, toast]);

  const columns = useMemo<ColumnDef<Product>[]>(() => [
    {
      accessorKey: 'code',
      header: 'الكود',
      enableSorting: true,
      cell: ({ row }) => (
        <bdi dir="ltr" className="whitespace-nowrap font-warm-mono text-warm-mono-md text-light-primary dark:text-dark-primary">
          {row.original.code}
        </bdi>
      ),
    },
    {
      accessorKey: 'name',
      header: 'الاسم',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="font-semibold" title={row.original.name}>{row.original.name}</span>
      ),
    },
    {
      id: 'category',
      header: 'الفئة',
      cell: ({ row }) => {
        const { label, title } = categoryLabelOf(row.original.categoryId);
        return title
          ? <span title={title} className="block max-w-[160px] truncate">{label}</span>
          : label;
      },
    },
    { accessorKey: 'unit', header: 'الوحدة' },
    {
      id: 'itemType',
      header: 'النوع',
      cell: ({ row }) => {
        const type = row.original.itemType;
        return type ? (
          <span className="inline-flex whitespace-nowrap rounded-full bg-light-surface-container-high px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            {PRODUCT_ITEM_TYPE_LABELS[type]}
          </span>
        ) : (
          // Unclassified rows stay selectable everywhere, so they are called
          // out rather than silently treated as one of the three types.
          <span title="لم يُصنَّف بعد — يظهر في كل قوائم الاختيار حتى تصنيفه" className="inline-flex whitespace-nowrap rounded-full bg-light-warning-container px-2.5 py-0.5 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            غير مصنّف
          </span>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    },
    {
      accessorKey: 'unitPrice',
      header: 'سعر الوحدة',
      enableSorting: true,
      cell: ({ row }) => (
        <bdi dir="ltr" className="block whitespace-nowrap text-end font-warm-mono tabular-nums">
          {fmtMoney(row.original.unitPrice)}
        </bdi>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap hidden md:table-cell' },
    },
    {
      accessorKey: 'costPrice',
      header: 'التكلفة',
      cell: ({ row }) => (
        <bdi dir="ltr" className="block whitespace-nowrap text-end font-warm-mono tabular-nums">
          {fmtMoney(row.original.costPrice)}
        </bdi>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap hidden lg:table-cell' },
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
      cell: ({ row }) => {
        const prod = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(prod.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(prod) });
          items.push({
            label: prod.isActive ? 'تعطيل' : 'تفعيل',
            onClick: () => setActiveTarget(prod),
          });
          items.push({ label: 'حذف', onClick: () => setDeleteId(prod.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, categoryLabelOf, fmtMoney]);

  const displayPageCount = Math.max(page + 1, ...Object.keys(pageCursors).map((key) => Number(key) + 2));
  const pageCount = Math.max(displayPageCount, listData?.hasMore ? page + 2 : page + 1);

  /**
   * The type filter is applied to the loaded page (see `typeFilter` above): a
   * server-side equality would need an index that is not deployed. The note
   * rendered with the filter says so, so a filtered list is never mistaken for
   * the whole catalogue.
   */
  const allPageRows = listData?.data ?? [];
  const filteredPageRows = typeFilter === 'all'
    ? allPageRows
    : typeFilter === 'unclassified'
      ? allPageRows.filter((p) => !p.itemType)
      : allPageRows.filter((p) => p.itemType === typeFilter);

  const table = useReactTable({
    data: filteredPageRows,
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

  const detailsFields: DetailField[] = detailsProduct ? [
    { label: 'الكود', value: detailsProduct.code },
    { label: 'الاسم', value: detailsProduct.name },
    { label: 'الفئة', value: categoryLabelOf(detailsProduct.categoryId).label },
    { label: 'الوحدة', value: detailsProduct.unit },
    { label: 'نوع الصنف', value: detailsProduct.itemType ? PRODUCT_ITEM_TYPE_LABELS[detailsProduct.itemType] : 'غير مصنّف' },
    { label: 'الوحدة الأساسية للمخزون', value: detailsProduct.baseUnit ?? detailsProduct.unit },
    {
      label: 'تحويلات الوحدات',
      value: (detailsProduct.uomConversions ?? []).length > 0
        ? (detailsProduct.uomConversions ?? []).map((c) => `${c.fromUnit} × ${c.factor}`).join('، ')
        : '-',
    },
    { label: 'سعر الوحدة', value: fmtMoney(detailsProduct.unitPrice) },
    { label: 'تكلفة الوحدة', value: fmtMoney(detailsProduct.costPrice) },
    // A produced item has no supplier. Only a purchased (raw) or unclassified
    // legacy item can show one.
    ...(detailsProduct.itemType === 'semi_finished' || detailsProduct.itemType === 'finished_product'
      ? []
      : [{
          label: 'المورد الافتراضي',
          value: detailsProduct.supplierId
            ? (suppliersMap.get(detailsProduct.supplierId) ?? detailsProduct.supplierId)
            : '-',
        }]),
    { label: 'فئة ABC', value: detailsProduct.abcClass ?? 'C (افتراضي)' },
    { label: 'الوصف', value: detailsProduct.description ?? '-' },
    { label: 'ملاحظات', value: detailsProduct.notes ?? '-' },
    { label: 'الباركود', value: detailsProduct.barcode ?? '-' },
    { label: 'حجم العبوة', value: detailsProduct.packageSize != null ? `${detailsProduct.packageSize} ${detailsProduct.unit}${detailsProduct.packageUnit ? ` (${detailsProduct.packageUnit})` : ''}` : '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsProduct.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // The service DOES check usage (stock levels, serials, BOMs, open sales /
  // purchase / production orders) and refuses the delete with a specific
  // reason, so the dialog says the check runs instead of asking the user to
  // verify it themselves.
  const deleteProduct = (listData?.data ?? []).find((p) => p.id === deleteId) ?? null;
  const deleteDescription = deleteProduct
    ? `سيتم حذف المنتج "${deleteProduct.name}" (${deleteProduct.code}) من فئة "${categoryLabelOf(deleteProduct.categoryId).label}". لن يتم الحذف إذا كان للمنتج أرصدة مخزنية أو أرقام تسلسلية أو قوائم مواد أو طلبات شراء/مبيعات/إنتاج مفتوحة. يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المنتج. يمكن استعادته لاحقاً.';

  const rangeFrom = rows.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + rows.length;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            الأصناف والمنتجات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إدارة المواد الخام، نصف المصنعة، والمنتجات النهائية مع تتبع التكلفة وحدود الطلب.
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-gutter-sm">
            {/* Two entry points, one per material-flow side: the form opens
                with the type already chosen, so raw materials and finished
                products are added from their own place. */}
            <BulkImportLink targetId="products" />
            <button
              type="button"
              onClick={() => { openCreate('raw_material'); handleFormOpenChange(true); }}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
            >
              <span>إضافة مادة خام</span>
            </button>
            <button
              type="button"
              onClick={() => { openCreate('finished_product'); handleFormOpenChange(true); }}
              className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              <span>إضافة منتج نهائي</span>
            </button>
          </div>
        )}
      </header>

      {/* Search toolbar */}
      <section
        aria-label="أدوات البحث"
        className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        {/*
          One baseline for every control: each field carries its own label, and
          the row aligns on `items-end` so the refresh button lines up with the
          inputs instead of floating mid-height. The old row mixed a labelled
          select with an unlabelled one (its label sat over the neighbour) and a
          bare search box, which is what made the arrangement read as broken.
        */}
        <div className="flex flex-col gap-gutter-md lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 flex-1 flex-wrap items-end gap-gutter-sm">
            <div className="min-w-[220px] flex-1">
              <label htmlFor="products-search" className="mb-1 block text-sm font-medium leading-snug">
                بحث
              </label>
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute start-gutter-md top-1/2 h-[20px] w-[20px] -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <input
                  id="products-search"
                  type="search"
                  value={search}
                  onChange={(e) => handleSearch(e.target.value)}
                  placeholder={searchField === 'code' ? 'بحث بكود المنتج...' : 'بحث باسم المنتج...'}
                  aria-label={searchField === 'code' ? 'بحث بكود المنتج' : 'بحث باسم المنتج'}
                  className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface pe-10 ps-10 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary [&::-webkit-search-cancel-button]:appearance-none"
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
            <SelectField
              label="البحث بـ"
              options={[
                { value: 'name', label: 'بالاسم' },
                { value: 'code', label: 'بالكود' },
              ]}
              value={searchField}
              onChange={(e) => {
                setSearchField(e.target.value as 'name' | 'code');
                setPage(0);
                setPageCursors({});
              }}
              triggerClassName="min-h-[44px]"
              className="w-full sm:w-[150px]"
            />
            <SelectField
              label="نوع الصنف"
              options={[
                { value: 'all', label: 'كل الأنواع' },
                ...PRODUCT_ITEM_TYPES.map((type) => ({ value: type, label: PRODUCT_ITEM_TYPE_LABELS[type] })),
                { value: 'unclassified', label: 'غير مصنّف' },
              ]}
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
              triggerClassName="min-h-[44px]"
              className="w-full sm:w-[190px]"
            />
          </div>
          <button
            type="button"
            onClick={() => { void refetch(); }}
            aria-label="تحديث القائمة"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary lg:w-auto"
          >
            <RefreshIcon className={cn('h-4 w-4', isLoading && 'animate-spin')} />
            <span>تحديث</span>
          </button>
        </div>
      </section>

      {/* Page-scoped filter notice: the type equality cannot run server-side
          without a composite index that is not deployed, so the filter only
          sees the loaded page. Said out loud rather than implied. */}
      {typeFilter !== 'all' && (
        <p className="rounded-warm-md border border-light-warning/40 bg-light-warning-container px-gutter-md py-gutter-sm font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
          تصفية النوع مطبقة على الصفحة المحمّلة فقط. استخدم البحث أو انتقل بين الصفحات للوصول إلى بقية الأصناف.
        </p>
      )}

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
                تعذّر تحميل قائمة الأصناف والمنتجات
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
          aria-label="جدول الأصناف والمنتجات"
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
              <BoxIcon className="h-10 w-10 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
              <h2 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">
                لا توجد منتجات مطابقة
              </h2>
              <p className="max-w-prose font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                لم يتم العثور على أصناف تطابق عبارة البحث الحالية.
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
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span id="products-page-size" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صفوف لكل صفحة
              </span>
              <select
                aria-labelledby="products-page-size"
                value={pageSize}
                onChange={(e) => table.setPageSize(Number(e.target.value))}
                className="h-9 rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-mono text-warm-mono-sm text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface"
                dir="ltr"
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1">
              <span className="px-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                عرض{' '}
                <bdi dir="ltr" className="font-warm-mono font-semibold">
                  {rows.length === 0 ? '0' : `${rangeFrom}–${rangeTo}`}
                </bdi>{' '}
                صنف
              </span>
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
        title={editingId ? 'تعديل منتج' : 'إضافة منتج'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="الكود (SKU)"
              error={form.formState.errors.code?.message}
              disabled={!!editingId}
              title={editingId ? 'لا يمكن تغيير كود الصنف بعد الإنشاء' : 'يُنشأ تلقائياً، ويمكنك تعديله'}
              {...form.register('code')}
            />
            <SelectField
              label="الفئة"
              options={categoryOptions}
              placeholder="اختر الفئة..."
              error={form.formState.errors.categoryId?.message}
              onSearchChange={setCategorySearch}
              // The untyped list is capped at CATEGORY_PICKER_MAX_LIMIT, so a
              // long category tree was silently presented as if complete.
              hasMore={!!(categorySearch.trim() ? categorySearchQuery.data?.hasMore : categoryMapQuery.data?.hasMore)}
              {...form.register('categoryId')}
            />
          </div>
          {categoryOptionsError && (
            <p role="alert" className="text-sm text-light-error dark:text-dark-error">
              {categoryErrorMessage(categoryOptionsError)}
            </p>
          )}
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField label="الوحدة" options={unitOptions} placeholder="اختر الوحدة..." hint="وحدة التعامل الافتراضية للصنف." error={form.formState.errors.unit?.message} {...form.register('unit')} />
            <TextField label="الباركود" hint="يُستخدم في البحث والاستلام بالمسح الضوئي." error={form.formState.errors.barcode?.message} {...form.register('barcode')} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="سعر الوحدة"
              type="number"
              min={0}
              step="any"
              hint="سعر البيع الافتراضي — يُقترح في عروض الأسعار والفواتير."
              error={form.formState.errors.unitPrice?.message}
              {...form.register('unitPrice', registerNumber)}
            />
            <TextField
              label="تكلفة الوحدة"
              type="number"
              min={0}
              step="any"
              hint="التكلفة المخزنية — تُستخدم في تقييم تسويات الجرد وأوامر الإنتاج."
              error={form.formState.errors.costPrice?.message}
              {...form.register('costPrice', registerNumber)}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField
              label="الوحدة الأساسية للمخزون"
              options={[{ value: '', label: 'نفس الوحدة' }, ...unitOptions]}
              placeholder="اختر الوحدة الأساسية..."
              hint="الوحدة التي يُحتفظ بها المخزون فعلياً. اتركها «نفس الوحدة» إن لم تختلف."
              error={form.formState.errors.baseUnit?.message}
              {...form.register('baseUnit')}
            />
            {supplierApplies ? (
              <SelectField
                label="المورد الافتراضي"
                options={supplierOptions}
                placeholder="بدون مورد"
                error={form.formState.errors.supplierId?.message}
                {...form.register('supplierId')}
              />
            ) : (
              <div className="flex flex-col justify-end">
                <p className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-3 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                  لا يوجد مورد لهذا الصنف — فهو يُنتَج داخل المصنع (نصف مصنّع أو منتج نهائي)، وليس مشترى.
                </p>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Pack size is part of the product model (the BOM cost sheet reads it
                for the per-pack cost) but had no input anywhere, so it could only
                be set by a direct database write. */}
            <TextField
              label="حجم العبوة"
              type="number"
              min={0}
              step="any"
              hint={`بوحدة المنتج (${form.watch('unit') || 'الوحدة'}) — مثال: 0.2 لعبوة 200 جم إذا كانت الوحدة كجم`}
              error={form.formState.errors.packageSize?.message}
              {...form.register('packageSize', registerNumber)}
            />
            <TextField
              label="اسم العبوة"
              placeholder="مثال: عبوة 200 جم"
              error={form.formState.errors.packageUnit?.message}
              {...form.register('packageUnit')}
            />
          </div>
          <fieldset className="rounded-warm border border-light-outline-variant p-4 dark:border-dark-outline-variant">
            <legend className="px-1 text-sm font-medium">تحويلات الوحدات</legend>
            <p className="mb-3 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تُستخدم عند صرف المواد من المخزون. أي بند في قائمة المواد بوحدة تختلف عن وحدة المخزون يجب أن يكون له تحويل هنا، وإلا يُرفض إكمال أمر الإنتاج.
            </p>
            <div className="flex flex-col gap-3">
              {uomFields.map((field, index) => (
                <div key={field.id} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                  <SelectField
                    label="من الوحدة"
                    options={unitOptions}
                    placeholder="اختر الوحدة..."
                    error={form.formState.errors.uomConversions?.[index]?.fromUnit?.message}
                    {...form.register(`uomConversions.${index}.fromUnit`)}
                  />
                  <TextField
                    label="معامل التحويل"
                    type="number"
                    min={0}
                    step="any"
                    error={form.formState.errors.uomConversions?.[index]?.factor?.message}
                    {...form.register(`uomConversions.${index}.factor`, registerNumber)}
                  />
                  <button
                    type="button"
                    onClick={() => removeUom(index)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-warm px-3 text-sm font-medium text-light-error hover:bg-light-error-container/40 dark:text-dark-error dark:hover:bg-dark-error-container/40"
                  >
                    إزالة
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => appendUom({ fromUnit: '', factor: 1 })}
                className="inline-flex min-h-[44px] w-fit items-center justify-center rounded-warm border border-light-outline-variant px-4 text-sm font-medium hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container"
              >
                + إضافة تحويل
              </button>
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField
              label="نوع الصنف"
              options={PRODUCT_ITEM_TYPES.map((type) => ({ value: type, label: PRODUCT_ITEM_TYPE_LABELS[type] }))}
              placeholder="اختر النوع..."
              error={form.formState.errors.itemType?.message}
              hint="مادة خام تُشترى وتُستهلك، نصف مصنّع يُنتج ويُستهلك، منتج نهائي يُنتج ويُباع."
              {...form.register('itemType')}
            />
            <SelectField
              label="فئة الجرد الدوري (ABC)"
              options={[
                { value: '', label: 'بدون تصنيف (تُعامل كـ C)' },
                { value: 'A', label: 'A — جرد متكرر' },
                { value: 'B', label: 'B — جرد متوسط' },
                { value: 'C', label: 'C — جرد متباعد' },
              ]}
              value={form.watch('abcClass') ?? ''}
              onChange={(e) => form.setValue('abcClass', (e.target.value || undefined) as 'A' | 'B' | 'C' | undefined)}
            />
          </div>
          <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
          <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
        </>
      </FormDialog>

      {/* Delete confirm */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المنتج"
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
        title={activeTarget?.isActive ? 'تعطيل المنتج' : 'تفعيل المنتج'}
        description={
          !activeTarget
            ? ''
            : activeTarget.isActive
              ? `سيتم تعطيل المنتج "${activeTarget.name}" (${activeTarget.code}). لن يظهر في قوائم الاختيار بالمخزون والإنتاج، وتبقى بياناته وسجلاته كما هي. يمكن تفعيله لاحقاً.`
              : `سيتم تفعيل المنتج "${activeTarget.name}" (${activeTarget.code}) وسيعود للظهور في قوائم الاختيار. يجب أن تكون فئته نشطة.`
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
        title={detailsProduct?.name ?? 'تفاصيل المنتج'}
        fields={detailsFields}
      />
    </div>
  );
}
