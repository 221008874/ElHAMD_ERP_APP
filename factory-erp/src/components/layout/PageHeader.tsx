import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, description, actions }: PageHeaderProps) {
  return (
    <div className="flex flex-col items-start justify-between gap-4 pb-6 sm:flex-row sm:items-center">
      {/* `min-w-0` lets the title column shrink so the action slot keeps its
          place instead of being pushed off a narrow header (audit B5). */}
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 space-y-1">
          {/* No `tracking-tight`: Arabic is cursive, negative tracking degrades
              the glyph joins (audit C1). Stitch page headers are plain
              title + supporting line, with no decorative rule. */}
          <h1 className="text-headline-lg text-light-on-surface dark:text-dark-on-surface">{title}</h1>
          {description && (
            <p className="text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{description}</p>
          )}
        </div>
      </div>
      {actions && (
        // `flex-wrap` (audit B4): 2–4 header actions used to overflow 640–1000px
        // because neither this row nor `Button` could shrink.
        <div className="flex flex-wrap items-center justify-start gap-2 sm:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
}
