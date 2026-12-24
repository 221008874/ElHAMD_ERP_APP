import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import LoginPage from '../pages/LoginPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

const mockLogin = vi.fn();

// Firebase-free: store mock stops the authStore -> lib/firebase chain;
// firebase mocks keep the (closed) ForgotPasswordModal import safe.
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    login: (...args: unknown[]) => mockLogin(...args),
    isLoading: false,
    error: null,
    clearError: vi.fn(),
  }),
}));

vi.mock('firebase/auth', () => ({
  sendPasswordResetEmail: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(() => vi.fn()),
}));

vi.mock('../../../lib/firebase', () => ({
  auth: {},
  db: {},
}));

beforeEach(() => {
  cleanup();
  mockLogin.mockClear();
});

afterEach(() => {
  cleanup();
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/auth/login']}>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('LoginPage (firebase-free)', () => {
  test('passes axe checks', async () => {
    const { container } = renderPage();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('email and password fields are properly labelled', () => {
    renderPage();
    expect(screen.getByLabelText('البريد الإلكتروني')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('كلمة المرور')).toHaveAttribute('type', 'password');
  });

  test('submit calls login with the entered credentials', async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('البريد الإلكتروني'), {
      target: { value: 'owner@erp.local' },
    });
    fireEvent.change(screen.getByLabelText('كلمة المرور'), {
      target: { value: 'secret123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول إلى النظام' }));
    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('owner@erp.local', 'secret123');
    });
  });

  test('forgot-password button opens the reset modal', async () => {
    const { container } = renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'نسيت كلمة المرور؟' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
