import { useState, type ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { ChevronDownIcon } from './icons';

interface ProgressiveDisclosureProps {
  label?: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
  triggerClassName?: string;
}

export function ProgressiveDisclosure({
  label = 'خيارات متقدمة',
  children,
  defaultOpen = false,
  className,
  triggerClassName,
}: ProgressiveDisclosureProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className={cn('rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body dark:border-dark-outline-variant dark:bg-dark-surface-container', className)}>
      {/* `min-w-0 truncate` + `title` on the label, `shrink-0` on the chevron,
          and `text-start` (logical) so the Arabic trigger label reads from the
          correct edge. The row was `justify-between` with no wrap and no width
          constraint, so a long label pushed the chevron off the card. */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          'flex w-full items-center justify-between gap-2 px-4 py-3 text-start font-warm-label text-warm-label-lg text-light-on-surface-variant transition-colors hover:bg-light-surface-container dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high',
          triggerClassName,
        )}
        aria-expanded={isOpen}
      >
        <span className="min-w-0 truncate" title={label}>{label}</span>
        <ChevronDownIcon className={cn('h-4 w-4 shrink-0 transition-transform', isOpen && 'rotate-180')} />
      </button>
      {isOpen && (
        <div className="border-t p-4 space-y-4" data-advanced-section>
          {children}
        </div>
      )}
    </div>
  );
}

interface FormSectionProps {
  label: string;
  children: ReactNode;
  className?: string;
}

export function FormSection({ label, children, className }: FormSectionProps) {
  return (
    <fieldset className={cn('space-y-3', className)}>
      <legend className="mb-2 font-warm-label text-warm-label-lg text-light-on-surface dark:text-dark-on-surface">{label}</legend>
      <div className="space-y-3">{children}</div>
    </fieldset>
  );
}

interface AdvancedToggleProps {
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

export function AdvancedToggle({ label, children, defaultOpen = false }: AdvancedToggleProps) {
  return (
    <ProgressiveDisclosure label={label} defaultOpen={defaultOpen}>
      {children}
    </ProgressiveDisclosure>
  );
}

interface CollapsibleCardProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  icon?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

export function CollapsibleCard({ title, children, defaultOpen = true, icon, actions, className }: CollapsibleCardProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className={cn('overflow-hidden rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest font-warm-body dark:border-dark-outline-variant dark:bg-dark-surface-container', className)}>
      {/*
        `flex-wrap` + `min-w-0` on the title + `shrink-0` on the chevron.

        The trigger was a non-wrapping `justify-between` row holding a title
        block, an arbitrary `actions` block and the chevron. On a 272px card a
        title plus two actions plus the icon overflowed the card, and a title
        that wrapped squashed the icon out of shape. `min-w-0` lets the title
        shrink (and truncate) instead of forcing the row wide; `shrink-0` keeps
        the chevron at its natural size; `flex-wrap` lets the actions drop to a
        second line rather than pushing the chevron off the card.
      */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-start font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
        aria-expanded={isOpen}
      >
        <div className="flex min-w-0 items-center gap-2">
          {icon && <span className="h-4 w-4 shrink-0">{icon}</span>}
          <span className="truncate" title={title}>{title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <ChevronDownIcon className={cn('h-4 w-4 shrink-0 transition-transform', isOpen && 'rotate-180')} />
        </div>
      </button>
      {isOpen && (
        <div className="border-t p-4 space-y-4" data-collapsible-content>
          {children}
        </div>
      )}
    </div>
  );
}