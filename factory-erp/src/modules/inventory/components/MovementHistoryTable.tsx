import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import type { StockMovement } from '../../../types/firebase/stock_movements';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useUserList } from '../../../hooks/useUsers';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { arDateTime } from '../../../lib/arLocale';
import { cn } from '../../../lib/utils';

interface MovementHistoryTableProps {
  movements: StockMovement[];
  isLoading: boolean;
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
  // Display-only creator resolution: a deactivated employee still performed
  // historical movements, so the active-only default would degrade their name
  // to a raw id/email in the history. Soft-deleted accounts stay excluded.
  const { data: userList } = useUserList({ pageSize: 500, includeInactive: true });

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
      <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        لم يتم تسجيل حركات بعد
      </p>
    );
  }

  return (
    <div className="overflow-x-auto">
      {/*
        `min-w-[760px]` (audit E9): `w-full` with no minimum made the browser
        COMPRESS the eight columns to fit the viewport instead of engaging the
        horizontal scroller — at 320px that is ~34px per column and every value
        wraps mid-number. A minimum width makes the scroller do its job.
        Headers use the shared DataTable's `px-4 py-4` band (the previous
        `pb-2` mis-aligned the header against the body rows) and `whitespace-nowrap`.
      */}
      <table className="w-full min-w-[760px] text-sm">
        <thead>
          <tr className="border-b text-start text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <th className="whitespace-nowrap px-4 py-4 text-start font-semibold">النوع</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">المنتج</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">المستودع</th>
            <th className="whitespace-nowrap px-4 py-4 text-end font-semibold">الكمية</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">المرجع</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">التاريخ</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">بواسطة</th>
            <th className="whitespace-nowrap px-4 py-4 font-semibold">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          {movements.map((m) => (
            <tr key={m.id} className="border-b last:border-0 hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high">
              <td className="p-4 align-middle">
                <StatusBadge status={m.movementType} />
              </td>
              {/* `max-w` + `truncate` + `title`: a product name is free text and
                  one long one previously set the width of the whole table
                  (audit E9/E7). */}
              <td className="max-w-[200px] truncate p-4 align-middle font-medium" title={productsMap.get(m.productId) ?? undefined}>
                {productsMap.get(m.productId) ?? '—'}
              </td>
              <td className="max-w-[160px] truncate p-4 align-middle" title={warehousesMap.get(m.warehouseId)?.name ?? undefined}>
                {warehousesMap.get(m.warehouseId)?.name ?? '—'}
              </td>
              <td className="p-4 text-end align-middle">
                {/*
                  C3 — the sign goes INSIDE the `dir="ltr"` isolate together with
                  the digits. `-5` written as `{q > 0 ? '+' : ''}{q}` puts a
                  bidi-neutral `-` in front of a Latin digit run inside an RTL
                  paragraph, where it is placed on the WRONG side: the cell
                  renders `5-` and a stock issue reads as a stock increase.
                  `tabular-nums` keeps the figures aligned across rows.
                */}
                <span className={cn(
                  'font-medium tabular-nums whitespace-nowrap',
                  m.quantity > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600',
                )}>
                  <bdi dir="ltr">{m.quantity > 0 ? '+' : ''}{m.quantity}</bdi>
                </span>
              </td>
              <td className="max-w-[180px] p-4 align-middle text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {(() => {
                  const mapped = REFERENCE_ROUTE_MAP[m.referenceType];
                  const to = movementReferenceTo(m.referenceType, m.referenceId);
                  return mapped && to ? (
                    <Link
                      to={to}
                      className="block truncate text-light-primary dark:text-dark-primary hover:underline"
                      title={`${mapped.label}: ${m.referenceId}`}
                    >
                      <span>{mapped.label}: </span>
                      {/* C13 — the reference id is a raw Firestore doc id: a long
                          Latin token with no natural width. Isolated in a `bdi`
                          so the neutral `:` cannot migrate to the far side, and
                          capped with a `title` on the link. */}
                      <bdi dir="ltr">{m.referenceId}</bdi>
                    </Link>
                  ) : (
                    <span className="truncate" title={`${m.referenceType || '—'}/${m.referenceId || '—'}`}>
                      <bdi dir="ltr">{m.referenceType || '—'}</bdi>/<bdi dir="ltr">{m.referenceId || '—'}</bdi>
                    </span>
                  );
                })()}
              </td>
              <td className="whitespace-nowrap p-4 align-middle text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                {arDateTime(m.createdAt, '-')}
              </td>
              <td className="max-w-[160px] truncate p-4 align-middle text-light-on-surface-variant dark:text-dark-on-surface-variant" title={resolveUserDisplay(m.createdBy)}>
                {resolveUserDisplay(m.createdBy)}
              </td>
              <td className="max-w-[200px] truncate p-4 align-middle text-light-on-surface-variant dark:text-dark-on-surface-variant" title={m.notes || undefined}>
                {m.notes || '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
