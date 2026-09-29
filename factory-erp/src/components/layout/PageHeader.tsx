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
        <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-linear-to-b from-primary to-accent" aria-hidden />
        <div className="min-w-0 space-y-1">
          {/* No `tracking-tight`: Arabic is cursive, negative tracking degrades
              the glyph joins (audit C1). */}
          <h1 className="text-2xl font-bold">{title}</h1>
          {description && (
            <p className="text-sm text-muted-foreground">{description}</p>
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
