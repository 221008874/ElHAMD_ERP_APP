'use client';

import { useEffect, useState, useCallback, useMemo, createContext, useContext, type ReactNode } from 'react';
import { type ToastContextValue, type Toast } from './Toast.types';
import { SURFACE_ERROR_EVENT, type SurfaceErrorDetail } from '../../../lib/surfaceError';
import { toUserMessage } from '../../../lib/errorMessages';
import { actionForMessage } from '../../../lib/errorAction';
import { ErrorActionLink } from '../ErrorActionLink';

const ToastContext = createContext<ToastContextValue | null>(null);

let toastId = 0;

/** Default life of a plain notice. */
const TOAST_MS = 4000;
/**
 * Life of a toast that carries an action link.
 *
 * A notice only has to be READ; an actionable one has to be read, understood,
 * decided on and CLICKED. Four seconds is barely enough to read a two-line
 * Arabic refusal, so the link would vanish before most users could reach it.
 * Hovering/focusing already pauses the timer; this gives the non-hovering
 * reader enough time in the first place.
 */
const ACTIONABLE_TOAST_MS = 15_000;

/**
 * Error toasts are localised HERE, at the single point where a toast becomes
 * text on screen.
 *
 * 111 call sites across `src/modules/**` pass `description: e.message` on
 * purpose — the service layer's English is what the unit tests assert on, so
 * the string has to survive to here. Translating at each of those sites would
 * be 111 chances to forget one; translating in `addToast` is one. It also means
 * a page added next year gets Arabic for free, which is the property that
 * actually keeps this from regressing.
 *
 * Only the ERROR channel is translated: a success message like "تم حفظ الفاتورة"
 * is already authored in Arabic, and a description that already contains Arabic
 * passes through untouched (see `translateError`), so this cannot mangle them.
 *
 * The SAME single point resolves the "next step" link: a refusal that names a
 * prerequisite ("BOM is not active", "no open fiscal period") is useless without
 * the page that fixes it, and deriving it here covers every toast in the app.
 */
function localizeErrorToast(props: Omit<Toast, 'id'>): Omit<Toast, 'id'> {
  if (props.type !== 'error') return props;

  const description = props.description
    ? toUserMessage(props.description, { context: 'toast' })
    : undefined;
  // Resolved from the RAW text (the service's English or an already-Arabic
  // description); an explicit action from the caller always wins.
  const action = props.action ?? actionForMessage(props.description) ?? undefined;
  return {
    ...props,
    ...(description ? { description } : { description: undefined }),
    ...(action ? { action } : {}),
  };
}

function sameToast(a: Toast, b: Omit<Toast, 'id'>): boolean {
  return a.type === b.type
    && a.title === b.title
    && (a.description ?? '') === (b.description ?? '')
    && (a.action?.to ?? '') === (b.action?.to ?? '');
}

