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

/**
 * The pager is the widest fixed row on every list page and sits in a 272px
 * content box at a 320px viewport (the app shell's fixed `p-6`, audit G1).
 * Measured: 4 × 40px buttons + 3 × 4px gaps + the ~95px status span ≈ 287px,
 * with no wrap ⇒ the entire page scrolled sideways to reach the next-page
 * button. jsdom does no layout, so these assert on the responsive classes that
 * make the row reflow.
 */
describe('PaginationControls narrow-viewport layout', () => {
  test('the pager button group wraps and centres instead of overflowing', () => {
    const { container } = renderDefault();
    const status = screen.getByRole('status');
    const group = status.parentElement!;
    expect(group.className).toContain('flex-wrap');
    expect(group.className).toContain('justify-center');
  });

  test('the nav itself can wrap, and can shrink below its content width', () => {
    const { container } = renderDefault();
    const nav = container.querySelector('nav')!;
    // Between 640 and 767px neither group could reflow: the nav was a
    // non-wrapping flex row whose children had the default `min-width: auto`,
    // so they could not shrink either.
    expect(nav.className).toContain('flex-wrap');
    expect(nav.className).toContain('min-w-0');
  });

  test('the first and last page buttons are hidden below sm', () => {
    renderDefault();
    // Prev/next and the page indicator survive on a phone — that is the
    // information a phone user actually needs. First/last are shortcuts.
    expect(screen.getByRole('button', { name: 'الصفحة الأولى' }).className).toContain('hidden sm:inline-flex');
    expect(screen.getByRole('button', { name: 'الصفحة الأخيرة' }).className).toContain('hidden sm:inline-flex');
    expect(screen.getByRole('button', { name: 'الصفحة السابقة' }).className).not.toContain('hidden');
    expect(screen.getByRole('button', { name: 'الصفحة التالية' }).className).not.toContain('hidden');
  });

  test('the page-size group wraps and its select keeps a usable minimum width', () => {
    renderDefault();
    const select = screen.getByRole('combobox', { name: 'صفوف لكل صفحة' });
    // "100" collided with the label at 320px because the select could shrink
    // below its widest option.
    expect(select.className).toContain('min-w-[4.5rem]');
    const group = select.parentElement!;
    expect(group.className).toContain('flex-wrap');
  });

  test('the status span shrinks its type and padding below sm', () => {
    renderDefault();
    const cls = screen.getByRole('status').className;
    expect(cls).toContain('text-xs');
    expect(cls).toContain('sm:text-sm');
  });
});

describe('PaginationControls bidi', () => {
  test('the row range is an isolated LTR run, so it reads "1–20" and never "20–1"', () => {
    renderDefault(0); // pageIndex 0, pageSize 20 → from 1, to 20, total 100
    const isolates = document.querySelectorAll('bdi[dir="ltr"]');
    expect(isolates).toHaveLength(1);

    const range = isolates[0]!;
    // The separator is EN DASH (U+2013), which UBA does not treat as a European
    // number separator (only the hyphen-minus is), so in an RTL paragraph the
    // two digit runs were split and re-ordered to "20–1".
    expect(range.textContent).toBe('1–20');
    expect(range.textContent!.indexOf('1')).toBeLessThan(range.textContent!.indexOf('20'));

    // The total sits in the same text node as the Arabic "من", which is what the
    // per-page table suites assert on.
    expect(screen.getByText(/من 100/)).toBeInTheDocument();
  });

  test('the range order holds on later pages too', () => {
    renderDefault(2); // pageIndex 2, pageSize 20 → from 41, to 60
    const range = document.querySelectorAll('bdi[dir="ltr"]')[0]!;
    expect(range.textContent).toBe('41–60');
    expect(range.textContent!.indexOf('41')).toBeLessThan(range.textContent!.indexOf('60'));
  });

  test('an unknown total omits the count but keeps the isolated range', () => {
    render(
      <PaginationControls
        pageIndex={0}
        pageCount={-1}
        totalItems={-1}
        pageSize={20}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
      />,
    );
    const isolates = document.querySelectorAll('bdi[dir="ltr"]');
    expect(isolates).toHaveLength(1);
    expect(isolates[0]!.textContent).toBe('1–20');
  });
});
