import { flexRender, type Table as TanStackTable } from '@tanstack/react-table';
import { useEffect, useState, type DOMAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { TableSkeleton } from '../feedback/Skeleton';
import { EmptyState } from '../feedback/EmptyState';
import { toUserMessage } from '../../lib/errorMessages';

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

/**
 * The column that must never scroll out of reach.
 *
 * The row actions are the only interactive control on most rows, and in this
 * RTL app the last column renders on the LEFT — i.e. the furthest point from
 * the reading origin — so on any table wider than the viewport the actions were
 * pushed off-screen and the row became read-only. Pinning that one column to
 * the inline-end edge keeps it tappable at every width.
 *
 * Identified by COLUMN ID, never by index: `id: 'actions'` is the convention
 * already used by all 28 list pages, and a page is free to add, hide or reorder
 * columns without that moving the pin to the wrong one. `meta.sticky` is an
 * explicit escape hatch for a table whose last column is not called `actions`.
 */
function isStickyColumn(columnId: string, columnDefMeta: unknown): boolean {
  if (columnId === 'actions') return true;
  const meta = columnDefMeta as { sticky?: unknown } | undefined;
  return meta?.sticky === true;
}

interface ColumnResizeApi {
  getColumnResizeState?: () => Record<string, number>;
  getColumnResizeHandlers?: () => { headerResizeHandle: Record<string, DOMAttributes<HTMLDivElement>> };
}

interface DataTableProps<TData> {
  table: TanStackTable<TData>;
  isLoading?: boolean;
  error?: Error | null;
  emptyMessage?: string;
  /**
   * Optional call-to-action rendered in the empty state (usually the page's
   * create button). An empty table is the moment the user most needs the one
   * action that fills it, and it used to be the one place it was absent.
   */
  emptyAction?: ReactNode;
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
  emptyAction,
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
      // `px-4` as well as `py-16`: this block used to have horizontal padding 0,
      // so at a 320px viewport (272px of usable content — see the audit's G1)
      // the error message ran flush against the content edge and read as
      // truncated text rather than a message.
      <div role="alert" className="flex flex-col items-center justify-center px-4 py-16 text-center">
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
          className="mb-4 text-light-error dark:text-dark-error"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <h3 className="text-lg font-medium">خطأ في تحميل البيانات</h3>
        {/* This is the shared error branch of the table that 9+ pages delegate
            to, so whatever the query rejected with used to be rendered verbatim
            — raw English, a Firestore code ("permission-denied") or an internal
            id inside an Arabic-only UI. `toUserMessage` maps every message it
            recognises to Arabic and degrades to Arabic `fallback` otherwise, so
            the branch can never leak. It passes already-Arabic text (including
            the synthetic stall error above) through untouched. */}
        <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {toUserMessage(effectiveError, { fallback: 'تعذّر تحميل البيانات.' })}
        </p>
        {onRefresh && (
          <button
            onClick={onRefresh}
            className="mt-4 inline-flex items-center justify-center rounded-warm bg-light-primary px-4 py-2 font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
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
      // Rendered INSIDE the same `rounded-warm-lg border bg-light-surface-container-lowest dark:bg-dark-surface-container` frame as the
      // populated table. It used to return the bare `EmptyState` before the
      // wrapper, so deleting the last row swapped a bordered card for an
      // inset dashed box and the whole page visibly jumped — an empty state
      // should not move the content around it. `border-0 bg-transparent my-0
      // rounded-none` strips EmptyState's own dashed box, which would otherwise
      // draw a second, nested border inside the card.
      <div className="rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <EmptyState
          className="my-0 rounded-none border-0 bg-transparent"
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
          action={emptyAction}
        />
      </div>
    );
  }

  return (
    <div className="rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
      <div className="overflow-x-auto">
        {/* `min-w-[720px]`: with only `w-full` the browser COMPRESSES columns to
            fit a 272px viewport instead of engaging the horizontal scroller — a
            13-column procurement table ended up with ~25px per column and every
            value wrapped mid-number. A minimum width makes the scroller do what
            it exists for. */}
        <table className="w-full min-w-[720px] caption-bottom text-sm" aria-label={ariaLabel}>
          {/* `aria-label` already names the table; the caption repeats it as the
              table's own visible-to-AT caption so assistive tech that prefers
              the caption node (and any future export/print path) carries the
              same name. `sr-only` keeps it off screen. */}
          <caption className="sr-only">{ariaLabel}</caption>
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id} className="border-b border-light-outline-variant bg-light-surface-container transition-colors dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                  const sticky = isStickyColumn(header.column.id, header.column.columnDef.meta);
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
                  // Column resize handle.
                  //
                  // NOTE: the probed API is TanStack Table **v7** naming
                  // (`getColumnResizeState` / `getColumnResizeHandlers`). The
                  // app depends on `@tanstack/react-table@^8.21.3`, which does
                  // not expose either method, so `columnResizeHandlers` is
                  // always `undefined` and this handle has never rendered for
                  // any of the 14 pages that pass `enableColumnResizing`. The
                  // guard below is the reason the reserved header padding is
                  // ALSO gated on `columnResizeHandlers` rather than on the
                  // prop: otherwise those pages would carry 16px of dead
                  // padding on every header for a control that does not exist.
                  // Restoring resizing means wiring v8's
                  // `header.getResizeHandler()` + `columnResizeMode: 'onChange'`
                  // at each `useReactTable` call site — a behavioural change,
                  // deliberately left out of this layout sweep.
                  const resizeHandle = enableColumnResizing && columnResizeHandlers ? (
                    <div
                      {...columnResizeHandlers.headerResizeHandle[header.id]!}
                      className="absolute end-0 top-0 h-full w-1 cursor-col-resize hover:bg-primary/50 transition-colors"
                      // `header.column.id`, NOT `columnDef.header`: `header` is a
                      // render FUNCTION on every column defined that way, so
                      // interpolating it produced the accessible name
                      // "تغيير عرض عمود [object Object]" — an unidentifiable
                      // control in the screen-reader list.
                      aria-label={`تغيير عرض عمود ${header.column.id}`}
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
                          'px-4 py-4 text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant relative dark:text-dark-on-surface-variant',
                          // `whitespace-nowrap` on the header band. A long Arabic
                          // header ("اسم المورّد") used to wrap onto two or three
                          // lines while the body rows beneath stayed one line
                          // each, so the header was 2–3x the height of the data
                          // and the column read as two separate grids.
                          'whitespace-nowrap',
                          metaClass,
                          // Logical `pe-4`, not physical `pr-4`. The resize handle
                          // is positioned at `end-0`, which in this RTL app is the
                          // left edge — so physical right padding reserved space on
                          // the wrong side and the handle overlapped the header text.
                          //
                          // Gated on `columnResizeHandlers`, NOT on the prop: see
                          // the note at the handle. With the v8 library the
                          // handlers are always undefined, so gating on the prop
                          // would reserve 16px of dead padding on the header of
                          // every one of the 14 pages that pass
                          // `enableColumnResizing`, for a control that never
                          // renders.
                          Boolean(columnResizeHandlers) && 'pe-4',
                          // Pinned header cell for the sticky actions column. It
                          // needs its OWN opaque background: the row's `bg-muted/50`
                          // is a translucent tint over the card, so a semi-transparent
                          // pinned cell would let the columns sliding underneath show
                          // through it. `bg-light-surface-container dark:bg-dark-surface-container-high` is the opaque equivalent, and
                          // `z-20` keeps it above the pinned body cells (`z-10`).
                          sticky && 'sticky end-0 z-20 bg-light-surface-container border-s border-light-outline-variant dark:bg-dark-surface-container-high dark:border-dark-outline-variant',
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
              // `group` added so the pinned actions cell can mirror the row's own
              // hover / selected background (see the `group-hover:` and
              // `group-data-[state=selected]:` utilities on that cell) — without
              // it the pinned cell stayed the same colour while the rest of the
              // row changed, and the seam read as a rendering bug.
              <tr
                key={row.id}
                className="group border-b border-light-outline-variant transition-colors hover:bg-light-surface-container data-[state=selected]:bg-light-surface-container-high last:border-b-0 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high dark:data-[state=selected]:bg-dark-surface-container-highest"
              >
                {row.getVisibleCells().map((cell) => {
                  const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                  const sticky = isStickyColumn(cell.column.id, cell.column.columnDef.meta);
                  return (
                    <td
                      key={cell.id}
                      className={cn(
                        'p-4 align-middle',
                        metaClass,
                        // Pinned actions cell. `end-0` (NOT `end-4`) because the
                        // cell's own `p-4` supplies the visual inset — an extra
                        // 16px offset would leave the row's edges ragged against
                        // the table border. `bg-light-surface-container-lowest dark:bg-dark-surface-container` must be OPAQUE (rows are
                        // otherwise transparent over the card) or the columns
                        // scrolling underneath show through the actions.
                        sticky && 'sticky end-0 z-10 bg-light-surface-container-lowest border-s border-light-outline-variant group-hover:bg-light-surface-container group-data-[state=selected]:bg-light-surface-container-high dark:bg-dark-surface-container dark:border-dark-outline-variant dark:group-hover:bg-dark-surface-container-high dark:group-data-[state=selected]:bg-dark-surface-container-highest',
                      )}
                    >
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
