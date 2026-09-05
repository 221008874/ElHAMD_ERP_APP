import { useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useSalesDeliveries, useSalesOrders, useCompleteDelivery } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { exportToCsv } from '../../../lib/exportCsv';
import type { Delivery } from '../../../types/firebase/deliveries';

export default function DeliveriesPage() {
  const { hasPermission } = useAuthStore();
  const { data: deliveries, isLoading } = useSalesDeliveries();
  const { data: orders } = useSalesOrders();
  const completeDelivery = useCompleteDelivery();
  const canWrite = hasPermission('sales:write');
  const canComplete = hasPermission('sales:write') && hasPermission('inventory:write');
  const { customerName, warehouseName } = useReferenceData();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [completeTarget, setCompleteTarget] = useState<Delivery | null>(null);

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const soNumber = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of orders ?? []) map.set(o.id, o.soNumber);
    return (id: string) => map.get(id) ?? id;
  }, [orders]);

  const filteredDeliveries = useMemo(() => {
    const list = deliveries ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((d) =>
      [d.deliveryNumber, d.salesOrderId, d.customerId, d.status, d.warehouseId]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [deliveries, search]);

  const handleComplete = useCallback(async () => {
    if (!completeTarget) return;
    try {
      await completeDelivery.mutateAsync(completeTarget.id);
      toast({ type: 'success', title: 'تم إتمام التوصيل', description: `تم خصم المخزون للتوصيل ${completeTarget.deliveryNumber}.` });
      setCompleteTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إتمام التوصيل.' });
    }
  }, [completeTarget, completeDelivery, toast]);

  return (
    <EntityPageLayout
      title="التوصيلات"
      description="متابعة توصيل الطلبات للعملاء"
      actions={
        canWrite && deliveries && deliveries.length > 0 ? (
          <button
            onClick={() =>
              exportToCsv(
                deliveries.map((d) => ({
                  deliveryNumber: d.deliveryNumber,
                  salesOrderId: soNumber(d.salesOrderId),
                  customerId: d.customerId,
                  status: d.status,
                  warehouseId: d.warehouseId,
                  deliveredBy: d.deliveredBy,
                })),
                [
                  { key: 'deliveryNumber', label: 'رقم التوصيل' },
                  { key: 'salesOrderId', label: 'أمر البيع' },
                  { key: 'customerId', label: 'العميل' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'warehouseId', label: 'المستودع' },
                  { key: 'deliveredBy', label: 'تم التوصيل بواسطة' },
                ],
                'deliveries',
              )
            }
            className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
          >
            تصدير CSV
          </button>
        ) : undefined
      }
    >
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في التوصيلات..."
      />
      {isLoading ? (
        <LoadingState />
      ) : filteredDeliveries.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم التوصيل</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">أمر البيع</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">العميل</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">المستودع</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filteredDeliveries.map((d) => (
                <tr key={d.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{d.deliveryNumber}</td>
                  <td className="px-4 py-2">
                    <Link to="/sales/orders" className="text-primary hover:underline text-xs">{soNumber(d.salesOrderId)}</Link>
                  </td>
                  <td className="px-4 py-2">{customerName(d.customerId)}</td>
                  <td className="px-4 py-2"><StatusBadge status={d.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">{warehouseName(d.warehouseId)}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-3">
                      {canComplete && d.status === 'pending' && (
                        <button
                          onClick={() => setCompleteTarget(d)}
                          disabled={completeDelivery.isPending}
                          className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                        >
                          إتمام
                        </button>
                      )}
                      {d.status === 'completed' && (
                        <Link
                          to={`/inventory/movements?referenceId=${d.deliveryNumber}`}
                          className="text-xs text-blue-600 hover:underline"
                        >
                          تأثير المخزون
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد توصيلات بعد.'}</p>
      )}

      <ConfirmDialog
        open={!!completeTarget}
        onOpenChange={(open) => { if (!open) setCompleteTarget(null); }}
        title="إتمام التوصيل"
        description={completeTarget ? `هل تريد إتمام التوصيل ${completeTarget.deliveryNumber}؟ سيتم خصم المخزون من المستودع.` : ''}
        variant="destructive"
        confirmLabel="إتمام"
        onConfirm={handleComplete}
        isLoading={completeDelivery.isPending}
      />
    </EntityPageLayout>
  );
}