function ToastItem({
  toast: t,
  onDismiss,
  onExiting,
}: {
  toast: Toast;
  onDismiss: (id: string) => void;
  onExiting: (id: string) => void;
}) {
  const [removing, setRemoving] = useState(false);
  // A toast is a timed message, and WCAG 2.2.1 requires timed content to be
  // pausable: hovering it (to finish reading a long Arabic error) or focusing
  // its close button must not let it disappear under the user's eyes. The full
  // duration restarts on leave rather than resuming a remainder, which is
  // simple and always errs on the side of showing it longer.
  const [paused, setPaused] = useState(false);

  const beginExit = useCallback(() => {
    setRemoving(true);
    // Tell the provider this toast is on its way out, so a repeat arriving
    // during the 300ms animation is appended instead of folded in.
    onExiting(t.id);
    setTimeout(() => onDismiss(t.id), 300);
  }, [onDismiss, onExiting, t.id]);

  useEffect(() => {
    if (paused) return;
    // An actionable toast (one with a "next step" link) lives longer: the user
    // has to read it AND act on it.
    const timer = setTimeout(beginExit, t.duration ?? (t.action ? ACTIONABLE_TOAST_MS : TOAST_MS));
    return () => clearTimeout(timer);
    // `count` is in the deps so a REPEAT extends the life of the toast rather
    // than letting the original deadline dismiss it out from under the user
    // while fresh identical failures are still arriving.
  }, [t.id, t.duration, t.count, t.action, beginExit, paused]);

  const bgMap: Record<string, string> = {
    success: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950 dark:border-emerald-800',
    error: 'bg-red-50 border-red-200 dark:bg-red-950 dark:border-red-800',
    info: 'bg-blue-50 border-blue-200 dark:bg-blue-950 dark:border-blue-800',
    warning: 'bg-amber-50 border-amber-200 dark:bg-amber-950 dark:border-amber-800',
  };

  const iconMap: Record<string, ReactNode> = {
    success: (
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-emerald-700 dark:text-emerald-400">
        <path d="M20 6L9 17l-5-5" />
      </svg>
    ),
    error: (
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-red-600 dark:text-red-400">
        <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
      </svg>
    ),
    info: (
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-blue-600 dark:text-blue-400">
        <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
      </svg>
    ),
    warning: (
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-amber-700 dark:text-amber-400">
        <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  };

  return (
    <div
      // `role="alert"` / `aria-live="assertive"` for `error`, `status` /
      // `polite` for everything else. A failed save used to be announced at the
      // same priority as an informational note: a screen reader let a queued
      // polite message finish, so the user could act on a stale screen believing
      // the write had succeeded. `role="alert"` implies `aria-live="assertive"`,
      // but both are set explicitly because the element's role changes with the
      // severity and the pairing is the point.
      role={t.type === 'error' ? 'alert' : 'status'}
      aria-live={t.type === 'error' ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      // `rtl:translate-x-[-1rem]` on exit: the toast container is anchored to
      // `end-4`, which is the LEFT in this RTL app, so sliding toward the
      // positive X moved the toast AWAY from its anchor and across the screen
      // instead of dismissing it off the near edge. AppLayout's sidebar handles
      // the same class correctly with an explicit `rtl:` variant.
      className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-warm-lg border p-4 shadow-lg transition-all duration-300 ${removing ? 'translate-x-4 opacity-0 rtl:-translate-x-4' : 'translate-x-0 opacity-100'} ${bgMap[t.type]}`}
    >
      <div className="shrink-0 pt-0.5">{iconMap[t.type]}</div>
      <div className="flex-1 space-y-1">
        <p className="text-sm font-semibold">{t.title}</p>
        {t.description && <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{t.description}</p>}
        {t.action && (
          // The link is the whole point of the action: it takes the user to the
          // page that unblocks what they just tried to do, and dismisses the
          // toast (it would otherwise linger over the destination page).
          <ErrorActionLink action={t.action} onNavigate={beginExit} />
        )}
      </div>
      {(t.count ?? 1) > 1 && (
        // The count is what turns "six identical toasts" into "one condition,
        // six times". It also tells the user the problem is persistent rather
        // than a one-off, which is exactly the right signal for a permission
        // or connectivity failure.
        <span
          aria-label={`تكرر ${t.count} مرات`}
          className="shrink-0 rounded-full bg-light-error-container dark:bg-dark-error-container px-2 py-0.5 text-xs font-semibold tabular-nums text-light-error dark:text-dark-error"
        >
          {t.count}×
        </span>
      )}
      <button
        onClick={beginExit}
        aria-label="إغلاق التنبيه"
        className="shrink-0 rounded-warm p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    setToasts([]);
  }, []);

  const markExiting = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
  }, []);

  const addToast = useCallback((props: Omit<Toast, 'id'>) => {
    const incoming = localizeErrorToast(props);

    setToasts((prev) => {
      const existing = prev.find((t) => sameToast(t, incoming));
      if (!existing) {
        return [...prev, { ...incoming, id: `toast-${++toastId}` }];
      }
      // Collapse the repeat into the toast already on screen. Appending it was
      // what produced a column of identical toasts over the table: the global
      // QueryCache/MutationCache handlers raise one error per failed query or
      // mutation, and a page with eight of them produces eight identical rows
      // when the cause is one missing permission.
      //
      // `removing` is checked too, otherwise a repeat landing during the 300ms
      // exit animation would be swallowed by a toast the user can already see
      // fading out.
      if (existing.exiting) {
        return [...prev, { ...incoming, id: `toast-${++toastId}` }];
      }
      return prev.map((t) =>
        t.id === existing.id ? { ...t, count: (t.count ?? 1) + 1 } : t,
      );
    });
  }, []);

  useEffect(() => {
    const onSurfaceError = (event: Event) => {
      const detail = (event as CustomEvent<SurfaceErrorDetail>).detail;
      if (!detail?.title) return;
      // `surfaceWarning` announces a caveat on an operation that SUCCEEDED, so
      // it must not take the assertive priority an actual failure reserves.
      addToast({
        type: detail.type ?? 'error',
        title: detail.title,
        description: detail.description,
        ...(detail.action ? { action: detail.action } : {}),
      });
    };
    window.addEventListener(SURFACE_ERROR_EVENT, onSurfaceError);
    return () => window.removeEventListener(SURFACE_ERROR_EVENT, onSurfaceError);
  }, [addToast]);

  const contextValue = useMemo<ToastContextValue>(
    () => ({ toast: addToast, dismiss, dismissAll }),
    [addToast, dismiss, dismissAll],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      {/* No aria-live here: each ToastItem already announces itself via
          role="status" (or role="alert" for errors). A live region on the
          container would double-announce every toast.

          z-[200] deliberately, not z-[100]: DocPrintDialog's screen overlay is
          also z-[100] and is createPortal'd to document.body, i.e. appended
          AFTER this container, so at equal z-index the overlay painted over the
          toast. That made DocPrintDialog's own surfaceError() at line 145
          ("تعذّر توثيق الطباعة — تمت الطباعة بدون رمز تحقق") invisible: the user
          printed a document with no verification code and was never told.
          A transient notification must outrank a modal it was raised from. */}
      {/*
        `pointer-events-none` on the container. Every item already re-enables
        itself with `pointer-events-auto`, which only makes sense if the
        container is meant to be transparent to the pointer — it was not. The
        container is a `fixed` box ~304px wide and as tall as the stack, sitting
        over the bottom-inline corner of the page, so it silently swallowed
        every click on whatever was beneath it: the last table rows, the
        pagination controls, and the QuickCreateFab.

        `max-h-[70dvh] overflow-y-auto` + `flex-col-reverse`: the stack had no
        height bound at all, and `NotificationBell` re-fires a load-failure
        toast on every 30s poll, so an unwatched stack grew past the top of the
        viewport. `flex-col-reverse` keeps the newest toast nearest the
        `bottom-4` anchor (and nearest the FAB) instead of at the far end of the
        scroller.

        `end-4 max-sm:start-4 max-sm:end-auto`: below `sm` the stack moves to
        the OPPOSITE inline edge from the FAB (which is anchored `end-6`), so a
        visible toast no longer sits on top of the one control the user would
        reach for next. From `sm` up, the viewport is wide enough that the
        anchor is unchanged. */}
      <div className="pointer-events-none fixed bottom-4 end-4 z-[200] flex max-h-[70dvh] flex-col-reverse gap-2 overflow-y-auto max-sm:start-4 max-sm:end-auto">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} onExiting={markExiting} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      toast: () => {},
      dismiss: () => {},
      dismissAll: () => {},
    };
  }
  return ctx;
}
