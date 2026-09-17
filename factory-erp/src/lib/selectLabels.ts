/**
 * Shared human-first select-option builders for the rich dropdown.
 *
 * Global rule: never make an identifier/code the primary meaning of a
 * selectable record. Every option carries:
 * - `label`     — primary line: human-readable business name/title.
 * - `secondary` — second line: useful entity-specific context.
 * - `code`      — audit/reference code, always secondary, never the only
 *   visible information (undefined when the number itself IS the title,
 *   e.g. PO numbers, lot numbers, serials).
 * - `keywords`  — extra search tokens (name + code + identifiers).
 *
 * - `value` always stays the internal id (never shown, never changed).
 * - No Firestore/document/account internal ids are ever rendered.
 * - Extra fields on the returned object are allowed (index signature) so
 *   call sites can carry `id/code/name` for their own lookups.
 */

export interface SelectOption {
  value: string;
  /** Primary line: human-readable business name/title. */
  label: string;
  /** Second line: useful entity-specific context. */
  secondary?: string;
  /** Audit/reference code shown secondary to the primary line. */
  code?: string;
  /** Extra search tokens (name + code + identifiers). */
  keywords?: string[];
  [key: string]: string | string[] | undefined;
}

const SEP = ' · ';

function join(parts: Array<string | number | null | undefined | false>): string {
  return parts
    .map((p) => (typeof p === 'number' ? String(p) : p))
    .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    .join(SEP);
}

function fmtNum(n: number | undefined | null): string {
  if (n === undefined || n === null || Number.isNaN(n)) return '';
  return Number(n).toLocaleString('en-US');
}

function opt(value: string, label: string, secondary = '', code?: string, keywords: string[] = []): SelectOption {
  const kw = [label, secondary, code ?? '', ...keywords].filter((k) => k.trim().length > 0);
  return {
    value,
    label,
    secondary: secondary || undefined,
    code,
    keywords: [...new Set(kw)],
  };
}

/**
 * Case-insensitive token match of a query against a pre-joined haystack
 * (primary + secondary + code + keywords). Every query token must appear
 * somewhere, so both human text and identifiers match.
 */
export function matchesOptionQuery(haystack: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = haystack.toLowerCase();
  return q
    .split(/\s+/)
    .every((token) => hay.includes(token));
}

/** Join an option's searchable text for `matchesOptionQuery`. */
export function optionHaystack(o: Pick<SelectOption, 'label' | 'secondary' | 'code' | 'keywords'>): string {
  return [o.label, o.secondary ?? '', o.code ?? '', ...(o.keywords ?? [])].join(' ');
}

// ── Master data (name-led) ──────────────────────────────────────────────────

export function supplierOption(s: { id: string; code: string; name: string; isActive?: boolean; phone?: string }): SelectOption {
  return opt(
    s.id,
    s.name,
    join([s.phone ?? '', s.isActive === false ? 'موقوف' : '']),
    s.code,
    [s.name, s.code, s.phone ?? ''],
  );
}

export function customerOption(c: { id: string; code: string; name: string; isActive?: boolean; creditLimit?: number; phone?: string }): SelectOption {
  return opt(
    c.id,
    c.name,
    join([
      c.phone ?? '',
      c.creditLimit != null ? `حد ${fmtNum(c.creditLimit)}` : '',
      c.isActive === false ? 'موقوف' : '',
    ]),
    c.code,
    [c.name, c.code, c.phone ?? ''],
  );
}

export function productOption(
  p: { id: string; code: string; name: string; unit?: string },
  opts?: { availableQty?: number },
): SelectOption {
  return opt(
    p.id,
    p.name,
    join([
      p.unit ?? '',
      opts?.availableQty != null ? `متاح ${fmtNum(opts.availableQty)}` : '',
    ]),
    p.code,
    [p.name, p.code, p.unit ?? ''],
  );
}

export function warehouseOption(w: { id: string; code: string; name: string; city?: string }): SelectOption {
  return opt(w.id, w.name, w.city ?? '', w.code, [w.name, w.code, w.city ?? '']);
}

export function zoneOption(z: { id: string; code: string; name: string; type?: string }): SelectOption {
  return opt(z.id, z.name, z.type ?? '', z.code, [z.name, z.code, z.type ?? '']);
}

