/**
 * AuditLogsPage responsive filter bar + bidi-safe id cells.
 *
 * Four defects, all in the same two places:
 *
 *  - C22 — `SelectField`'s `className` now lands on the CONTAINER, so the
 *    native-input classes the call site passed (`px-3 py-1.5 …`) have to move to
 *    `triggerClassName` or the button ends up with a second border/padding while
 *    the wrapper is styled as if it were a control.
 *  - F5 — a picker with neither `label` nor `ariaLabel` is named only by its
 *    placeholder, which the selection REPLACES, so it silently loses its
 *    accessible name the moment a value is chosen.
 *  - B — the bar mixed FOUR control heights in one row (two text inputs and two
 *    date inputs sized to the browser default beside a 40px picker and a ~34px
 *    refresh button).
 *  - C13/C14 — the 20-character resource id and the user email had no `truncate`
 *    /`max-w` (so the cell GREW instead of ellipsising) and no `dir="ltr"`.
 */
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

const queryPage = vi.hoisted(() => vi.fn());
const hasPermission = vi.hoisted(() => vi.fn(() => true));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission }),
}));

vi.mock('firebase/firestore', () => ({}));
vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../../services/AuditService', () => ({
  AuditService: { queryPage: (...a: unknown[]) => queryPage(...a) },
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

import AuditLogsPage from '../pages/AuditLogsPage';

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuditLogsPage />
    </QueryClientProvider>,
  );
}

const RESOURCE_ID = 'QpWWjAnT3J1XpVlNMoOf';

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
  queryPage.mockResolvedValue({
    logs: [{
      id: 'l1',
      action: 'create',
      resource: 'purchase_orders',
      resourceId: RESOURCE_ID,
      userId: 'alice',
      userEmail: 'alice.with.a.long.address@example-company.com',
      details: {},
      timestamp: { toDate: () => new Date('2026-01-01T00:00:00Z') },
    }],
    hasMore: false,
    lastCursor: undefined,
    totalCount: 1,
  });
});

afterEach(() => cleanup());

describe('AuditLogsPage filter bar', () => {
  it('styles the picker TRIGGER, not the container (C22)', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    const triggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="listbox"]'),
    );
    expect(triggers.length).toBeGreaterThanOrEqual(2);

    for (const trigger of triggers) {
      // The native-input classes must be on the button; the wrapper must carry
      // only layout. Before the fix these landed on the container and the button
      // kept its own `h-10`, giving four heights in one row.
      expect(trigger.className).toContain('sm:w-44');
      expect(trigger.className).toContain('h-10');
      expect(trigger.parentElement!.className).not.toContain('px-3');
    }

    expect(container.querySelectorAll('.h-10').length).toBeGreaterThanOrEqual(4);
  });

  it('gives both pickers an explicit accessible name that survives a selection (F5)', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    // Without an `ariaLabel` these were named only by their placeholder, which
    // the chosen value replaces.
    expect(screen.getByRole('button', { name: 'تصفية حسب المستخدم' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تصفية حسب الإجراء' })).toBeInTheDocument();
  });
});

describe('AuditLogsPage log table', () => {
  it('truncates the resource id instead of letting the cell grow, and keeps it titled', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    const idCell = screen.getByTitle(RESOURCE_ID);
    expect(idCell).toHaveAttribute('dir', 'ltr');
    // BLOCK + max-w + truncate: the `truncate`d `<span>` used here had no width
    // bound, so the cell grew to fit a 20-character id and the tooltip never
    // had to appear.
    expect(idCell.className).toContain('block');
    expect(idCell.className).toContain('max-w-[160px]');
    expect(idCell.className).toContain('truncate');

    const td = idCell.closest('td')!;
    expect(td).toBeInTheDocument();
    expect(container.querySelector('table.min-w-\\[760px\\]')).not.toBeNull();
  });

  it('isolates the user email as an LTR truncated block', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    const email = screen.getByTitle('alice.with.a.long.address@example-company.com');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email.className).toContain('block');
    expect(email.className).toContain('truncate');
  });

  it('never renders a raw Latin module code as the cell text (C14)', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    // `purchase_orders` used to be the visible cell content. It stays
    // recoverable in the tooltip (and in full in the details drawer).
    const row = screen.getAllByRole('row')[1]!;
    expect(row.textContent).not.toContain('purchase_orders');
    expect(within(row).getByTitle('purchase_orders')).toBeInTheDocument();
  });

  it('gives every header one line so the header band matches the rows', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByRole('table')).toBeInTheDocument());

    for (const th of screen.getAllByRole('columnheader')) {
      expect(th.className).toContain('whitespace-nowrap');
    }
  });
});
