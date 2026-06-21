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
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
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
    { accessorKey: 'name', header: 'Name', enableSorting: true },
    {
      id: 'description',
      header: 'Description',
      cell: ({ row }) => row.original.description ?? '-',
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <div className="flex justify-end gap-2">
          <button onClick={() => setDetailsId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            View
          </button>
          {canWrite && (
            <>
              <button onClick={() => openEdit(row.original)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Edit
              </button>
              <button onClick={() => setDeleteId(row.original.id)} className="inline-flex h-8 items-center justify-center rounded-md px-2 text-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Delete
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
    { label: 'Name', value: detailsCategory.name },
    { label: 'Description', value: detailsCategory.description ?? '-' },
    { label: 'Status', value: <StatusBadge status={detailsCategory.isActive ? 'active' : 'inactive'} /> },
    { label: 'Created', value: detailsCategory.createdAt?.toDate?.()?.toLocaleDateString() ?? '-' },
    { label: 'Updated', value: detailsCategory.updatedAt?.toDate?.()?.toLocaleDateString() ?? '-' },
  ] : [];

  const mutationLoading = createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;

  return (
    <EntityPageLayout
      title="Categories"
      description="Manage product categories"
      actions={canWrite ? <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Add Category</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="Search categories..." />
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
        title={editingId ? 'Edit Category' : 'Add Category'}
        onSave={handleSave}
        isLoading={mutationLoading}
      >
        <TextField label="Name" error={form.formState.errors.name?.message} {...form.register('name')} />
        <TextAreaField label="Description" error={form.formState.errors.description?.message} {...form.register('description')} />
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="Delete Category"
        description="This will soft-delete this category. It can be restored later."
        variant="destructive"
        confirmLabel="Delete"
        onConfirm={handleDelete}
        isLoading={deleteMutation.isPending}
      />

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsCategory?.name ?? 'Category Details'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
