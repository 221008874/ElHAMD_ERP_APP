/**
 * The password-reset modal now behaves like every other dialog in the app.
 *
 * It used to be the only dialog that opted out of the shared modal stack
 * (`src/lib/modalStack.ts`), so its document-level Escape listener was
 * invisible to `isTopModal`: one Escape press was seen by BOTH this modal and
 * whatever sat above it and tore down two layers at once. Registering also
 * brings the reference-counted body scroll lock.
 *
 * Alongside that: it announced `role="dialog"` with NO accessible name, never
 * moved focus into itself, used a flat `p-4` inset (a 288px panel at 320px), a
 * non-wrapping footer whose long Arabic label overflowed the panel, and a title
 * with no width bound next to a fixed 40px close button.
 */
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';

import ForgotPasswordModal from '../components/ForgotPasswordModal';
import { __resetModalStack } from '../../../lib/modalStack';

vi.mock('../../../services/AuthService', () => ({
  authService: { sendPasswordReset: vi.fn(async () => undefined) },
}));

beforeEach(() => {
  cleanup();
  __resetModalStack();
});

afterEach(() => {
  cleanup();
  __resetModalStack();
});

function renderModal(open: boolean, onOpenChange: (open: boolean) => void = () => {}) {
  return render(<ForgotPasswordModal open={open} onOpenChange={onOpenChange} />);
}

describe('ForgotPasswordModal dialog contract', () => {
  test('has an accessible name and moves initial focus into the email field', async () => {
    renderModal(true);
    const dialog = await screen.findByRole('dialog');

    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    const title = document.getElementById(labelledBy!);
    expect(title?.textContent).toBe('إعادة تعيين كلمة المرور');
    // Paired with the truncate, so a long title stays recoverable.
    expect(title).toHaveAttribute('title');

    // Initial focus: previously focus stayed on the login form behind the
    // overlay, so the first Tab landed in page content.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('عنوان البريد الإلكتروني')));
  });

  test('registers in the shared modal stack and locks the body scroll', async () => {
    renderModal(true);
    await screen.findByRole('dialog');
    // `pushModal` brings the reference-counted `document.body` scroll lock.
    await waitFor(() => expect(document.body.style.overflow).toBe('hidden'));
  });

  test('one Escape press closes exactly this layer', async () => {
    const onOpenChange = vi.fn();
    const view = renderModal(true, onOpenChange);
    await screen.findByRole('dialog');
    expect(document.body.style.overflow).toBe('hidden');

    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    // Closing releases the reference-counted body scroll lock.
    view.rerender(<ForgotPasswordModal open={false} onOpenChange={onOpenChange} />);
    await waitFor(() => expect(document.body.style.overflow).not.toBe('hidden'));
  });

  test('uses the standard inset and a wrapping footer with a full-width primary action', async () => {
    renderModal(true);
    await screen.findByRole('dialog');

    // The modal is PORTALLED to `document.body`, so it is outside `container`.
    // `p-2 sm:p-4`, not a flat `p-4` (which left a 288px panel at 320px).
    const overlay = document.querySelector('div.fixed.inset-0.z-50');
    expect(overlay).not.toBeNull();
    expect(overlay!.className).toContain('p-2');
    expect(overlay!.className).toContain('sm:p-4');

    const primary = screen.getByRole('button', { name: 'إرسال بريد إعادة التعيين' });
    const footer = primary.parentElement!;
    expect(footer.className).toContain('flex-wrap');
    // `flex-1 sm:flex-none` so the long Arabic label spans the panel on a phone
    // instead of overflowing it.
    expect(primary.className).toContain('flex-1');
    expect(primary.className).toContain('sm:flex-none');
    expect(primary.className).toContain('whitespace-nowrap');
  });

  test('pairs the truncating title with a shrink-0 close button', async () => {
    renderModal(true);
    await screen.findByRole('dialog');

    const close = screen.getByRole('button', { name: 'إغلاق' });
    expect(close.className).toContain('shrink-0');

    const title = screen.getByRole('heading', { name: 'إعادة تعيين كلمة المرور' });
    expect(title.className).toContain('truncate');
    expect(title.parentElement!.className).toContain('min-w-0');
  });

  test('renders nothing when closed', () => {
    renderModal(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('LoginPage fits a 320px viewport', () => {
  test('the shell and card inset both shrink below sm', async () => {
    const login = vi.fn(async () => {});
    vi.doMock('../../../stores/authStore', () => ({
      useAuthStore: () => ({ login, isLoading: false, error: null, clearError: vi.fn() }),
    }));
    vi.resetModules();
    const { default: LoginPage } = await import('../pages/LoginPage');
    const { container } = render(
      <MemoryRouter initialEntries={['/auth/login']}>
        <LoginPage />
      </MemoryRouter>,
    );

    // `min-h-screen` does not account for the dynamic mobile toolbar, which can
    // put the bottom of the form under the browser chrome.
    const shell = container.firstElementChild as HTMLElement;
    expect(shell.className).toContain('min-h-[100dvh]');

    // Stitch split-screen layout: the form column is the inset that must
    // shrink at 320px (`p-gutter-lg` = 16px) and grow from `sm` (`p-gutter-xl`).
    const formColumn = shell.querySelector('main') as HTMLElement;
    expect(formColumn.className).toContain('p-gutter-lg');
    expect(formColumn.className).toContain('sm:p-gutter-xl');

    // The "forgot password" affordance must be a real touch target.
    const forgot = screen.getByRole('button', { name: 'نسيت كلمة المرور؟' });
    expect(forgot.className).toContain('min-h-[44px]');
    expect(forgot.className).toContain('focus-visible:ring-2');

    // Arabic labels: `leading-none` clips descenders and stacked diacritics.
    expect(screen.getByText('البريد الإلكتروني').className).toContain('leading-snug');
  });
});
