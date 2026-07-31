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
    <div className={cn('flex flex-col items-center justify-center py-16 text-center border border-dashed rounded-lg bg-card/50 my-4', className)}>
      {icon && (
        <div className="mb-4 text-muted-foreground">
          {icon}
        </div>
      )}
      <h3 className="text-lg font-medium">{title}</h3>
      {description && (
        <p className="mt-1 text-sm text-muted-foreground max-w-sm">{description}</p>
      )}
      {(action || onCreate) && (
        <div className="mt-4 flex gap-2">
          {action}
          {onCreate && (
            <button
              onClick={onCreate}
              className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {createLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
