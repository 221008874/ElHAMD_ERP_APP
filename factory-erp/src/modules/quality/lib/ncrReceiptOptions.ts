import { goodsReceiptOption, type SelectOption } from '../../../lib/selectLabels';

export interface NcrReceiptInput {
  id: string;
  grNumber: string;
  purchaseOrderId: string;
  itemsCount?: number;
  receivedDate?: string;
}

/**
 * G09 — read-only GR → PO → supplier join for NCR receipt options.
 * Returns the human supplier name, or '—' when any link is unresolvable.
 * Never returns raw ids. No stored data, no payload/type changes.
 */
export function resolveGrSupplierName(
  purchaseOrderId: string | undefined | null,
  poSupplierIdByPoId: ReadonlyMap<string, string>,
  supplierNameById: ReadonlyMap<string, string>,
): string {
  if (!purchaseOrderId) return '—';
  const supplierId = poSupplierIdByPoId.get(purchaseOrderId);
  if (!supplierId) return '—';
  return supplierNameById.get(supplierId) ?? '—';
}

/**
 * G09 — NCR receipt option with a supplier secondary line.
 * Wraps the shared goodsReceiptOption (GR number + PO number + item count + date)
 * and appends "المورد: <name>" (or "المورد: —" fallback). The supplier name is
 * also added to keywords so the picker stays searchable by supplier — this is
 * what makes mis-filing against the wrong receipt preventable while filing.
 */
export function buildNcrReceiptOption(
  gr: NcrReceiptInput,
  poNumberById: ReadonlyMap<string, string>,
  poSupplierIdByPoId: ReadonlyMap<string, string>,
  supplierNameById: ReadonlyMap<string, string>,
): SelectOption {
  const base = goodsReceiptOption(
    { id: gr.id, grNumber: gr.grNumber, itemsCount: gr.itemsCount, receivedDate: gr.receivedDate },
    poNumberById.get(gr.purchaseOrderId),
  );
  const supplierName = resolveGrSupplierName(gr.purchaseOrderId, poSupplierIdByPoId, supplierNameById);
  const supplierSegment = `المورد: ${supplierName}`;
  return {
    ...base,
    secondary: base.secondary ? `${base.secondary} · ${supplierSegment}` : supplierSegment,
    keywords: [...(base.keywords ?? []), supplierName],
  };
}
