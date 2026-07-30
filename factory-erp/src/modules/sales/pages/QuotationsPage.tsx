import { useNavigate } from 'react-router-dom';
import { useSalesQuotations } from '../hooks/useSales';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';

export default function QuotationsPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const { data: quotations, isLoading } = useSalesQuotations();
  const canWrite = hasPermission('sales:write');

  return (
    <EntityPageLayout
      title="عروض الأسعار"
      description="إنشاء ومتابعة عروض الأسعار"
      actions={
        canWrite && (
          <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            + عرض سعر جديد
          </button>
        )
      }
    >
      {isLoading ? (
        <LoadingState />
      ) : quotations && quotations.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">رقم العرض</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">العميل</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">الإجمالي</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">الحالة</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">صالح حتى</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {quotations.map((q) => (
                <tr key={q.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{q.quoteNumber}</td>
                  <td className="px-4 py-2">{q.customerId}</td>
                  <td className="px-4 py-2">{q.total.toLocaleString()} ر.س</td>
                  <td className="px-4 py-2"><StatusBadge status={q.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">{q.validUntil?.toDate().toLocaleDateString('ar-EG') ?? '-'}</td>
                  <td className="px-4 py-2">
                    <button onClick={() => navigate('/sales/orders')} className="text-xs text-blue-600 hover:underline">تحويل لأمر</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">لا توجد عروض أسعار بعد.</p>
      )}
    </EntityPageLayout>
  );
}
