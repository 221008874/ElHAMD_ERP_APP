import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from '../../i18n';
import { pageLabelKeyForPath } from '../pageLabels';
import { hasOpenModal } from '../../lib/modalStack';
import { useRecordRecentPage } from '../../hooks/useRecentPages';

/**
 * Per-route accessibility, in one place instead of 60 page components:
 *
 * 1. DOCUMENT TITLE. A single-page app keeps the index.html title forever
 *    unless something updates it, so every tab, every history entry and every
 *    bookmark read "ELHAMD ERP" with no way to tell pages apart. The title is
 *    the crumb label the breadcrumb trail already shows, so the two can never
 *    disagree about where the user is.
 *
 * 2. FOCUS. In a SPA a route change replaces the content without moving
 *    focus, so a keyboard or screen-reader user stays parked on the sidebar
 *    link they activated and the new page is never announced. Moving focus to
 *    the `#main-content` region (tabIndex -1) is the standard remedy: the
 *    region's own heading is read next, and Tab continues from the top of the
 *    new page. It is skipped on first mount (nothing changed yet) and while a
 *    dialog is open (the dialog owns focus and has its own trap).
 */
export function RouteA11y() {
  const { pathname } = useLocation();
  const { t } = useTranslation();
  const isFirstRender = useRef(true);
  // Feeds the command palette's "recent destinations" list.
  useRecordRecentPage(pathname);

  useEffect(() => {
    const label = t(pageLabelKeyForPath(pathname));
    document.title = `${label} · ${t('appName')}`;

    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    if (hasOpenModal()) return;
    document.getElementById('main-content')?.focus();
  }, [pathname, t]);

  return null;
}
