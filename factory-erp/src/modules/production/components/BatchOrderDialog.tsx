import { useMemo, useState, type FormEvent } from 'react';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { SelectField, TextField } from '../../../components/forms';
import { useCreateProductionBatch, useOpenLots } from '../hooks/useProduction';
import { checkLotCapacity } from '../../../services/BatchLotCapacity';
import { bomOption, productOption, type SelectOption } from '../../../lib/selectLabels';
import { toUserMessage } from '../../../lib/errorMessages';
import type { Bom } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';

interface BatchLine {
  productId: string;
  bomId: string;
  quantity: string;
}

interface BatchOrderDialogProps {
  open: boolean;
  onClose: () => void;
  products: Product[];
  boms: Bom[];
  warehouseOptions: SelectOption[];
}

export function BatchOrderDialog({ open, onClose, products, boms, warehouseOptions }: BatchOrderDialogProps) {
  const [lines, setLines] = useState<BatchLine[]>([{ productId: '', bomId: '', quantity: '' }]);
  const [lotId, setLotId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [error, setError] = useState('');
  const { data: lots } = useOpenLots();
  const createBatch = useCreateProductionBatch();

  const lot = lots?.find((candidate) => candidate.id === lotId) ?? null;
  const resolved = useMemo(
    () => lines.map((line) => ({ ...line, bom: boms.find((bom) => bom.id === line.bomId) ?? null })),
    [lines, boms],
  );

  const capacity = useMemo(() => {
    if (!lot?.weightKg) return null;
    const measured = resolved
      .filter((line) => line.bom && Number(line.quantity) > 0)
      .map((line) => ({
        productId: line.productId,
        bomId: line.bomId,
        quantity: Number(line.quantity),
        items: line.bom!.items,
      }));
    if (measured.length === 0) return null;
    return checkLotCapacity({
      lines: measured,
      lotWeightKg: lot.weightKg,
      allocatedWeightKg: lot.allocatedWeightKg,
    });
  }, [lot, resolved]);

  const blocked = !!capacity && !capacity.feasible;
  const valid = resolved.length > 0 && resolved.every((line) => line.productId && line.bomId && Number(line.quantity) > 0);

  const updateLine = (index: number, patch: Partial<BatchLine>) => {
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  };

  const addLine = () => setLines((current) => [...current, { productId: '', bomId: '', quantity: '' }]);

  const removeLine = (index: number) => {
    setLines((current) => current.length === 1 ? current : current.filter((_, i) => i !== index));
  };

  const submit = async () => {
    setError('');
    if (!valid) {
      setError('اختر المنتج وقائمة المواد وأدخل كمية أكبر من صفر لكل بند.');
      return;
    }
    try {
      await createBatch.mutateAsync({
        lotId: lotId || undefined,
        warehouseId: warehouseId || undefined,
        startDate: startDate ? new Date(startDate) : undefined,
        lines: resolved.map((line) => ({
          productId: line.productId,
          bomId: line.bomId,
          quantity: Number(line.quantity),
        })),
      });
      onClose();
    } catch (err) {
      setError(toUserMessage(err, { fallback: 'فشل إنشاء أوامر التشغيلة' }));
    }
  };

  if (!open) return null;

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title="إنشاء أمر تشغيلة متعدد"
      description="أدخل عدة بوم/منتجات في تشغيلة واحدة، واختر التشغيلة لفحص الوزن قبل الإنشاء."
      isLoading={createBatch.isPending}
      onSave={() => void submit()}
      saveLabel="إنشاء الأوامر"
      saveDisabled={!valid || blocked}
      size="lg"
    >
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); void submit(); }} className="flex flex-col gap-gutter-lg">
        <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-3">
          <SelectField
            label="التشغيلة (اختياري)"
            options={(lots ?? []).map((item) => ({
              value: item.id,
              label: `${item.lotNumber} — ${item.name}${item.weightKg ? ` — ${Math.round(item.weightKg * 100) / 100} كغ` : ''} (${item.orderCount} أمر)`,
            }))}
            placeholder="بدون تشغيلة"
            value={lotId}
            onChange={(event) => setLotId(event.target.value)}
          />
          <SelectField
            label="مستودع الإنتاج"
            options={warehouseOptions}
            placeholder="اختر المستودع"
            value={warehouseId}
            onChange={(event) => setWarehouseId(event.target.value)}
          />
          <TextField
            label="تاريخ البداية"
            type="date"
            value={startDate}
            onChange={(event) => setStartDate(event.target.value)}
          />
        </div>

        <section className="flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between gap-gutter-sm">
            <h3 className="font-warm-headline text-warm-headline-sm">بنود الأمر</h3>
            <button type="button" onClick={addLine} className="rounded-warm border px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm">
              إضافة بند
            </button>
          </div>

          {resolved.map((line, index) => (
            <div key={index} className="grid grid-cols-1 gap-gutter-sm rounded-warm border p-gutter-md md:grid-cols-12">
              <div className="md:col-span-4">
                <SelectField
                  label="المنتج"
                  options={products.map((product) => productOption(product))}
                  value={line.productId}
                  onChange={(event) => updateLine(index, { productId: event.target.value, bomId: '' })}
                />
              </div>
              <div className="md:col-span-4">
                <SelectField
                  label="قائمة المواد"
                  options={line.productId ? boms.filter((bom) => bom.productId === line.productId).map((bom) => bomOption(bom)) : []}
                  placeholder="اختر قائمة المواد"
                  value={line.bomId}
                  onChange={(event) => updateLine(index, { bomId: event.target.value })}
                />
              </div>
              <div className="md:col-span-3">
                <TextField
                  label="عدد الوحدات"
                  type="number"
                  min={0}
                  step="any"
                  value={line.quantity}
                  onChange={(event) => updateLine(index, { quantity: event.target.value })}
                />
              </div>
              <div className="md:col-span-1 flex items-end pb-1">
                <button
                  type="button"
                  onClick={() => removeLine(index)}
                  disabled={resolved.length === 1}
                  title={resolved.length === 1 ? 'يجب أن يحتوي أمر التشغيلة المتعدد على بند واحد على الأقل' : undefined}
                  aria-label="حذف البند"
                  className="rounded-warm border px-gutter-sm py-gutter-xs text-light-error dark:text-dark-error"
                >
                  حذف
                </button>
              </div>
            </div>
          ))}
        </section>

        {capacity && (
          <section className="flex flex-col gap-gutter-sm rounded-warm border p-gutter-md">
            <div className="flex flex-wrap items-baseline justify-between gap-gutter-sm">
              <h3 className="font-warm-headline text-warm-headline-sm">القدرة المطلوبة من التشغيلة</h3>
              <span className="font-warm-mono text-warm-body-sm">
                المطلوب: {capacity.requiredKg.toFixed(2)} كغ — المتاح: {capacity.availableKg.toFixed(2)} كغ
              </span>
            </div>
            {capacity.complete ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="border-b text-start text-muted-foreground">
                    <th className="py-1">المنتج</th>
                    <th className="py-1">الكمية المطلوبة</th>
                    <th className="py-1">الوزن (كغ)</th>
                    <th className="py-1">الكمية المقترحة</th>
                  </tr>
                </thead>
                <tbody>
                  {capacity.lines.map((line, index) => (
                    <tr key={`${line.bomId}-${index}`} className="border-b">
                      <td className="py-1">{line.productName ?? line.productId}</td>
                      <td className="py-1 tabular-nums">{line.requestedQuantity}</td>
                      <td className="py-1 tabular-nums">{line.requiredKg.toFixed(2)}</td>
                      <td className="py-1 tabular-nums">{capacity.suggestedQuantities[index]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            ) : (
              <p role="alert" className="text-warning">
                بعض مكونات البنود لا يمكن وزنها (وحدات غير كتلية/حجمية)، لذا لا يمكن التحقق الكامل من الوزن.
              </p>
            )}
            {!capacity.complete && (
              <p role="alert" className="text-warning">
                بعض مكونات البنود لا يمكن وزنها (وحدات غير كتلية/حجمية)، لذلك لا يمكن التحقق الكامل من الوزن. صحّح البنود أو استخدم تشغيلة بلا حد وزن.
              </p>
            )}
            {blocked && capacity.complete && (
              <p role="alert" className="text-error">
                لا تكفي التشغيلة: العجز {capacity.shortageKg.toFixed(2)} كغ. الكميات المقترحة في الجدول تناسب الوزن المتاح.
              </p>
            )}
          </section>
        )}

        {error && <p role="alert" className="text-error">{error}</p>}
      </form>
    </FormDialog>
  );
}