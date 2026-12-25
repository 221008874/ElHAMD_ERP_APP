import type { ReactNode } from 'react';
import { PageHeader } from './PageHeader';
import { LoadingState } from '../feedback/LoadingState';

interface EntityPageLayoutProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  isLoading?: boolean;
}

export function EntityPageLayout({
  title,
  description,
  actions,
  children,
  isLoading,
}: EntityPageLayoutProps) {
  return (
    <div className="flex flex-1 flex-col">
      <PageHeader title={title} description={description} actions={actions} />
      {isLoading ? (
        <div className="flex-1">
          <LoadingState />
        </div>
      ) : (
        <div className="flex-1">{children}</div>
      )}
    </div>
  );
}
