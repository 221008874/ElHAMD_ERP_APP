import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { TableToolbar } from './TableToolbar';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('TableToolbar accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = render(
      <TableToolbar searchValue="" onSearchChange={vi.fn()} searchPlaceholder="بحث في المنتجات..." />,
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('renders the search field with its placeholder name', () => {
    render(
      <TableToolbar searchValue="" onSearchChange={vi.fn()} searchPlaceholder="بحث في المنتجات..." />,
    );
    expect(screen.getByRole('searchbox', { name: 'بحث في المنتجات...' })).toBeInTheDocument();
  });

  test('renders child actions alongside the search', () => {
    render(
      <TableToolbar searchValue="" onSearchChange={vi.fn()}>
        <button type="button">إضافة</button>
      </TableToolbar>,
    );
    expect(screen.getByRole('button', { name: 'إضافة' })).toBeInTheDocument();
  });
});
