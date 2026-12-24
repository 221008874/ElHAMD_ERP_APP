import { useId } from 'react';
import { cn } from '../../lib/utils';

interface PaginationControlsProps {
  pageIndex: number;
  pageCount: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  label?: string;
}

const pageSizeOptions = [10, 20, 30, 50, 100];

export function PaginationControls({
  pageIndex,
  pageCount,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label = 'التنقل بين الصفحات',
}: PaginationControlsProps) {
  const uid = useId();
  const pageSizeLabelId = `page-size-label-${uid}`;
  const hasTotal = totalItems >= 0;
  const safeCount = Math.max(pageCount, 1);
  const displayCount = hasTotal && totalItems === 0 ? 1 : safeCount;
  const from = totalItems === 0 ? 0 : pageIndex * pageSize + 1;
  const to = totalItems === 0 ? 0 : hasTotal ? Math.min((pageIndex + 1) * pageSize, totalItems) : (pageIndex + 1) * pageSize;

  return (
    // `pt-4` only, and no `px-2`. The `px-2` made the pagination row the only
    // table-adjacent block that was inset, so it sat 8px inside an otherwise
    // flush toolbar/table stack; removing it aligns the page-size control and
    // the row range with the table's own edges. `pt-4` matches the 16px that
    // TableToolbar now leaves below itself, so the three blocks share one rhythm.
    //
    // `flex-wrap` + `min-w-0` added to the nav itself: it is a flex row whose
    // children are two independent groups, and between 640 and 767px there was
    // no way for either group to reflow, so the row still overflowed the page.
    // `min-w-0` lets the groups shrink below their intrinsic width instead of
    // forcing the nav to expand the content box (the classic flex min-width:auto
    // overflow).
    <nav aria-label={label} className="flex min-w-0 flex-wrap flex-col sm:flex-row items-center justify-between gap-4 pt-4">
      {/* Page-size group: label + select + row range ≈ 241px of intrinsic width,
          inside a 272px content box at a 320px viewport — the "100" option
          collided with the label. `flex-wrap` lets the range drop to its own
          line, and `min-w-[4.5rem]` stops the browser squeezing the select
          narrow enough to clip its widest option. */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs sm:text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <span id={pageSizeLabelId}>صفوف لكل صفحة</span>
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          aria-labelledby={pageSizeLabelId}
          className="h-9 min-w-[4.5rem] rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 font-warm-body text-warm-body-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
        >
          {pageSizeOptions.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        {/* The numeric RANGE is wrapped in a `dir="ltr"` isolate. Its separator
            is EN DASH (U+2013), which the Unicode Bidi Algorithm does not treat
            as a European number separator (only the hyphen-minus is), so in an
            RTL paragraph UBA split the two digit runs and re-ordered them: the
            range rendered as "20–1" instead of "1–20". A `<bdi>` pins the run's
            internal order regardless of the surrounding paragraph direction.

            The trailing " من N" total is deliberately left as plain text rather
            than given its own `<bdi>`: a single number adjacent to an Arabic
            word is already a well-formed run — it keeps its internal
            left-to-right order and sits to the left of the word, which is
            correct — so the defect the audit reports (two numbers around a
            non-European dash) cannot arise there. It also keeps " من N" in one
            text node, which the per-page table suites assert on. */}
        <span>
          <bdi dir="ltr">{from}–{to}</bdi>
          {hasTotal ? ` من ${totalItems}` : ''}
        </span>
      </div>

      {/* Pager group. `flex-wrap justify-center`: 4 × `h-10 w-10` (160px) +
          3 × `gap-1` (12px) + the "الصفحة N من M" status (~95px) ≈ 287px in a
          272px box at 320px, with no wrap ⇒ the whole page scrolled sideways.
          Below `sm` the first/last page buttons are hidden and the group wraps
          to two lines, keeping prev/next plus the page indicator — which is the
          information a phone user actually needs — and dropping the two
          shortcuts to a thumb-reachable page at `sm` and above. */}
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
        <button
          onClick={() => onPageChange(0)}
          disabled={pageIndex === 0}
          className={cn(
            'hidden sm:inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex === 0
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground',
          )}
          aria-label="الصفحة الأولى"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
            <polyline points="11 17 6 12 11 7" />
            <polyline points="18 17 13 12 18 7" />
          </svg>
        </button>
        <button
          onClick={() => onPageChange(pageIndex - 1)}
          disabled={pageIndex === 0}
          className={cn(
            'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex === 0
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground',
          )}
          aria-label="الصفحة السابقة"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        {/* `text-xs sm:text-sm` and tighter `px-1` below `sm`: the status is the
            widest text in the group and at 320px the 16px side padding alone was
            8px of the overflow. */}
        <span role="status" className="flex items-center gap-1 px-1 text-xs sm:px-2 sm:text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          الصفحة
          <strong className="text-light-on-surface dark:text-dark-on-surface">{pageIndex + 1}</strong>
          من
          <strong className="text-light-on-surface dark:text-dark-on-surface">{displayCount}</strong>
        </span>

        <button
          onClick={() => onPageChange(pageIndex + 1)}
          disabled={pageIndex >= displayCount - 1}
          className={cn(
            'inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex >= displayCount - 1
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground',
          )}
          aria-label="الصفحة التالية"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
        <button
          onClick={() => onPageChange(displayCount - 1)}
          disabled={pageIndex >= displayCount - 1}
          className={cn(
            'hidden sm:inline-flex h-10 w-10 items-center justify-center rounded-warm text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex >= displayCount - 1
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground',
          )}
          aria-label="الصفحة الأخيرة"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
            <polyline points="13 17 18 12 13 7" />
            <polyline points="6 17 11 12 6 7" />
          </svg>
        </button>
      </div>
    </nav>
  );
}
