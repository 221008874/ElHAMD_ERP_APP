'use client';

import { type ReactNode, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DataTable } from '../data-table/DataTable';
import { TableToolbar } from '../data-table/TableToolbar';
import { PaginationControls } from '../data-table/PaginationControls';
import { EntityPageLayout } from '../layout/EntityPageLayout';
import { FormDialog } from '../feedback/FormDialog';
import { ConfirmDialog } from '../feedback/ConfirmDialog';
import type { Table as TanStackTable } from '@tanstack/react-table';

export interface ConfirmActionConfig {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  variant?: 'default' | 'destructive';
  onConfirm: () => void;
  onClose: () => void;
  isLoading?: boolean;
  /** Extra confirm-disable reason (e.g. failed pre-submit gate). */
  confirmDisabled?: boolean;
  children?: ReactNode;
}

interface PageTemplateProps<TData> {
  title: string;
  description?: string;
  actions?: ReactNode;
  createLabel?: string;
  dialogTitle?: string;
  canCreate?: boolean;
  createOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateOpen?: () => void;
  onSave?: () => void;
  createLoading?: boolean;
  createError?: string | null;
  createChildren: ReactNode;
  createSize?: 'sm' | 'md' | 'lg';
  confirmOpen?: boolean;
  confirmTitle?: string;
  confirmDescription?: string;
  confirmLabel?: string;
  confirmVariant?: 'default' | 'destructive';
  onConfirm?: () => void;
  confirmLoading?: boolean;
  onConfirmClose?: () => void;
  confirmations?: ConfirmActionConfig[];
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  statusFilter?: string;
  onStatusChange?: (value: string) => void;
  statusOptions?: Array<{ value: string; label: string }>;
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
  extra?: ReactNode;
  enableColumnResizing?: boolean;
}

export function PageTemplate<TData>({
  title,
  description,
  actions,
  createLabel = 'إنشاء',
  dialogTitle = createLabel,
  canCreate = false,
  createOpen,
  onOpenChange,
  onCreateOpen,
  onSave,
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
  onConfirmClose,
  confirmations,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'بحث...',
  statusFilter,
  onStatusChange,
  statusOptions,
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
  extra,
  enableColumnResizing = false,
}: PageTemplateProps<TData>) {
  const [searchParams, setSearchParams] = useSearchParams();
  const createRequested = searchParams.get('create') === '1';

  const clearCreateParam = () => {
    setSearchParams(
      (prev) => {
        if (!prev.has('create')) return prev;
        const cleaned = new URLSearchParams(prev);
        cleaned.delete('create');
        return cleaned;
      },
      { replace: true },
    );
  };

  const handleCreateOpenChange = (open: boolean) => {
    if (!open) clearCreateParam();
    onOpenChange(open);
  };

  // Deep link (quick-create FAB, dashboard): ?create=1 opens the same create
  // dialog as the page's own create button, then the param is consumed.
  useEffect(() => {
    if (createRequested && canCreate && !createOpen) {
      onCreateOpen?.();
      onOpenChange(true);
      clearCreateParam();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequested, canCreate]);

  return (
    <EntityPageLayout
      title={title}
      description={description}
      actions={
        <>
          {actions}
          {canCreate && (
            <button
              onClick={() => { onCreateOpen?.(); handleCreateOpenChange(true); }}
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
        enableColumnResizing={enableColumnResizing}
      />
      <PaginationControls
        pageIndex={pageIndex}
        pageCount={pageCount}
        totalItems={totalItems}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange ?? (() => {})}
      />

      <FormDialog
        open={createOpen}
        onOpenChange={handleCreateOpenChange}
        title={dialogTitle}
        onSave={onSave}
        isLoading={createLoading}
        error={createError}
        size={createSize}
      >
        {createChildren}
      </FormDialog>

      {confirmOpen && confirmTitle && onConfirm && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={onConfirmClose ?? (() => {})}
          title={confirmTitle}
          description={confirmDescription ?? ''}
          confirmLabel={confirmLabel}
          variant={confirmVariant}
          onConfirm={onConfirm}
          isLoading={confirmLoading}
        />
      )}

      {confirmations?.map((c, i) => (
        <ConfirmDialog
          key={i}
          open={c.open}
          onOpenChange={c.onClose}
          title={c.title}
          description={c.description ?? ''}
          confirmLabel={c.confirmLabel}
          variant={c.variant}
          onConfirm={c.onConfirm}
          isLoading={c.isLoading}
          confirmDisabled={c.confirmDisabled}
        >
          {c.children}
        </ConfirmDialog>
      ))}

      {extra}
    </EntityPageLayout>
  );
}
