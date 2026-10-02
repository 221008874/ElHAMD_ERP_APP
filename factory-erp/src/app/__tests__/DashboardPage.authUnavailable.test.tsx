/**
 * H5 — the dashboard must not attribute a failed auth check to a permissions
 * problem.
 *
 * `AnalyticsService.hasDomainPermission` was
 * `resolveAuthContext().catch(() => null)` and a null context became `false`,
 * so every domain landed in `skippedDomains`, `allDomainsSkipped` was true, and
 * the page told the user "حسابك لا يملك دوراً صالحاً" — an expired token or a
 * dropped connection reported as a role-configuration fault, sending the user
 * to fix a permissions problem they may not have.
 */
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, expect, afterEach, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';

const kpisMock = vi.hoisted(() => vi.fn());
const refetchMock = vi.hoisted(() => vi.fn());
const hasPermission = vi.hoisted(() => vi.fn(() => true));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { displayName: 'مستخدم' }, hasPermission }),
}));

vi.mock('../../hooks/useAnalytics', () => ({
  useFactoryKpis: () => ({
    data: kpisMock(),
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: refetchMock,
  }),
}));

vi.mock('../../components/feedback/toast/Toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

import DashboardPage from '../pages/DashboardPage';

const ALL_DOMAINS = [
  'inventory', 'procurement', 'production', 'quality', 'sales', 'maintenance', 'mrp',
];

/** No KPI succeeded — the shape an unresolvable auth context produces. */
function kpis(authUnavailable: boolean) {
  return {
    inventory: null,
    procurement: null,
    production: null,
    quality: null,
    maintenance: null,
    mrp: null,
    generatedAt: new Date('2026-06-21T10:00:00Z'),
    skippedDomains: ALL_DOMAINS,
    authUnavailable,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  hasPermission.mockReturnValue(true);
});

afterEach(() => cleanup());

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe('DashboardPage — auth check degradation', () => {
  test('says the permission check is temporarily unavailable, not that the role is invalid', () => {
    kpisMock.mockReturnValue(kpis(true));
    renderPage();

    expect(screen.getByText('تعذّر التحقق من صلاحياتك مؤقتاً. تحقق من الاتصال ثم أعد المحاولة.'))
      .toBeInTheDocument();
    // The misattribution: it is NOT a permissions problem, so it must not be
    // presented as one.
    expect(screen.queryByText(/حسابك لا يملك دوراً صالحاً/)).not.toBeInTheDocument();
    expect(screen.queryByText(/بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات/))
      .not.toBeInTheDocument();
    // The retry that would actually fix it stays on screen.
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeInTheDocument();
  });

  test('still blames permissions when the context resolved and genuinely lacked them', () => {
    kpisMock.mockReturnValue(kpis(false));
    renderPage();

    expect(screen.getByText(/حسابك لا يملك دوراً صالحاً/)).toBeInTheDocument();
    expect(screen.queryByText('تعذّر التحقق من صلاحياتك مؤقتاً. تحقق من الاتصال ثم أعد المحاولة.'))
      .not.toBeInTheDocument();
  });

  test('names the specific hidden modules only when permissions are the real cause', () => {
    kpisMock.mockReturnValue({
      ...kpis(false),
      skippedDomains: ['quality', 'maintenance'],
    });
    renderPage();

    expect(screen.getByText(/بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات: الجودة، الأصول والصيانة\./))
      .toBeInTheDocument();
  });

  test('renders the retry button for an auth-unavailable dashboard', () => {
    kpisMock.mockReturnValue(kpis(true));
    renderPage();

    const retry = screen.getByRole('button', { name: 'إعادة المحاولة' });
    retry.click();
    expect(refetchMock).toHaveBeenCalled();
  });
});