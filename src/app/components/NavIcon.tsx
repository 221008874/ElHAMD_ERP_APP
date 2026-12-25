import { NAV_ICONS } from '../navigation';

/**
 * One navigation glyph, addressed by its icon KEY (`'package'`,
 * `'shopping-cart'`, …) rather than by raw SVG path data. Shared by the sidebar
 * and the command palette so the same route always draws the same icon in both.
 */
export function NavIcon({ name, size = 18 }: { name?: string; size?: number }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <path d={name ? NAV_ICONS[name] : undefined} />
    </svg>
  );
}