export function binOption(b: {
  id: string;
  code: string;
  name: string;
  aisle?: string;
  rack?: string;
  shelf?: string;
  zoneCode?: string;
}): SelectOption {
  const loc = join([b.zoneCode ?? '', b.aisle ?? '', b.rack ?? '', b.shelf ?? '']);
  // When name duplicates the code, the code badge carries it — no repeat.
  const label = b.name || b.code;
  return opt(b.id, label, loc, b.name !== b.code ? b.code : undefined, [b.name, b.code, loc]);
}

export function costCenterOption(c: { id: string; code: string; name: string; description?: string }): SelectOption {
  return opt(c.id, c.name, c.description ?? '', c.code, [c.name, c.code, c.description ?? '']);
}

export function accountOption(a: { id: string; code: string; name: string; accountType?: string }): SelectOption {
  return opt(a.id, a.name, a.accountType ?? '', a.code, [a.name, a.code, a.accountType ?? '']);
}

// ── Documents (number-led: the number IS the business title) ────────────────

export function purchaseOrderOption(
  po: { id: string; poNumber: string; total?: number; itemsCount?: number; orderDate?: string },
  supplierName?: string,
): SelectOption {
  const secondary = join([
    supplierName ?? '',
    po.itemsCount != null ? `${po.itemsCount} أصناف` : '',
    po.total != null ? fmtNum(po.total) : '',
    po.orderDate ?? '',
  ]);
  return opt(po.id, po.poNumber, secondary, undefined, [po.poNumber, supplierName ?? '']);
}

export function salesOrderOption(
  so: { id: string; soNumber: string; total?: number; itemsCount?: number },
  customerName?: string,
): SelectOption {
  const secondary = join([
    customerName ?? '',
    so.itemsCount != null ? `${so.itemsCount} أصناف` : '',
    so.total != null ? fmtNum(so.total) : '',
  ]);
  return opt(so.id, so.soNumber, secondary, undefined, [so.soNumber, customerName ?? '']);
}

export function goodsReceiptOption(
  gr: { id: string; grNumber: string; itemsCount?: number; receivedDate?: string },
  poNumber?: string,
): SelectOption {
  const secondary = join([
    poNumber ?? '',
    gr.itemsCount != null ? `${gr.itemsCount} أصناف` : '',
    gr.receivedDate ?? '',
  ]);
  return opt(gr.id, gr.grNumber, secondary, undefined, [gr.grNumber, poNumber ?? '']);
}

export function supplierInvoiceOption(
  inv: { id: string; invoiceNumber: string; total?: number; balance?: number; currency?: string },
  supplierName?: string,
): SelectOption {
  const secondary = join([
    supplierName ?? '',
    inv.total != null ? `${fmtNum(inv.total)} ${inv.currency ?? ''}`.trim() : '',
    inv.balance != null ? `متبقي ${fmtNum(inv.balance)}` : '',
  ]);
  return opt(inv.id, inv.invoiceNumber, secondary, undefined, [inv.invoiceNumber, supplierName ?? '']);
}

export function customerInvoiceOption(
  inv: { id: string; invoiceNumber: string; total?: number; balance?: number; currency?: string },
  customerName?: string,
): SelectOption {
  const secondary = join([
    customerName ?? '',
    inv.total != null ? `${fmtNum(inv.total)} ${inv.currency ?? ''}`.trim() : '',
    inv.balance != null ? `متبقي ${fmtNum(inv.balance)}` : '',
  ]);
  return opt(inv.id, inv.invoiceNumber, secondary, undefined, [inv.invoiceNumber, customerName ?? '']);
}

export function deliveryOption(
  d: { id: string; deliveryNumber: string },
  customerName?: string,
): SelectOption {
  return opt(d.id, d.deliveryNumber, customerName ?? '', undefined, [d.deliveryNumber, customerName ?? '']);
}

export function invoiceAllocationOption(o: {
  id: string;
  invoiceNumber: string;
  refNumber?: string;
  balance: number;
  currency: string;
}): SelectOption {
  const primary = o.refNumber && o.refNumber !== o.invoiceNumber
    ? `${o.invoiceNumber} / ${o.refNumber}`
    : o.invoiceNumber;
  return opt(o.id, primary, `متبقي ${fmtNum(o.balance)} ${o.currency}`, undefined, [o.invoiceNumber, o.refNumber ?? '']);
}

// ── Inventory traceability ──────────────────────────────────────────────────

