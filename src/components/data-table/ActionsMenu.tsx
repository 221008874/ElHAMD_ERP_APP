'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';

/**
 * Fallback panel width (px) used for the horizontal clamp before the panel has
 * been laid out (first paint, and jsdom which reports no geometry). Mirrors the
 * `w-56` class so the clamp reserves the space the panel is about to take.
 */
const MENU_WIDTH = 224;

/** Minimum gap kept between the panel and every viewport edge. */
const VIEWPORT_GAP = 8;

/**
 * Below this much room under the trigger we open UPWARD instead. Sized to the
 * tallest realistic menu (5–6 Arabic items at the 44px touch target) so the
 * usual case never needs to scroll.
 */
const MIN_SPACE_BELOW = 260;

const MIN_MAX_HEIGHT = 120;
const MAX_MAX_HEIGHT = 320;

/**
 * Style for the very first render of an open panel, i.e. the single paint
 * between the state update and the `useLayoutEffect` measurement. It is never
 * seen (layout effects run before paint) but it must be `fixed` from the start,
 * or the panel would flash at its static position in the table cell.
 */
const UNMEASURED_STYLE: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  visibility: 'hidden',
};

interface ActionsMenuProps {
  items: Array<{
    label: string;
    onClick: () => void;
    variant?: 'default' | 'destructive';
    disabled?: boolean;
    /**
     * Why this action is unavailable, in Arabic. A disabled row action with no
     * explanation is a dead end: the user sees a greyed "اعتماد" and has no way
     * to learn that it needs a permission they do not hold. Omitting it keeps
     * the item disabled, so this improves the message rather than gating the
     * behaviour.
     */
    disabledReason?: string;
  }>;
}

