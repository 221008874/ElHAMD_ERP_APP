import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../stores/authStore';
import { useThemeStore } from '../../stores/themeStore';
import { useTranslation } from '../../i18n';
import { matchesSearch } from '../../lib/searchText';
import { readRecentPages } from '../../hooks/useRecentPages';
import { createModalId, isTopModal, popModal, pushModal, type ModalId } from '../../lib/modalStack';
import { flattenNavRoutes } from '../navigation';
import { QUICK_ACTIONS } from '../quickActions';
import { NavIcon } from './NavIcon';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the keyboard-shortcuts dialog from the palette's action list. */
  onShowShortcuts: () => void;
}

interface RouteItem {
  kind: 'route';
  id: string;
  label: string;
  hint?: string;
  icon: string;
  to: string;
}

interface ActionItem {
  kind: 'action';
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
}

type PaletteItem = RouteItem | ActionItem;

function ActionGlyph({ path }: { path: string }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={path} />
    </svg>
  );
}

/**
 * Ctrl/Cmd+K navigation for an app with 50+ destinations.
 *
 * The sidebar is the map; this is the jump. It searches the SAME navigation
 * model (`NAV_ITEMS` via `flattenNavRoutes`) with the SAME permission predicate
 * the sidebar uses, so it can never offer a route the user would be bounced
 * from, and it never goes stale when a page is added. Arabic-aware matching
 * lives in `lib/searchText`, so alef variants / diacritics / Arabic-Indic
 * digits all match what the user actually types.
 *
 * Keyboard-first by construction (combobox + listbox, aria-activedescendant):
 * ↑/↓/Home/End move, Enter opens, Escape closes. It registers on the shared
 * modal stack so Escape closes only the topmost layer when a form dialog is
 * open underneath.
 */
