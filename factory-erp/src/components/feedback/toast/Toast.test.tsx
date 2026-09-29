import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { ToastProvider, useToast } from './Toast';
import { SURFACE_ERROR_EVENT } from '../../../lib/surfaceError';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

function Trigger() {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => toast({ type: 'success', title: 'تم الحفظ بنجاح' })}>
      إظهار تنبيه
    </button>
  );
}

function ErrorTrigger() {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => toast({ type: 'error', title: 'تعذّر الحفظ' })}>
      إظهار خطأ
    </button>
  );
}

function renderWithProvider() {
  return render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
}

beforeEach(() => {
  cleanup();
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Toast accessibility', () => {
  test('toast announces itself once via role=status', async () => {
    const { container } = renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('تم الحفظ بنجاح');
    // Exactly one live region per toast: no nested aria-live on the viewport.
    expect(container.querySelectorAll('[aria-live]').length).toBeLessThanOrEqual(1);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('dismiss button is labelled and removes the toast', () => {
    vi.useFakeTimers();
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    // fireEvent is act-wrapped: the toast is in the DOM synchronously.
    // (findBy* would hang here because its polling uses the mocked timers.)
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق التنبيه' }));
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('toast auto-dismisses after its duration', () => {
    vi.useFakeTimers();
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    expect(screen.getByRole('status')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4400);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('surfaces an error raised from outside the component tree', async () => {
    renderWithProvider();

    act(() => {
      window.dispatchEvent(
        new CustomEvent(SURFACE_ERROR_EVENT, {
          detail: { title: 'تعذّر إرسال الإشعار', description: 'Fanout rejected (403)' },
        }),
      );
    });

    // `role="alert"`, not `status`: `surfaceError` always raises an `error`
    // toast, and a failed write must not be announced at the same polite
    // priority as an informational note.
    const status = await screen.findByRole('alert');
    expect(status).toHaveTextContent('تعذّر إرسال الإشعار');
    expect(status).toHaveTextContent('Fanout rejected (403)');
  });

  test('stops listening for surfaced errors once unmounted', () => {
    const { unmount } = renderWithProvider();
    unmount();

    act(() => {
      window.dispatchEvent(new CustomEvent(SURFACE_ERROR_EVENT, { detail: { title: 'late' } }));
    });

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

/**
 * The container used to be a plain `fixed` box with no `pointer-events-none`,
 * while every item opted back IN with `pointer-events-auto` — which only makes
 * sense if the container was meant to be transparent. It was not: a ~304 x N
 * block of the bottom of the screen swallowed every click on whatever was
 * beneath it (last table rows, pagination, the QuickCreateFab).
 */
describe('Toast container hit-testing', () => {
  test('the container is pointer-transparent while each item re-enables itself', () => {
    const { container } = renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));

    const stack = container.querySelector('[aria-live]')?.parentElement;
    expect(stack).not.toBeNull();
    expect(stack!.className).toContain('pointer-events-none');

    const item = screen.getByRole('status');
    expect(item.className).toContain('pointer-events-auto');
  });

  test('the stack is height-bounded and scrolls, keeping the newest toast at the anchor', () => {
    const { container } = renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));

    const stack = container.querySelector('[aria-live]')?.parentElement as HTMLElement;
    // `NotificationBell` re-fires a load-failure toast every 30s, so an
    // unwatched stack used to grow past the top of the viewport.
    expect(stack.className).toContain('max-h-[70dvh]');
    expect(stack.className).toContain('overflow-y-auto');
    // `flex-col-reverse` keeps the newest toast nearest the `bottom-4` anchor.
    expect(stack.className).toContain('flex-col-reverse');
  });
});

/**
 * Severity used to be announced identically for every type: a failed save was a
 * `role="status"` / `aria-live="polite"` note, exactly like "تم الحفظ بنجاح".
 * A screen reader lets queued polite messages finish, so the user could act on
 * a stale screen believing the write had succeeded.
 */
describe('Toast severity', () => {
  test('an error toast is announced assertively, not politely', () => {
    render(
      <ToastProvider>
        <ErrorTrigger />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('تعذّر الحفظ');
    expect(alert).toHaveAttribute('aria-live', 'assertive');
  });

  test('a success toast stays a polite status', () => {
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).not.toHaveAttribute('role', 'alert');
  });
});
