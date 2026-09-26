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

    const status = await screen.findByRole('status');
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
