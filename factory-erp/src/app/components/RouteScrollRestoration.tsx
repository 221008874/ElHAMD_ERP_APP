import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Scroll position memory for the app's inner scroll container.
 *
 * `#main-content` is the element that scrolls (the shell is a fixed
 * `h-screen`). Nothing ever reset it on navigation, so opening a second page
 * from a scrolled list dropped the user halfway down the new page; and going
 * BACK could not return to where they were in the list. Browsers only restore
 * the window's scroll, which this app never uses.
 *
 * - forward navigation (PUSH/REPLACE) starts the next page at the top;
 * - history navigation (POP) restores the offset saved for that entry;
 * - positions are keyed by `location.key` (one per history entry) and kept in
 *   sessionStorage, throttled so a scroll gesture does not write on every
 *   event, and capped so a long session cannot grow the map forever.
 */
const STORAGE_KEY = 'elhamd-erp-scroll-positions';
const MAX_ENTRIES = 50;
const SAVE_THROTTLE_MS = 150;

type Positions = Record<string, number>;

function readPositions(): Positions {
  if (typeof window === 'undefined') return {};
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const positions: Positions = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) positions[key] = value;
    }
    return positions;
  } catch {
    return {};
  }
}

function writePositions(positions: Positions): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(positions));
  } catch {
    // Private mode / quota: scroll restoration degrades, navigation does not.
  }
}

function storePosition(key: string, top: number): void {
  const positions = readPositions();
  // Re-insert so the current entry is the newest one for the size cap.
  delete positions[key];
  positions[key] = top;
  const keys = Object.keys(positions);
  for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
    delete positions[stale];
  }
  writePositions(positions);
}

export function RouteScrollRestoration() {
  const location = useLocation();
  const navigationType = useNavigationType();

  // Restore-or-reset for the entry that just became active.
  useEffect(() => {
    const container = document.getElementById('main-content');
    if (!container) return;

    const target = navigationType === 'POP' ? (readPositions()[location.key] ?? 0) : 0;
    container.scrollTop = target;

    // A lazy page may not have rendered its full height yet, in which case the
    // assignment above was clamped. One frame later the content is usually
    // laid out; retry once rather than leaving the user at the wrong offset.
    // Only for a POP restore: retrying a forward "go to top" would yank the
    // user back up if they scrolled within the first frame.
    // (rAF is absent in some jsdom/test setups, hence the guard.)
    if (navigationType !== 'POP' || target === 0) return;
    if (typeof window.requestAnimationFrame !== 'function') return;
    const frame = window.requestAnimationFrame(() => {
      if (Math.abs(container.scrollTop - target) > 1) container.scrollTop = target;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [location.key, navigationType]);

  // Keep the active entry's offset current while the user scrolls.
  useEffect(() => {
    const container = document.getElementById('main-content');
    if (!container) return;

    let timer: number | undefined;
    const save = () => {
      timer = undefined;
      storePosition(location.key, container.scrollTop);
    };
    const onScroll = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(save, SAVE_THROTTLE_MS);
    };

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (timer !== undefined) window.clearTimeout(timer);
      // Final save on leave: the throttled write may not have fired yet.
      storePosition(location.key, container.scrollTop);
    };
  }, [location.key]);

  return null;
}
