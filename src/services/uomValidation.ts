/**
 * Unit-of-measure coherence for a product master record.
 *
 * Why this exists as a pure module (no service imports, like
 * `journalValidation.ts`): inventory draws and production completion resolve
 * every recipe unit through `UomService`, so the shape of `unit` /
 * `baseUnit` / `uomConversions` is a data-integrity boundary, and it must be
 * testable without standing up Firestore.
 *
 * `UomService.tryFactorToBase` resolves a unit as:
 *   1. the product's stock unit (`baseUnit`, defaulting to `unit`) → factor 1
 *   2. the FIRST `uomConversions` entry whose `fromUnit` matches
 *   3. a canonical physical ratio (kg↔g, …) when the two units share a family
 *
 * That resolution makes three authoring mistakes silently wrong rather than
 * loudly refused:
 *   - a CONVERSION FROM THE STOCK UNIT is unreachable (step 1 wins), so the
 *     factor the author typed is never applied;
 *   - a DUPLICATE `fromUnit` shadows the later entry (step 2 takes the first);
 *   - a FACTOR of 0 (or a non-number) is treated as "declared but unusable" and
 *     refuses the draw at completion, long after the BOM was authored.
 *
 * All three are refused here, at the boundary that stores them.
 */
export interface UomCoherenceInput {
  unit?: unknown;
  baseUnit?: unknown;
  uomConversions?: unknown;
}

export function assertUomCoherent(data: UomCoherenceInput): void {
  const base = typeof data.baseUnit === 'string' && data.baseUnit.trim() ? data.baseUnit : data.unit;
  const stockUnits = new Set(typeof base === 'string' ? [base.trim().toLowerCase()] : []);
  const conversions = Array.isArray(data.uomConversions) ? data.uomConversions : [];
  const seen = new Set<string>();

  conversions.forEach((raw, index) => {
    const conversion = (raw ?? {}) as { fromUnit?: unknown; factor?: unknown };
    const from = typeof conversion.fromUnit === 'string' ? conversion.fromUnit.trim().toLowerCase() : '';
    const label = `تحويل الوحدة رقم ${index + 1}`;
    if (!from) {
      throw new Error(`${label}: الوحدة المصدر مطلوبة`);
    }
    if (stockUnits.has(from)) {
      throw new Error(`${label}: الوحدة «${conversion.fromUnit}» هي وحدة المخزون نفسها — لا حاجة لتحويل منها`);
    }
    if (seen.has(from)) {
      throw new Error(`${label}: يوجد تحويل مكرر من الوحدة «${conversion.fromUnit}»`);
    }
    seen.add(from);
    if (typeof conversion.factor !== 'number' || !Number.isFinite(conversion.factor) || conversion.factor <= 0) {
      throw new Error(`${label}: معامل التحويل يجب أن يكون رقماً أكبر من صفر`);
    }
  });
}
