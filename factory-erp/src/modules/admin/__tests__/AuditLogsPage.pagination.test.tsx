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
const toastMock = vi.hoisted(() => vi.fn());

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission }),
}));

vi.mock('firebase/firestore', () => ({}));

vi.mock('../../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: toastMock }),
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

  /*
    H3. `useQuery` destructured no `error`, so on rejection `data` was undefined,
    `logs` fell back to `[]`, and the page rendered the empty state —
    "لا توجد سجلات تدقيق". On a compliance surface that is the worst possible
    answer: it tells an auditor there is no activity when the truth is that the
    log could not be loaded.
  */
  it('renders a distinct error state, never the empty state, when the read fails', async () => {
    queryPageMock.mockRejectedValue(new Error('permission-denied'));

    renderPage();

    expect(await screen.findByText('تعذّر تحميل سجلات التدقيق')).toBeInTheDocument();
    // The false negative must not appear anywhere.
    expect(screen.queryByText('لا توجد سجلات تدقيق')).not.toBeInTheDocument();
    // And the page must state plainly that the failure is not an absence.
    expect(screen.getByText(/لم يُعرض أي سجل\. هذا يعني أن التحميل فشل، لا أنه لا توجد عمليات مسجّلة\./))
      .toBeInTheDocument();
    // A retry affordance, per the DataTable error branch.
    expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
    // Paging over a dataset that never loaded is meaningless.
    expect(screen.queryByRole('button', { name: 'التالي' })).not.toBeInTheDocument();
  });

  it('shows an Arabic reason rather than the raw service error', async () => {
    queryPageMock.mockRejectedValue(new Error('FirebaseError: Missing or insufficient permissions.'));

    renderPage();

    await waitFor(() => expect(screen.getByText('تعذّر تحميل سجلات التدقيق')).toBeInTheDocument());
    expect(screen.queryByText(/FirebaseError/)).not.toBeInTheDocument();
  });

  it('retries the read when the error state retry is used', async () => {
    queryPageMock.mockRejectedValueOnce(new Error('unavailable'));
    queryPageMock.mockResolvedValueOnce(page(['l1']));

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'حاول مرة أخرى' }));

    expect(await screen.findByText('عرض')).toBeInTheDocument();
    expect(screen.queryByText('تعذّر تحميل سجلات التدقيق')).not.toBeInTheDocument();
  });

it('still renders the empty state when the read succeeds with no rows', async () => {
    queryPageMock.mockResolvedValue(page([]));

    renderPage();

    expect(await screen.findByText('لا توجد سجلات تدقيق')).toBeInTheDocument();
    expect(screen.queryByText('تعذّر تحميل سجلات التدقيق')).not.toBeInTheDocument();
  });

  /*
    H3 (second half). `handleRefetch` fired an INFO toast titled "loading" and
    then nothing — a toast that never resolves, on a compliance page whose
    operator has no other signal about whether their refresh worked. It must
    now report the actual outcome.
  */
  it('reports a successful refresh as a success, not as an endless "loading"', async () => {
    renderPage();
    await waitFor(() => expect(queryPageMock).toHaveBeenCalled());
    toastMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));

    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success' }),
    ));
    expect(toastMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'info' }));
  });

  it('reports a failed refresh as an error with the reason', async () => {
    renderPage();
    await waitFor(() => expect(queryPageMock).toHaveBeenCalled());
    queryPageMock.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));
    toastMock.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));

    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
description: expect.stringContaining('لا تملك صلاحية'),
    })));
  });
});
