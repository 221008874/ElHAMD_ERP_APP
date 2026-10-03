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
import { useCategoryList, useCategory, useCreateCategory, useUpdateCategory, useDeleteCategory } from '../../../hooks/useCategories';
import { categoryFormSchema, type CategoryFormData } from '../../../schemas/categorySchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { arDate } from '../../../lib/arLocale';
import type { Category } from '../../../types/firebase/categories';

import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';

export default function CategoriesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('categories:write');

  const { data: listData, isLoading, error, refetch } = useCategoryList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsCategory } = useCategory(detailsId);

  const createMutation = useCreateCategory();
  const updateMutation = useUpdateCategory();
  const deleteMutation = useDeleteCategory();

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
    defaultValues: { name: '', description: '' },
  });

  const openCreate = useCallback(() => {
    setEditingId(null);
    form.reset({ name: '', description: '' });
    setFormOpen(true);
  }, [form]);

  const openEdit = useCallback((cat: Category) => {
    setEditingId(cat.id);
    form.reset({ name: cat.name, description: cat.description ?? '' });
    setFormOpen(true);
  }, [form]);

  const { toast } = useToast();

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';

    if (editingId) {
      try {
        await updateMutation.mutateAsync({ id: editingId, values: values as unknown as Record<string, unknown>, userId, userEmail });
        toast({ type: 'success', title: 'تم الحفظ', description: `تم تحديث الفئة "${values.name}" بنجاح.` });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل حفظ الفئة.' }) });
        return;
      }
    } else {
      try {
        await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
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

  const columns = useMemo<ColumnDef<Category>[]>(() => [
    { accessorKey: 'name', header: 'الاسم', enableSorting: true },
    {
      id: 'description',
      header: 'الوصف',
      // E7: a free-text column with no width bound lets ONE long description
      // set the width of the whole table. `block` + `max-w` + `truncate` on the
      // container (a `truncate`d inline `<span>` inside an auto-layout `<td>`
      // never engages) and `title` (D5) to keep the full text recoverable.
      cell: ({ row }) => {
        const description = row.original.description ?? '';
        if (!description) return '-';
        return <span title={description} className="block max-w-[220px] truncate">{description}</span>;
      },
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      // E3: three inline `h-8` text buttons ≈150px in a non-wrapping row → the
      // shared, portalled `ActionsMenu` (one 40px trigger, one menu item each).
      cell: ({ row }) => {
        const category = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض التفاصيل', onClick: () => setDetailsId(category.id) },
        ];
        if (canWrite) {
          items.push({ label: 'تعديل', onClick: () => openEdit(category) });
          items.push({ label: 'حذف', onClick: () => setDeleteId(category.id), variant: 'destructive' });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, openEdit]);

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

  const detailsFields: DetailField[] = detailsCategory ? [
    { label: 'الاسم', value: detailsCategory.name },
    { label: 'الوصف', value: detailsCategory.description ?? '-' },
    { label: 'الحالة', value: <StatusBadge status={detailsCategory.isActive ? 'active' : 'inactive'} /> },
    { label: 'أنشئ في', value: arDate(detailsCategory.createdAt, '-') },
    { label: 'آخر تحديث', value: arDate(detailsCategory.updatedAt, '-') },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  // Display-only: name the record + usage consequence. Product-usage count is
  // NOT loaded on this page (blocked: would need a products-by-categoryId
  // query), so the dialog states that explicitly instead of implying a check.
  const deleteCategory = (listData?.data ?? []).find((c) => c.id === deleteId) ?? null;
  const deleteDescription = deleteCategory
    ? `سيتم حذف الفئة "${deleteCategory.name}". قد تكون هذه الفئة مستخدمة في منتجات — تحقق من صفحة المنتجات قبل الحذف (عدد المنتجات المرتبطة غير معروض هنا). يمكن استعادتها لاحقاً.`
    : 'سيتم حذف هذه الفئة. يمكن استعادتها لاحقاً.';

  return (
    <PageTemplate<Category>
      title="الفئات"
      description="إدارة فئات المنتجات"
      createLabel="إضافة فئة"
      dialogTitle={editingId ? 'تعديل فئة' : 'إضافة فئة'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <TextField label="الاسم" error={form.formState.errors.name?.message} {...form.register('name')} />
          <TextAreaField label="الوصف" error={form.formState.errors.description?.message} {...form.register('description')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="حذف الفئة"
      confirmDescription={deleteDescription}
      confirmLabel="حذف"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="بحث في الفئات..."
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
          title={detailsCategory?.name ?? 'تفاصيل الفئة'}
          fields={detailsFields}
        />
      }
    />
  );
}
