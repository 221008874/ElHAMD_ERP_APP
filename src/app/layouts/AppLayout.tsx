import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { Breadcrumbs } from '../components/Breadcrumbs';
import { NotificationBell } from '../components/NotificationBell';
import { StatusBanners } from '../components/StatusBanners';
import { CommandPalette } from '../components/CommandPalette';
import { ShortcutsDialog } from '../components/ShortcutsDialog';
import { RouteA11y } from '../components/RouteA11y';
import { RouteScrollRestoration } from '../components/RouteScrollRestoration';
import { ToastProvider } from '../../components/feedback/toast/Toast';
import { QuickCreateFab } from '../../components/layout/QuickCreateFab';
import { ThemeToggle } from '../../components/layout/ThemeToggle';
import { PageSpinner } from '../../components/layout/PageSpinner';
import { useAuthStore } from '../../stores/authStore';
import { hasOpenModal } from '../../lib/modalStack';

/** Matches the `md:` breakpoint the sidebar's off-canvas transforms key off. */
const DESKTOP_QUERY = '(min-width: 768px)';

function hasMatchMedia(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function';
}

function desktopSnapshot(): boolean {
  return hasMatchMedia() ? window.matchMedia(DESKTOP_QUERY).matches : false;
}

/**
 * `window.innerWidth` read during render (the previous approach) only ever
 * produced a correct value on the first paint: a resize past 768px left `inert`
 * and `aria-hidden` on the desktop sidebar and off `<main>` until something
 * else happened to re-render. Subscribing to the `matchMedia` change event
 * keeps both in sync with the real breakpoint (audit B12).
 *
 * `onEnterDesktop` runs inside the change handler rather than in a follow-up
 * effect, so the state update belongs to the external event that caused it.
 */
function useDesktopBreakpoint(onEnterDesktop: () => void): boolean {
  // The lazy initializer reads the current value during the first render; the
  // subscription below then only has to report crossings.
  const [isDesktop, setIsDesktop] = useState<boolean>(desktopSnapshot);

  useEffect(() => {
    if (!hasMatchMedia()) return;
    const mql = window.matchMedia(DESKTOP_QUERY);
    const onChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (e.matches) onEnterDesktop();
    };
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [onEnterDesktop]);

  return isDesktop;
}

