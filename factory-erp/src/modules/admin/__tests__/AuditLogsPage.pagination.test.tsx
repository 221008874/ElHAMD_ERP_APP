/**
 * M6 — the audit screen asks the database for a page, not for "the newest 200".
 *
 * The page used to fetch one fixed window and filter it in the browser, so an
 * old action was unreachable no matter which filters were set. It now pages
 * through a filtered query and shows the total number of matching rows.
 */
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

const queryPageMock = vi.hoisted(() => vi.fn());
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
  AuditService: { queryPage: (...a: unknown[]) => queryPageMock(...a) },
}));

vi.mock('../../../hooks/useUsers', () => ({
  useUserList: () => ({ data: { data: [] } }),
}));

import AuditLogsPage from '../pages/AuditLogsPage';

function page(ids: string[], overrides: Record<string, unknown> = {}) {
  return {
    logs: ids.map((id) => ({
      id,
      action: 'create',
      resource: 'products',
      resourceId: id,
      userId: 'alice',
      userEmail: 'alice@example.com',
      details: {},
      timestamp: { toDate: () => new Date('2026-01-01T00:00:00Z') },
    })),
    hasMore: false,
    lastCursor: undefined,
    totalCount: ids.length,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryPageMock.mockResolvedValue(page(['l1', 'l2']));
  hasPermission.mockReturnValue(true);
});

afterEach(() => cleanup());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AuditLogsPage />
    </QueryClientProvider>,
  );
}

describe('AuditLogsPage', () => {
  it('asks the service for a page and shows the total count', async () => {
    queryPageMock.mockResolvedValue(page(['l1', 'l2'], { totalCount: 431 }));

    renderPage();

    await waitFor(() => expect(queryPageMock).toHaveBeenCalled());
    expect(queryPageMock.mock.calls[0]?.[0]).toMatchObject({ pageSize: 50 });
    // The numeric range sits in its own `<bdi dir="ltr">` isolate so the bidi
    // algorithm cannot reorder "1–2" into "2–1", which splits the text across two
    // nodes. Match on the composed text of the wrapper instead of one node.
    const range = await screen.findByText((_content, element) =>
      (element?.textContent ?? '').replace(/\s+/g, ' ').trim() === '1–2 من 431',
    );
    expect(range).toBeInTheDocument();
    // The isolate itself must still be LTR, which is the actual fix.
    expect(range.querySelector('bdi[dir="ltr"]')?.textContent).toBe('1–2');
  });

  it('does not fetch anything for a caller without audit:read', async () => {
    hasPermission.mockReturnValue(false);

    renderPage();

    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
    expect(queryPageMock).not.toHaveBeenCalled();
  });

  it('pushes the action filter into the query and resets paging', async () => {
    queryPageMock.mockResolvedValue(page(['l1'], { hasMore: true, totalCount: 90 }));
    renderPage();
    await waitFor(() => expect(queryPageMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'تصفية حسب الإجراء' }));
    const option = (await screen.findAllByText('إنشاء')).find((el) => el.tagName === 'SPAN')!;
    fireEvent.click(option);

    await waitFor(() => {
      const last = queryPageMock.mock.calls[queryPageMock.mock.calls.length - 1]?.[0] as Record<string, unknown>;
      expect(last.action).toBe('create');
      expect(last.page).toBeUndefined();
    });
  });

  it('passes the date window to the query as bounds', async () => {
    renderPage();
    await waitFor(() => expect(queryPageMock).toHaveBeenCalled());

    const fromInput = screen.getByLabelText('من تاريخ') as HTMLInputElement;
    fireEvent.change(fromInput, { target: { value: '2026-01-01' } });

    await waitFor(() => {
      const last = queryPageMock.mock.calls[queryPageMock.mock.calls.length - 1]?.[0] as { from?: Date };
      expect(last.from).toBeInstanceOf(Date);
    });
  });

  it('requests the next page with the cursor it was handed', async () => {
    queryPageMock.mockResolvedValueOnce(page(['l1'], { hasMore: true, lastCursor: { id: 'l1' }, totalCount: 2 }));
    queryPageMock.mockResolvedValueOnce(page(['l2'], { totalCount: 2 }));

    renderPage();
    await waitFor(() => expect(screen.getByText('التالي')).toBeEnabled());

    fireEvent.click(screen.getByText('التالي'));

    await waitFor(() => {
      const last = queryPageMock.mock.calls[queryPageMock.mock.calls.length - 1]?.[0] as Record<string, unknown>;
      expect(last.cursor).toEqual({ id: 'l1' });
    });
  });
});
