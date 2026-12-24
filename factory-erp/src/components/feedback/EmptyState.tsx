import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  onCreate?: () => void;
  createLabel?: string;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  onCreate,
  createLabel = 'إضافة عنصر جديد',
  className,
}: EmptyStateProps) {
  return (
    // `py-10 sm:py-12 my-2` (audit B19): `py-16 my-4` pushed the surrounding
    // content a full viewport-height away for what is usually a short table.
    <div className={cn('my-2 flex flex-col items-center justify-center rounded-warm-lg border border-dashed border-light-outline-variant bg-light-surface-container-lowest/60 py-10 text-center font-warm-body dark:border-dark-outline-variant dark:bg-dark-surface-container/60 sm:py-12', className)}>
      {icon && (
        <div className="mb-4 text-light-on-surface-variant dark:text-dark-on-surface-variant">
          {icon}
        </div>
      )}
      <h3 className="font-warm-headline text-warm-title-md text-light-on-surface dark:text-dark-on-surface">{title}</h3>
      {description && (
        <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{description}</p>
      )}
      {(action || onCreate) && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {action}
          {onCreate && (
            <button
              onClick={onCreate}
              className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-warm bg-light-primary px-4 py-2 font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
            >
              {createLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
