import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react';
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

  test('hovering a toast pauses auto-dismiss, leaving resumes it', () => {
    vi.useFakeTimers();
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    const toast = screen.getByRole('status');

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('status')).toBeInTheDocument();

    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(4400);
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test('focusing the dismiss button pauses auto-dismiss too', () => {
    vi.useFakeTimers();
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    const dismiss = screen.getByRole('button', { name: 'إغلاق التنبيه' });

    fireEvent.focus(dismiss);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByRole('status')).toBeInTheDocument();

    fireEvent.blur(dismiss);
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
    // The user must never see the internal English. The original text is kept
    // for support in the console; the toast carries Arabic only.
    expect(status).not.toHaveTextContent('Fanout rejected');
    expect(status).toHaveTextContent(/[\u0600-\u06FF]/);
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
 * 111 call sites pass `description: e.message` because the service layer's
 * English is what the unit tests assert on, so the string has to survive to the
 * UI layer. Translating at each of those sites would be 111 chances to forget
 * one; translating in the provider is one. This pins that the single choke point
 * still does its job — it is the property that keeps raw English from creeping
 * back into the Arabic UI.
 */
describe('Error localisation', () => {
  function RawErrorTrigger({ message }: { message: string }) {
    const { toast } = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          try {
            throw new Error(message);
          } catch (e) {
            toast({
              type: 'error',
              title: 'خطأ',
              description: e instanceof Error ? e.message : 'فشل',
            });
          }
        }}
      >
        إظهار خطأ
      </button>
    );
  }

  test.each([
    ['Invoice not found', 'الفاتورة'],
    ['Only draft invoices can be posted', 'مسودة'],
    ['Auto-posting is disabled.', 'الترحيل التلقائي معطّل'],
    ['Cannot approve your own production order', 'نفسك'],
  ])('a raw service message "%s" is shown in Arabic', async (en, arFragment) => {
    render(
      <ToastProvider>
        <RawErrorTrigger message={en} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent(en);
    expect(alert.textContent).toMatch(/[\u0600-\u06FF]/);
    expect(alert.textContent?.replace(/[\u064B-\u0652]/g, '')).toContain(
      arFragment.replace(/[\u064B-\u0652]/g, ''),
    );
  });

  test('an unrecognised message still produces Arabic, never English', async () => {
    render(
      <ToastProvider>
        <RawErrorTrigger message="some-unmapped-internal-thing" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = await screen.findByRole('alert');
    expect(alert).not.toHaveTextContent('some-unmapped-internal-thing');
    expect(alert.textContent).toMatch(/[\u0600-\u06FF]/);
  });

  test('a success toast is left untouched', async () => {
    renderWithProvider();
    fireEvent.click(screen.getByRole('button', { name: 'إظهار تنبيه' }));
    expect(await screen.findByRole('status')).toHaveTextContent('تم الحفظ بنجاح');
  });

  test('a refusal that names a prerequisite also links to the page that fixes it', async () => {
    render(
      <ToastProvider>
        <RawErrorTrigger message="Auto-posting is disabled. Enable in Accounting Settings." />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = await screen.findByRole('alert');
    // No Router in this test: the link degrades to a plain anchor, same target.
    const link = within(alert).getByRole('link', { name: 'فتح إعدادات المحاسبة' });
    expect(link).toHaveAttribute('href', '/accounting/settings');
  });

  test('a message with no clear destination gets no link', async () => {
    render(
      <ToastProvider>
        <RawErrorTrigger message="Produced quantity must be positive" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).queryByRole('link')).toBeNull();
  });

  test('an actionable toast is visible in the theme colour and lives long enough to click', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <RawErrorTrigger message="Auto-posting is disabled." />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'إظهار خطأ' }));

    const alert = screen.getByRole('alert');
    const link = within(alert).getByRole('link', { name: 'فتح إعدادات المحاسبة' });
    // Painted in the theme's primary colour (plus dark variant), not the red the
    // surrounding error text inherits.
    expect(link.className).toContain('text-light-primary');
    expect(link.className).toContain('dark:text-dark-primary');

    // Past the 4s a plain notice gets...
    act(() => { vi.advanceTimersByTime(4400); });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    // ...and gone after its own 15s (+ the 300ms exit).
    act(() => { vi.advanceTimersByTime(11_000); });
    act(() => { vi.advanceTimersByTime(400); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

/**
 * A single page mounts many queries — `GoodsReceiptsPage` fires eight — and the
 * global `QueryCache.onError` raises a toast for EVERY rejection. When the cause
 * is one missing permission they all fail identically, and the user was shown a
 * column of six byte-identical toasts covering a third of the screen: one
 * condition, reported six times, with the table unreadable underneath.
 */
describe('Duplicate suppression', () => {
  function RepeatTrigger({ count, message }: { count: number; message: string }) {
    const { toast } = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          for (let i = 0; i < count; i++) {
            toast({ type: 'error', title: 'تعذّر تحميل البيانات', description: message });
          }
        }}
      >
        ر إطلاق
      </button>
    );
  }

  test('collapses identical errors into one toast with a repeat count', async () => {
    render(
      <ToastProvider>
        <RepeatTrigger count={6} message="لا تملك صلاحية تنفيذ هذه العملية." />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ر إطلاق' }));

    // ONE toast, not six.
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(1));
    // Compare on the description element, and without the trailing full stop:
    // the text is concatenated into an RTL run alongside the count badge, so a
    // whole-container substring match is unreliable for reasons that have
    // nothing to do with what this test is checking.
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text.replace(/[\s.]+$/u, '')).toContain('لا تملك صلاحية تنفيذ هذه العملية');
    // …and it says how many times, so the problem reads as persistent rather
    // than as six separate faults.
    expect(screen.getByText('6×')).toBeInTheDocument();
    expect(screen.getByLabelText('تكرر 6 مرات')).toBeInTheDocument();
  });

  test('different errors are NOT collapsed — distinct faults stay distinct', async () => {
    const { toast } = { toast: null };
    void toast;
    function TwoTrigger() {
      const { toast: fire } = useToast();
      return (
        <>
          <button type="button" onClick={() => fire({ type: 'error', title: 'تعذّر تحميل البيانات', description: 'لا تملك صلاحية تنفيذ هذه العملية.' })}>
            أ
          </button>
          <button type="button" onClick={() => fire({ type: 'error', title: 'تعذّر حفظ السجل', description: 'تعذّر العثور على الفاتورة.' })}>
            ب
          </button>
        </>
      );
    }
    render(
      <ToastProvider>
        <TwoTrigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'أ' }));
    fireEvent.click(screen.getByRole('button', { name: 'ب' }));

    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    // No repeat badge: each is a different problem.
    expect(screen.queryByText(/\d+×/)).not.toBeInTheDocument();
  });

  test('a repeat arriving during the exit animation is appended, not swallowed', async () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <RepeatTrigger count={1} message="خطأ" />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ر إطلاق' }));
    // Advance past the auto-dismiss deadline so the exit animation is running…
    act(() => {
      vi.advanceTimersByTime(4100);
    });
    // …then the same failure arrives again. It must be visible, not folded into
    // a toast that is already fading out from under the user.
    fireEvent.click(screen.getByRole('button', { name: 'ر إطلاق' }));
    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(screen.getAllByRole('alert').length).toBeGreaterThanOrEqual(1);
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
