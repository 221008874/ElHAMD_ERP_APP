import { useMemo, useState, useCallback } from 'react';
import { useRevisionsByBom } from '../hooks/useProduction';
import { computeCostSheet, bomItemsToCostInput } from '../../../lib/bomCostSheet';
import { useDialogDismiss } from '../../../lib/useDialogDismiss';
import type { Bom } from '../../../types/firebase/boms';
import type { Product } from '../../../types/firebase/products';
import { fmtNum as arNum } from '../../../lib/arLocale';
import { statusLabelAr } from '../../../components/data-display/statusLabelsAr';

interface BomCostSheetDialogProps {
  bom: Bom | null;
  products: Product[];
  onClose: () => void;
}

// ar-EG via arLocale; these were 'en-US', so the cost sheet — a printed,
// signed document — mixed Latin digits into an Arabic table.
const fmtQty = (n: number) => arNum(n, { maximumFractionDigits: 4 });
const fmtMoney = (n: number) => arNum(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPct = (n: number) => `${arNum(n, { maximumFractionDigits: 1 })}%`;

/**
 * Formula cost sheet for ONE output unit of the BOM.
 *
 * `BomItem.quantity` is the recipe quantity for one unit of the parent product,
 * so the sheet prices one production unit — it is not a batch/mix sheet.
 * Shares are only shown when every line is in the same unit (a mixed-unit share
 * is meaningless), and a package is priced only from the production unit.
 * Source selector switches between the live BOM and any saved revision snapshot
 * (read-only). The top-share row is highlighted when shares are meaningful.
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
      label: `مراجعة ${rev.version} (#${rev.revisionNumber}, ${statusLabelAr(rev.status)})`,
      items: rev.items,
      storedTotal: rev.totalCost,
      note: rev.changeReason,
    };
  }, [bom, sourceId, revisions]);

  const sheet = useMemo(
    () =>
      computeCostSheet(bomItemsToCostInput(source?.items ?? []), {
        packageSize,
        // The package size is stored in the finished product's unit; without
        // that unit there is no meaningful pack cost.
        productionUnit: finished?.unit,
      }),
    [source, packageSize, finished?.unit],
  );
  const currentPriceOf = (productId: string) => productById.get(productId)?.costPrice;

  if (!bom || !source) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="ورقة تكلفة الخلطة">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      {/*
        `flex flex-col` + `shrink-0` header + `min-h-0 flex-1 overflow-y-auto`
        body (the canonical dialog shape). The panel used to be a single
        `overflow-y-auto` box, so the "إغلاق" button scrolled out of reach on a
        tall cost sheet — leaving no keyboard-reachable close except Escape.
        `max-h-[90dvh]` rather than `90vh` so the mobile dynamic toolbar cannot
        cover the footer.
      */}
      <div className="stitch-warm relative z-50 flex max-h-[90dvh] w-full max-w-5xl flex-col rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 font-warm-body text-light-on-surface shadow-xl sm:p-6 dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface">
        <div className="mb-1 flex shrink-0 items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate font-warm-headline text-warm-headline-sm" title={`ورقة تكلفة الخلطة — ${bom.name}`}>ورقة تكلفة الخلطة — {bom.name}</h2>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {source.label}
              {source.note ? ` — ${source.note}` : ''}
              {finished ? ` — المنتج: ${finished.name}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="inline-flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-4 font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary">
            إغلاق
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mb-4 flex flex-wrap items-center gap-gutter-sm">
          {/* The visible label is a bare `<label>` with no `htmlFor`, so the
              control's accessible name came only from its selected option —
              which is replaced the moment a revision is chosen. */}
          <label htmlFor="bom-cost-sheet-source" className="font-warm-label text-warm-label-md">المصدر</label>
          <select
            id="bom-cost-sheet-source"
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
            className="min-h-[44px] min-w-0 max-w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-body text-warm-body-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
            disabled={revisionsLoading}
          >
            <option value="live">الحالية (إصدار {bom.version}) — {fmtMoney(bom.totalCost)}</option>
            {revisions.map((r) => (
              <option key={r.id} value={r.id}>
                مراجعة {r.version} (#{r.revisionNumber}, {r.status}) — {fmtMoney(r.totalCost)}
              </option>
            ))}
          </select>
          {/* Compare LIKE with LIKE.
              The stored total is waste-INCLUSIVE (`ProductionService.bomTotalCost`:
              `unitCost × qty × (1 + waste%)`) while `sheet.totals.totalCost` is
              waste-EXCLUSIVE, so this fired on essentially EVERY waste-bearing
              BOM and told the operator to "review the prices" when the prices
              were fine and only the formulas differed. `effectiveTotalCost` is
              the waste-inclusive figure computed from the same lines, which is
              what the stored value actually represents. */}
          {Math.abs(source.storedTotal - sheet.totals.effectiveTotalCost) > 0.005 && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              الإجمالي المحفوظ ({fmtMoney(source.storedTotal)}) يختلف عن المحسوب ({fmtMoney(sheet.totals.effectiveTotalCost)}) — راجع البنود
            </span>
          )}
        </div>

        {sheet.rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد بنود في هذه الخلطة</p>
        ) : (
          <div className="overflow-x-auto rounded-warm-md border border-light-outline-variant dark:border-dark-outline-variant">
            {/* E4: `min-w` — with only `w-full` the browser compresses the
                columns instead of scrolling the wrapper. */}
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">ورقة تكلفة الخلطة</caption>
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">#</th>
                  <th scope="col" className="px-3 py-2 text-start text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">المواد الخام</th>
                  <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">الكمية</th>
                  <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">السعر</th>
                  {sheet.totals.uniformUnits && (
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">النسبة %</th>
                  )}
                  <th scope="col" className="hidden px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant sm:table-cell">الهالك %</th>
                  <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">سعر الخلطة (البند)</th>
                  {sheet.totals.costPerPack != null && (
                    <th scope="col" className="px-3 py-2 text-end text-xs font-medium whitespace-nowrap text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      مساهمة العبوة{finished?.packageUnit ? ` (${finished.packageUnit})` : ''}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r, i) => {
                  // Same precedence as `MaterialCostingService:84`: the master
                  // cost wins only when it is GREATER THAN ZERO, otherwise the
                  // BOM snapshot is what gets booked.
                  //
                  // Treating `0` as a "current price" asserted the product costs
                  // nothing, when `Product.costPrice` is a required number and 0
                  // in practice means nobody entered one. It printed
                  // "الحالي: ٠٫٠٠" under every priced line of an unpriced product
                  // — on a document this app presents as printable/signed.
                  const rawCurrent = currentPriceOf(r.productId);
                  const current = rawCurrent != null && rawCurrent > 0 ? rawCurrent : null;
                  const stale = current != null && Math.abs(current - r.unitPrice) > 0.005;
                  return (
                    <tr
                      key={r.productId || i}
                      className={`border-b border-light-outline-variant transition-colors hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container ${r.isTopShare ? 'bg-light-secondary-container/40 font-medium dark:bg-dark-secondary-container/30' : ''}`}
                    >
                      <td className="px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">{i + 1}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{r.name || r.productId}</span>
                        {r.code && <span className="ms-2 font-warm-mono text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{r.code}</span>}
                      </td>
                      <td className="px-3 py-2 text-end font-warm-mono">
                        {fmtQty(r.quantity)} <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{r.unit}</span>
                      </td>
                      <td className="px-3 py-2 text-end font-warm-mono">
                        {fmtMoney(r.unitPrice)}
                        {stale && (
                          <span className="block text-[11px] font-normal text-amber-700 dark:text-amber-400" title="تكلفة المنتج في سجل المنتج تختلف عن التكلفة المحفوظة في البند، والتكلفة المستخدمة في الاحتساب هي تكلفة المنتج">
                            الحالي (يُستخدم عند الاحتساب): {fmtMoney(current!)}
                          </span>
                        )}
                        {!stale && (rawCurrent == null || rawCurrent <= 0) && (
                          <span className="block text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant" title="لا يوجد تكلفة مسجلة في سجل المنتج — تُستخدم التكلفة المحفوظة في البند">
                            بلا تكلفة مسجلة بالمنتج — تُستخدم تكلفة البند
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-end font-warm-mono tabular-nums">{r.sharePct == null ? '—' : fmtPct(r.sharePct)}</td>
                      <td className="hidden px-3 py-2 text-end font-warm-mono tabular-nums sm:table-cell">{r.wastePercentage > 0 ? fmtPct(r.wastePercentage) : '—'}</td>
                      <td className="px-3 py-2 text-end font-warm-mono font-medium">{fmtMoney(r.lineTotal)}</td>
                      {sheet.totals.costPerPack != null && (
                        <td className="px-3 py-2 text-end font-warm-mono">{r.packShare == null ? '—' : fmtMoney(r.packShare)}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-light-outline-variant bg-light-surface-container font-semibold dark:border-dark-outline-variant dark:bg-dark-surface-container">
                  <td colSpan={2} className="px-3 py-2">الإجمالي</td>
                  <td className="px-3 py-2 text-end font-warm-mono">{sheet.totals.uniformUnits ? fmtQty(sheet.totals.totalQty) : '—'}</td>
                  <td className="px-3 py-2" />
                  {sheet.totals.uniformUnits && (
                    <td className="px-3 py-2 text-end font-warm-mono tabular-nums">100%</td>
                  )}
                  <td className="hidden px-3 py-2 sm:table-cell" />
                  <td className="px-3 py-2 text-end font-warm-mono">{fmtMoney(sheet.totals.totalCost)}</td>
                  {sheet.totals.costPerPack != null && (
                    <td className="px-3 py-2 text-end font-warm-mono">{fmtMoney(sheet.totals.costPerPack)}</td>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {sheet.rows.length > 0 && !sheet.totals.uniformUnits && (
          <p className="mt-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
            وحدات المكونات مختلفة ({[...new Set(sheet.rows.map((r) => r.unit).filter(Boolean))].join(' · ')})
            {' '}— لا تُعرض نسبة الخلط لأن جمع الكميات بوحدات مختلفة بلا معنى. تكلفة الوحدة المنتجة لا تعتمد على هذا الجمع.
          </p>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">إجمالي تكلفة المواد</p>
            <p className="font-warm-mono text-lg font-semibold tabular-nums break-words">{fmtMoney(sheet.totals.totalCost)}</p>
            <p className="mt-1 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              شامل الهالك: {fmtMoney(sheet.totals.effectiveTotalCost)}
            </p>
          </div>
          <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">تكلفة المواد للوحدة المنتجة</p>
            <p className="font-warm-mono text-lg font-semibold tabular-nums break-words">
              {fmtMoney(sheet.totals.materialCostPerProductionUnit)}
            </p>
            <p className="mt-1 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              لكل وحدة واحدة من المنتج{finished?.unit ? ` (${finished.unit})` : ''} — تشمل الهالك
            </p>
          </div>
          <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-3 dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تكلفة العبوة{finished?.packageUnit ? ` (${finished.packageUnit})` : ''}
            </p>
            <p className="font-warm-mono text-lg font-semibold tabular-nums break-words">
              {sheet.totals.costPerPack == null ? (
                <span className="text-sm font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {packageSize == null
                    ? 'اضبط حجم العبوة على المنتج'
                    : 'وحدة المنتج غير محددة — لا يمكن ربط العبوة بوحدة الإنتاج'}
                </span>
              ) : (
                fmtMoney(sheet.totals.costPerPack)
              )}
            </p>
            {sheet.totals.costPerPack != null && packageSize != null && (
              <p className="mt-1 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {fmtQty(packageSize)} {finished?.unit ?? ''} للعبوة
              </p>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
