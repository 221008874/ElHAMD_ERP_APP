import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { PaginationControls } from './PaginationControls';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderDefault(pageIndex = 0) {
  return render(
    <PaginationControls
      pageIndex={pageIndex}
      pageCount={5}
      totalItems={100}
      pageSize={20}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
    />,
  );
}

describe('PaginationControls accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = renderDefault();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('renders a labeled navigation landmark', () => {
    renderDefault();
    expect(
      screen.getByRole('navigation', { name: 'التنقل بين الصفحات' }),
    ).toBeInTheDocument();
  });

  test('page-size select has an accessible name', () => {
    renderDefault();
    expect(
      screen.getByRole('combobox', { name: 'صفوف لكل صفحة' }),
    ).toBeInTheDocument();
  });

  test('all pager buttons have accessible names', () => {
    renderDefault();
    expect(screen.getByRole('button', { name: 'الصفحة الأولى' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'الصفحة السابقة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'الصفحة التالية' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'الصفحة الأخيرة' })).toBeInTheDocument();
  });

  test('previous buttons are disabled on the first page', () => {
    renderDefault(0);
    expect(screen.getByRole('button', { name: 'الصفحة الأولى' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'الصفحة السابقة' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'الصفحة التالية' })).not.toBeDisabled();
  });

  test('page status is exposed as a live region', () => {
    renderDefault(1);
    const status = screen.getByRole('status');
    expect(status).toBeInTheDocument();
    expect(status).toHaveTextContent('2');
  });
});
