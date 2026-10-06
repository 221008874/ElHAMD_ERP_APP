/**
 * Purchase-side price resolution — ONE definition of where a purchase line's
 * unit price comes from.
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 * `Product` carries TWO prices and they are not interchangeable:
 *
 *   `costPrice` — what the company pays (its inventory cost)
 *   `unitPrice` — what the company SELLS the product for
 *
 * Every purchase-side product picker used to seed the line price from
 * `unitPrice`, so accepting the autofill booked
 *
 *     Dr Inventory  (at retail)   /   Cr Accounts Payable  (at retail)
 *
 * capitalising the entire sales margin into stock. `BomForm` was the only form
 * that read `costPrice` for a cost field.
 *
 * It lives in `lib/` rather than inside a form because three forms need it and
 * the precedence rule is a business rule, not a UI detail. When a supplier
 * price source is wired (see `SupplierPriceService`, currently unconsumed) this
 * is the single place its precedence has to be expressed.
 */

/** The subset of `Product` a purchase picker needs. */
export type PurchasableProduct = {
  id?: string;
  costPrice?: number | null;
  unitPrice?: number | null;
};

const isUsable = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * The inventory cost to seed a purchase line with, or `null` when unknown.
 *
 * Precedence:
 *   1. `costPrice`  — the purchase cost. This is the figure the purchase receipt
 *      will book as inventory, so it is the figure the picker must show.
 *   2. `unitPrice`  — ONLY as a last resort, and only when the product carries
 *      no inventory cost. A product with no `costPrice` is unconfigured rather
 *      than free, and `unitPrice` is at least a price the business has stated.
 *      The caller is expected to LABEL this fallback (see `purchasePriceSource`)
 *      so the buyer knows the number is not an inventory cost.
 *
 * Returns `null` — never `0` — when neither price is usable, so that "not
 * priced" stays distinguishable from "priced at zero". A zero-cost purchase is
 * a real thing (a free sample), and it has to be typed on purpose.
 */
export function purchasePriceOf(product: PurchasableProduct | undefined | null): number | null {
  if (!product) return null;
  if (isUsable(product.costPrice)) return product.costPrice;
  if (isUsable(product.unitPrice)) return product.unitPrice;
  return null;
}

/**
 * Where the seeded price came from, so the form can say so.
 *
 * Mirrors the pattern `BomForm` already uses for a BOM line's cost: the two
 * sources are not equivalent, and a figure that silently changes meaning between
 * the picker and the ledger is how a purchase ends up looking priced while
 * booking differently.
 */
export function purchasePriceSource(product: PurchasableProduct | undefined | null): 'cost' | 'sale' | 'none' {
  if (!product) return 'none';
  if (isUsable(product.costPrice)) return 'cost';
  if (isUsable(product.unitPrice)) return 'sale';
  return 'none';
}
