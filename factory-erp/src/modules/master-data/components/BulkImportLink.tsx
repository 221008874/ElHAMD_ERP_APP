import { Link } from 'react-router-dom';
import { FileSpreadsheet } from 'lucide-react';

/**
 * Shortcut to the bulk Excel import for one master-data target.
 *
 * The import screen is the single place that validates and writes bulk rows
 * (same schemas, same services, same audit trail as the form). This link only
 * carries the target so the operator does not have to pick it again; the
 * `?target=` parameter is validated there against the closed registry.
 */
export function BulkImportLink({
  targetId,
  label = 'استيراد جماعي',
}: {
  targetId: string;
  label?: string;
}) {
  return (
    <Link
      to={`/master-data/import?target=${encodeURIComponent(targetId)}`}
      className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary"
    >
      <FileSpreadsheet className="h-5 w-5" aria-hidden="true" />
      <span>{label}</span>
    </Link>
  );
}
