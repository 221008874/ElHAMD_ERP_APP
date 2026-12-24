/**
 * `PageTemplate` is the shared list shell used by 19 pages, so its two
 * toolbar-level defects showed up on every one of them:
 *
 *  - the status filter was a raw `<select>` with `px-3 py-1.5 text-sm` and no
 *    height, so it rendered ~34px tall directly beside the 36px `SearchInput`
 *    in the SAME `TableToolbar` row — a visible misalignment, not a subtlety;
 *  - and it had no accessible name at all, so it announced only its selected
 *    value ("جميع الحالات") with no indication of what it filtered.
 *
 * It is deliberately still a native `<select>`: swapping it for `SelectField`
 * would change its registration and behaviour, which is out of scope for a
 * presentation fix.
 */
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { PageTemplate } from './PageTemplate';

interface Row {
  id: string;
  name: string;
}

const columnHelper = createColumnHelper<Row>();

const columns: ColumnDef<Row, unknown>[] = [
  columnHelper.accessor('name', { header: 'الاسم', cell: (c) => c.getValue() }),
];

const rows: Row[] = [{ id: 'r1', name: 'صف أول' }];

function useStaticTable() {
  return useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });
}

function Harness(props: { withStatusFilter: boolean }) {
  const table = useStaticTable();
  return (
    <PageTemplate<Row>
      title="العملاء"
      canCreate
      createLabel="إنشاء عميل جديد"
      createOpen={false}
      onOpenChange={vi.fn()}
      createChildren={<div />}
      searchValue=""
      onSearchChange={vi.fn()}
      {...(props.withStatusFilter
        ? {
            statusFilter: 'active',
            onStatusChange: vi.fn(),
            statusOptions: [
              { value: 'active', label: 'نشط' },
              { value: 'inactive', label: 'غير نشط' },
            ],
          }
        : {})}
      table={table}
      isLoading={false}
      pageIndex={0}
      pageCount={1}
      pageSize={20}
      onPageChange={vi.fn()}
    />
  );
}

function wrapper({ children }: { children: ReactNode }) {
  return <MemoryRouter>{children}</MemoryRouter>;
}

beforeEach(cleanup);
afterEach(cleanup);

describe('PageTemplate status filter', () => {
  test('has an accessible name', () => {
    render(<Harness withStatusFilter />, { wrapper });
    // Without this, an unlabelled <select> announces only "نشط".
    const select = screen.getByRole('combobox', { name: 'تصفية بالحالة' });
    expect(select).toBeInTheDocument();
    expect(select.tagName).toBe('SELECT');
  });

  test('matches the search input height so the toolbar row is not visibly mis-aligned', () => {
    render(<Harness withStatusFilter />, { wrapper });
    const select = screen.getByRole('combobox', { name: 'تصفية بالحالة' });
    const search = screen.getByRole('searchbox') as HTMLInputElement;

    // Both controls must declare the SAME height class: the raw select was
    // ~34px (`py-1.5 text-sm`, no height) next to a 36px search box.
    const heightOf = (el: HTMLElement) => el.className.match(/(?:^|\s)(h-\S+)/)?.[1];
    expect(heightOf(select as HTMLElement)).toBe('h-9');
    expect(heightOf(search)).toBe('h-9');
  });

  test('keeps a readable minimum width and never wraps a chosen Arabic option', () => {
    render(<Harness withStatusFilter />, { wrapper });
    const select = screen.getByRole('combobox', { name: 'تصفية بالحالة' });
    expect(select.className).toContain('min-w-[8rem]');
    expect(select.className).toContain('whitespace-nowrap');
  });

  test('is not rendered when the page supplies no status options', () => {
    render(<Harness withStatusFilter={false} />, { wrapper });
    expect(screen.queryByRole('combobox', { name: 'تصفية بالحالة' })).not.toBeInTheDocument();
  });
});

describe('PageTemplate toolbar and create affordance', () => {
  test('the create button never wraps its Arabic label', () => {
    render(<Harness withStatusFilter={false} />, { wrapper });
    const create = screen.getByRole('button', { name: 'إنشاء عميل جديد' });
    // `PageHeader`'s action row cannot wrap, so a long Arabic label used to
    // break mid-word INSIDE the button.
    expect(create.className).toContain('whitespace-nowrap');
  });

  test('the table and pagination sit inside a min-w-0 wrapper', () => {
    const { container } = render(<Harness withStatusFilter />, { wrapper });
    // A wide filter group used to size the whole flex column, pushing the
    // table wider than the content area and giving the PAGE a horizontal
    // scrollbar instead of the table's own overflow-x-auto.
    const table = container.querySelector('table');
    expect(table).toBeTruthy();
    let node: HTMLElement | null = table as HTMLElement;
    while (node) {
      if (node.className.split(/\s+/).includes('min-w-0')) break;
      node = node.parentElement;
    }
    expect(node).not.toBeNull();
    // The pagination controls are inside the same constrained wrapper.
    expect(node!.querySelector('nav') ?? node!.querySelector('[aria-label]')).toBeTruthy();
  });
});