export function ActionsMenu({ items }: ActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  /**
   * WHY THE PANEL IS PORTALLED AND MEASURED
   * ---------------------------------------
   * This menu lives inside a `<td>`, inside `DataTable`'s `overflow-x-auto`
   * wrapper. That wrapper establishes a scroll/clipping container, and the
   * panel was `position: absolute`, so its containing block was the `relative`
   * wrapper inside this `<td>` — i.e. INSIDE the clipper. Any descendant
   * positioned inside an `overflow` container is clipped by it, so the panel was
   * sliced to the scroll port and could never be seen: clicking "الإجراءات"
   * did nothing at all. That is the reported defect (every row of every
   * ~40-table ERP page).
   *
   * Rendering into `document.body` at `position: fixed` escapes every clipping
   * ancestor — a `fixed` element's containing block is the viewport, not the
   * scroll port — and measuring the trigger with `getBoundingClientRect()` gives
   * viewport coordinates, which is exactly what `fixed` positions against. So
   * the panel also tracks the trigger through horizontal AND vertical scrolling
   * of any ancestor. `useLayoutEffect` measures before paint so nothing jumps.
   *
   * Positioning mirrors `SelectField.reposition` (SelectField.tsx:197).
   */
  const reposition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const r = trigger.getBoundingClientRect();
    // Width is only known once the panel is in the DOM; fall back to the class
    // width so the clamp is still right on the very first measurement.
    const panelWidth = panelRef.current?.getBoundingClientRect().width || MENU_WIDTH;

    // Flip above the trigger when there is not enough room below. A menu opened
    // from the last row of a scrolled table would otherwise be pushed off the
    // bottom of the screen with no way to scroll to it.
    const spaceBelow = window.innerHeight - r.bottom;
    const flip = spaceBelow < MIN_SPACE_BELOW && r.top > spaceBelow;
    const maxHeight = Math.max(
      MIN_MAX_HEIGHT,
      Math.min(MAX_MAX_HEIGHT, flip ? r.top - VIEWPORT_GAP : spaceBelow - VIEWPORT_GAP),
    );

    // Clamp on BOTH edges. This component is rendered at both the leading and
    // trailing edge of every table row, and in RTL the trailing edge is the
    // screen's LEFT edge, so anchoring naively to `r.left` would push the panel
    // past the left edge at narrow viewports (and past the right edge when the
    // row is scrolled to the far side).
    const maxLeft = Math.max(
      VIEWPORT_GAP,
      window.innerWidth - panelWidth - VIEWPORT_GAP,
    );
    const left = Math.min(Math.max(r.left, VIEWPORT_GAP), maxLeft);

    setPanelStyle({
      position: 'fixed',
      top: flip ? undefined : r.bottom + 4,
      bottom: flip ? window.innerHeight - r.top + 4 : undefined,
      left,
      maxHeight,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    // Measuring the trigger IS synchronising with an external system (the DOM
    // geometry), which is what a layout effect is for: it runs before paint so
    // the panel is never seen at an unmeasured position. The panel is only
    // mounted while `open`, so nothing needs clearing on close — the stale
    // measurement is discarded by `onClick` when the menu is re-opened.
    reposition();
    // WAI-ARIA menu-button pattern: opening the menu moves focus into it. A
    // `role="menu"` that leaves focus on the trigger is not operable by
    // keyboard, and the arrow keys below have nothing to act on.
    const first = panelRef.current?.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not([disabled])',
    );
    first?.focus();
  }, [open, reposition]);

  // Re-measure on scroll AND resize. Capture phase, so scrolling an ANCESTOR
  // (the table's horizontal scroller, a dialog body) repositions the panel
  // rather than leaving it stranded where it was opened.
  useEffect(() => {
    if (!open) return;
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, reposition]);

  /**
   * WHY THERE IS NO FULL-SCREEN DISMISS OVERLAY
   * ------------------------------------------
   * The menu used to render `<div className="fixed inset-0 z-10">` to catch
   * outside clicks. That overlay escapes the clipped scroller (it is `fixed`)
   * and therefore covered the TRIGGER too, so the button's own toggle became
   * unreachable while the menu was open — clicking the button that opened it
   * did nothing. A `document`-level `pointerdown` listener achieves the same
   * dismissal with no overlay at all, and the trigger and panel are both
   * whitelisted as "inside" because the panel is now a portal sibling rather
   * than a descendant (same approach as SelectField.tsx:238).
   */
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Escape closes and restores focus to the trigger, per the menu-button
      // pattern. Tab also closes, but deliberately does NOT steal focus back —
      // the browser's own tab order carries on from wherever it lands.
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      // `stopPropagation` in the CAPTURE phase: Escape belongs to the open
      // menu, not to whatever encloses it. `FormDialog` and `ConfirmDialog`
      // listen for Escape on `document` to discard themselves, and without this
      // a user closing a menu nested in a dialog would throw away the whole
      // form/dialog as well. Capture is required because both handlers sit on
      // the SAME node (`document`) — a bubble-phase `stopPropagation` cannot
      // stop a sibling listener — and capture runs first.
      e.stopPropagation();
      setOpen(false);
      if (e.key === 'Escape') triggerRef.current?.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  /**
   * Roving arrow-key navigation between menu items, skipping disabled ones (a
   * disabled item is not focusable, so landing on it would be a dead stop).
   * `role="menu"` / `role="menuitem"` promise this interaction; without it the
   * roles were a lie and the menu was keyboard-unusable beyond Escape.
   */
  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    const options = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).filter((el) => !el.disabled);
    if (options.length === 0) return;

    e.preventDefault();
    const current = options.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = options.length - 1;
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % options.length;
    else next = current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length;

    options[next]?.focus();
  };

  const panel = (
    <div
      ref={panelRef}
      role="menu"
      onKeyDown={onPanelKeyDown}
      style={panelStyle ?? UNMEASURED_STYLE}
      className={cn(
        'z-[60] overflow-y-auto overscroll-contain rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest py-1 font-warm-body shadow-lg dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface',
        // `w-56` (224px) rather than the previous `w-40` (160px): minus `px-3`
        // that left ~136px of text, which wrapped real Arabic action labels
        // like "اعتماد المرحلة" onto two lines. `min-w-[12rem]` keeps the panel
        // from collapsing when the viewport is narrower than `w-56`.
        'w-56 min-w-[12rem]',
      )}
    >
      {items.map((item, index) => (
        <button
          // Index, not `item.label`: a row can legitimately offer two
          // same-labelled actions (`UsersPage` has a `تعطيل` status toggle
          // beside a `تعطيل` delete), and duplicate React keys make React drop
          // or duplicate the row — i.e. silently lose an action from the menu.
          // The list is a static, ordered, never-reordered array, so the index
          // is a stable key here.
          key={`${item.label}-${index}`}
          role="menuitem"
          onClick={() => { setOpen(false); item.onClick(); }}
          disabled={item.disabled}
          aria-disabled={item.disabled || undefined}
          title={item.disabled ? item.disabledReason : undefined}
          className={cn(
            // `whitespace-nowrap`: an Arabic label is a single cursive word to
            // the reader and must never break mid-word. `min-h-[44px]` keeps
            // the established 44px touch target.
            'block w-full whitespace-nowrap px-3 py-2.5 text-start font-warm-body text-warm-body-md transition-colors min-h-[44px]',
            item.variant === 'destructive'
              ? 'text-light-error hover:bg-light-error-container dark:text-dark-error dark:hover:bg-dark-error-container'
              : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
            item.disabled && 'pointer-events-none opacity-50',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        onClick={() => {
          // Discard the previous measurement when re-opening, so the panel is
          // rebuilt from the trigger's CURRENT position rather than flashed at
          // where it last was. Done here (an event handler) rather than in the
          // close path because the panel unmounts with `open` anyway.
          if (!open) setPanelStyle(null);
          setOpen((v) => !v);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="الإجراءات"
        className="inline-flex h-10 w-10 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />
        </svg>
      </button>
      {/* Portalled out of every clipping ancestor — see the note on `reposition`. */}
      {open && createPortal(panel, document.body)}
    </div>
  );
}
