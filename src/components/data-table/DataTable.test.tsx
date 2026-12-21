import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table';
import { DataTable } from './DataTable';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

interface Row {
  id: string;
  name: string;
  quantity: number;
}

const columns: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'الاسم', enableSorting: true },
];

const rows: Row[] = [
  { id: '1', name: 'أحمد', quantity: 5 },
  { id: '2', name: 'سارة', quantity: 7 },
];

function Harness({
  data,
  error,
  ariaLabel,
  cols = columns,
  enableColumnResizing,
}: {
  data: Row[];
  error?: Error | null;
  ariaLabel?: string;
  cols?: ColumnDef<Row>[];
  enableColumnResizing?: boolean;
}) {
  const table = useReactTable({ data, columns: cols, getCoreRowModel: getCoreRowModel() });
  // `DataTable` probes the table instance for `getColumnResizeState` /
  // `getColumnResizeHandlers`, which TanStack Table v8 does not provide, so the
  // resize branch is unreachable from a plain v8 table. The harness supplies
  // them so the handle's markup (and its accessible name) can be asserted.
  const tableWithResize = enableColumnResizing
    ? Object.assign(table, {
        getColumnResizeState: () => ({}),
        getColumnResizeHandlers: () => ({
          headerResizeHandle: Object.fromEntries(
            table.getAllLeafColumns().map((c) => [c.id, {}]),
          ),
        }),
      })
    : table;
  return (
    <DataTable
      table={tableWithResize}
      error={error}
      ariaLabel={ariaLabel}
      enableColumnResizing={enableColumnResizing}
    />
  );
}

/** Mirrors the real column shape of every list page: identity + numeric + actions last. */
const columnsWithActions: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'الاسم', enableSorting: true },
  {
    accessorKey: 'quantity',
    header: 'الكمية',
    // The `meta.className` contract the page layer relies on for numeric
    // alignment and responsive column hiding (audit E12).
    meta: { className: 'text-end tabular-nums whitespace-nowrap hidden md:table-cell' },
  },
  { id: 'actions', header: 'إجراءات', enableSorting: false, cell: () => '⋯' },
];

