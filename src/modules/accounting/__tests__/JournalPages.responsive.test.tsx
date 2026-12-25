/**
 * Layout regression tests for the two journal pages.
 *
 * The defect these pin is not cosmetic: the journal LIST header row was a
 * non-wrapping flex row holding ~800px of content inside a card that is 272px
 * wide at 320px, and the element that got pushed off the card was the AMOUNT.
 * jsdom performs no layout, so these assert the class list that decides it:
 * a stacking breakpoint on the header row, a shrinkable truncating
 * description, an unshrinkable nowrap amount, a horizontal scroller around the
 * expanded-lines table, and end-aligned debit/credit money.
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';

const entries = vi.hoisted(() => [
  {
    id: 'je1',
    entryNumber: 'JE-000001',
    description: 'قيد افتتاحي طويل جدا لاختبار القص في العنوان',
    status: 'posted',
    sourceModule: 'manual',
    sourceDocumentType: '',
    sourceDocumentId: 'doc-abc-123',
    currency: 'SAR',
    totalDebit: 1234567.89,
    totalCredit: 1234567.89,
    entryDate: { toDate: () => new Date('2026-01-05') },
    createdAt: { toDate: () => new Date('2026-01-05') },
    lines: [
      { id: 'l1', accountCode: '1110', accountName: 'النقدية', debit: 1000, credit: 0, description: 'مدين' },
      { id: 'l2', accountCode: '4110', accountName: 'المبيعات', debit: 0, credit: 1000, description: 'دائن' },
    ],
  },
]);

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));
vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../hooks/useJournalEntries', () => ({
  useJournalEntries: () => ({ data: { data: entries }, isLoading: false, error: null }),
  useJournalEntry: () => ({ data: entries[0], isLoading: false, error: null }),
  usePostJournalEntry: () => ({ mutateAsync: async () => {}, isPending: false }),
  useReverseJournalEntry: () => ({ mutateAsync: async () => {}, isPending: false }),
}));

const { default: JournalEntriesPage } = await import('../pages/JournalEntriesPage');
const { default: JournalEntryDetailPage } = await import('../pages/JournalEntryDetailPage');

function renderPage(node: React.ReactNode, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/accounting/journal-entries" element={node} />
          <Route path="/accounting/journal-entries/:id" element={node} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => cleanup());
afterEach(() => cleanup());

/** Expands the first entry card and returns the expanded panel. */
async function expandFirstEntry(): Promise<HTMLElement> {
  const header = screen.getByText('JE-000001').closest('div[role="button"]') as HTMLElement;
  await act(async () => {
    fireEvent.click(header);
  });
  return header.nextElementSibling as HTMLElement;
}

describe('JournalEntriesPage header row (B27)', () => {
  test('the row stacks below sm and lays out as a row from sm up', () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const row = screen.getByText('JE-000001').closest('div[role="button"]')!;
    expect(row.className).toContain('flex-col');
    expect(row.className).toContain('sm:flex-row');
    expect(row.className).toContain('sm:justify-between');
    // The second group must also be allowed to wrap, otherwise the stack just
    // moves the overflow one level down.
    const group = row.children[1] as HTMLElement;
    expect(group.className).toContain('flex-wrap');
  });

  test('the description can shrink and truncate, with the full value in title', () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const row = screen.getByText('JE-000001').closest('div[role="button"]')!;
    const description = row.querySelector('span[title]') as HTMLElement;
    expect(description.textContent).toBe(entries[0]!.description);
    expect(description.className).toContain('min-w-0');
    expect(description.className).toContain('truncate');
    expect(description.getAttribute('title')).toBe(entries[0]!.description);
  });

  test('the amount is unshrinkable and never wraps — the figure that used to vanish', () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    // Scoped to the entry row: the ledger summary strip above renders the same
    // total (sum of the listed entries), so an unscoped text query is ambiguous.
    const row = screen.getByText('JE-000001').closest('div[role="button"]')!;
    const amount = within(row).getByText((1234567.89).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    expect(amount.className).toContain('shrink-0');
    expect(amount.className).toContain('whitespace-nowrap');
    expect(amount.className).toContain('tabular-nums');
  });

  test('the source module and document type are hidden below sm', () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    // 'يدوي' also labels a source FILTER chip, so scope the lookup to the row.
    const row = screen.getByText('JE-000001').closest('div[role="button"]')!;
    const module = within(row).getByText('يدوي');
    expect(module.className).toContain('hidden');
    expect(module.className).toContain('sm:inline');
  });

  test('the page heading does not tighten Arabic letter spacing', () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    expect(screen.getByRole('heading', { level: 1 }).className).not.toContain('tracking-tight');
  });
});

