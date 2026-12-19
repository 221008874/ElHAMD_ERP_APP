import { useState, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
  type PaginationState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList, useProduct, useCreateProduct, useUpdateProduct, useDeleteProduct } from '../../../hooks/useProducts';
import { useCategory, useCategoryOptions } from '../../../hooks/useCategories';
import { CATEGORY_PICKER_MAX_LIMIT, CATEGORY_PICKER_PAGE_LIMIT } from '../../../services/CategoriesService';
import { productFormSchema, type ProductFormData } from '../../../schemas/productSchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { isCodeTakenError, nextCode } from '../../../lib/codeGenerator';
import { translateError } from '../../../lib/surfaceError';
import { registerNumber } from '../../../lib/formNumber';
import type { Product } from '../../../types/firebase/products';
import { toUserMessage } from '../../../lib/errorMessages';
import { fmtCurrency } from '../../../lib/arLocale';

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
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [categorySearch, setCategorySearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('products:write');
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useProductList({
    search: search || undefined,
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
    defaultValues: { code: '', name: '', categoryId: '', unit: '', abcClass: undefined, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' },
  });

  const selectedCategoryId = form.watch('categoryId') || null;
  const { data: selectedCategory } = useCategory(selectedCategoryId);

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

  const openCreate = useCallback(() => {
    setEditingId(null);
    setCategorySearch('');
    const autoCode = nextCode((listData?.data ?? []).map((p) => p.code), { prefix: 'PRD' });
    form.reset({ code: autoCode, name: '', categoryId: '', unit: '', abcClass: undefined, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' });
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
      unitPrice: prod.unitPrice,
      costPrice: prod.costPrice,
      abcClass: prod.abcClass,
      description: prod.description ?? '',
      barcode: prod.barcode ?? '',
      notes: prod.notes ?? '',
      packageSize: prod.packageSize,
      packageUnit: prod.packageUnit ?? '',
    });
    setFormOpen(true);
  }, [form, setFormOpen]);

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      if (editingId) {
        await updateMutation.mutateAsync({ id: editingId, values: values as unknown as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم التحديث', description: 'تم تحديث بيانات المنتج بنجاح.' });
      } else {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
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

  const columns = useMemo<ColumnDef<Product>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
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
      accessorKey: 'unitPrice',
      header: 'سعر الوحدة',
      enableSorting: true,
      cell: ({ row }) => (
        <span className="block whitespace-nowrap text-end tabular-nums">{fmtCurrency(row.original.unitPrice)} ج.م</span>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap hidden md:table-cell' },
    },
    {
      accessorKey: 'costPrice',
      header: 'التكلفة',
      cell: ({ row }) => (
        <span className="block whitespace-nowrap text-end tabular-nums">{fmtCurrency(row.original.costPrice)} ج.م</span>
      ),
      meta: { className: 'text-end tabular-nums whitespace-nowrap hidden lg:table-cell' },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const prod = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(prod.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(prod) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(prod.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit, categoryLabelOf]);

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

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

  const detailsFields: DetailField[] = detailsProduct ? [
    { label: 'الكود', value: detailsProduct.code },
    { label: 'الاسم', value: detailsProduct.name },
    { label: 'الفئة', value: categoryLabelOf(detailsProduct.categoryId).label },
    { label: 'الوحدة', value: detailsProduct.unit },
    { label: 'فئة ABC', value: detailsProduct.abcClass ?? 'C (افتراضي)' },
    { label: 'الوصف', value: detailsProduct.description ?? '-' },
    { label: 'ملاحظات', value: detailsProduct.notes ?? '-' },
    { label: 'الباركود', value: detailsProduct.barcode ?? '-' },
    { label: 'حجم العبوة', value: detailsProduct.packageSize != null ? `${detailsProduct.packageSize} ${detailsProduct.unit}${detailsProduct.packageUnit ? ` (${detailsProduct.packageUnit})` : ''}` : '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsProduct.isActive ? 'active' : 'inactive'} /> },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // Display-only: name + category context + consequence. BOM/stock/order
  // usage is NOT loaded on this page (blocked: no BOM, stock, or order query
  // here), so the dialog states that explicitly instead of implying a check.
  const deleteProduct = (listData?.data ?? []).find((p) => p.id === deleteId) ?? null;
  const deleteDescription = deleteProduct
    ? `سيتم حذف المنتج "${deleteProduct.name}" (${deleteProduct.code}) من فئة "${categoryLabelOf(deleteProduct.categoryId).label}". قد يكون مستخدماً في خلطات أو مخزون أو طلبات — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المنتج. يمكن استعادته لاحقاً.';

  return (
    <PageTemplate<Product>
      title="الأصناف والمنتجات"
      description="إدارة المواد الخام، نصف المصنعة، والمنتجات النهائية مع تتبع التكلفة وحدود الطلب."
      createLabel="إضافة صنف جديد"
      dialogTitle={editingId ? 'تعديل منتج' : 'إضافة منتج'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createSize="lg"
      createChildren={
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="الكود (SKU)" error={form.formState.errors.code?.message} {...form.register('code')} title="يُنشأ تلقائياً، ويمكنك تعديله" />
            <SelectField
              label="الفئة"
              options={categoryOptions}
              placeholder="اختر الفئة..."
              error={form.formState.errors.categoryId?.message}
              onSearchChange={setCategorySearch}
              // The untyped list is capped at CATEGORY_PICKER_MAX_LIMIT, so a
              // long category tree was silently presented as if complete.
              hasMore={!!categoryMapQuery.data?.hasMore}
              {...form.register('categoryId')}
            />
          </div>
          {categoryOptionsError && (
            <p role="alert" className="text-sm text-destructive">
              {categoryErrorMessage(categoryOptionsError)}
            </p>
          )}
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SelectField label="الوحدة" options={unitOptions} placeholder="اختر الوحدة..." error={form.formState.errors.unit?.message} {...form.register('unit')} />
            <TextField label="الباركود" error={form.formState.errors.barcode?.message} {...form.register('barcode')} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="سعر الوحدة" type="number" min={0} step="any" error={form.formState.errors.unitPrice?.message} {...form.register('unitPrice', registerNumber)} />
            <TextField label="تكلفة الوحدة" type="number" min={0} step="any" error={form.formState.errors.costPrice?.message} {...form.register('costPrice', registerNumber)} />
          </div>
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
          <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
          <TextAreaField label="ملاحظات" error={form.formState.errors.notes?.message} {...form.register('notes')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف المنتج"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في المنتجات..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={(pageIndex) => table.setPageIndex(pageIndex)}
      onPageSizeChange={(size) => table.setPageSize(size)}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsProduct?.name ?? 'تفاصيل المنتج'}
          fields={detailsFields}
        />
      }
    />
  );
}
