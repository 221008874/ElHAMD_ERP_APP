import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';

// The auth store constructs a Firestore client transitively through
// src/lib/firebase.ts at import time, and its RolesService dependency
// instantiates RolePermissionIndexService (which also needs `db`). The unit
// project's Firestore-I/O guard fails closed on any test that can reach a
// client, so all three are stubbed before the store is imported — the same
// treatment src/stores/__tests__/authStore.offboarding.test.ts uses.
vi.mock('../../../lib/firebase', () => ({
  auth: { onAuthStateChanged: vi.fn(() => () => undefined), currentUser: null },
}));
vi.mock('../../../services/RolesService', () => ({
  rolesService: { getById: vi.fn(async () => null) },
}));
vi.mock('../../../services/UsersService', () => ({
  usersService: { getById: vi.fn(async () => null) },
}));

const { StatusBanners } = await import('../StatusBanners');
const { useAuthStore, MISSING_ROLE_ERROR } = await import('../../../stores/authStore');

/**
 * Two conditions in which the app looks entirely normal while showing the user
 * something untrue. Neither throws, so neither can be surfaced by the error
 * machinery — they have to be rendered.
 */
function setConnectivity(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
}

describe('StatusBanners', () => {
  beforeEach(() => {
    setConnectivity(true);
    useAuthStore.setState({
      user: { id: 'u1', firebaseUid: 'u1', email: 'a@b.c', displayName: 'A', roleId: 'viewer-role', isActive: true } as never,
      role: { id: 'viewer-role', name: 'Viewer', description: '', permissions: [], isSystem: true } as never,
      roleMissing: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders nothing for a healthy user online', () => {
    const { container } = render(<StatusBanners />);
    expect(container.firstChild).toBeNull();
  });

  it('warns when the browser goes offline', () => {
    const { container } = render(<StatusBanners />);
    expect(container.firstChild).toBeNull();

    act(() => {
      setConnectivity(false);
      window.dispatchEvent(new Event('offline'));
    });

    // The message must be Arabic and must tell the user the data may be stale,
    // not merely that they are offline.
    expect(screen.getByText(/لا يوجد اتصال بالإنترنت/)).toBeTruthy();
    expect(screen.getByText(/قد تكون البيانات المعروضة قديمة/)).toBeTruthy();
  });

  it('clears the offline warning when connectivity returns', () => {
    render(<StatusBanners />);
    act(() => {
      setConnectivity(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText(/لا يوجد اتصال/)).toBeTruthy();

    act(() => {
      setConnectivity(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByText(/لا يوجد اتصال/)).toBeNull();
  });

  it('shows the missing-role banner when roleMissing is set', () => {
    useAuthStore.setState({
      user: { id: 'u1', firebaseUid: 'u1', email: 'a@b.c', displayName: 'A', roleId: 'QpWWjAnT3J1XpVlNMoOf', isActive: true } as never,
      role: null,
      roleMissing: true,
    });

    render(<StatusBanners />);

    expect(screen.getByText(MISSING_ROLE_ERROR)).toBeTruthy();
    // The internal document id must not be rendered anywhere.
    expect(screen.queryByText(/QpWWjAnT3J1XpVlNMoOf/)).toBeNull();
  });

  it('derives the missing-role banner from a null role even if roleMissing was not set', () => {
    // Defence in depth: the component must not depend solely on the store flag,
    // so a path that forgets to set it still produces the warning.
    useAuthStore.setState({ role: null, roleMissing: false });
    render(<StatusBanners />);
    expect(screen.getByText(MISSING_ROLE_ERROR)).toBeTruthy();
  });

  it('does NOT show the missing-role banner for an owner with no role document', () => {
    useAuthStore.setState({
      user: { id: 'o1', firebaseUid: 'o1', email: 'o@b.c', displayName: 'O', roleId: 'owner', isActive: true } as never,
      role: null,
      roleMissing: false,
    });

    const { container } = render(<StatusBanners />);
    // An owner is fully authorized via the claim, so flagging them would break
    // the only recovery path the app has.
    expect(container.firstChild).toBeNull();
  });

  it('shows both banners at once when offline AND the role is missing', () => {
    useAuthStore.setState({ role: null, roleMissing: true });
    setConnectivity(false);

    render(<StatusBanners />);

    expect(screen.getByText(MISSING_ROLE_ERROR)).toBeTruthy();
    expect(screen.getByText(/لا يوجد اتصال بالإنترنت/)).toBeTruthy();
  });

  it('announces itself politely to assistive technology', () => {
    useAuthStore.setState({ role: null, roleMissing: true });
    const { container } = render(<StatusBanners />);
    const region = container.querySelector('[role="status"]');
    expect(region).toBeTruthy();
    expect(region!.getAttribute('aria-live')).toBe('polite');
  });

  it('removes its listeners on unmount', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<StatusBanners />);
    unmount();
    const events = removeSpy.mock.calls.map((c) => c[0]);
    expect(events).toContain('online');
    expect(events).toContain('offline');
  });
});

/**
 * The banner sits above the page content, so its own height is taken out of the
 * table's visible area. `min-w-0` without `flex-1` let the long offline string
 * wrap into a four-line strip that pushed the table below the fold.
 */
describe('StatusBanners strip layout (D13)', () => {
  beforeEach(() => {
    setConnectivity(false);
    useAuthStore.setState({
      user: { id: 'u1', firebaseUid: 'u1', email: 'a@b.c', displayName: 'A', roleId: 'r', isActive: true } as never,
      role: { id: 'r', name: 'Viewer', description: '', permissions: [], isSystem: true } as never,
      roleMissing: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the offline message takes the remaining width instead of wrapping a narrow column', () => {
    const { container } = render(<StatusBanners />);
    const message = screen.getByText(/لا يوجد اتصال بالإنترنت/);
    const cls = (message.getAttribute('class') ?? '').split(/\s+/);
    expect(cls).toContain('flex-1');
    expect(cls).toContain('min-w-0');
  });

  it('the missing-role message takes the remaining width too', () => {
    setConnectivity(true);
    useAuthStore.setState({ role: null, roleMissing: true });
    const { container } = render(<StatusBanners />);
    const message = screen.getByText(MISSING_ROLE_ERROR);
    const cls = (message.getAttribute('class') ?? '').split(/\s+/);
    expect(cls).toContain('flex-1');
    expect(container.querySelectorAll('.px-4.sm\\:px-6').length).toBeGreaterThan(0);
  });

  it('horizontal padding softens below sm on both strips', () => {
    const { container } = render(<StatusBanners />);
    const strips = container.querySelectorAll('[role="status"] > div');
    expect(strips.length).toBeGreaterThan(0);
    strips.forEach((strip) => {
      const cls = (strip.getAttribute('class') ?? '').split(/\s+/);
      expect(cls).toContain('px-4');
      expect(cls).toContain('sm:px-6');
    });
  });
});
