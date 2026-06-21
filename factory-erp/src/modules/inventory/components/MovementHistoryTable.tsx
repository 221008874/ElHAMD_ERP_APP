import type { StockMovement } from '../../../types/firebase/stock_movements';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { cn } from '../../../lib/utils';

interface MovementHistoryTableProps {
  movements: StockMovement[];
  isLoading: boolean;
}

const typeColors: Record<string, string> = {
  in: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400',
  out: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400',
  adjustment: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400',
  transfer_in: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400',
  transfer_out: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-400',
};

function formatDate(timestamp: unknown): string {
  if (!timestamp) return '-';
  if (typeof timestamp === 'object' && timestamp !== null && 'toDate' in timestamp) {
    return (timestamp as { toDate: () => Date }).toDate().toLocaleString();
  }
  return String(timestamp);
}

export function MovementHistoryTable({ movements, isLoading }: MovementHistoryTableProps) {
  if (isLoading) return <LoadingState />;

  if (movements.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No movements recorded yet
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="pb-2 font-medium">Type</th>
            <th className="pb-2 font-medium">Product</th>
            <th className="pb-2 font-medium">Warehouse</th>
            <th className="pb-2 font-medium text-right">Quantity</th>
            <th className="pb-2 font-medium">Reference</th>
            <th className="pb-2 font-medium">Date</th>
            <th className="pb-2 font-medium">Notes</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id} className="border-b last:border-0 hover:bg-muted/50">
              <td className="py-2.5 pr-4">
                <span className={cn(
                  'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize',
                  typeColors[m.movementType] ?? 'bg-gray-100 text-gray-800',
                )}>
                  {m.movementType.replace('_', ' ')}
                </span>
              </td>
              <td className="py-2.5 pr-4 font-medium">{m.productId}</td>
              <td className="py-2.5 pr-4">{m.warehouseId}</td>
              <td className={cn(
                'py-2.5 pr-4 text-right font-medium tabular-nums',
                m.quantity > 0 ? 'text-emerald-600' : 'text-red-600',
              )}>
                {m.quantity > 0 ? '+' : ''}{m.quantity}
              </td>
              <td className="py-2.5 pr-4 text-muted-foreground">
                {m.referenceType}/{m.referenceId}
              </td>
              <td className="py-2.5 pr-4 text-muted-foreground whitespace-nowrap">
                {formatDate(m.createdAt)}
              </td>
              <td className="py-2.5 text-muted-foreground max-w-[200px] truncate">
                {m.notes || '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
