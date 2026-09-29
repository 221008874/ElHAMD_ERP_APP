import { useMemo, useState, useCallback } from 'react';
import { useRevisionsByBom } from '../hooks/useProduction';
import { computeCostSheet, bomItemsToCostInput } from '../../../lib/bomCostSheet';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import type { Bom } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';

interface BomCostSheetDialogProps {
  bom: Bom | null;
  products: Product[];
  onClose: () => void;
}

const fmtQty = (n: number) =>
  n.toLocaleString('en-US', { maximumFractionDigits: 4 });
const fmtMoney = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;

/**
 * Formula cost sheet (WI: factory mix-sheet parity — الخلطة رقم ٣).
 *
 * Mirrors the sheet column-for-column: material, quantity, unit price,
 * % share, line total, pack contribution; footer with batch qty/cost,
 * cost per unit and cost per finished pack. Source selector switches
 * between the live BOM and any saved revision snapshot (read-only).
 * The top-share row is highlighted like the sheet's green row.
 */
export function BomCostSheetDialog({ bom, products, onClose }: BomCostSheetDialogProps) {
  const [sourceId, setSourceId] = useState<string>('live');
  const { data: revisions = [], isLoading: revisionsLoading } = useRevisionsByBom(bom?.id ?? null);
  // Escape-to-dismiss. This is a `max-w-5xl` panel holding a full cost sheet —
  // exactly the large dialog where Escape is expected, and it previously had a
  // backdrop click and a close button but no Escape at all.
  const close = useCallback(() => onClose(), [onClose]);
  useDialogDismiss(!!bom, close);

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const finished = bom ? productById.get(bom.productId) : undefined;
  const packageSize = finished?.packageSize && finished.packageSize > 0 ? finished.packageSize : null;

  const source = useMemo(() => {
    if (!bom) return null;
    if (sourceId === 'live' || sourceId === '') {
      return { key: 'live', label: `الحالية (إصدار ${bom.version})`, items: bom.items, storedTotal: bom.totalCost, note: '' as string };
    }
    const rev = revisions.find((r) => r.id === sourceId);
    if (!rev) return null;
    return {
      key: rev.id,
      label: `مراجعة ${rev.version} (#${rev.revisionNumber}, ${rev.status})`,
      items: rev.items,
      storedTotal: rev.totalCost,
      note: rev.changeReason,
    };
  }, [bom, sourceId, revisions]);

  const sheet = useMemo(
    () => computeCostSheet(bomItemsToCostInput(source?.items ?? []), { packageSize }),
    [source, packageSize],
  );
  const currentPriceOf = (productId: string) => productById.get(productId)?.costPrice;

  if (!bom || !source) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="ورقة تكلفة الخلطة">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-50 max-h-[90vh] w-full max-w-5xl overflow-y-auto rounded-lg border bg-card p-6 shadow-xl">
        <div className="mb-1 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">ورقة تكلفة الخلطة — {bom.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {source.label}
              {source.note ? ` — ${source.note}` : ''}
              {finished ? ` — المنتج: ${finished.name}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent">
            إغلاق
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label className="text-sm font-medium">المصدر</label>
          <select
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
            className="rounded-md border bg-background px-3 py-1.5 text-sm"
            disabled={revisionsLoading}
          >
            <option value="live">الحالية (إصدار {bom.version}) — {fmtMoney(bom.totalCost)}</option>
            {revisions.map((r) => (
              <option key={r.id} value={r.id}>
                مراجعة {r.version} (#{r.revisionNumber}, {r.status}) — {fmtMoney(r.totalCost)}
              </option>
            ))}
          </select>
          {Math.abs(source.storedTotal - sheet.totals.totalCost) > 0.005 && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              الإجمالي المحفوظ ({fmtMoney(source.storedTotal)}) يختلف عن المحسوب — راجع الأسعار
            </span>
          )}
        </div>

        {sheet.rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">لا توجد بنود في هذه الخلطة</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">#</th>
                  <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">المواد الخام</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الكمية</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">السعر</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">النسبة %</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الهالك %</th>
                  <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">سعر الخلطة (البند)</th>
                  {packageSize != null && (
                    <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">
                      مساهمة العبوة{finished?.packageUnit ? ` (${finished.packageUnit})` : ''}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r, i) => {
                  const current = currentPriceOf(r.productId);
                  const stale = current != null && Math.abs(current - r.unitPrice) > 0.005;
                  return (
                    <tr
                      key={r.productId || i}
                      className={`border-b hover:bg-muted/30 ${r.isTopShare ? 'bg-green-500/10 font-medium' : ''}`}
                    >
                      <td className="px-3 py-2 text-muted-foreground">{i + 1}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{r.name || r.productId}</span>
                        {r.code && <span className="ms-2 font-mono text-xs text-muted-foreground">{r.code}</span>}
                      </td>
                      <td className="px-3 py-2 text-end font-mono">
                        {fmtQty(r.quantity)} <span className="text-xs text-muted-foreground">{r.unit}</span>
                      </td>
                      <td className="px-3 py-2 text-end font-mono">
                        {fmtMoney(r.unitPrice)}
                        {stale && (
                          <span className="block text-[11px] font-normal text-amber-700 dark:text-amber-400" title="سعر البند المحفوظ يختلف عن سعر التكلفة الحالي للمنتج">
                            الحالي: {fmtMoney(current!)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-end font-mono">{fmtPct(r.sharePct)}</td>
                      <td className="px-3 py-2 text-end font-mono">{r.wastePercentage > 0 ? fmtPct(r.wastePercentage) : '—'}</td>
                      <td className="px-3 py-2 text-end font-mono font-medium">{fmtMoney(r.lineTotal)}</td>
                      {packageSize != null && (
                        <td className="px-3 py-2 text-end font-mono">{r.packShare == null ? '—' : fmtMoney(r.packShare)}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 bg-muted/50 font-semibold">
                  <td colSpan={2} className="px-3 py-2">الإجمالي</td>
                  <td className="px-3 py-2 text-end font-mono">{fmtQty(sheet.totals.totalQty)}</td>
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-end font-mono">100%</td>
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-end font-mono">{fmtMoney(sheet.totals.totalCost)}</td>
                  {packageSize != null && (
                    <td className="px-3 py-2 text-end font-mono">{sheet.totals.costPerPack == null ? '—' : fmtMoney(sheet.totals.costPerPack)}</td>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border bg-card p-3">
            <p className="text-xs text-muted-foreground">إجمالي الدفعة</p>
            <p className="font-mono text-lg font-semibold">{fmtMoney(sheet.totals.totalCost)}</p>
          </div>
          <div className="rounded-lg border bg-card p-3">
            <p className="text-xs text-muted-foreground">التكلفة لكل وحدة</p>
            <p className="font-mono text-lg font-semibold">
              {sheet.totals.costPerUnit == null ? '—' : fmtMoney(sheet.totals.costPerUnit)}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-3">
            <p className="text-xs text-muted-foreground">
              تكلفة العبوة{finished?.packageUnit ? ` (${finished.packageUnit})` : ''}
            </p>
            <p className="font-mono text-lg font-semibold">
              {sheet.totals.costPerPack == null ? (
                <span className="text-sm font-normal text-muted-foreground">اضبط حجم العبوة على المنتج</span>
              ) : (
                fmtMoney(sheet.totals.costPerPack)
              )}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-3">
            <p className="text-xs text-muted-foreground">شامل الهالك</p>
            <p className="font-mono text-lg font-semibold">{fmtMoney(sheet.totals.effectiveTotalCost)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
