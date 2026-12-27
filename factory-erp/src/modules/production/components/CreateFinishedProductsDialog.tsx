import { useMemo, useState, useEffect, type FormEvent } from 'react';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { SelectField, TextField } from '../../../components/forms';
import { useCreateProductionBatch, useOpenLots } from '../hooks/useProduction';
import { checkLotCapacity } from '../../../services/BatchLotCapacity';
import { inventoryService } from '../../../services/InventoryService';
import { bomOption, productOption } from '../../../lib/selectLabels';
import { toUserMessage } from '../../../lib/errorMessages';
import type { Bom } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';
import type { ProductionOrder } from '../../../types/firebase/production_orders';
import type { SelectOption } from '../../../lib/selectLabels';

interface FinishedLine {
  productId: string;
  bomId: string;
  quantity: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  bulkOrder: ProductionOrder;
  bulkProduct: Product | undefined;
  products: Product[];
  boms: Bom[];
  warehouseOptions: SelectOption[];
}

export function CreateFinishedProductsDialog({ open, onClose, bulkOrder, bulkProduct, products, boms, warehouseOptions }: Props) {
  const [lines, setLines] = useState<FinishedLine[]>([{ productId: '', bomId: '', quantity: '' }]);
  const [lotId, setLotId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [error, setError] = useState('');
  const [physicalStock, setPhysicalStock] = useState<number | null>(null);
  const { data: lots } = useOpenLots();
  const createBatch = useCreateProductionBatch();

  const lot = lots?.find((c) => c.id === lotId) ?? null;
  const resolved = useMemo(
    () => lines.map((l) => ({ ...l, bom: boms.find((b) => b.id === l.bomId) ?? null })),
    [lines, boms],
  );

  const projectedConsumption = useMemo(() => {
    let total = 0;
    for (const l of resolved) {
      if (!l.bom || !(Number(l.quantity) > 0)) continue;
      const bulkComp = l.bom.items.find((it) => it.productId === bulkOrder.productId);
      if (!bulkComp) continue;
      const waste = (bulkComp.wastePercentage ?? 0) / 100;
      total += Number(l.quantity) * bulkComp.quantity * (1 + waste);
    }
    return total;
  }, [resolved, bulkOrder.productId]);

  const capacity = useMemo(() => {
    if (!lot?.weightKg) return null;
    const measured = resolved
      .filter((l) => l.bom && Number(l.quantity) > 0)
      .map((l) => ({ productId: l.productId, bomId: l.bomId, quantity: Number(l.quantity), items: l.bom!.items }));
    if (measured.length === 0) return null;
    return checkLotCapacity({ lines: measured, lotWeightKg: lot.weightKg, allocatedWeightKg: lot.allocatedWeightKg });
  }, [lot, resolved]);

  const valid = resolved.length > 0 && resolved.every((l) => l.productId && l.bomId && Number(l.quantity) > 0);
  const blocked = !!capacity && !capacity.feasible;
  const insufficientStock = physicalStock !== null && projectedConsumption > physicalStock + 1e-9;

  useEffect(() => {
    if (!open || !warehouseId || !bulkOrder.productId) { setPhysicalStock(null); return; }
    let cancelled = false;
    inventoryService.getStockLevelsByProduct(bulkOrder.productId).then((levels) => {
      if (cancelled) return;
      const lvl = levels.find((s) => s.warehouseId === warehouseId);
      setPhysicalStock(lvl?.quantity ?? 0);
    }).catch(() => { if (!cancelled) setPhysicalStock(null); });
    return () => { cancelled = true; };
  }, [open, warehouseId, bulkOrder.productId]);

  const updateLine = (i: number, patch: Partial<FinishedLine>) =>
    setLines((c) => c.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));

  const submit = async () => {
    setError('');
    if (!valid) { setError('اختر المنتج وقائمة المواد وأدخل كمية أكبر من صفر لكل بند.'); return; }
    if (insufficientStock) { setError('المخزون الفعلي غير كافٍ للمستودع المحدد.'); return; }
    if (blocked) { setError('لا تكفي سعة التشغيلة.'); return; }
    try {
      await createBatch.mutateAsync({
        lotId: lotId || undefined,
        warehouseId: warehouseId || undefined,
        startDate: new Date(),
        lines: resolved.map((l) => ({ productId: l.productId, bomId: l.bomId, quantity: Number(l.quantity) })),
      });
      onClose();
    } catch (err) {
      setError(toUserMessage(err, { fallback: 'فشل إنشاء أوامر المنتجات النهائية' }));
    }
  };

  if (!open) return null;

  const remaining = physicalStock !== null ? Math.max(0, physicalStock - projectedConsumption) : null;

  return (
    <FormDialog open={open} onOpenChange={(n) => { if (!n) onClose(); }} title="إنشاء منتجات نهائية" description="من أمر الإنتاج المكتمل: التحقق من المخزون الفعلي وسعة التشغيلة بشكل مستقل قبل الإنشاء." isLoading={createBatch.isPending} onSave={() => void submit()} saveLabel="إنشاء الأوامر" saveDisabled={!valid || blocked || insufficientStock} size="lg">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void submit(); }} className="flex flex-col gap-gutter-lg">
        <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
          <SelectField label="مستودع الإنتاج" options={warehouseOptions} placeholder="اختر المستودع" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} />
          <SelectField label="التشغيلة (اختياري)" options={(lots ?? []).map((it) => ({ value: it.id, label: `${it.lotNumber} — ${it.name}${it.weightKg ? ` — ${Math.round(it.weightKg * 100) / 100} كغ` : ''} (${it.orderCount} أمر)` }))} placeholder="بدون تشغيلة" value={lotId} onChange={(e) => setLotId(e.target.value)} />
        </div>

        <section className="flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between gap-gutter-sm">
            <h3 className="font-warm-headline text-warm-headline-sm">بنود المنتجات النهائية</h3>
            <button type="button" onClick={() => setLines((c) => [...c, { productId: '', bomId: '', quantity: '' }])} className="rounded-warm border px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm">إضافة بند</button>
          </div>
          {resolved.map((line, index) => (
            <div key={index} className="grid grid-cols-1 gap-gutter-sm rounded-warm border p-gutter-md md:grid-cols-12">
              <div className="md:col-span-4">
                <SelectField label="المنتج" options={products.filter((p) => p.itemType === 'finished_product').map((p) => productOption(p))} value={line.productId} onChange={(e) => updateLine(index, { productId: e.target.value, bomId: '' })} />
              </div>
              <div className="md:col-span-4">
                <SelectField label="قائمة المواد" options={line.productId ? boms.filter((b) => b.productId === line.productId).map((b) => bomOption(b)) : []} placeholder="اختر قائمة المواد" value={line.bomId} onChange={(e) => updateLine(index, { bomId: e.target.value })} />
              </div>
              <div className="md:col-span-3">
                <TextField label="الكمية" type="number" min={0} step="any" value={line.quantity} onChange={(e) => updateLine(index, { quantity: e.target.value })} />
              </div>
              <div className="md:col-span-1 flex items-end pb-1">
                <button type="button" onClick={() => { setLines((c) => (c.length === 1 ? c : c.filter((_, i) => i !== index)); }} disabled={resolved.length === 1} aria-label="حذف البند" className="rounded-warm border px-gutter-sm py-gutter-xs text-light-error dark:text-dark-error">حذف</button>
              </div>
            </div>
          ))}
        </section>

        <section className="flex flex-col gap-gutter-sm rounded-warm border p-gutter-md">
          <h3 className="font-warm-headline text-warm-headline-sm">المخزون الفعلي (مستقل)</h3>
          <p className="font-warm-body text-warm-body-sm">المخزون الفعلي: {physicalStock !== null ? `${physicalStock} ${bulkProduct?.unit ?? ''}` : '—'} (مصدر: أمر الإنتاج المكتمل)</p>
          <p className="font-warm-body text-warm-body-sm">الاستهلاك المخطّط (شامل الهالك): {projectedConsumption.toFixed(2)} {bulkProduct?.unit ?? ''}</p>
          <p className="font-warm-body text-warm-body-sm">المتبقّي المخطّط قبل الإنتاج: {remaining !== null ? remaining.toFixed(2) : '—'} {bulkProduct?.unit ?? ''} (إسقاط، ليس رصيد مخزون)</p>
          {insufficientStock && <p role="alert" className="text-error">المخزون الفعلي غير كافٍ.</p>}
        </section>

        {capacity && (
          <section className="flex flex-col gap-gutter-sm rounded-warm border p-gutter-md">
            <h3 className="font-warm-headline text-warm-headline-sm">سعة التشغيلة (مستقلة، تحقق منفصل)</h3>
            <p className="font-warm-body text-warm-body-sm">المطلوب: {capacity.requiredKg.toFixed(2)} كغ — المتاح: {capacity.availableKg.toFixed(2)} كغ</p>
            {!capacity.feasible && capacity.complete && <p role="alert" className="text-error">لا تكفي سعة التشغيلة: العجز {capacity.shortageKg.toFixed(2)} كغ.</p>}
          </section>
        )}

        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">ملاحظة: إنشاء أوامر متعددة يستخدم تراجعًا بأفضل جهد؛ في حال فشل إنشاء أحد الأوامر قد تبقى أوامر جزئية. التحقق من كل من المخزون وسعة التشغيلة يسبق الإنشاء.</p>
        {error && <p role="alert" className="text-error">{error}</p>}
      </form>
    </FormDialog>
  );
}

export default CreateFinishedProductsDialog;
