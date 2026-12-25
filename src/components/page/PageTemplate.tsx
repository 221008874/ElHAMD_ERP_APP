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
  /** Rendered above the toolbar, inside the page body (e.g. section tabs). */
  headerExtra?: ReactNode;
  /**
   * Stacked card list for phones (the Stitch mobile variants). Rendered below
   * `md` in place of the table; the table takes over from `md` up.
   */
  mobileList?: ReactNode;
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
  headerExtra,
  mobileList,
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

  // One create button shared by the page header and the empty state: the same
  // action with the same label, so the two can never drift apart.
  const createButton = canCreate ? (
    /* `whitespace-nowrap`: `createLabel` is caller-supplied Arabic
       ("إنشاء أمر شراء"), and `PageHeader`'s action row cannot wrap, so
       a long label used to break mid-word INSIDE the button. */
    <button
      onClick={() => { onCreateOpen?.(); handleCreateOpenChange(true); }}
      className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-warm bg-light-primary dark:bg-dark-primary px-4 text-label-lg text-light-on-primary dark:text-dark-on-primary transition-colors hover:bg-light-primary-container dark:hover:bg-dark-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {createLabel}
    </button>
  ) : null;

  return (
    <EntityPageLayout
      title={title}
      description={description}
      actions={
        <>
          {actions}
          {createButton}
        </>
      }
    >
      {/*
        `min-w-0` wrapper around the toolbar, the table and the pagination.

        These three were bare siblings in an unsized wrapper, so a wide filter
        group sized the whole block and pushed the table past the content area,
        giving the PAGE a horizontal scrollbar. `min-w-0` lets this column
        shrink so the table's own `overflow-x-auto` owns the horizontal
        overflow — the only element that should scroll sideways.
      */}
      {headerExtra}
      <div className="min-w-0">
        <TableToolbar
          searchValue={searchValue}
          onSearchChange={onSearchChange}
          searchPlaceholder={searchPlaceholder}
        >
          {statusOptions && onStatusChange && (
            /*
              Deliberately a NATIVE `<select>`, not a `SelectField`: this filter
              is a 2–6 option toolbar control with no search, and swapping it
              would change its registration and behaviour. Only the presentation
              is fixed:

                `h-9 min-w-[8rem] whitespace-nowrap` — the raw control was ~34px
                (`py-1.5 text-sm` only) and sat in the same toolbar row as the
                36px search input, so the two were visibly mis-aligned; `min-w`
                stops a long Arabic option from squeezing it to an unreadable
                width, and `whitespace-nowrap` stops the chosen value wrapping.

                `aria-label` — the control had NO accessible name at all (an
                unlabelled `<select>` announces only its selected value), so a
                screen-reader user heard "جميع الحالات" with no indication of
                what it filtered.
            */
            <select
              value={statusFilter ?? ''}
              onChange={(e) => { onStatusChange(e.target.value); }}
              aria-label="تصفية بالحالة"
              className="h-9 min-w-[8rem] whitespace-nowrap rounded-warm border bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm"
            >
              <option value="">جميع الحالات</option>
              {statusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          )}
        </TableToolbar>
        {mobileList ? (
          <>
            <div className="md:hidden">{mobileList}</div>
            <div className="hidden md:block">
              <DataTable
                table={table}
                isLoading={isLoading}
                error={error instanceof Error ? error : null}
                onRefresh={onRefresh}
                emptyMessage={emptyMessage}
                emptyAction={createButton}
                enableColumnResizing={enableColumnResizing}
              />
            </div>
          </>
        ) : (
          <DataTable
            table={table}
            isLoading={isLoading}
            error={error instanceof Error ? error : null}
            onRefresh={onRefresh}
            emptyMessage={emptyMessage}
            emptyAction={createButton}
            enableColumnResizing={enableColumnResizing}
          />
        )}
        <PaginationControls
          pageIndex={pageIndex}
          pageCount={pageCount}
          totalItems={totalItems}
          pageSize={pageSize}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange ?? (() => {})}
        />
      </div>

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
          // `key={c.title + i}`, not `key={i}`. `confirmations` is a
          // state-bearing array: each entry owns open/loading state, and a
          // page removes entries as their dialogs close. Keying by array index
          // meant removing entry 0 RE-USED entry 1's mounted dialog — React
          // reuses the component instance at the same index, so the wrong
          // title/handler/description were briefly shown and the wrong
          // `onConfirm` could fire. The title is caller-authored per action;
          // appending the index keeps the key unique when a page shows two
          // confirms with the same title.
          key={`${c.title}-${i}`}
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
