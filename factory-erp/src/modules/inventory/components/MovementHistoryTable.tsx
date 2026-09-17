import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { StockMovement } from '../../../types/firebase/stock_movements';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useUserList } from '../../../hooks/useUsers';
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

// Mirrors StockMovementsPage's REFERENCE_ROUTE_MAP (kept local: page files
// must not export non-components per react-refresh). Only `production_order`
// has a record-detail route; other types land on their list pre-filtered via
// `?search=<referenceId>` (each target list seeds its search state from it).
const REFERENCE_ROUTE_MAP: Record<string, { to: string; label: string }> = {
  purchase_order: { to: '/procurement/purchase-orders', label: 'أمر شراء' },
  goods_receipt: { to: '/procurement/goods-receipts', label: 'استلام بضائع' },
  production_order: { to: '/production/orders', label: 'أمر إنتاج' },
  sales_order: { to: '/sales/orders', label: 'أمر بيع' },
  delivery: { to: '/sales/deliveries', label: 'توصيل' },
  transfer: { to: '/inventory/transfers', label: 'تحويل' },
  adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
  // Aliases for the referenceType values actually written by the services.
  stock_transfers: { to: '/inventory/transfers', label: 'تحويل' },
  stock_adjustment: { to: '/inventory/adjustments', label: 'تعديل' },
};

function movementReferenceTo(referenceType: string, referenceId: string): string | null {
  const mapped = REFERENCE_ROUTE_MAP[referenceType];
  if (!mapped || !referenceId) return null;
  if (referenceType === 'production_order') return `/production/orders/${referenceId}`;
  return `${mapped.to}?search=${encodeURIComponent(referenceId)}`;
}

export function MovementHistoryTable({ movements, isLoading }: MovementHistoryTableProps) {
  const { productsMap, warehousesMap } = useReferenceData();
  const { data: userList } = useUserList({ pageSize: 500 });

  // Display-only creator resolution (mirrors StockTransfersPage: id, then email, else raw).
  const userById = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const)),
    [userList],
  );
  const userByEmail = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.email, u.displayName] as const)),
    [userList],
  );
  const resolveUserDisplay = (raw: string | null | undefined): string => {
    if (!raw || !raw.trim()) return '—';
    const byId = userById.get(raw);
    if (byId) return byId;
    if (raw.includes('@')) return userByEmail.get(raw) ?? raw;
    return raw;
  };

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
            <th className="pb-2 font-medium">بواسطة</th>
            <th className="pb-2 font-medium">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id} className="border-b last:border-0 hover:bg-muted/50">
              <td className="py-2.5 ps-4">
                <StatusBadge status={m.movementType} />
              </td>
              <td className="py-2.5 ps-4 font-medium">{productsMap.get(m.productId) ?? '—'}</td>
              <td className="py-2.5 ps-4">{warehousesMap.get(m.warehouseId)?.name ?? '—'}</td>
              <td className={cn(
                'py-2.5 ps-4 text-start font-medium tabular-nums',
                m.quantity > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600',
              )}>
                {m.quantity > 0 ? '+' : ''}{m.quantity}
              </td>
              <td className="py-2.5 ps-4 text-muted-foreground">
                {(() => {
                  const mapped = REFERENCE_ROUTE_MAP[m.referenceType];
                  const to = movementReferenceTo(m.referenceType, m.referenceId);
                  return mapped && to ? (
                    <Link to={to} className="text-primary hover:underline" title={mapped.label}>
                      <span>{mapped.label}: </span>{m.referenceId}
                    </Link>
                  ) : (
                    <span>{m.referenceType || '—'}/{m.referenceId || '—'}</span>
                  );
                })()}
              </td>
              <td className="py-2.5 ps-4 text-muted-foreground whitespace-nowrap">
                {formatDate(m.createdAt)}
              </td>
              <td className="py-2.5 ps-4 text-muted-foreground">
                {resolveUserDisplay(m.createdBy)}
              </td>
              <td className="py-2.5 text-muted-foreground max-w-[200px] truncate" title={m.notes || undefined}>
                {m.notes || '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
