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
    <div className={cn('border rounded-lg bg-card', className)}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          'flex items-center justify-between w-full px-4 py-3 text-sm font-medium text-muted-foreground hover:bg-accent/50 transition-colors',
          triggerClassName
        )}
        aria-expanded={isOpen}
      >
        <span>{label}</span>
        <ChevronDownIcon className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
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
      <legend className="text-sm font-medium text-foreground mb-2">{label}</legend>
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
    <div className={cn('border rounded-lg bg-card overflow-hidden', className)}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center justify-between w-full px-4 py-3 text-sm font-medium text-foreground hover:bg-accent/50 transition-colors"
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-2">
          {icon && <span className="h-4 w-4">{icon}</span>}
          <span>{title}</span>
        </div>
        <div className="flex items-center gap-2">
          {actions}
          <ChevronDownIcon className={cn('h-4 w-4 transition-transform', isOpen && 'rotate-180')} />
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