import { useNavigate } from 'react-router-dom';
import { useSalesOrders } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { exportToCsv } from '../../../lib/exportCsv';

export default function SalesOrdersPage() {
  const navigate = useNavigate();
  const { data: orders, isLoading } = useSalesOrders();
  const { customerName } = useReferenceData();

  return (
    <EntityPageLayout
      title="أوامر البيع"
      description="إدارة ومتابعة أوامر البيع"
      actions={
        orders && orders.length > 0 ? (
          <button
            onClick={() =>
              exportToCsv(
                orders.map((o) => ({
                  soNumber: o.soNumber,
                  customerId: o.customerId,
                  status: o.status,
                  total: o.total,
                  orderedBy: o.orderedBy,
                })),
                [
                  { key: 'soNumber', label: 'رقم أمر البيع' },
                  { key: 'customerId', label: 'العميل' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'total', label: 'الإجمالي' },
                  { key: 'orderedBy', label: 'تم الطلب بواسطة' },
                ],
                'sales-orders',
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
      ) : orders && orders.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم الأمر</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">العميل</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجمالي</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">طلب بواسطة</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{o.soNumber}</td>
                  <td className="px-4 py-2">{customerName(o.customerId)}</td>
                  <td className="px-4 py-2">{o.total.toLocaleString()} ر.س</td>
                  <td className="px-4 py-2"><StatusBadge status={o.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">{o.orderedBy}</td>
                  <td className="px-4 py-2">
                    <button onClick={() => navigate('/sales/deliveries')} className="text-xs text-blue-600 hover:underline">توصيل</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">لا توجد أوامر بيع بعد.</p>
      )}
    </EntityPageLayout>
  );
}