describe('DataTable accessibility', () => {
  test('populated table passes axe checks', async () => {
    const { container } = render(<Harness data={rows} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('table has an accessible name', () => {
    render(<Harness data={rows} ariaLabel="جدول العملاء" />);
    expect(screen.getByRole('table', { name: 'جدول العملاء' })).toBeInTheDocument();
  });

  test('table has a sensible default accessible name', () => {
    render(<Harness data={rows} />);
    expect(screen.getByRole('table', { name: 'جدول البيانات' })).toBeInTheDocument();
  });

  test('sortable headers expose sort state with a native button', () => {
    const { container } = render(<Harness data={rows} />);
    const th = container.querySelector('th');
    expect(th).not.toBeNull();
    expect(th).toHaveAttribute('scope', 'col');
    expect(th).toHaveAttribute('aria-sort', 'none');
    // Interactive sort control must be a native button inside the th,
    // not a role="button" override (aria-sort is only allowed on columnheader)
    const button = th?.querySelector('button');
    expect(button).not.toBeNull();
    expect(button?.tagName).toBe('BUTTON');
  });

  test('empty state passes axe checks', async () => {
    const { container } = render(<Harness data={[]} />);
    expect(screen.getByText('لا توجد سجلات')).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('error state is announced as an alert', async () => {
    const { container } = render(<Harness data={[]} error={new Error('تعذر التحميل')} />);
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert).toHaveTextContent('تعذر التحميل');
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

/**
 * Wide-table strategy (audit E1/E12/E11, D3): the only defence against a
 * 13-column table at a 272px content box used to be `overflow-x-auto`, which
 * the browser answers by COMPRESSING columns (with `w-full` and no minimum)
 * rather than by scrolling — and the row actions, last column and therefore
 * leftmost in RTL, were pushed off screen. jsdom performs no layout, so these
 * assert on the classes that make the scroller engage.
 */
describe('DataTable wide-table behaviour', () => {
  test('the table has a minimum width so the scroller engages instead of squeezing', () => {
    const { container } = render(<Harness data={rows} cols={columnsWithActions} />);
    const table = container.querySelector('table');
    expect(table!.className).toContain('min-w-[720px]');
    // And it still lives inside a horizontal scroll port.
    expect(table!.closest('.overflow-x-auto')).not.toBeNull();
  });

  test('the actions column is pinned to the inline-end edge with an opaque background', () => {
    const { container } = render(<Harness data={rows} cols={columnsWithActions} />);
    const ths = Array.from(container.querySelectorAll('th'));
    const actionsTh = ths.find((th) => th.textContent?.includes('إجراءات'));

    // Detected by COLUMN ID, not by index.
    expect(actionsTh).toBeDefined();
    expect(actionsTh!.className).toContain('sticky');
    expect(actionsTh!.className).toContain('end-0');
    // Opaque: the row band is `bg-muted/50` over the card, so a translucent
    // pinned cell would let the columns scrolling underneath show through.
    expect(actionsTh!.className).toContain('bg-light-surface-container');

    const tds = Array.from(container.querySelectorAll('tbody tr:first-child td'));
    const actionsTd = tds[tds.length - 1];
    expect(actionsTd!.className).toContain('sticky');
    expect(actionsTd!.className).toContain('end-0');
    expect(actionsTd!.className).toContain('bg-light-surface-container-lowest');
    // A divider separates the pinned cell from the scrolling content.
    expect(actionsTd!.className).toContain('border-s');
  });

  test('non-actions columns are not pinned', () => {
    const { container } = render(<Harness data={rows} cols={columnsWithActions} />);
    const nameTh = Array.from(container.querySelectorAll('th')).find((th) =>
      th.textContent?.includes('الاسم'),
    );
    expect(nameTh!.className).not.toContain('sticky');
  });

  test('header cells never wrap, so the header band cannot outgrow the rows', () => {
    const { container } = render(<Harness data={rows} />);
    for (const th of Array.from(container.querySelectorAll('th'))) {
      expect(th.className).toContain('whitespace-nowrap');
    }
  });

  test('the table carries a visually hidden caption alongside its aria-label', () => {
    const { container } = render(<Harness data={rows} ariaLabel="جدول العملاء" />);
    const caption = container.querySelector('caption');
    expect(caption).not.toBeNull();
    expect(caption!.textContent).toBe('جدول العملاء');
    expect(caption!.className).toContain('sr-only');
    // The accessible name is still provided by aria-label, which wins over the
    // caption node in the a11y tree — both carry the same string.
    expect(screen.getByRole('table', { name: 'جدول العملاء' })).toBeInTheDocument();
  });

  test('meta.className lands on BOTH the th and the td', () => {
    // The page layer (audit E12) drives numeric alignment and responsive column
    // hiding entirely through `meta.className`; it silently does nothing if it
    // only reaches one of the two.
    const { container } = render(<Harness data={rows} cols={columnsWithActions} />);
    const qtyTh = Array.from(container.querySelectorAll('th')).find((th) =>
      th.textContent?.includes('الكمية'),
    );
    const qtyTd = Array.from(container.querySelectorAll('tbody tr:first-child td')).find((td) =>
      td.textContent?.includes('5'),
    );
    const expected = ['text-end', 'tabular-nums', 'whitespace-nowrap', 'hidden', 'md:table-cell'];
    for (const cls of expected) {
      expect(qtyTh!.className).toContain(cls);
      expect(qtyTd!.className).toContain(cls);
    }
  });

  test('the resize handle names the column by id, not by its render function', () => {
    const { container } = render(
      <Harness data={rows} cols={columnsWithActions} enableColumnResizing />,
    );
    const handles = Array.from(container.querySelectorAll('[aria-label]')).filter((el) =>
      (el.getAttribute('aria-label') ?? '').startsWith('تغيير عرض عمود'),
    );
    expect(handles).toHaveLength(3);
    const labels = handles.map((h) => h.getAttribute('aria-label'));
    // `columnDef.header` is a function on every column defined that way, so
    // interpolating it produced "تغيير عرض عمود [object Object]".
    expect(labels.some((l) => l?.includes('[object Object]'))).toBe(false);
    expect(labels).toContain('تغيير عرض عمود name');
    expect(labels).toContain('تغيير عرض عمود actions');
  });

  test('the empty state keeps the same card frame as a populated table', () => {
    const { container: filled } = render(<Harness data={rows} />);
    const { container: empty } = render(<Harness data={[]} />);

    const filledFrame = filled.querySelector('div.rounded-warm-lg');
    const emptyFrame = empty.querySelector('div.rounded-warm-lg');
    expect(filledFrame).not.toBeNull();
    // Deleting the last row must not swap a bordered card for a bare dashed box
    // and shift the whole page.
    expect(emptyFrame).not.toBeNull();
    expect(emptyFrame!.className).toContain('bg-light-surface-container-lowest');
    expect(emptyFrame!.className).toContain('border');

    // ...and the empty state's own dashed box is suppressed, so the card does
    // not end up with a second nested border inside it. `border-0` wins over the
    // component's own `border` width (twMerge), which is what makes the dashed
    // style invisible; `border-dashed` may still be in the class list.
    const emptyState = empty.querySelector('.flex.flex-col')!;
    expect(emptyState.className).toContain('my-0');
    expect(emptyState.className).toContain('border-0');
    expect(emptyState.className).toContain('bg-transparent');
    expect(emptyState.className).not.toContain('bg-card/50');
  });

  test('the error state has horizontal padding so the message clears the edge', () => {
    render(<Harness data={[]} error={new Error('تعذر التحميل')} />);
    const alert = screen.getByRole('alert');
    expect(alert.className).toContain('px-4');
  });
});