export function AppLayout() {
  const user = useAuthStore((s) => s.user);
  const role = useAuthStore((s) => s.role);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Latest palette state for the document-level shortcut handler (which
  // subscribes once). Written in an effect, never during render.
  const paletteOpenRef = useRef(false);
  useEffect(() => {
    paletteOpenRef.current = paletteOpen;
  }, [paletteOpen]);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  // Counterpart to `inert`: once `inert` actually works, a focused element
  // inside an inert subtree is blurred by the browser, so the open drawer has to
  // take focus and closing it has to give focus back. Without this the user's
  // focus position is lost to `<body>` every time the drawer is used.
  const openDrawer = useCallback(() => setSidebarOpen(true), []);
  const closeDrawer = useCallback(() => {
    setSidebarOpen(false);
    hamburgerRef.current?.focus();
  }, []);
  // No focus restore: used when the viewport crossing means there is no longer a
  // drawer to return to.
  const closeSilently = useCallback(() => setSidebarOpen(false), []);

  // Stable identity so the `matchMedia` subscription is not torn down and
  // re-attached on every render.
  const isDesktop = useDesktopBreakpoint(closeSilently);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && sidebarOpen) closeDrawer(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sidebarOpen, closeDrawer]);

  /**
   * App-wide shortcuts. Two rules keep them from fighting the rest of the app:
   *
   * - Ctrl/Cmd+K works EVERYWHERE (it is the palette's toggle, including
   *   inside a text field), because that is the one gesture users expect to
   *   work while typing.
   * - `?` is a page affordance, so it is ignored while the user is typing and
   *   while any dialog is open (the dialog owns the keyboard at that point).
   *
   * `e.key === '?'` already implies Shift on most layouts; no shiftKey check,
   * so it also works on layouts that produce `?` without Shift.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        // A dialog owns the keyboard: jumping to another page from the
        // palette would unmount the form (and its unsaved edits) behind it.
        // The palette itself is the one exception, so Ctrl+K can close it.
        if (hasOpenModal() && !paletteOpenRef.current) return;
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      );
      if (typing || hasOpenModal()) return;
      e.preventDefault();
      setShortcutsOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Real booleans, not `'' as unknown as boolean` (audit B12): React 19 only
  // applies `inert` for `true`, so the string placeholder was silently dropped
  // and the closed drawer stayed keyboard-reachable.
  const drawerOpen = sidebarOpen && !isDesktop;
  const sidebarInert = !isDesktop && !drawerOpen;
  const mainInert = drawerOpen;

  useEffect(() => {
    if (!drawerOpen) return;
    const node = sidebarRef.current;
    if (node && !node.contains(document.activeElement)) node.focus();
  }, [drawerOpen]);

  return (
    <ToastProvider>
      <RouteA11y />
      <RouteScrollRestoration />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-[100] focus:rounded-warm focus:bg-light-primary focus:px-4 focus:py-2 focus:font-warm-label focus:text-warm-label-md focus:text-light-on-primary dark:focus:bg-dark-primary dark:focus:text-dark-on-primary"
      >
        تخطي إلى المحتوى الرئيسي
      </a>
      {/*
        `100dvh`, not `100vh` (audit B10): `h-screen` is 100vh, which on a mobile
        browser is the height measured with the retracting toolbar hidden — the
        last table rows and the pagination sat underneath it. The `100vh`
        declaration stays as a plain fallback and `100dvh` overrides it inside
        `@supports`, so engines without `dvh` still get a full-height shell
        while modern ones get the dynamic viewport.
      */}
      <div className="flex h-screen supports-[height:100dvh]:h-[100dvh] bg-light-background text-light-on-surface dark:bg-dark-background dark:text-dark-on-surface">
        {drawerOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/40 md:hidden"
            onClick={closeDrawer}
            aria-hidden="true"
          />
        )}
        <div
          id="app-sidebar"
          ref={sidebarRef}
          tabIndex={-1}
          className={`fixed inset-y-0 start-0 z-50 w-64 transform transition-transform duration-200 md:static md:z-auto focus:outline-none ${
            drawerOpen
              ? 'translate-x-0'
              : '-translate-x-full rtl:translate-x-full md:translate-x-0 md:rtl:translate-x-0'
          }`}
          aria-hidden={sidebarInert ? true : undefined}
          inert={sidebarInert}
        >
          <Sidebar onNavigate={closeDrawer} />
        </div>
        <main className="relative flex flex-1 flex-col overflow-hidden" inert={mainInert}>
          {/*
            ONE header element, layout switched by CSS at `md` (audit B11).
            There used to be two (`md:hidden` / `hidden md:flex`), each mounting
            its own <NotificationBell/>, so the 30s Firestore poll ran twice on
            every page and the hidden copy could raise toasts. Inside this single
            header the breadcrumb simply hides below `md` — one bell, one poll.
          */}
          <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-light-outline-variant bg-light-surface-container-lowest px-4 font-warm-body dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest sm:px-6">
            <button
              ref={hamburgerRef}
              onClick={openDrawer}
              aria-label="فتح القائمة"
              aria-expanded={drawerOpen}
              aria-controls="app-sidebar"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high md:hidden"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="4" x2="20" y1="6" y2="6" />
                <line x1="4" x2="20" y1="12" y2="12" />
                <line x1="4" x2="20" y1="18" y2="18" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              {/* Tight header below `md`: the full trail is hidden by CSS
                  (`hidden md:block`) so a deep path cannot push the bell
                  off-screen, but it stays in the DOM and is focusable. */}
              <div className="hidden min-w-0 md:block">
                <Breadcrumbs />
              </div>
              <div className="md:hidden">
                <Breadcrumbs variant="current" />
              </div>
            </div>
            <div className="ms-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              {/* Discoverability for Ctrl+K: a palette nobody can find is a
                  palette nobody uses. The label collapses below `lg` and the
                  kbd hint below `xl`, so the header stays tight on phones. */}
              <button
                type="button"
                onClick={() => setPaletteOpen(true)}
                aria-label="بحث سريع (Ctrl+K)"
                aria-keyshortcuts="Control+K"
                title="بحث سريع (Ctrl+K)"
                className="inline-flex h-10 items-center gap-2 rounded-warm border border-light-outline-variant px-2.5 text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
                <span className="hidden font-warm-body text-warm-body-sm lg:inline">بحث سريع</span>
                <kbd className="hidden rounded border border-light-outline-variant px-1 font-warm-mono text-[10px] xl:inline-block dark:border-dark-outline-variant">
                  <bdi>Ctrl K</bdi>
                </kbd>
              </button>
              <NotificationBell />
              <ThemeToggle className="rounded-warm border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface" />
              {user && (
                <div className="flex items-center gap-2 border-s border-light-outline-variant ps-2 dark:border-dark-outline-variant">
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-full bg-light-primary/15 font-warm-headline text-warm-title-sm text-light-primary dark:bg-dark-primary/15 dark:text-dark-primary"
                    aria-hidden="true"
                  >
                    {user.displayName.charAt(0).toUpperCase()}
                  </div>
                  <div className="hidden min-w-0 leading-tight xl:block">
                    <p className="truncate font-warm-label text-warm-label-sm text-light-on-surface dark:text-dark-on-surface" title={user.displayName}>{user.displayName}</p>
                    {role?.name && (
                      <p className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={role.name}>{role.name}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </header>
          <StatusBanners />
          {/*
            `p-4 sm:p-6` (audit B9): a fixed `p-6` left 272px of usable content
            width at a 320px viewport — the root cause most "too wide" findings
            in the audit are measured against.
          */}
          <div id="main-content" tabIndex={-1} className="flex-1 overflow-auto p-4 focus:outline-none sm:p-6">
            {/* Every page under this outlet is React.lazy(). Routes that are not
                nested inside one of the section outlets (e.g. /dashboard,
                /master-data/*, /settings/*, /users, /roles, /audit-logs,
                /documents, /reports, /user-manual and the 404) had no
                Suspense boundary above them, so a cold load suspended with no
                fallback and surfaced as the full-page ErrorBoundary error
                screen instead of a spinner. One boundary here covers all of
                them, present and future. */}
            <Suspense fallback={<PageSpinner />}>
              <Outlet />
            </Suspense>
          </div>
          <QuickCreateFab />
        </main>
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        onShowShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </ToastProvider>
  );
}