export function lotOption(
  l: { lotNumber: string; availableQuantity?: number; unitOfMeasure?: string; expiryDate?: string },
  productName?: string,
  value?: string,
): SelectOption {
  const secondary = join([
    productName ?? '',
    l.availableQuantity != null
      ? `متاح ${fmtNum(l.availableQuantity)} ${l.unitOfMeasure ?? ''}`.trim()
      : '',
    l.expiryDate ? `انتهاء ${l.expiryDate}` : '',
  ]);
  return opt(value ?? l.lotNumber, l.lotNumber, secondary, undefined, [l.lotNumber, productName ?? '']);
}

export function serialOption(
  s: { id: string; serialNumber: string; status?: string },
  productName?: string,
): SelectOption {
  return opt(s.id, s.serialNumber, join([productName ?? '', s.status ?? '']), undefined, [s.serialNumber, productName ?? '']);
}

// ── Production & assets ─────────────────────────────────────────────────────

export function assetOption(a: { id: string; assetTag: string; name: string; location?: string; status?: string }): SelectOption {
  return opt(
    a.id,
    a.name,
    join([a.location ?? '', a.status ?? '']),
    a.assetTag,
    [a.name, a.assetTag, a.location ?? ''],
  );
}

export function workCenterOption(w: { id: string; code: string; name: string }): SelectOption {
  return opt(w.id, w.name, '', w.code, [w.name, w.code]);
}

export function bomOption(
  b: { id: string; name: string; version: string },
  productName?: string,
): SelectOption {
  return opt(b.id, `${b.name} v${b.version}`, productName ?? '', undefined, [b.name, b.version, productName ?? '']);
}

export function routingOption(
  r: { id: string; name: string; version: string; stepsCount?: number },
  productName?: string,
): SelectOption {
  const secondary = join([
    productName ?? '',
    r.stepsCount != null ? `${r.stepsCount} خطوات` : '',
  ]);
  return opt(r.id, `${r.name} v${r.version}`, secondary, undefined, [r.name, r.version, productName ?? '']);
}

export function productionOrderOption(
  o: { id: string; orderNumber: string; quantity?: number; status?: string },
  productName?: string,
): SelectOption {
  const secondary = join([
    productName ?? '',
    o.quantity != null ? `كمية ${fmtNum(o.quantity)}` : '',
    o.status ?? '',
  ]);
  return opt(o.id, o.orderNumber, secondary, undefined, [o.orderNumber, productName ?? '']);
}

// ── Currencies ───────────────────────────────────────────────────────────────

export function currencyOption(c: { id: string; code: string; name: string }): SelectOption {
  return opt(c.id, `${c.name} (${c.code})`, undefined, c.code, [c.code]);
}

/**
 * Returns a static list of common currency options for select dropdowns.
 * The first entry that matches the stored code is pre-selected.
 */
/**
 * Returns a static list of common currency options for select dropdowns.
 * The first entry that matches the stored code is pre-selected.
 */
export function currencyOptions(storedCode?: string): SelectOption[] {
  const all = [
    { value: 'SAR', label: 'SAR', code: 'SAR', keywords: ['SAR'] },
    { value: 'USD', label: 'USD', code: 'USD', keywords: ['USD'] },
    { value: 'EUR', label: 'EUR', code: 'EUR', keywords: ['EUR'] },
    { value: 'GBP', label: 'GBP', code: 'GBP', keywords: ['GBP'] },
    { value: 'EGP', label: 'EGP', code: 'EGP', keywords: ['EGP'] },
    { value: 'AED', label: 'AED', code: 'AED', keywords: ['AED'] },
    { value: 'KWD', label: 'KWD', code: 'KWD', keywords: ['KWD'] },
    { value: 'BHD', label: 'BHD', code: 'BHD', keywords: ['BHD'] },
    { value: 'QAR', label: 'QAR', code: 'QAR', keywords: ['QAR'] },
    { value: 'OMR', label: 'OMR', code: 'OMR', keywords: ['OMR'] },
    { value: 'JOD', label: 'JOD', code: 'JOD', keywords: ['JOD'] },
  ];
  if (!storedCode) return all;
  // bring match to front
  const sorted = all.sort((a, b) => (a.value === storedCode ? -1 : 1));
  return sorted;
}

// ── Admin / Users ─────────────────────────────────────────────────────────────

export function userOption(u: { id: string; displayName: string; email: string; roleId?: string; isActive?: boolean }): SelectOption {
  return opt(
    u.id,
    u.displayName,
    join([u.email, u.roleId ?? '', u.isActive === false ? 'غير نشط' : '']),
    undefined,
    [u.displayName, u.email, u.roleId ?? ''],
  );
}
