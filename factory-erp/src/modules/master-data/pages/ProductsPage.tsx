import { useState, useEffect, useMemo, useCallback } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useProductList, useProduct, useCreateProduct, useUpdateProduct, useDeleteProduct } from '../../../hooks/useProducts';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useCategoryList } from '../../../hooks/useCategories';
import { productFormSchema, type ProductFormData } from '../../../schemas/productSchema';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { unitOptions } from '../../../components/forms/unitOptions';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { nextCode } from '../../../lib/codeGenerator';
import { registerNumber } from '../../../lib/formNumber';
import type { Product } from '../../../types/firebase/products';

export default function ProductsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('products:write');
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useProductList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: detailsProduct } = useProduct(detailsId);
  const { data: categoriesData } = useCategoryList({ pageSize: 200 });

  const createMutation = useCreateProduct();
  const updateMutation = useUpdateProduct();
  const deleteMutation = useDeleteProduct();

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const categoryOptions = useMemo(() => (categoriesData?.data ?? []).map((c) => ({
    value: c.id,
    label: c.name,
  })), [categoriesData]);

  const categoryMap = useMemo(() => {
    const map: Record<string, string> = {};
    (categoriesData?.data ?? []).forEach((c) => { map[c.id] = c.name; });
    return map;
  }, [categoriesData]);

  const form = useForm<ProductFormData>({
    resolver: zodResolver(productFormSchema),
    defaultValues: { code: '', name: '', categoryId: '', unit: '', abcClass: undefined, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    const autoCode = nextCode((listData?.data ?? []).map((p) => p.code), { prefix: 'PRD' });
    form.reset({ code: autoCode, name: '', categoryId: '', unit: '', abcClass: undefined, description: '', barcode: '', notes: '', packageSize: undefined, packageUnit: '' });
    setFormOpen(true);
  }, [form, listData, setFormOpen]);

  const openEdit = useCallback((prod: Product) => {
    setEditingId(prod.id);
    form.reset({
      code: prod.code,
      name: prod.name,
      categoryId: prod.categoryId,
      unit: prod.unit,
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
        await updateMutation.mutateAsync({ id: editingId, values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم التحديث', description: 'تم تحديث بيانات المنتج بنجاح.' });
      } else {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم الإضافة', description: 'تم إضافة المنتج بنجاح.' });
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت العملية.' });
    }
  }, [form, editingId, user, createMutation, updateMutation, toast, setFormOpen]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    try {
      await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الحذف', description: 'تم حذف المنتج بنجاح.' });
      setDeleteId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل حذف المنتج.' });
    }
  }, [deleteId, user, deleteMutation, toast]);

  const columns = useMemo<ColumnDef<Product>[]>(() => [
    { accessorKey: 'code', header: 'الكود', enableSorting: true },
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    {
      id: 'category',
      header: 'الفئة',
      cell: ({ row }) => categoryMap[row.original.categoryId] ?? row.original.categoryId,
    },
    { accessorKey: 'unit', header: 'الوحدة' },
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
  ], [canWrite, openEdit, categoryMap]);

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    pageCount: listData?.hasMore ? -1 : 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const detailsFields: DetailField[] = detailsProduct ? [
    { label: 'الكود', value: detailsProduct.code },
    { label: 'الاسم', value: detailsProduct.name },
    { label: 'الفئة', value: categoryMap[detailsProduct.categoryId] ?? detailsProduct.categoryId },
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
    ? `سيتم حذف المنتج "${deleteProduct.name}" (${deleteProduct.code}) من فئة "${categoryMap[deleteProduct.categoryId] ?? deleteProduct.categoryId}". قد يكون مستخدماً في خلطات أو مخزون أو طلبات — تحقق قبل الحذف (غير معروض هنا). يمكن استعادته لاحقاً.`
    : 'سيتم حذف هذا المنتج. يمكن استعادته لاحقاً.';

  return (
    <EntityPageLayout
      title="المنتجات"
      description="إدارة كتالوج المنتجات"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">إضافة منتج</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المنتجات..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={editingId ? 'تعديل منتج' : 'إضافة منتج'}
        onSave={handleSave}
        isLoading={mutationLoading}
        size="lg"
      >
        <div className="grid grid-cols-2 gap-4">
          <TextField label="الكود (SKU)" error={form.formState.errors.code?.message} {...form.register('code')} disabled title="يُنشأ تلقائياً" />
          <SelectField label="الفئة" options={categoryOptions} placeholder="اختر الفئة..." error={form.formState.errors.categoryId?.message} {...form.register('categoryId')} />
        </div>
        <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
        <div className="grid grid-cols-2 gap-4">
          <SelectField label="الوحدة" options={unitOptions} placeholder="اختر الوحدة..." error={form.formState.errors.unit?.message} {...form.register('unit')} />
          <TextField label="الباركود" error={form.formState.errors.barcode?.message} {...form.register('barcode')} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <TextField label="حجم العبوة (بنفس وحدة المنتج — فارغ بدون عبوة)" type="number" min={0} step="any" error={form.formState.errors.packageSize?.message} {...form.register('packageSize', registerNumber)} />
          <TextField label="اسم العبوة" placeholder="مثال: عبوة ٢٠٠ جرام" error={form.formState.errors.packageUnit?.message} {...form.register('packageUnit')} />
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
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المنتج"
        description={deleteDescription}
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsProduct?.name ?? 'تفاصيل المنتج'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
