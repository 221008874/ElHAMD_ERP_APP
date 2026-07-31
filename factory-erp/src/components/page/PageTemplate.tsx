'use client';

import { type ReactNode, useState, useCallback, useMemo } from 'react';
import { DataTable } from '../data-table/DataTable';
import { TableToolbar } from '../data-table/TableToolbar';
import { PaginationControls } from '../data-table/PaginationControls';
import { EntityPageLayout } from '../layout/EntityPageLayout';
import { FormDialog } from '../feedback/FormDialog';
import { ConfirmDialog } from '../feedback/ConfirmDialog';
import type { TanStackTable } from '@tanstack/react-table';
import type { ColumnDef } from '@tanstack/react-table';

interface PageTemplateProps<TData> {
  title: string;
  description?: string;
  createLabel?: string;
  canCreate?: boolean;
  onCreateOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateSave?: () => void;
  createLoading?: boolean;
  createError?: string | null;
  createChildren: ReactNode;
  createSize?: 'sm' | 'md' | 'lg';
  confirmOpen?: boolean | null;
  confirmTitle?: string;
  confirmDescription?: string;
  confirmLabel?: string;
  confirmVariant?: 'default' | 'destructive';
  onConfirm?: () => void;
  confirmLoading?: boolean;
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  statusFilter?: string;
  onStatusChange?: (value: string) => void;
  statusOptions?: Array<{ value: string; label: string }>;
  columns: ColumnDef<TData>[];
  table: TanStackTable<TData>;
  isLoading: boolean;
  error?: Error | null;
  onRefresh?: () => void;
  emptyMessage?: string;
  pageIndex: number;
  pageCount: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  totalItems?: number;
  actions?: ReactNode;
}

export function PageTemplate<TData>({
  title,
  description,
  createLabel = 'إنشاء',
  canCreate = false,
  onCreateOpen,
  onOpenChange,
  onCreateSave,
  createLoading,
  createError,
  createChildren,
  createSize = 'lg',
  confirmOpen,
  confirmTitle,
  confirmDescription,
  confirmLabel = 'تأكيد',
  confirmVariant = 'default',
  onConfirm,
  confirmLoading,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'بحث...',
  statusFilter,
  onStatusChange,
  statusOptions,
  columns,
  table,
  isLoading,
  error,
  onRefresh,
  emptyMessage = 'لا توجد سجلات',
  pageIndex,
  pageCount,
  pageSize,
  onPageChange,
  onPageSizeChange,
  totalItems = -1,
  actions,
}: PageTemplateProps<TData>) {
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<string | null>(null);

  const handleActionConfirm = useCallback(() => {
    onConfirm?.();
    setActionId(null);
    setActionType(null);
  }, [onConfirm]);

  return (
    <EntityPageLayout
      title={title}
      description={description}
      actions={
        <>
          {actions}
          {canCreate && (
            <button
              onClick={() => onOpenChange(true)}
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {createLabel}
            </button>
          )}
        </>
      }
    >
      <TableToolbar
        searchValue={searchValue}
        onSearchChange={onSearchChange}
        searchPlaceholder={searchPlaceholder}
      >
        {statusOptions && onStatusChange && (
          <select
            value={statusFilter ?? ''}
            onChange={(e) => { onStatusChange(e.target.value); }}
            className="rounded-md border bg-background px-3 py-1.5 text-sm"
          >
            <option value="">جميع الحالات</option>
            {statusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        )}
      </TableToolbar>
      <DataTable
        table={table}
        isLoading={isLoading}
        error={error instanceof Error ? error : null}
        onRefresh={onRefresh}
        emptyMessage={emptyMessage}
      />
      <PaginationControls
        pageIndex={pageIndex}
        pageCount={pageCount}
        totalItems={totalItems}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange ?? (() => {})}
      />

      {createChildren && (
        <FormDialog
          open={onCreateOpen}
          onOpenChange={onOpenChange}
          title={createLabel}
          onSave={onCreateSave}
          isLoading={createLoading}
          error={createError}
          size={createSize}
        >
          {createChildren}
        </FormDialog>
      )}

      {confirmOpen && confirmTitle && onConfirm && (
        <ConfirmDialog
          open={!!confirmOpen}
          onOpenChange={() => { setActionId(null); setActionType(null); }}
          title={confirmTitle}
          description={confirmDescription ?? ''}
          confirmLabel={confirmLabel}
          variant={confirmVariant}
          onConfirm={handleActionConfirm}
          isLoading={confirmLoading}
        />
      )}
    </EntityPageLayout>
  );
}
