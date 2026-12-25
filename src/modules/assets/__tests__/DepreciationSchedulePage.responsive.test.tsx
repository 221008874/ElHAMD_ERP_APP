/**
 * Regression coverage for the responsive/RTL sweep on the depreciation page.
 *
 * This page is unusual: it was the only page in the assets module that BYPASSED
 * `EntityPageLayout`/`PageHeader` and hand-rolled its own header, and the only
 * one whose 9-column table had no `overflow-x-auto` wrapper at all.
 *
 *  - B40: the hand-rolled header row was `flex items-center justify-between`
 *    with no `flex-col sm:flex-row` and no `flex-wrap`, so at 320px the heading
 *    collided with the ~200px create button. The page now renders through
 *    `EntityPageLayout`, which supplies the shared wrapping action slot.
 *  - B39: the 9-column run-lines table had no scroller — the nearest scroll
 *    container was `#main-content`, so the WHOLE PAGE scrolled sideways. The
 *    table now lives in `overflow-x-auto` with a `min-w` so the TABLE is the
 *    only element that scrolls (and the browser stops compressing columns).
 *  - B40 (row): the expandable run row held two non-wrapping `flex gap-4`
 *    groups, so ~500px of content sat in a 272px card.
 *  - D: `hover:bg-green-50` / `hover:bg-orange-50` are light-mode-only
 *    backgrounds; in dark theme they painted a near-white block behind dark
 *    text. The buttons now use the translucent token.
 *
 * jsdom does no layout, so these assert the class/DOM contract.
 */
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import DepreciationSchedulePage from '../pages/DepreciationSchedulePage';
import { fmtCurrency, fmtDateShort } from '../../../lib/arLocale';

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

// The page gates its actions on assets/accounting permissions (the services do
// the same). This styling suite inspects those buttons, so the session grants
// them; the gate itself is covered by the permission-matrix suites.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

vi.mock('../hooks/useDepreciation', () => {
  const mutation = () => ({ mutateAsync: async () => {}, isPending: false });
  return {
    useDepreciationRuns: () => ({ data: runs, isLoading: false }),
    useCreateDepreciationRun: mutation,
    usePostDepreciationRun: mutation,
    useReverseDepreciationRun: mutation,
  };
});

const runs = vi.hoisted(() => [
  {
    id: 'run-1',
    runNumber: 'DEP-202609-0001',
    period: '2026-09',
    status: 'draft',
    runDate: { toDate: () => new Date('2026-09-30T00:00:00Z') },
    totalAmount: 1500,
    notes: 'جرد شهر سبتمبر',
    lines: [
      {
        assetId: 'a1',
        assetTag: 'AST-001',
        assetName: 'معدة أولى',
        cost: 10000,
        salvageValue: 1000,
        accumulatedBefore: 4000,
        depreciationAmount: 500,
        accumulatedAfter: 4500,
        bookValueAfter: 4500,
        fullyDepreciated: false,
      },
    ],
  },
  {
    id: 'run-2',
    runNumber: 'DEP-202608-0002',
    period: '2026-08',
    status: 'posted',
    runDate: { toDate: () => new Date('2026-08-31T00:00:00Z') },
    totalAmount: 900,
    notes: '',
    lines: [
      {
        assetId: 'a2',
        assetTag: 'AST-002',
        assetName: 'معدة ثانية',
        cost: 5000,
        salvageValue: 500,
        accumulatedBefore: 1500,
        depreciationAmount: 300,
        accumulatedAfter: 1800,
        bookValueAfter: 2700,
        fullyDepreciated: true,
      },
    ],
  },
]);

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/assets/depreciation']}>
      <DepreciationSchedulePage />
    </MemoryRouter>,
  );
}

function expandRun(runNumber: string) {
  const header = screen.getByText(runNumber).closest('[role="button"]') as HTMLElement;
  fireEvent.click(header);
  return header;
}

beforeEach(() => cleanup());
afterEach(() => cleanup());

describe('DepreciationSchedulePage B40 — the header is the shared one', () => {
  test('renders through the shared page header, not a hand-rolled h1', () => {
    const { container } = renderPage();
    // `EntityPageLayout` → `PageHeader` renders the title in an `h1` with the
    // shared `min-w-0 truncate` + `title` contract. The hand-rolled header —
    // `space-y-6` + a bare `tracking-tight` `text-2xl` `h1` beside a
    // `flex items-center justify-between` row — is gone.
    const heading = screen.getByRole('heading', { level: 1, name: 'جدول الإهلاك' });
    expect(heading).toBeInTheDocument();
    expect(heading.className).not.toContain('tracking-tight');
    // The shared header keeps the title on one line inside `min-w-0`.
    expect(heading.parentElement?.className).toContain('min-w-0');
    // The old page-level `space-y-6` wrapper is now INSIDE the layout, so the
    // outermost element of the page is the layout, not that div.
    const first = container.firstElementChild as HTMLElement;
    expect(first.className).toContain('flex-col');
    expect(first.className).toContain('flex-1');
  });

  test('the create action is still reachable', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'إنشاء جرد إهلاك جديد' })).toBeInTheDocument();
  });
});

