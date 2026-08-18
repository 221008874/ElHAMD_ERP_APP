import { useState, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSalesOrders, useConfirmSalesOrder, useCancelSalesOrder } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useAuthStore } from '../../../stores/authStore';
import { exportToCsv } from '../../../lib/exportCsv';
import type { SalesOrder } from '../../../types/firebase/sales_orders';

export default function SalesOrdersPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const { data: orders, isLoading } = useSalesOrders();
  const confirmSalesOrder = useConfirmSalesOrder();
  const cancelSalesOrder = useCancelSalesOrder();
  const canApprove = hasPermission('sales:approve');
  const canCancel = hasPermission('sales:write');
  const { customerName } = useReferenceData();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();

  const [search, setSearch] = useState('');
  const [cancelTarget, setCancelTarget] = useState<SalesOrder | null>(null);

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const filteredOrders = useMemo(() => {
    const list = orders ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return list;
    return list.filter((o) =>
      [o.soNumber, o.customerId, o.orderedBy, o.status]
        .join(' ')
        .toLowerCase()
        .includes(term),
    );
  }, [orders, search]);

  const handleConfirm = useCallback(async (order: SalesOrder) => {
    try {
      await confirmSalesOrder.mutateAsync(order.id);
      toast({ type: 'success', title: 'تم تأكيد الطلب', description: `تم حجز المخزون للطلب ${order.soNumber}.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل تأكيد الطلب.' });
    }
  }, [confirmSalesOrder, toast]);

  const handleCancel = useCallback(async () => {
    if (!cancelTarget) return;
    try {
      await cancelSalesOrder.mutateAsync(cancelTarget.id);
      toast({
        type: 'success',
        title: 'تم إلغاء الطلب',
        description: `تم إلغاء الطلب ${cancelTarget.soNumber}${cancelTarget.status === 'approved' ? ' وتحرير المخزون المحجوز.' : '.'}`,
      });
      setCancelTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إلغاء الطلب.' });
    }
  }, [cancelTarget, cancelSalesOrder, toast]);

  const mutationLoading = confirmSalesOrder.isPending || cancelSalesOrder.isPending;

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
      <TableToolbar
        searchValue={search}
        onSearchChange={handleSearch}
        searchPlaceholder="بحث في أوامر البيع..."
      />
      {isLoading ? (
        <LoadingState />
      ) : filteredOrders.length > 0 ? (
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
              {filteredOrders.map((o) => (
                <tr key={o.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">{o.soNumber}</td>
                  <td className="px-4 py-2">{customerName(o.customerId)}</td>
                   <td className="px-4 py-2">{fmtCurrency(o.total)}</td>
                  <td className="px-4 py-2"><StatusBadge status={o.status} /></td>
                  <td className="px-4 py-2 text-muted-foreground">{o.orderedBy}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-3">
                      {canApprove && o.status === 'pending' && (
                        <button
                          onClick={() => handleConfirm(o)}
                          disabled={mutationLoading}
                          className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                        >
                          تأكيد
                        </button>
                      )}
                      {canCancel && (o.status === 'pending' || o.status === 'approved') && (
                        <button
                          onClick={() => setCancelTarget(o)}
                          disabled={mutationLoading}
                          className="text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                        >
                          إلغاء
                        </button>
                      )}
                      <button onClick={() => navigate('/sales/deliveries')} className="text-xs text-blue-600 hover:underline">توصيل</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{search ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد أوامر بيع بعد.'}</p>
      )}

      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء أمر البيع"
        description={cancelTarget ? `هل تريد إلغاء الطلب ${cancelTarget.soNumber}؟${cancelTarget.status === 'approved' ? ' سيتم تحرير المخزون المحجوز.' : ''}` : ''}
        variant="destructive"
        confirmLabel="إلغاء"
        onConfirm={handleCancel}
        isLoading={cancelSalesOrder.isPending}
      />
    </EntityPageLayout>
  );
}
