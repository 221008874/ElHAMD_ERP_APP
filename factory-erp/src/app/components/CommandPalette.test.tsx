import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { CommandPalette } from './CommandPalette';

expect.extend(toHaveNoViolations);

const authState = vi.hoisted(() => ({
  hasPermission: (_permission: string) => true,
}));

// Avoid firebase init at import time (authStore -> lib/firebase).
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (state: unknown) => unknown) => {
    const state = {
      hasPermission: authState.hasPermission,
      logout: vi.fn(async () => {}),
    };
    return selector ? selector(state) : state;
  },
}));

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  authState.hasPermission = () => true;
});

afterEach(() => {
  cleanup();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

function renderPalette() {
  const onOpenChange = vi.fn();
  const onShowShortcuts = vi.fn();
  const utils = render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <CommandPalette open onOpenChange={onOpenChange} onShowShortcuts={onShowShortcuts} />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { onOpenChange, onShowShortcuts, ...utils };
}

const optionNames = () => screen.getAllByRole('option').map((o) => o.textContent ?? '');

describe('CommandPalette', () => {
  test('passes axe checks while open', async () => {
    const { container } = renderPalette();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('lists destinations from the shared navigation model', () => {
    renderPalette();
    const names = optionNames();
    expect(names.some((n) => n.includes('لوحة التحكم'))).toBe(true);
    expect(names.some((n) => n.includes('الأرصدة'))).toBe(true);
    expect(names.some((n) => n.includes('اختصارات لوحة المفاتيح'))).toBe(true);
  });

  test('only offers routes the permission predicate allows', () => {
    authState.hasPermission = (permission) => permission !== 'inventory:read';
    renderPalette();
    expect(optionNames().some((n) => n.includes('الأرصدة'))).toBe(false);
    // A route from another module is unaffected.
    expect(optionNames().some((n) => n.includes('المنتجات'))).toBe(true);
  });

  test('filters with Arabic-aware matching (no hamza, ta marbuta typed as ha)', () => {
    renderPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ارصده' } });
    const names = optionNames();
    expect(names.some((n) => n.includes('الأرصدة'))).toBe(true);
    expect(names.some((n) => n.includes('لوحة التحكم'))).toBe(false);
  });

  test('shows an empty message when nothing matches', () => {
    renderPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zzzz لا يوجد' } });
    expect(screen.getByText(/لا توجد نتائج مطابقة/)).toBeInTheDocument();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });

  test('Enter opens the active result and closes the palette', () => {
    const { onOpenChange } = renderPalette();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByTestId('location')).toHaveTextContent('/dashboard');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('arrow keys move the active option before Enter', () => {
    renderPalette();
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const options = screen.getAllByRole('option');
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('aria-selected', 'false');
    fireEvent.keyDown(input, { key: 'Enter' });
    // Second nav entry in sidebar order is the products page.
    expect(screen.getByTestId('location')).toHaveTextContent('/master-data/products');
  });

  test('Escape closes the palette', () => {
    const { onOpenChange } = renderPalette();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('recent destinations lead the list when the query is empty', () => {
    window.localStorage.setItem('elhamd-erp-recent-pages', JSON.stringify(['/production/orders']));
    renderPalette();
    expect(optionNames()[0]).toContain('أوامر التشغيل');
  });

  test('a shortcuts action hands off to the shortcuts dialog', () => {
    const { onShowShortcuts } = renderPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'اختصارات' } });
    fireEvent.click(screen.getByRole('option', { name: /اختصارات لوحة المفاتيح/ }));
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
  });

  test('quick-create actions are searchable and open the page create dialog', () => {
    renderPalette();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'منتج جديد' } });
    fireEvent.click(screen.getByRole('option', { name: /إنشاء: منتج جديد/ }));
    // PageTemplate consumes ?create=1 and opens the dialog.
    expect(screen.getByTestId('location')).toHaveTextContent('/master-data/products?create=1');
  });
});
