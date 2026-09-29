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

  test('the search box steps its width down at sm so filters keep room', () => {
    const { container } = render(
      <TableToolbar searchValue="" onSearchChange={vi.fn()}>
        <button type="button">إضافة</button>
      </TableToolbar>,
    );
    // `w-full sm:w-72` is 288px — 105% of the 272px content box at 320px — so on
    // a small landscape phone the box never shrank and the filter group had no
    // room left.
    const search = container.querySelector('div.relative')!;
    expect(search.className).toContain('w-full');
    expect(search.className).toContain('sm:w-64');
    expect(search.className).toContain('md:w-72');
    expect(search.className).not.toContain('sm:w-72');
  });

  test('the filter group can wrap below the search box', () => {
    const { container } = render(
      <TableToolbar searchValue="" onSearchChange={vi.fn()}>
        <button type="button">إضافة</button>
      </TableToolbar>,
    );
    const filters = screen.getByRole('button', { name: 'إضافة' }).parentElement!;
    expect(filters.className).toContain('flex-wrap');
  });
});
