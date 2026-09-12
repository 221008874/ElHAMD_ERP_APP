import { useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useSalesOrders, useSalesDeliveries, useConfirmSalesOrder, useCancelSalesOrder, useCreateDelivery, useShortCloseSalesOrder } from '../hooks/useSales';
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
  const { user, hasPermission } = useAuthStore();
  const { data: orders, isLoading } = useSalesOrders();
  const { data: deliveries } = useSalesDeliveries();
  const confirmSalesOrder = useConfirmSalesOrder();
  const cancelSalesOrder = useCancelSalesOrder();
  const createDelivery = useCreateDelivery();
  const shortCloseOrder = useShortCloseSalesOrder();
  const canApprove = hasPermission('sales:approve');
  const canWrite = hasPermission('sales:write');
  const { customerName, warehousesMap } = useReferenceData();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();

  const [search, setSearch] = useState('');
  const [cancelTarget, setCancelTarget] = useState<SalesOrder | null>(null);
  const [createDeliveryTarget, setCreateDeliveryTarget] = useState<SalesOrder | null>(null);
  const [deliveryWarehouseId, setDeliveryWarehouseId] = useState('');
  const [deliveryRecipient, setDeliveryRecipient] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliveryQuantities, setDeliveryQuantities] = useState<Record<string, number>>({});
  const [shortCloseTarget, setShortCloseTarget] = useState<SalesOrder | null>(null);
  const [shortCloseReason, setShortCloseReason] = useState('');

  const handleSearch = useCallback((value: string) => setSearch(value), []);

  const deliveryCountBySO = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of deliveries ?? []) {
      m.set(d.salesOrderId, (m.get(d.salesOrderId) ?? 0) + 1);
    }
    return m;
  }, [deliveries]);

  const openCreateDelivery = (o: SalesOrder) => {
    setCreateDeliveryTarget(o);
    setDeliveryWarehouseId(o.warehouseId ?? '');
    const q: Record<string, number> = {};
    for (const it of o.items) q[it.productId] = it.quantity;
    setDeliveryQuantities(q);
  };

  const handleCreateDelivery = async () => {
    if (!createDeliveryTarget || !user) return;
    const items = createDeliveryTarget.items
      .map((it) => ({ ...it, quantity: deliveryQuantities[it.productId] ?? it.quantity, totalPrice: (deliveryQuantities[it.productId] ?? it.quantity) * it.unitPrice }))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'يجب تحديد كمية موجبة لسطر واحد على الأقل.' });
      return;
    }
    try {
      await createDelivery.mutateAsync({
        salesOrderId: createDeliveryTarget.id,
        customerId: createDeliveryTarget.customerId,
        items,
        deliveredBy: user.id,
        recipient: deliveryRecipient || undefined,
        warehouseId: deliveryWarehouseId || createDeliveryTarget.warehouseId || '',
        notes: deliveryNotes || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء التوصيل', description: 'تم إنشاء طلب التوصيل بنجاح.' });
      setCreateDeliveryTarget(null);
      setDeliveryWarehouseId('');
      setDeliveryRecipient('');
      setDeliveryNotes('');
      setDeliveryQuantities({});
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء التوصيل.' });
    }
  };

  const handleShortClose = async () => {
    if (!shortCloseTarget || !shortCloseReason.trim()) return;
    try {
      await shortCloseOrder.mutateAsync({ id: shortCloseTarget.id, reason: shortCloseReason.trim() });
      toast({ type: 'success', title: 'تم الإغلاق المختصر', description: `تم إغلاق الطلب ${shortCloseTarget.soNumber} مع إلغاء المتبقي.` });
      setShortCloseTarget(null);
      setShortCloseReason('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الإغلاق المختصر.' });
    }
  };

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

  const mutationLoading = confirmSalesOrder.isPending || cancelSalesOrder.isPending || createDelivery.isPending || shortCloseOrder.isPending;

  return (
    <EntityPageLayout
      title="أوامر البيع"
      description="إدارة ومتابعة أوامر البيع — يدعم التسليم الجزئي والإغلاق المختصر والشحن"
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
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">عرض السعر</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">التوصيلات</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الإجمالي</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.map((o) => (
                <tr key={o.id} className="border-b hover:bg-muted/30">
                  <td className="px-4 py-2 font-medium">
                    {o.soNumber}
                    {o.shortClosed && <span className="ms-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">مغلق مختصراً</span>}
                  </td>
                  <td className="px-4 py-2">{customerName(o.customerId)}</td>
                  <td className="px-4 py-2">
                    {o.quotationId ? (
                      <Link to="/sales/quotations" className="text-primary hover:underline text-xs">عرض السعر</Link>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {(deliveryCountBySO.get(o.id) ?? 0) > 0 ? (
                      <Link to="/sales/deliveries" className="text-primary hover:underline text-xs">
                        {deliveryCountBySO.get(o.id)}
                      </Link>
                    ) : (
                      <span className="text-xs text-muted-foreground">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2">{fmtCurrency(o.total)} {o.discountTotal ? <span className="text-xs text-muted-foreground">خصم {fmtCurrency(o.discountTotal)}</span> : null}</td>
                  <td className="px-4 py-2"><StatusBadge status={o.status} /></td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {canApprove && o.status === 'pending' && (
                        <button
                          onClick={() => handleConfirm(o)}
                          disabled={mutationLoading}
                          className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                        >
                          تأكيد
                        </button>
                      )}
                      {canWrite && (o.status === 'pending' || o.status === 'approved') && (
                        <button
                          onClick={() => setCancelTarget(o)}
                          disabled={mutationLoading}
                          className="text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                        >
                          إلغاء
                        </button>
                      )}
                      {canWrite && (o.status === 'approved' || o.status === 'partially_delivered') && !o.shortClosed && (
                        <>
                          <button
                            onClick={() => openCreateDelivery(o)}
                            disabled={mutationLoading}
                            className="text-xs text-blue-600 hover:underline disabled:opacity-50"
                          >
                            {o.status === 'partially_delivered' ? 'توصيل متبقي' : 'إنشاء توصيل'}
                          </button>
                          <button
                            onClick={() => setShortCloseTarget(o)}
                            disabled={mutationLoading}
                            className="text-xs text-amber-700 hover:underline disabled:opacity-50"
                          >
                            إغلاق مختصر
                          </button>
                        </>
                      )}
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
        confirmLabel="تأكيد الإلغاء"
        onConfirm={handleCancel}
        isLoading={cancelSalesOrder.isPending}
      />

      <ConfirmDialog
        open={!!shortCloseTarget}
        onOpenChange={(open) => { if (!open) { setShortCloseTarget(null); setShortCloseReason(''); } }}
        title="إغلاق مختصر"
        description={shortCloseTarget ? `سيتم إغلاق الطلب ${shortCloseTarget.soNumber} وإلغاء الكميات المتبقية. أدخل السبب:` : ''}
        confirmLabel="تأكيد الإغلاق"
        onConfirm={handleShortClose}
        isLoading={shortCloseOrder.isPending}
      >
        <div className="mt-2">
          <textarea
            value={shortCloseReason}
            onChange={(e) => setShortCloseReason(e.target.value)}
            placeholder="سبب الإغلاق المختصر..."
            rows={2}
            className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!createDeliveryTarget}
        onOpenChange={(open) => {
          if (!open) {
            setCreateDeliveryTarget(null);
            setDeliveryWarehouseId('');
            setDeliveryRecipient('');
            setDeliveryNotes('');
            setDeliveryQuantities({});
          }
        }}
        title="إنشاء طلب توصيل"
        description={createDeliveryTarget ? `توصيل للطلب ${createDeliveryTarget.soNumber} — حدد الكميات لكل صنف` : ''}
        confirmLabel="إنشاء"
        onConfirm={handleCreateDelivery}
        isLoading={createDelivery.isPending}
      >
        <div className="space-y-3 mt-2 max-h-[60vh] overflow-y-auto">
          {createDeliveryTarget && (
            <div className="space-y-2 rounded border p-2">
              {createDeliveryTarget.items.map((it) => (
                <div key={it.productId} className="flex items-center gap-2 text-xs">
                  <span className="flex-1 truncate">{it.productName} ({it.productCode})</span>
                  <span className="text-muted-foreground">طُلب {it.quantity} {it.unit}</span>
                  <input
                    type="number"
                    min={0}
                    max={it.quantity}
                    step={1}
                    value={deliveryQuantities[it.productId] ?? it.quantity}
                    onChange={(e) => setDeliveryQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                    className="w-20 rounded border bg-background px-2 py-1 text-sm"
                  />
                </div>
              ))}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium mb-1">المستودع</label>
            <select
              value={deliveryWarehouseId}
              onChange={(e) => setDeliveryWarehouseId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            >
              <option value="">اختر المستودع...</option>
              {[...warehousesMap.entries()].map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">المستلم</label>
            <input
              value={deliveryRecipient}
              onChange={(e) => setDeliveryRecipient(e.target.value)}
              placeholder="اسم المستلم..."
              className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">ملاحظات</label>
            <textarea
              value={deliveryNotes}
              onChange={(e) => setDeliveryNotes(e.target.value)}
              placeholder="ملاحظات التوصيل..."
              rows={2}
              className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            />
          </div>
        </div>
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