describe('JournalEntriesPage expanded lines table (B42 + E8)', () => {
  test('the table sits in its own horizontal scroller and carries a min-w', async () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const panel = await expandFirstEntry();

    const table = panel.querySelector('table') as HTMLTableElement;
    expect(table).not.toBeNull();
    expect(table.className).toMatch(/min-w-\[\d+px\]/);

    const scroller = table.closest('.overflow-x-auto');
    expect(scroller).not.toBeNull();
    // The scroller is INSIDE the card, not the page: the whole page used to
    // scroll sideways instead of the table.
    expect(panel.contains(scroller)).toBe(true);
  });

  test('debit and credit are end-aligned, tabular and never wrapped (E8)', async () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const panel = await expandFirstEntry();

    const headers = Array.from(panel.querySelectorAll('thead th')) as HTMLElement[];
    const debit = headers.find((h) => h.textContent === 'مدين')!;
    const credit = headers.find((h) => h.textContent === 'دائن')!;
    expect(debit.className).toContain('text-end');
    expect(credit.className).toContain('text-end');

    const cells = Array.from(panel.querySelectorAll('tbody td')) as HTMLElement[];
    const money = cells.filter((c) => c.className.includes('text-end'));
    expect(money).toHaveLength(4);
    for (const cell of money) {
      expect(cell.className).toContain('font-mono');
      expect(cell.className).toContain('tabular-nums');
      expect(cell.className).toContain('whitespace-nowrap');
    }
  });

  test('the description cell is capped and truncates with a title', async () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const panel = await expandFirstEntry();
    const firstRowCells = Array.from(panel.querySelectorAll('tbody tr'))[0]!.querySelectorAll('td');
    const cell = firstRowCells[firstRowCells.length - 1] as HTMLElement;
    expect(cell.className).toMatch(/max-w-\[\d+px\]/);
    expect(cell.className).toContain('truncate');
    expect(cell.getAttribute('title')).toBe('مدين');
  });

  test('the "go to source" affordance is a chevron, not a bare ← glyph (C12)', async () => {
    renderPage(<JournalEntriesPage />, '/accounting/journal-entries');
    const panel = await expandFirstEntry();
    // `resolveSourceDocument('manual', …)` returns null, so the source link is
    // absent for a manual entry — assert the fallback instead: no ← anywhere in
    // the expanded panel.
    expect(panel.textContent).not.toContain('←');
  });
});

describe('JournalEntryDetailPage header (B28 + C12 + C13)', () => {
  test('the header row wraps, so post / reverse stay reachable on a phone', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    const header = screen.getByRole('heading', { level: 1 }).closest('div.flex') as HTMLElement;
    expect(header.className).toContain('flex-wrap');

    const back = screen.getByRole('button', { name: /العودة/ });
    const reverse = screen.getByRole('button', { name: 'عكس' });
    for (const control of [back, reverse]) {
      expect(control.className).toContain('whitespace-nowrap');
    }
  });

  test('the h1 can shrink and truncate, and has no tracking-tight', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1.className).toContain('min-w-0');
    expect(h1.className).toContain('truncate');
    expect(h1.className).not.toContain('tracking-tight');
    expect(h1.getAttribute('title')).toBe(`قيد يومية ${entries[0]!.entryNumber}`);
  });

  test('the back affordance is a chevron svg flipped for RTL, not a ← glyph (C12)', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    const back = screen.getByRole('button', { name: /العودة/ });
    expect(back.textContent).not.toContain('←');
    const chevron = back.querySelector('svg');
    expect(chevron).not.toBeNull();
    expect(chevron!.getAttribute('class')).toContain('rtl:scale-x-[-1]');
    expect(chevron!.getAttribute('aria-hidden')).toBe('true');
  });

  test('the entry number in the h1 is an isolated LTR run (C13)', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    const h1 = screen.getByRole('heading', { level: 1 });
    const code = h1.querySelector('bdi') as HTMLElement;
    expect(code.getAttribute('dir')).toBe('ltr');
    expect(code.textContent).toBe('JE-000001');
  });

  test('the source document link carries no parenthesised tail (C12)', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    // A manual entry has no resolvable source document, so assert on the
    // fallback: the raw Firestore id, isolated and capped rather than bare.
    const docNumber = screen.getByText('رقم المستند').nextElementSibling as HTMLElement;
    expect(docNumber.tagName).toBe('P');
    expect(docNumber.getAttribute('dir')).toBe('ltr');
    expect(docNumber.className).toContain('block');
    expect(docNumber.className).toContain('truncate');
    expect(docNumber.className).toMatch(/max-w-\[\d+px\]/);
    expect(docNumber.getAttribute('title')).toBeTruthy();
  });

  test('the journal lines table scrolls with a min-w', () => {
    renderPage(<JournalEntryDetailPage />, '/accounting/journal-entries/je1');
    const table = within(screen.getByText('بنود القيد').parentElement!).getByRole('table');
    expect(table.className).toMatch(/min-w-\[\d+px\]/);
    expect(table.closest('.overflow-x-auto')).not.toBeNull();
  });
});
