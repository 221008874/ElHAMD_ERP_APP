import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect } from 'vitest';
import '@testing-library/jest-dom';
import { RouteA11y } from './RouteA11y';
import { __resetModalStack, createModalId, popModal, pushModal } from '../../lib/modalStack';

function GoTo({ to }: { to: string }) {
  const navigate = useNavigate();
  return <button onClick={() => navigate(to)}>انتقل</button>;
}

function renderAt(path = '/dashboard') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RouteA11y />
      <main id="main-content" tabIndex={-1}>المحتوى</main>
      <GoTo to="/production/orders" />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  __resetModalStack();
  document.title = '';
});

afterEach(() => {
  cleanup();
  __resetModalStack();
});

describe('RouteA11y', () => {
  test('names the document after the current page', () => {
    renderAt('/dashboard');
    expect(document.title).toBe('لوحة التحكم · ELHAMD ERP');
  });

  test('a record page is titled as details, not as its collection', () => {
    renderAt('/production/orders/abc123');
    expect(document.title).toBe('التفاصيل · ELHAMD ERP');
  });

  test('moves focus to main content after navigation, and retitles', () => {
    renderAt('/dashboard');
    const main = document.getElementById('main-content')!;
    expect(main).not.toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'انتقل' }));
    expect(document.title).toBe('أوامر التشغيل · ELHAMD ERP');
    expect(main).toHaveFocus();
  });

  test('does not steal focus while a dialog is open', () => {
    renderAt('/dashboard');
    const modalId = createModalId();
    pushModal(modalId);
    fireEvent.click(screen.getByRole('button', { name: 'انتقل' }));
    expect(document.getElementById('main-content')).not.toHaveFocus();
    popModal(modalId);
  });

  test('records the visited route for the command palette', () => {
    renderAt('/production/orders');
    expect(JSON.parse(window.localStorage.getItem('elhamd-erp-recent-pages') ?? '[]')).toContain(
      '/production/orders',
    );
  });
});
