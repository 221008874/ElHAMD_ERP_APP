import { Link, useInRouterContext } from 'react-router-dom';
import { cn } from '../../lib/utils';
import type { ErrorAction } from '../../types/errors';

/**
 * The "next step" link rendered beside a refusal.
 *
 * VISIBILITY is the point: it sits inside error containers (a red toast, a pale
 * red dialog banner), so it is painted in the theme's primary colour with a
 * thick underline and a directional chevron rather than inheriting the
 * surrounding red text, which would make it read as part of the sentence.
 *
 * ROUTER-SAFE on purpose: toasts and dialogs are also rendered in tests and on
 * screens with no Router, so outside a router it degrades to a plain anchor
 * instead of throwing `useHref() may be used only in the context of a <Router>`.
 * `useInRouterContext` is the one router hook that is safe to call without one.
 */
export function ErrorActionLink({
  action,
  onNavigate,
  className,
}: {
  action: ErrorAction;
  /** Called when the user follows the link (e.g. to dismiss the toast). */
  onNavigate?: () => void;
  className?: string;
}) {
  const inRouter = useInRouterContext();
  const classes = cn(
    'inline-flex w-fit items-center gap-1 rounded-warm-sm font-warm-label text-warm-label-sm font-semibold',
    // Primary, not `currentColor`: the surrounding text of an error container is
    // red, which hides a link that inherits it. #903f00 on the light error
    // container and #ffb68e on the dark one both keep a strong contrast.
    'text-light-primary underline decoration-2 underline-offset-4 hover:text-light-primary-container',
    'dark:text-dark-primary dark:hover:text-dark-primary-container',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    className,
  );
  const content = (
    <>
      {action.label}
      {/* rtl:scale-x-[-1] keeps the chevron pointing forward in both directions. */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0 rtl:scale-x-[-1]"
      >
        <polyline points="9 18 15 12 9 6" />
      </svg>
    </>
  );

  return inRouter ? (
    <Link to={action.to} onClick={onNavigate} className={classes}>
      {content}
    </Link>
  ) : (
    <a href={action.to} onClick={onNavigate} className={classes}>
      {content}
    </a>
  );
}
