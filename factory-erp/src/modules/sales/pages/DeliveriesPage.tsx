import { useSalesDeliveries, useCompleteDelivery } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { exportToCsv } from '../../../lib/exportCsv';

export default function DeliveriesPage() {
  const { hasPermission } = useAuthStore();
  const { data: deliveries, isLoading } = useSalesDeliveries();
  const completeDelivery = useCompleteDelivery();
  const canWrite = hasPermission('sales:write');
  const { customerName, warehouseName } = useReferenceData();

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
                  salesOrderId: d.salesOrderId,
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
      {isLoading ? (
        <LoadingState />
      ) : deliveries && deliveries.length > 0 ? (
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
              {deliveries.map((d) => (
                <tr key={d.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{d.deliveryNumber}</td>
                  <td className="px-4 py-2">{d.salesOrderId}</td>
                  <td className="px-4 py-2">{customerName(d.customerId)}</td>
                  <td className="px-4 py-2"><StatusBadge status={d.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">{warehouseName(d.warehouseId)}</td>
                  <td className="px-4 py-2">
                    {canWrite && d.status === 'pending' && (
                      <button
                        onClick={() => completeDelivery.mutate(d.id)}
                        disabled={completeDelivery.isPending}
                        className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                      >
                        إتمام
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">لا توجد توصيلات بعد.</p>
      )}
    </EntityPageLayout>
  );
}
