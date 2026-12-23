import { Fragment, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../stores/authStore';
import { useTranslation } from '../../i18n';
import { cn } from '../../lib/utils';
import { matchesSearch } from '../../lib/searchText';
import { NAV_ITEMS, canAccessEntry } from '../navigation';
import { NavIcon } from './NavIcon';

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, hasPermission, logout } = useAuthStore();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(
    () => ({
      ...(location.pathname.startsWith('/inventory') ? { '/inventory/dashboard': true } : {}),
      ...(location.pathname.startsWith('/procurement') ? { '/procurement/dashboard': true } : {}),
      ...(location.pathname.startsWith('/production') ? { '/production/dashboard': true } : {}),
      ...(location.pathname.startsWith('/sales') ? { '/sales/dashboard': true } : {}),
      ...(location.pathname.startsWith('/quality') ? { '/quality/dashboard': true } : {}),
      ...(location.pathname.startsWith('/assets') ? { '/assets/dashboard': true } : {}),
      ...(location.pathname.startsWith('/hr') ? { '/hr/employees': true } : {}),
      ...(location.pathname.startsWith('/accounting') ? { '/accounting/chart-of-accounts': true } : {}),
      ...(location.pathname.startsWith('/settings') ? { '/settings/profile': true } : {}),
    }),
  );
  // Type-to-filter over a rail that carries 50+ links. Without it, reaching a
  // page on a laptop means scrolling the nav and visually scanning it; with it,
  // the clerk types part of the Arabic label and the tree prunes itself.
  const [filterQuery, setFilterQuery] = useState('');
  // Navigating to a page whose section is collapsed (command palette, a
  // dashboard shortcut, a deep link) left the active page invisible with no
  // hint of where it lives. Expand its section when the pathname changes.
  // Adjusted during render rather than in an effect (a setState in an effect
  // cascades a render and is lint-enforced against in this repo).
  const [lastPathname, setLastPathname] = useState(location.pathname);
  if (lastPathname !== location.pathname) {
    setLastPathname(location.pathname);
    const section = NAV_ITEMS.find((item) =>
      item.children?.some(
        (child) => location.pathname === child.to || location.pathname.startsWith(`${child.to}/`),
      ),
    );
    if (section && !expandedSections[section.to]) {
      setExpandedSections((prev) => ({ ...prev, [section.to]: true }));
    }
  }

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const query = filterQuery.trim();
  const isFiltering = query.length > 0;
  const matchesLabel = (labelKey: string, to?: string) => matchesSearch(query, t(labelKey), to);

  // Permission-filtered top level, then the text filter. A section survives if
  // its own label matches (all its children stay) or if any child matches (only
  // the matching children are shown), so searching a page name reaches it even
  // when it is nested three levels down and every section is collapsed.
  const visibleItems = NAV_ITEMS.filter((item) => canAccessEntry(item, hasPermission))
    .map((item) => {
      if (!item.children) return matchesLabel(item.labelKey, item.to) ? { item } : null;
      const children = item.children.filter((child) => canAccessEntry(child, hasPermission));
      if (matchesLabel(item.labelKey, item.to)) return { item: { ...item, children } };
      const matching = children.filter((child) => matchesLabel(child.labelKey, child.to));
      return matching.length > 0 ? { item: { ...item, children: matching } } : null;
    })
    .filter((entry): entry is { item: (typeof NAV_ITEMS)[number] } => entry !== null);

  return (
    <aside
      aria-label="الشريط الجانبي"
      className="relative flex h-full w-64 flex-col overflow-hidden border-e border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface"
    >
      {/* Brand block */}
      <div className="flex h-16 shrink-0 items-center gap-3 border-b border-light-outline-variant px-4 dark:border-dark-outline-variant">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-warm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
          {/* The mark is duplicated by the adjacent name span, so it must not
              be announced twice. */}
          <span aria-hidden="true" className="font-warm-headline text-warm-title-md">ح</span>
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <span
            className="block truncate font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface"
            title={t('appName')}
          >
            نظام الحمد
          </span>
        </div>
      </div>

      <div className="shrink-0 px-3 pt-3">
        <label htmlFor="sidebar-filter" className="sr-only">تصفية القائمة</label>
        <input
          id="sidebar-filter"
          type="search"
          value={filterQuery}
          onChange={(e) => setFilterQuery(e.target.value)}
          placeholder="تصفية القائمة..."
          className="h-9 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
        />
      </div>

      <nav aria-label="التنقل الرئيسي" className="flex-1 overflow-y-auto px-3 py-3">
        {visibleItems.length === 0 && (
          <p className="px-3 py-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد نتائج مطابقة.
          </p>
        )}
        {visibleItems.map(({ item }) => {
          const groupCaption = item.groupLabel ? (
            <p className="px-3 pb-1 pt-4 font-warm-label text-warm-label-sm text-light-on-surface-variant first:pt-1 dark:text-dark-on-surface-variant">
              {item.groupLabel}
            </p>
          ) : null;

          if (item.children) {
            // While filtering every surviving section is expanded: the point of
            // the filter is to reveal the match, not to make the user expand it.
            const isExpanded = isFiltering || (expandedSections[item.to] ?? false);
            const sectionId = `sidebar-section-${item.to.replace(/\//g, '-')}`;
            return (
              <div key={item.to}>
                {groupCaption}
                <button
                  onClick={() => toggleSection(item.to)}
                  aria-expanded={isExpanded}
                  aria-controls={sectionId}
                  className={cn(
                    'flex min-h-[44px] w-full items-center gap-3 rounded-warm px-3 py-2.5 font-warm-label text-warm-label-md transition-colors',
                    isExpanded
                      ? 'bg-light-primary/10 text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                      : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high',
                  )}
                >
                  <NavIcon name={item.icon} />
                  <span className="flex-1 text-start">{t(item.labelKey)}</span>
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                    <path d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isExpanded && (
                  <div id={sectionId} className="ms-4 mt-1 space-y-0.5 border-s border-light-outline-variant ps-2 dark:border-dark-outline-variant">
                    {item.children.map((child) => (
                      <NavLink
                        key={child.to}
                        to={child.to}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          // `min-h-[44px]`: every nav row is a touch target.
                          `flex min-h-[44px] items-center gap-3 rounded-warm px-3 py-1.5 font-warm-body text-warm-body-sm transition-colors ${
                            isActive
                              ? 'bg-light-primary/10 font-semibold text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                              : 'text-light-on-surface-variant hover:bg-light-surface-container hover:text-light-on-surface dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface'
                          }`
                        }
                      >
                        {t(child.labelKey)}
                      </NavLink>
                    ))}
                  </div>
                )}
              </div>
            );
          }

          return (
            // Fragment, not a wrapper div: the nav contract (and its tests)
            // rely on top-level links being direct children of <nav>.
            <Fragment key={item.to}>
              {groupCaption}
              <NavLink
                to={item.to}
                onClick={onNavigate}
                className={({ isActive }) =>
                  // `min-h-[44px]` keeps every nav row a 44px touch target.
                  `flex min-h-[44px] items-center gap-3 rounded-warm px-3 py-2 font-warm-label text-warm-label-md transition-colors ${
                    isActive
                      ? 'bg-light-primary/10 font-semibold text-light-primary dark:bg-dark-primary/10 dark:text-dark-primary'
                      : 'text-light-on-surface hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high'
                  }`
                }
              >
                <NavIcon name={item.icon} />
                {t(item.labelKey)}
              </NavLink>
            </Fragment>
          );
        })}
      </nav>

      {user && (
        <div className="shrink-0 border-t border-light-outline-variant p-3 dark:border-dark-outline-variant">
          <div className="flex items-center gap-3 rounded-warm bg-light-surface-container p-2 dark:bg-dark-surface-container">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-light-primary/15 font-warm-headline text-warm-title-sm text-light-primary dark:bg-dark-primary/15 dark:text-dark-primary">
              {user.displayName.charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              {/* `truncate` + paired `title`: a long Arabic display name must
                  not wrap and shove the logout button off the row. */}
              <p className="truncate font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface" title={user.displayName}>
                {user.displayName}
              </p>
              <p className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={user.email}>
                {user.email}
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                await logout();
                onNavigate?.();
                navigate('/auth/login');
              }}
              title={t('nav.logout')}
              aria-label={t('nav.logout')}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container-high hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-on-surface"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Developer credit, always at the very bottom of the rail. The mark is
          white/silver artwork on a transparent background
          (scripts/remove-logo-background.py), so the light theme inverts it to
          dark ink and `hue-rotate` restores the blue accent; the dark theme
          shows it untouched. */}
      <div className="flex shrink-0 items-center justify-center gap-2 border-t border-light-outline-variant px-3 py-2.5 dark:border-dark-outline-variant">
        <span className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          تطوير
        </span>
        <img
          src="/boda-logo.png"
          alt="BODA"
          className="h-3.5 w-auto opacity-70 invert hue-rotate-180 dark:opacity-80 dark:invert-0 dark:hue-rotate-0"
        />
      </div>
    </aside>
  );
}
