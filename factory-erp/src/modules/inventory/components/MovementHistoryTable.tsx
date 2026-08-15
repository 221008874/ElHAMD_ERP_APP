import type { StockMovement } from '../../../types/firebase/stock_movements';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { cn } from '../../../lib/utils';

interface MovementHistoryTableProps {
  movements: StockMovement[];
  isLoading: boolean;
}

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
        لم يتم تسجيل حركات بعد
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-start text-muted-foreground">
            <th className="pb-2 font-medium">النوع</th>
            <th className="pb-2 font-medium">المنتج</th>
            <th className="pb-2 font-medium">المستودع</th>
            <th className="pb-2 font-medium text-start">الكمية</th>
            <th className="pb-2 font-medium">المرجع</th>
            <th className="pb-2 font-medium">التاريخ</th>
            <th className="pb-2 font-medium">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id} className="border-b last:border-0 hover:bg-muted/50">
              <td className="py-2.5 ps-4">
                <StatusBadge status={m.movementType} />
              </td>
              <td className="py-2.5 ps-4 font-medium">{m.productId}</td>
              <td className="py-2.5 ps-4">{m.warehouseId}</td>
              <td className={cn(
                'py-2.5 ps-4 text-start font-medium tabular-nums',
                m.quantity > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600',
              )}>
                {m.quantity > 0 ? '+' : ''}{m.quantity}
              </td>
              <td className="py-2.5 ps-4 text-muted-foreground">
                {m.referenceType}/{m.referenceId}
              </td>
              <td className="py-2.5 ps-4 text-muted-foreground whitespace-nowrap">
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