export function CommandPalette({ open, onOpenChange, onShowShortcuts }: CommandPaletteProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const logout = useAuthStore((s) => s.logout);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [recent, setRecent] = useState<string[]>(readRecentPages);
  // Reset per opening (stale query, stale recents) with the render-time
  // adjustment pattern instead of an effect: a setState in an effect body
  // cascades an extra render and is lint-enforced against in this repo.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setRecent(readRecentPages());
    }
  }

  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const modalId = useRef<ModalId | null>(null);
  // Cleared by Escape/backdrop (focus returns to whatever opened the palette),
  // set when a result is chosen: the route change itself moves focus to main.
  const skipFocusRestore = useRef(false);

  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  });

  const close = useCallback(() => onOpenChangeRef.current(false), []);

  useEffect(() => {
    if (!open) return;
    const id = (modalId.current = createModalId());
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    skipFocusRestore.current = false;

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopModal(id)) return;
      e.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKey);
    // Focus after paint: the input does not exist until `open` renders.
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      popModal(id);
      if (!skipFocusRestore.current) previouslyFocused?.focus?.();
    };
  }, [open, close]);

  const routeItems = useMemo<RouteItem[]>(
    () =>
      flattenNavRoutes(hasPermission).map((route) => ({
        kind: 'route',
        id: `route-${route.to}`,
        label: t(route.labelKey),
        hint: route.sectionLabelKey ? t(route.sectionLabelKey) : route.groupLabel,
        icon: route.icon,
        to: route.to,
      })),
    [hasPermission, t],
  );

  // "Create X" entries mirror the floating quick-create menu exactly (same
  // shared list, same permission check), so the palette is a complete launcher
  // rather than a page list with a separate creation path elsewhere.
  const quickCreateItems = useMemo<ActionItem[]>(
    () =>
      QUICK_ACTIONS.filter((action) => !action.permission || hasPermission(action.permission)).map(
        (action) => ({
          kind: 'action',
          id: `quick-${action.to}`,
          label: `إنشاء: ${t(action.labelKey)}`,
          hint: 'إنشاء سريع',
          icon: <NavIcon name={action.icon} />,
          run: () => navigate(action.to),
        }),
      ),
    [hasPermission, t, navigate],
  );

  const actionItems = useMemo<ActionItem[]>(
    () => [
      {
        kind: 'action',
        id: 'action-refresh-data',
        label: 'تحديث البيانات من الخادم',
        hint: 'إعادة تحميل الصفحات المفتوحة',
        icon: <ActionGlyph path="M21 12a9 9 0 11-3-6.7M21 3v6h-6" />,
        run: () => {
          void queryClient.invalidateQueries();
        },
      },
      {
        kind: 'action',
        id: 'action-shortcuts',
        label: 'اختصارات لوحة المفاتيح',
        hint: '؟',
        icon: <ActionGlyph path="M4 6h16v12H4zM8 10h.01M12 10h.01M16 10h.01M8 14h8" />,
        run: onShowShortcuts,
      },
      {
        kind: 'action',
        id: 'action-theme',
        label: 'تبديل السمة (فاتح/داكن)',
        icon: <ActionGlyph path="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />,
        run: toggleTheme,
      },
      {
        kind: 'action',
        id: 'action-logout',
        label: 'تسجيل الخروج',
        icon: <ActionGlyph path="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />,
        run: () => {
          void Promise.resolve(logout?.()).then(() => navigate('/auth/login'));
        },
      },
    ],
    [onShowShortcuts, toggleTheme, logout, navigate, queryClient],
  );

  // Recent destinations lead, the rest keeps sidebar order (Array#sort is
  // stable), and actions always come last.
  const items = useMemo<PaletteItem[]>(() => {
    const recentRank = new Map(recent.map((path, index) => [path, index]));
    const orderedRoutes = [...routeItems].sort((a, b) => {
      const rankA = recentRank.get(a.to);
      const rankB = recentRank.get(b.to);
      if (rankA === undefined && rankB === undefined) return 0;
      if (rankA === undefined) return 1;
      if (rankB === undefined) return -1;
      return rankA - rankB;
    });
    return [...orderedRoutes, ...quickCreateItems, ...actionItems].filter((item) =>
      matchesSearch(
        query,
        item.label,
        item.hint,
        item.kind === 'route' ? item.to : undefined,
      ),
    );
  }, [routeItems, quickCreateItems, actionItems, recent, query]);

  // Derived clamp instead of a state-syncing effect: the list shrinks on every
  // keystroke and an out-of-range index must never leave no option active.
  const effectiveIndex = items.length === 0 ? -1 : Math.min(activeIndex, items.length - 1);
  const activeItem = effectiveIndex >= 0 ? items[effectiveIndex] : undefined;
  const optionId = (index: number) => `${listId}-option-${index}`;

  const select = (item: PaletteItem) => {
    if (item.kind === 'route') {
      skipFocusRestore.current = true;
      navigate(item.to);
    } else {
      item.run();
    }
    close();
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(Math.max(items.length - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeItem) select(activeItem);
    } else if (e.key === 'Tab') {
      // Combobox pattern: focus owns the input; options are reached with the
      // arrow keys, never Tab.
      e.preventDefault();
    }
  };

  // Keep the active option inside the scroll window while arrowing.
  useEffect(() => {
    if (!open || effectiveIndex < 0) return;
    document.getElementById(optionId(effectiveIndex))?.scrollIntoView?.({ block: 'nearest' });
    // `optionId` is derived from `listId`, which is stable for the component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, effectiveIndex, listId]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[150] flex items-start justify-center p-2 pt-[8dvh] sm:p-4">
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-sm"
        onClick={close}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="لوحة الأوامر"
        className="relative z-[150] flex w-full max-w-xl flex-col overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-2xl dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
      >
        <div className="flex items-center gap-3 border-b border-light-outline-variant px-4 dark:border-dark-outline-variant">
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={onInputKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeItem ? optionId(effectiveIndex) : undefined}
            aria-autocomplete="list"
            aria-label="ابحث عن صفحة أو إجراء"
            placeholder="ابحث عن صفحة أو إجراء..."
            className="h-12 min-w-0 flex-1 bg-transparent font-warm-body text-warm-body-md text-light-on-surface outline-none placeholder:text-light-on-surface-variant dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
          />
          <kbd className="hidden shrink-0 rounded border border-light-outline-variant px-1.5 py-0.5 font-warm-mono text-[11px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant sm:inline-block">
            Esc
          </kbd>
        </div>

        <ul
          id={listId}
          role="listbox"
          aria-label="نتائج البحث"
          className="max-h-[min(60dvh,28rem)] overflow-y-auto p-2"
        >
          {items.length === 0 && (
            <li role="presentation" className="px-3 py-8 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              لا توجد نتائج مطابقة. جرّب اسم وحدة أو صفحة أو إجراء.
            </li>
          )}
          {items.map((item, index) => {
            const selected = index === effectiveIndex;
            return (
              <li
                key={item.id}
                id={optionId(index)}
                role="option"
                aria-selected={selected}
                onMouseMove={() => setActiveIndex(index)}
                onClick={() => select(item)}
                className={`flex cursor-pointer items-center gap-3 rounded-warm px-3 py-2.5 transition-colors ${
                  selected
                    ? 'bg-light-primary/10 text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                    : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high'
                }`}
              >
                {item.kind === 'route' ? <NavIcon name={item.icon} /> : item.icon}
                <span className="min-w-0 flex-1 truncate font-warm-body text-warm-body-md" title={item.label}>{item.label}</span>
                {item.hint && (
                  // Same rule as every option row: audit/context text truncates
                  // before the primary label does. `shrink-0` with no bound let a
                  // long hint squeeze `item.label` to an unreadable stub.
                  <span className="min-w-0 max-w-[40%] shrink truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={item.hint}>
                    {item.hint}
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-light-outline-variant px-4 py-2 font-warm-body text-[11px] text-light-on-surface-variant dark:border-dark-outline-variant dark:text-dark-on-surface-variant">
          <span>↑↓ للتنقل · Enter للفتح · Esc للإغلاق</span>
          <span className="flex items-center gap-1">
            <kbd className="rounded border border-light-outline-variant px-1 font-warm-mono dark:border-dark-outline-variant">Ctrl</kbd>
            <kbd className="rounded border border-light-outline-variant px-1 font-warm-mono dark:border-dark-outline-variant">K</kbd>
            للفتح في أي وقت
          </span>
        </div>
      </div>
    </div>
  );
}
