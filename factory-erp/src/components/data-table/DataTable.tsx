import { flexRender, type Table as TanStackTable } from '@tanstack/react-table';
import { cn } from '../../lib/utils';
import { TableSkeleton } from '../feedback/Skeleton';
import { EmptyState } from '../feedback/EmptyState';
import { useEffect, useState, type DOMAttributes } from 'react';

/**
 * How long the skeleton may animate before the table admits it cannot load.
 *
 * A Firestore `onSnapshot` that is offline against an EMPTY cache neither
 * resolves nor rejects — it simply never fires. TanStack Query therefore stays
 * `pending` forever, `retry` never triggers because nothing was rejected, and
 * the `error` branch below is unreachable in exactly that scenario. The user
 * saw a spinner with no way to tell whether the app was working.
 *
 * 15s is long enough that a genuinely slow first load (cold Firestore stream,
 * a big collection) still shows the skeleton rather than a premature error, and
 * short enough that a stuck read is reported instead of hanging.
 */
const LOADING_TIMEOUT_MS = 15_000;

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

  // Lifts the skeleton to the error state once the load has clearly stalled, so
  // an offline-with-empty-cache read cannot spin indefinitely.
  //
  // `stalled` is reset during render (the React-recommended "adjust state when a
  // prop changes" pattern) rather than inside the effect, because a setState in
  // an effect body causes a cascading render. `wasLoading` records the previous
  // value so the reset happens exactly on the loading -> not-loading transition
  // and not on every render.
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  const [stalled, setStalled] = useState(false);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }

  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  if (isLoading && !stalled) {
    const cols = table.getAllColumns().length || 4;
    return <TableSkeleton rows={5} cols={cols} />;
  }

  // `stalled` deliberately falls through to the error branch: a read that
  // never resolves is a failure the user needs to see and be able to retry, and
  // it must not be rendered as an empty table.
  const effectiveError = error
    ?? (stalled ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  if (effectiveError) {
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
        <p className="mt-1 text-sm text-muted-foreground max-w-sm">{effectiveError.message}</p>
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
                          // `py-4` rather than the previous `h-12`. A fixed
                          // height cannot agree with the body: `td` is `p-4`
                          // (16 + line + 16 ≈ 52px) while `h-12` is a hard 48px,
                          // so the header band was 4px SHORTER than the rows
                          // beneath it on every table in the app and the two no
                          // longer read as one grid. Same vertical padding on
                          // both now means they match at any font size.
                          'px-4 py-4 text-start align-middle font-semibold text-muted-foreground relative',
                          metaClass,
                          // Logical `pe-4`, not physical `pr-4`. The resize handle
                          // is positioned at `end-0`, which in this RTL app is the
                          // left edge — so physical right padding reserved space on
                          // the wrong side and the handle overlapped the header text.
                          enableColumnResizing && 'pe-4',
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
