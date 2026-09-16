import { useState, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useSalesDeliveries, useSalesOrders, useCompleteDelivery, useShipDelivery, useCreateSalesReturn, usePostSalesReturn, useSalesReturns } from '../hooks/useSales';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { useOpenNcrsForProducts } from '../../quality/hooks/useQuality';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useAuthStore } from '../../../stores/authStore';
import { exportToCsv } from '../../../lib/exportCsv';
import type { Delivery } from '../../../types/firebase/deliveries';
import { usePostingGate } from '../../../hooks/usePostingGate';
import { PostingGateAlert } from '../../../components/forms/PostingGateAlert';

export default function DeliveriesPage() {
  const { hasPermission } = useAuthStore();
  const { data: deliveries, isLoading } = useSalesDeliveries();
  const { data: orders } = useSalesOrders();
  const completeDelivery = useCompleteDelivery();
  const shipDelivery = useShipDelivery();
  const createReturn = useCreateSalesReturn();
  const postReturn = usePostSalesReturn();
  const { data: returns } = useSalesReturns();
  const canWrite = hasPermission('sales:write');
  const canComplete = hasPermission('sales:write') && hasPermission('inventory:write');
  const { customerName, warehouseName } = useReferenceData();
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [completeTarget, setCompleteTarget] = useState<Delivery | null>(null);
  const [shipTarget, setShipTarget] = useState<Delivery | null>(null);
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [returnTarget, setReturnTarget] = useState<Delivery | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnNcrId, setReturnNcrId] = useState('');
  const { data: returnNcrs } = useOpenNcrsForProducts(returnTarget ? returnTarget.items.map((i) => i.productId) : []);
  const today = useMemo(() => new Date(), []);
  // WI-2: server completes/posts with entryDate = now — pre-check the same gates.
  const completeGate = usePostingGate('salesDelivery', { entryDate: today });
  const returnGate = usePostingGate('salesReturn', { entryDate: today });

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
      [d.deliveryNumber, d.salesOrderId, d.customerId, d.status, d.warehouseId, d.carrier ?? '', d.trackingNumber ?? '']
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

  const handleShip = async () => {
    if (!shipTarget) return;
    try {
      await shipDelivery.mutateAsync({ id: shipTarget.id, carrier: carrier || undefined, trackingNumber: trackingNumber || undefined });
      toast({ type: 'success', title: 'تم الشحن', description: `تم شحن التوصيل ${shipTarget.deliveryNumber}.` });
      setShipTarget(null);
      setCarrier('');
      setTrackingNumber('');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل الشحن.' });
    }
  };

  const openReturn = (d: Delivery) => {
    setReturnTarget(d);
    const q: Record<string, number> = {};
    for (const it of d.items) q[it.productId] = 0;
    setReturnQuantities(q);
    setReturnReason('');
    setReturnNcrId('');
  };

  const handleCreateReturn = async () => {
    if (!returnTarget) return;
    const items = returnTarget.items
      .map((it) => ({ ...it, quantity: returnQuantities[it.productId] ?? 0, totalPrice: (returnQuantities[it.productId] ?? 0) * it.unitPrice }))
      .filter((it) => it.quantity > 0);
    if (items.length === 0) {
      toast({ type: 'error', title: 'خطأ', description: 'حدد كمية موجبة للإرجاع.' });
      return;
    }
    if (!returnReason.trim()) {
      toast({ type: 'error', title: 'خطأ', description: 'سبب الإرجاع مطلوب.' });
      return;
    }
    try {
      const ret = await createReturn.mutateAsync({
        deliveryId: returnTarget.id,
        warehouseId: returnTarget.warehouseId,
        items,
        reason: returnReason.trim(),
        ncrId: returnNcrId || undefined,
      });
      toast({ type: 'success', title: 'تم إنشاء الإرجاع', description: `تم إنشاء طلب الإرجاع ${ret.returnNumber}.` });
      // Auto-post for now (financial reversal + stock put-back)
      try {
        await postReturn.mutateAsync(ret.id);
        toast({ type: 'success', title: 'تم ترحيل الإرجاع', description: 'تمت إعادة المخزون وعكس القيد المحاسبي.' });
      } catch (e) {
        toast({ type: 'error', title: 'خطأ في الترحيل', description: e instanceof Error ? e.message : 'فشل ترحيل الإرجاع.' });
      }
      setReturnTarget(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إنشاء الإرجاع.' });
    }
  };

  return (
    <EntityPageLayout
      title="التوصيلات"
      description="متابعة توصيل الطلبات للعملاء — يدعم الشحن وتتبع الناقل والإرجاع"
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
                  carrier: d.carrier ?? '',
                  trackingNumber: d.trackingNumber ?? '',
                  deliveredBy: d.deliveredBy,
                })),
                [
                  { key: 'deliveryNumber', label: 'رقم التوصيل' },
                  { key: 'salesOrderId', label: 'أمر البيع' },
                  { key: 'customerId', label: 'العميل' },
                  { key: 'status', label: 'الحالة' },
                  { key: 'warehouseId', label: 'المستودع' },
                  { key: 'carrier', label: 'الناقل' },
                  { key: 'trackingNumber', label: 'رقم التتبع' },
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
                <th className="px-4 py-2 text-start font-medium text-muted-foreground">الناقل</th>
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
                  <td className="px-4 py-2 text-xs">{d.carrier ? `${d.carrier}${d.trackingNumber ? ` / ${d.trackingNumber}` : ''}` : <span className="text-muted-foreground">-</span>}</td>
                  <td className="px-4 py-2 text-muted-foreground">{warehouseName(d.warehouseId)}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && d.status === 'pending' && (
                        <button
                          onClick={() => { setShipTarget(d); setCarrier(d.carrier ?? ''); setTrackingNumber(d.trackingNumber ?? ''); }}
                          disabled={shipDelivery.isPending}
                          className="text-xs text-sky-700 hover:underline disabled:opacity-50"
                        >
                          شحن
                        </button>
                      )}
                      {canComplete && (d.status === 'pending' || d.status === 'shipped') && (
                        <button
                          onClick={() => setCompleteTarget(d)}
                          disabled={completeDelivery.isPending}
                          className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                        >
                          إتمام
                        </button>
                      )}
                      {canWrite && d.status === 'completed' && (
                        <button
                          onClick={() => openReturn(d)}
                          disabled={createReturn.isPending}
                          className="text-xs text-amber-700 hover:underline disabled:opacity-50"
                        >
                          إرجاع
                        </button>
                      )}
                      {d.status === 'completed' && (
                        <Link
                          to={`/inventory/movements?referenceId=${d.id}`}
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
        confirmDisabled={completeGate.loading || completeGate.blocked}
      >
        <PostingGateAlert issues={completeGate.issues} loading={completeGate.loading} />
      </ConfirmDialog>

      <ConfirmDialog
        open={!!shipTarget}
        onOpenChange={(open) => { if (!open) { setShipTarget(null); setCarrier(''); setTrackingNumber(''); } }}
        title="شحن التوصيل"
        description={shipTarget ? `شحن التوصيل ${shipTarget.deliveryNumber} — أدخل بيانات الناقل` : ''}
        confirmLabel="تأكيد الشحن"
        onConfirm={handleShip}
        isLoading={shipDelivery.isPending}
      >
        <div className="space-y-3 mt-2">
          <div>
            <label className="block text-xs font-medium mb-1">الناقل</label>
            <input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="SMSA, Aramex..." className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">رقم التتبع</label>
            <input value={trackingNumber} onChange={(e) => setTrackingNumber(e.target.value)} placeholder="TRK-..." className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!returnTarget}
        onOpenChange={(open) => { if (!open) setReturnTarget(null); }}
        title="إرجاع مبيعات"
        description={returnTarget ? `إرجاع من التوصيل ${returnTarget.deliveryNumber} — حدد الكميات والسبب` : ''}
        confirmLabel="إنشاء وترحيل الإرجاع"
        onConfirm={handleCreateReturn}
        isLoading={createReturn.isPending || postReturn.isPending}
        confirmDisabled={returnGate.loading || returnGate.blocked}
      >
        <PostingGateAlert issues={returnGate.issues} loading={returnGate.loading} />
        <div className="space-y-3 mt-2 max-h-[50vh] overflow-y-auto">
          {returnTarget && (
            <div className="space-y-2 rounded border p-2">
              {returnTarget.items.map((it) => (
                <div key={it.productId} className="flex items-center gap-2 text-xs">
                  <span className="flex-1 truncate">{it.productName} ({it.productCode})</span>
                  <span className="text-muted-foreground">تم توصيل {it.quantity} {it.unit}</span>
                  <input
                    type="number"
                    min={0}
                    max={it.quantity}
                    value={returnQuantities[it.productId] ?? 0}
                    onChange={(e) => setReturnQuantities((prev) => ({ ...prev, [it.productId]: Math.max(0, Number(e.target.value) || 0) }))}
                    className="w-20 rounded border bg-background px-2 py-1 text-sm"
                  />
                </div>
              ))}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium mb-1">NCR مرتبط (اختياري — للربط فقط)</label>
            <select
              value={returnNcrId}
              onChange={(e) => setReturnNcrId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-1.5 text-sm"
            >
              <option value="">بدون ربط</option>
              {(returnNcrs ?? []).map((n) => (
                <option key={n.id} value={n.id}>{n.ncrNumber} — {n.title}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">سبب الإرجاع *</label>
            <textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="سبب الإرجاع..." rows={2} className="w-full rounded-md border bg-background px-3 py-1.5 text-sm" />
          </div>
          {returns && returns.length > 0 && (
            <p className="text-[11px] text-muted-foreground">يوجد {returns.filter((r: { deliveryId: string }) => r.deliveryId === returnTarget?.id).length} إرجاع سابق لهذا التوصيل.</p>
          )}
        </div>
      </ConfirmDialog>
    </EntityPageLayout>
  );
}
