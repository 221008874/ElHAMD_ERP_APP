import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Breadcrumbs } from './Breadcrumbs';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderCrumbs(path: string, variant?: 'full' | 'current') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Breadcrumbs variant={variant} />
    </MemoryRouter>,
  );
}

describe('Breadcrumbs', () => {
  test('dashboard shows a single current crumb', () => {
    renderCrumbs('/dashboard');
    const current = screen.getByText('لوحة التحكم');
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  test('section page trails home → section → page with links', () => {
    renderCrumbs('/production/orders');
    expect(screen.getByRole('link', { name: 'الرئيسية' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('link', { name: 'الإنتاج' })).toHaveAttribute('href', '/production');
    expect(screen.getByText('أوامر التشغيل')).toHaveAttribute('aria-current', 'page');
  });

  test('record id segment renders a details crumb', () => {
    renderCrumbs('/production/orders/abc123');
    expect(screen.getByRole('link', { name: 'أوامر التشغيل' })).toHaveAttribute(
      'href',
      '/production/orders',
    );
    expect(screen.getByText('التفاصيل')).toHaveAttribute('aria-current', 'page');
  });

  test('master-data pages include the section crumb', () => {
    renderCrumbs('/master-data/products');
    expect(screen.getByText('البيانات الأساسية')).toBeInTheDocument();
    expect(screen.getByText('المنتجات')).toHaveAttribute('aria-current', 'page');
  });

  test('accounting settings resolves to the accounting label, not app settings', () => {
    renderCrumbs('/accounting/settings');
    expect(screen.getByText('إعدادات المحاسبة')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'المحاسبة' })).toHaveAttribute('href', '/accounting');
  });

  test('nav landmark is labelled', () => {
    renderCrumbs('/sales/orders');
    expect(screen.getByRole('navigation', { name: 'مسار التنقل' })).toBeInTheDocument();
  });

  test('current variant shows only the page label', () => {
    renderCrumbs('/inventory/transfers', 'current');
    expect(screen.getByText('المناقلات')).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByText('الرئيسية')).not.toBeInTheDocument();
  });
});
