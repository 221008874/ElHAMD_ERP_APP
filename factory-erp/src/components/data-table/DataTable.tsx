import { flexRender, type Table as TanStackTable } from '@tanstack/react-table';
import { cn } from '../../lib/utils';
import { TableSkeleton } from '../feedback/Skeleton';
import { EmptyState } from '../feedback/EmptyState';
import { useEffect, type DOMAttributes } from 'react';

interface ColumnResizeApi {
  getColumnResizeState?: () => Record<string, number>;
  getColumnResizeHandlers?: () => { headerResizeHandle: Record<string, DOMAttributes<HTMLDivElement>> };
}

interface DataTableProps<TData> {
  table: TanStackTable<TData>;
  isLoading?: boolean;
  error?: Error | null;
  emptyMessage?: string;
  onRefresh?: () => void;
  ariaLabel?: string;
  // Column resizing (optional)
  enableColumnResizing?: boolean;
  onColumnResizingChange?: (sizes: Record<string, number>) => void;
}

export function DataTable<TData>({
  table,
  isLoading,
  error,
  emptyMessage = 'لا توجد سجلات',
  onRefresh,
  ariaLabel = 'جدول البيانات',
  enableColumnResizing = false,
  onColumnResizingChange,
}: DataTableProps<TData>) {
  // Column resizing state (only initialized when enabled)
  const resizeTable = table as unknown as ColumnResizeApi;
  const columnResizeState = enableColumnResizing && typeof resizeTable.getColumnResizeState === 'function' ? resizeTable.getColumnResizeState() : undefined;
  const columnResizeHandlers = enableColumnResizing && typeof resizeTable.getColumnResizeHandlers === 'function' ? resizeTable.getColumnResizeHandlers() : undefined;

  // Sync column resizing changes to parent
  useEffect(() => {
    if (enableColumnResizing && onColumnResizingChange && columnResizeState) {
      onColumnResizingChange(columnResizeState);
    }
  }, [enableColumnResizing, onColumnResizingChange, columnResizeState]);

  if (isLoading) {
    const cols = table.getAllColumns().length || 4;
    return <TableSkeleton rows={5} cols={cols} />;
  }

  if (error) {
    return (
      <div role="alert" className="flex flex-col items-center justify-center py-16 text-center">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="32"
          height="32"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="mb-4 text-destructive"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <h3 className="text-lg font-medium">خطأ في تحميل البيانات</h3>
        <p className="mt-1 text-sm text-muted-foreground max-w-sm">{error.message}</p>
        {onRefresh && (
          <button
            onClick={onRefresh}
            className="mt-4 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            حاول مرة أخرى
          </button>
        )}
      </div>
    );
  }

  const rows = table.getRowModel().rows;

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="48"
            height="48"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
          </svg>
        }
        title={emptyMessage}
      />
    );
  }

  return (
    <div className="rounded-xl border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full caption-bottom text-sm" aria-label={ariaLabel}>
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id} className="border-b bg-muted/50 transition-colors">
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                  const headerContent = (
                    <span className="flex items-center gap-1">
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                      {{
                        asc: (
                          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ms-1">
                            <polyline points="18 15 12 9 6 15" />
                          </svg>
                        ),
                        desc: (
                          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ms-1">
                            <polyline points="6 9 12 15 18 9" />
                          </svg>
                        ),
                      }[header.column.getIsSorted() as string] ?? null}
                    </span>
                  );
                  // Column resize handle
                  const resizeHandle = enableColumnResizing && columnResizeHandlers ? (
                    <div
                      {...columnResizeHandlers.headerResizeHandle[header.id]!}
                      className="absolute end-0 top-0 h-full w-1 cursor-col-resize hover:bg-primary/50 transition-colors"
                      aria-label={`تغيير عرض عمود ${header.column.columnDef.header}`}
                    />
                  ) : null;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                      className={cn(
                        'h-12 px-4 text-start align-middle font-semibold text-muted-foreground relative',
                        metaClass,
                        enableColumnResizing && 'pr-4',
                      )}
                    >
                      {canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="cursor-pointer select-none rounded hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {headerContent}
                        </button>
                      ) : (
                        headerContent
                      )}
                      {resizeHandle}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-b transition-colors hover:bg-primary/5 data-[state=selected]:bg-muted last:border-b-0"
              >
                {row.getVisibleCells().map((cell) => {
                  const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                  return (
                    <td key={cell.id} className={cn('p-4 align-middle', metaClass)}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
