import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Avoid firebase init at import time (authStore -> lib/firebase).
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => false }),
}));

beforeEach(() => {
  cleanup();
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
