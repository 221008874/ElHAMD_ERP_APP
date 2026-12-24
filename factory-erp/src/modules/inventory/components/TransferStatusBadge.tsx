import { cn } from '../../../lib/utils';

const statusVariants: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-400',
  approved: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  cancelled: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
};

interface TransferStatusBadgeProps {
  status: string;
  className?: string;
}

const statusLabels: Record<string, string> = {
  draft: 'مسودة',
  approved: 'موافق عليه',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

export function TransferStatusBadge({ status, className }: TransferStatusBadgeProps) {
  const variant = statusVariants[status.toLowerCase()] ?? statusVariants.draft;
  const label = statusLabels[status.toLowerCase()] ?? status;

  return (
    <span
      // `whitespace-nowrap shrink-0` (audit D2): the pill had neither, so the
      // two-word Arabic label "موافق عليه" wrapped onto two lines and the lozenge
      // grew to double the height of every badge in the same row, breaking
      // row-height alignment. Same contract as the shared `StatusBadge`.
      className={cn(
        'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium',
        variant,
        className,
      )}
    >
      {label}
    </span>
  );
}
