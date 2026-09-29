import type { ReactNode } from 'react';
import { SearchInput } from './SearchInput';

interface TableToolbarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  children?: ReactNode;
}

export function TableToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'بحث...',
  children,
}: TableToolbarProps) {
  return (
    // `pb-4`, not `py-1`. These three blocks (TableToolbar → DataTable →
    // PaginationControls) are bare siblings in an unsized wrapper, so their own
    // padding IS the gap between them: `py-1` left only 4px between the search
    // row and the table card (the search box looked welded to it) while
    // PaginationControls contributed 16px above itself — a 4x asymmetry across
    // all 19 pages that use this toolbar. 16px above, 0 above the toolbar itself
    // (PageHeader already supplies `pb-6`).
    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4">
      <SearchInput
        value={searchValue}
        onChange={onSearchChange}
        placeholder={searchPlaceholder}
        className="w-full sm:w-72"
      />
      {children && (
        // `flex-wrap` added: the status select plus any extra filters previously
        // overflowed horizontally below ~640px instead of reflowing.
        <div className="flex flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </div>
  );
}
