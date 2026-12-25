/**
 * Regression test: `GoodsReceiptStatus` must describe states the app can actually
 * reach.
 *
 * `'received'` was a phantom state:
 *  - no writer ever set it (`ProcurementService.postGoodsReceipt` writes
 *    'posted'/'cancelled', and drafts are created as 'draft');
 *  - `firestore.rules` goods_receipts transitions are `draft -> posted` and
 *    `draft -> cancelled` only, so a client could not have written it even if it
 *    tried;
 *  - yet the type, the Goods Receipts status filter and the PO "received qty"
 *    counter all branched on it, so the UI offered a filter and a counter that
 *    could never match any document.
 *
 * A posted goods receipt IS the arrival: `postGoodsReceipt` books the stock, the
 * journal entry and the PO's partially_received/completed in ONE transaction, so
 * there is no separate received step.
 *
 * ZERO Firestore I/O — the defect was source-level, so this asserts on source.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '..', '..');

function read(rel: string): string {
  return readFileSync(resolve(SRC, rel), 'utf8');
}

/** Strip comments so prose that mentions a status is not mistaken for a reference. */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

describe('GoodsReceiptStatus has no phantom states', () => {
  it('the type is exactly the three reachable states', () => {
    const src = read('types/firebase/common.ts');
    const m = src.match(/export type GoodsReceiptStatus =([^;]+);/);
    expect(m).not.toBeNull();
    const members = (m![1].match(/'[^']+'/g) ?? []).map((s) => s.replace(/'/g, ''));
    expect(members).toEqual(['draft', 'posted', 'cancelled']);
  });

  it('the three reachable states are the ones firestore.rules permits', () => {
    // draft -> posted and draft -> cancelled. Anything else in the type could
    // never be persisted, which is how 'received' became a phantom state.
    const rules = read('../firestore.rules');
    const block = rules.slice(rules.indexOf('match /goods_receipts/'));
    const allowed = (block.match(/'([a-z_]+)'/g) ?? []).map((s) => s.replace(/'/g, ''));
    for (const s of ['draft', 'posted', 'cancelled']) {
      expect(allowed).toContain(s);
    }
  });

  it('no source file branches on a goods receipt being "received"', () => {
    // These are the three places that used to reference the phantom state.
    const offenders: string[] = [];
    const files = [
      'modules/procurement/pages/GoodsReceiptsPage.tsx',
      'modules/procurement/pages/PurchaseOrdersPage.tsx',
      'types/firebase/common.ts',
    ];
    for (const f of files) {
      const code = codeOnly(read(f));
      // `partially_received` on a PURCHASE ORDER is a real, separate status and
      // must be preserved; only the goods-receipt 'received' is being removed.
      const stripped = code.replace(/partially_received/g, '');
      if (/'received'/.test(stripped) || /"received"/.test(stripped)) offenders.push(f);
    }
    expect(offenders).toEqual([]);
  });

  it('the Goods Receipts status filter offers exactly the three reachable states', () => {
    const src = read('modules/procurement/pages/GoodsReceiptsPage.tsx');
    // The warm redesign renders the filter as chips driven by one constant.
    const m = src.match(/GR_STATUS_FILTERS\s*=\s*\[([\s\S]*?)\]/);
    expect(m).not.toBeNull();
    const values = (m![1].match(/'([^']+)'/g) ?? []).map((v) => v.replace(/'/g, ''));
    expect(values).toEqual(['draft', 'posted', 'cancelled']);
  });

  it('the PO received-quantity counter counts posted receipts only', () => {
    const src = read('modules/procurement/pages/PurchaseOrdersPage.tsx');
    const m = src.match(/const isCountedReceipt = \(gr: GoodsReceipt\) => (.*);/);
    expect(m).not.toBeNull();
    // A posted receipt is the arrival; nothing else contributes received qty.
    const condition = m![1].replace(/'/g, '');
    expect(condition).toBe('gr.status === posted');
  });
});
