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
    <div className={cn('my-2 flex flex-col items-center justify-center rounded-lg border border-dashed bg-card/50 py-10 text-center sm:py-12', className)}>
      {icon && (
        <div className="mb-4 text-muted-foreground">
          {icon}
        </div>
      )}
      <h3 className="text-lg font-medium">{title}</h3>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      )}
      {(action || onCreate) && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {action}
          {onCreate && (
            <button
              onClick={onCreate}
              className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {createLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