describe('DepreciationSchedulePage B39 — the run-lines table owns the horizontal scroll', () => {
  test('the 9-column table declares a min-w and sits in an overflow-x-auto wrapper', () => {
    renderPage();
    expandRun('DEP-202609-0001');

    const table = screen.getByRole('table', { name: /بنود جرد الإهلاك/ });
    // E4: a `min-w` is what stops the browser COMPRESSING nine columns to
    // ~30px each at a 320px viewport instead of scrolling.
    expect(table.className).toMatch(/min-w-\[\d+px\]/);
    // B39: the scroller is the table's DIRECT parent, so the table — not the
    // page (`#main-content`) — is what scrolls sideways.
    const wrapper = table.parentElement as HTMLElement;
    expect(wrapper.className).toContain('overflow-x-auto');
  });

  test('the table is inside a scroll wrapper, so the PAGE does not scroll sideways', () => {
    renderPage();
    expandRun('DEP-202609-0001');

    const table = screen.getByRole('table', { name: /بنود جرد الإهلاك/ });
    const wrapper = table.parentElement as HTMLElement;
    // The scroller hugs the table: it carries the overflow and nothing else, so
    // the expanded-run panel above keeps the visual frame and the only element
    // that can scroll sideways is the table's own wrapper.
    expect(wrapper.className.trim()).toBe('mt-2 overflow-x-auto');
    expect(wrapper.parentElement?.className).toContain('border-t');
  });

  test('the table carries an sr-only caption naming it', () => {
    renderPage();
    expandRun('DEP-202609-0001');
    const table = screen.getByRole('table', { name: /بنود جرد الإهلاك/ });
    const caption = table.querySelector('caption');
    expect(caption).not.toBeNull();
    expect(caption?.className).toContain('sr-only');
  });

  test('money cells stay on one line and use tabular figures', () => {
    renderPage();
    expandRun('DEP-202609-0001');
    const table = screen.getByRole('table', { name: /بنود جرد الإهلاك/ });
    const costCell = within(table).getByText(fmtCurrency(10000));
    expect(costCell.closest('td')?.className).toContain('whitespace-nowrap');
    expect(costCell.closest('td')?.className).toContain('tabular-nums');
  });
});

describe('DepreciationSchedulePage B40 — the expandable run row wraps', () => {
  test('the run row stacks on narrow viewports and wraps its content groups', () => {
    renderPage();
    const header = expandRun('DEP-202609-0001');
    expect(header.className).toContain('flex-col');
    expect(header.className).toContain('sm:flex-row');
    expect(header.className).toContain('flex-wrap');
  });

  test('the run number truncates and exposes its full value in a title', () => {
    renderPage();
    const runNumber = screen.getByText('DEP-202609-0001');
    expect(runNumber.tagName).toBe('BDI');
    expect(runNumber.getAttribute('dir')).toBe('ltr');
    expect(runNumber.className).toContain('truncate');
    expect(runNumber.getAttribute('title')).toBe('DEP-202609-0001');
    // `min-w-[6ch]` not the old fixed `w-24` (96px) box.
    expect(runNumber.className).toContain('min-w-[6ch]');
    expect(runNumber.className).not.toContain('w-24');
  });

  test('the run date uses the shared ar-EG formatter', () => {
    renderPage();
    expect(screen.getByText(fmtDateShort(new Date('2026-09-30T00:00:00Z')))).toBeInTheDocument();
  });
});

describe('DepreciationSchedulePage D — no light-mode-only hover backgrounds', () => {
  test('neither action button paints a near-white hover block in dark theme', () => {
    renderPage();
    const post = screen.getByRole('button', { name: 'ترحيل' });
    const reverse = screen.getByRole('button', { name: 'عكس' });

    for (const button of [post, reverse]) {
      const classes = button.className.split(/\s+/);
      // `hover:bg-green-50` / `hover:bg-orange-50` are light-mode-only. Match on
      // whole tokens so `hover:bg-green-500/10` is not mistaken for
      // `hover:bg-green-50` (a plain substring test would match it).
      expect(classes.some((c) => /^hover:bg-(green|orange|red|blue|slate|gray)-\d+$/.test(c))).toBe(false);
      // The translucent token scales with the theme instead.
      expect(classes.some((c) => /^hover:bg-\w+-\d+\/10$/.test(c))).toBe(true);
      expect(classes.some((c) => /^dark:hover:bg-\w+-\d+\/20$/.test(c))).toBe(true);
      // The text itself also gained its dark-mode pair.
      expect(classes.some((c) => /^dark:text-(green|orange)-\d+$/.test(c))).toBe(true);
    }
  });
});
