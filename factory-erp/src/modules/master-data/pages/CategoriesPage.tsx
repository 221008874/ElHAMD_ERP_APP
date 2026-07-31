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
import { useCategoryList, useCategory, useCreateCategory, useUpdateCategory, useDeleteCategory } from '../../../hooks/useCategories';
import { categoryFormSchema, type CategoryFormData } from '../../../schemas/categorySchema';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import type { Category } from '../../../types/firebase/categories';

export default function CategoriesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('categories:write');

  const { data: listData, isLoading, error, refetch } = useCategoryList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
  });

  const { data: _editingCategory } = useCategory(editingId);
  const { data: detailsCategory } = useCategory(detailsId);

  const createMutation = useCreateCategory();
  const updateMutation = useUpdateCategory();
  const deleteMutation = useDeleteCategory();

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

  const handleSave = useCallback(async () => {
    const valid = await form.trigger();
    if (!valid) return;
    const values = form.getValues();
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';

    if (editingId) {
      await updateMutation.mutateAsync({ id: editingId, values: values as unknown as Record<string, unknown>, userId, userEmail });
    } else {
      await createMutation.mutateAsync({ values: { ...values, isActive: true } as unknown as Record<string, unknown>, userId, userEmail });
    }
    setFormOpen(false);
    setEditingId(null);
  }, [form, editingId, user, createMutation, updateMutation]);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    await deleteMutation.mutateAsync({ id: deleteId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
    setDeleteId(null);
  }, [deleteId, user, deleteMutation]);

  const columns = useMemo<ColumnDef<Category>[]>(() => [
    { accessorKey: 'name', header: 'ط§ظ„ط§ط³ظ…', enableSorting: true },
    {
      id: 'description',
      header: 'ط§ظ„ظˆطµظپ',
      cell: ({ row }) => row.original.description ?? '-',
    },
    {
      id: 'status',
      header: 'ط§ظ„ط­ط§ظ„ط©',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <button onClick={() => setDetailsId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            ط¹ط±ط¶
          </button>
          {canWrite && (
            <>
              <button onClick={() => openEdit(row.original)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                طھط¹ط¯ظٹظ„
              </button>
              <button onClick={() => setDeleteId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                ط­ط°ظپ
              </button>
            </>
          )}
        </div>
      ),
    },
  ], [canWrite, openEdit]);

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

  const detailsFields: DetailField[] = detailsCategory ? [
    { label: 'ط§ظ„ط§ط³ظ…', value: detailsCategory.name },
    { label: 'ط§ظ„ظˆطµظپ', value: detailsCategory.description ?? '-' },
    { label: 'ط§ظ„ط­ط§ظ„ط©', value: <StatusBadge status={detailsCategory.isActive ? 'active' : 'inactive'} /> },
    { label: 'ط£ظ†ط´ط¦ ظپظٹ', value: detailsCategory.createdAt?.toDate?.()?.toLocaleDateString() ?? '-' },
    { label: 'ط¢ط®ط± طھط­ط¯ظٹط«', value: detailsCategory.updatedAt?.toDate?.()?.toLocaleDateString() ?? '-' },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <PageTemplate<Category>
      title="ط§ظ„ظپط¦ط§طھ"
      description="ط¥ط¯ط§ط±ط© ظپط¦ط§طھ ط§ظ„ظ…ظ†طھط¬ط§طھ"
      createLabel="ط¥ط¶ط§ظپط© ظپط¦ط©"
      dialogTitle={editingId ? 'طھط¹ط¯ظٹظ„ ظپط¦ط©' : 'ط¥ط¶ط§ظپط© ظپط¦ط©'}
      canCreate={canWrite}
      createOpen={formOpen}
      onOpenChange={setFormOpen}
      onCreateOpen={openCreate}
      onSave={handleSave}
      createLoading={mutationLoading}
      createChildren={
        <>
          <TextField label="ط§ظ„ط§ط³ظ…" error={form.formState.errors.name?.message} {...form.register('name')} />
          <TextAreaField label="ط§ظ„ظˆطµظپ" error={form.formState.errors.description?.message} {...form.register('description')} />
        </>
      }
      confirmOpen={!!deleteId}
      confirmTitle="ط­ط°ظپ ط§ظ„ظپط¦ط©"
      confirmDescription="ط³ظٹطھظ… ط­ط°ظپ ظ‡ط°ظ‡ ط§ظ„ظپط¦ط©. ظٹظ…ظƒظ† ط§ط³طھط¹ط§ط¯طھظ‡ط§ ظ„ط§ط­ظ‚ط§ظ‹."
      confirmLabel="ط­ط°ظپ"
      confirmVariant="destructive"
      onConfirm={handleDelete}
      confirmLoading={deleteMutation.isPending}
      onConfirmClose={() => setDeleteId(null)}
      searchValue={search}
      onSearchChange={handleSearch}
      searchPlaceholder="ط¨ط­ط« ظپظٹ ط§ظ„ظپط¦ط§طھ..."
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={page}
      pageCount={pageCount}
      pageSize={pageSize}
      onPageChange={setPage}
      extra={
        <DetailsDrawer
          open={!!detailsId}
          onOpenChange={() => setDetailsId(null)}
          title={detailsCategory?.name ?? 'طھظپط§طµظٹظ„ ط§ظ„ظپط¦ط©'}
          fields={detailsFields}
        />
      }
    />
  );
}
