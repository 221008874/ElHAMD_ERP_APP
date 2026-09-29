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
    <nav aria-label={label} className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span id={pageSizeLabelId}>صفوف لكل صفحة</span>
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          aria-labelledby={pageSizeLabelId}
          className="h-9 rounded-md border border-input bg-background px-2 py-1 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {pageSizeOptions.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        <span>
          {from}–{to}{hasTotal ? ` من ${totalItems}` : ''}
        </span>
      </div>

      <div className="flex items-center gap-1">
        <button
          onClick={() => onPageChange(0)}
          disabled={pageIndex === 0}
          className={cn(
            'inline-flex h-10 w-10 items-center justify-center rounded-md text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex === 0
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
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
            'inline-flex h-10 w-10 items-center justify-center rounded-md text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex === 0
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
          )}
          aria-label="الصفحة السابقة"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:scale-x-[-1]">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>

        <span role="status" className="flex items-center gap-1 px-2 text-sm text-muted-foreground">
          الصفحة
          <strong className="text-foreground">{pageIndex + 1}</strong>
          من
          <strong className="text-foreground">{displayCount}</strong>
        </span>

        <button
          onClick={() => onPageChange(pageIndex + 1)}
          disabled={pageIndex >= displayCount - 1}
          className={cn(
            'inline-flex h-10 w-10 items-center justify-center rounded-md text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex >= displayCount - 1
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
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
            'inline-flex h-10 w-10 items-center justify-center rounded-md text-sm ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pageIndex >= displayCount - 1
              ? 'cursor-not-allowed text-muted-foreground/50'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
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
