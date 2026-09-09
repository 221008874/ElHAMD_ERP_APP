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
}

const columns: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'الاسم', enableSorting: true },
];

const rows: Row[] = [
  { id: '1', name: 'أحمد' },
  { id: '2', name: 'سارة' },
];

function Harness({
  data,
  error,
  ariaLabel,
}: {
  data: Row[];
  error?: Error | null;
  ariaLabel?: string;
}) {
  const table = useReactTable({ data, columns, getCoreRowModel: getCoreRowModel() });
  return <DataTable table={table} error={error} ariaLabel={ariaLabel} />;
}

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
