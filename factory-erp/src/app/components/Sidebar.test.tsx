import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Mutable so the user-account suite can render the footer; `vi.mock` factories
// are hoisted, hence `vi.hoisted`.
const authState = vi.hoisted(() => ({
  user: null as { displayName: string; email: string } | null,
}));

// Avoid firebase init at import time (authStore -> lib/firebase).
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: authState.user,
    hasPermission: () => true,
    hasAnyPermission: () => true,
    hasAllPermissions: () => true,
    logout: vi.fn(),
  }),
}));

beforeEach(() => {
  cleanup();
  authState.user = null;
});

afterEach(() => {
  cleanup();
});

function renderSidebar(initialEntries: string[] = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <Sidebar />
    </MemoryRouter>,
  );
}

describe('Sidebar accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = renderSidebar();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('renders labeled complementary and navigation landmarks', () => {
    renderSidebar();
    expect(screen.getByRole('complementary', { name: 'الشريط الجانبي' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'التنقل الرئيسي' })).toBeInTheDocument();
  });

  test('decorative icons are hidden from assistive tech', () => {
    const { container } = renderSidebar();
    const svgs = container.querySelectorAll('nav svg');
    expect(svgs.length).toBeGreaterThan(0);
    svgs.forEach((svg) => {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    });
  });

  test('section toggles expose expand state with a valid controlled region', () => {
    renderSidebar();
    const toggles = screen.getAllByRole('button', { expanded: false });
    expect(toggles.length).toBeGreaterThan(0);
    toggles.forEach((toggle) => {
      const controls = toggle.getAttribute('aria-controls');
      expect(controls).not.toBeNull();
      // Collapsed sections render no controlled region yet; expanded ones must.
      if (toggle.getAttribute('aria-expanded') === 'true') {
        expect(document.getElementById(controls as string)).not.toBeNull();
      }
    });
  });

  test('expanding a section reveals its labelled region', () => {
    renderSidebar();
    const toggle = screen.getAllByRole('button', { expanded: false })[0];
    const controls = toggle.getAttribute('aria-controls') as string;
    expect(document.getElementById(controls)).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(controls)).not.toBeNull();
  });

  test('active link is exposed with aria-current', () => {
    renderSidebar(['/dashboard']);
    const active = screen.getByRole('link', { current: 'page' });
    expect(active).toHaveAttribute('href', '/dashboard');
  });
});

/**
 * Every nav row is a touch target. The section toggle already used
 * `min-h-[44px]`, but the top-level links (~36px) and the child links (~30px)
 * fell short of it.
 */
describe('Sidebar touch targets (D11)', () => {
  test('every top-level nav row is at least a 44px target', () => {
    const { container } = renderSidebar();
    // Top-level rows render directly under <nav>; section rows are wrapped in
    // a <div>, and their children in a further <div>.
    const topLevel = container.querySelectorAll('nav > a');
    expect(topLevel.length).toBeGreaterThan(0);
    topLevel.forEach((a) => {
      expect((a.getAttribute('class') ?? '').split(/\s+/)).toContain('min-h-[44px]');
    });
  });

  test('every child nav row is at least a 44px target', () => {
    const { container } = renderSidebar(['/inventory/stock-levels']);
    const children = container.querySelectorAll('nav > div > div a');
    expect(children.length).toBeGreaterThan(0);
    children.forEach((a) => {
      expect((a.getAttribute('class') ?? '').split(/\s+/)).toContain('min-h-[44px]');
    });
  });

  test('the section toggle keeps its 44px minimum', () => {
    const { container } = renderSidebar();
    const toggle = container.querySelector('nav > div > button')!;
    expect((toggle.getAttribute('class') ?? '').split(/\s+/)).toContain('min-h-[44px]');
  });
});

describe('Sidebar user footer (D11)', () => {
  test('a long display name truncates instead of pushing the logout button out', () => {
    authState.user = {
      displayName: 'محمد عبد الرحمن الشناوي المصري',
      email: 'a.very.long.email.address@example.com',
    };
    const { container } = renderSidebar();
    const name = screen.getByText(authState.user.displayName);
    const cls = (name.getAttribute('class') ?? '').split(/\s+/);
    expect(cls).toContain('truncate');
    expect(name).toHaveAttribute('title', authState.user.displayName);

    // The email truncates too, and carries the paired title.
    const email = screen.getByText(authState.user.email);
    expect((email.getAttribute('class') ?? '').split(/\s+/)).toContain('truncate');
    expect(email).toHaveAttribute('title', authState.user.email);

    // The logout button stays on the row and does not shrink.
    const logout = screen.getByRole('button', { name: /تسجيل الخروج/ });
    expect((logout.getAttribute('class') ?? '').split(/\s+/)).toContain('shrink-0');
    expect(container).toBeTruthy();
  });
});

describe('Sidebar brand tile (D14)', () => {
  test('the mark tile is decorative and the product name stays readable', () => {
    renderSidebar();
    // The warm brand mark is the Arabic «ح»; the adjacent name span already
    // announces the product, so the mark itself must stay decorative.
    const tile = screen.getByText('ح').parentElement!;
    expect(tile.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // One name, not two: the old English subtitle duplicated the product name.
    const name = screen.getByText('نظام الحمد');
    expect((name.getAttribute('class') ?? '').split(/\s+/)).toContain('truncate');
    expect(name).toHaveAttribute('title', 'ELHAMD ERP');
  });
});

describe('Sidebar navigation filter', () => {
  test('filters to matching pages and auto-expands their section', () => {
    renderSidebar();
    const filter = screen.getByRole('searchbox', { name: 'تصفية القائمة' });
    // Typed without the hamza: Arabic-aware matching folds أ -> ا and ة -> ه.
    fireEvent.change(filter, { target: { value: 'ارصده' } });
    // "الأرصدة" is a child of المخزون; it is revealed without expanding.
    expect(screen.getByRole('link', { name: 'الأرصدة' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'المنتجات' })).not.toBeInTheDocument();
  });

  test('shows an explicit empty message when nothing matches', () => {
    renderSidebar();
    fireEvent.change(screen.getByRole('searchbox', { name: 'تصفية القائمة' }), {
      target: { value: 'zzz لا يوجد' },
    });
    expect(screen.getByText('لا توجد نتائج مطابقة.')).toBeInTheDocument();
  });

  test('clearing the filter restores the full tree', () => {
    renderSidebar();
    const filter = screen.getByRole('searchbox', { name: 'تصفية القائمة' });
    fireEvent.change(filter, { target: { value: 'الأرصدة' } });
    expect(screen.queryByRole('link', { name: 'المنتجات' })).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: '' } });
    expect(screen.getByRole('link', { name: 'المنتجات' })).toBeInTheDocument();
  });
});

function NavProbe() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/inventory/stock-levels')}>انتقل</button>;
}

describe('Sidebar active section', () => {
  test('navigating to a page expands its collapsed section', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Sidebar />
        <NavProbe />
      </MemoryRouter>,
    );
    const toggle = screen.getByRole('button', { name: /المخزون/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'الأرصدة' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'انتقل' }));

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'الأرصدة' })).toBeInTheDocument();
  });
});
