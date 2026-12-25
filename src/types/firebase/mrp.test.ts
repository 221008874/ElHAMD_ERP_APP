import { describe, it, expect } from 'vitest';
import { getMrpWarehouseLabel } from './mrp';

describe('getMrpWarehouseLabel', () => {
  it('prefers the stored warehouseName snapshot over lookup', () => {
    expect(
      getMrpWarehouseLabel(
        { warehouseId: 'wh-1', warehouseName: 'مستودع ١' },
        () => 'Live Name',
      ),
    ).toBe('مستودع ١');
  });

  it('falls back to lookup when only warehouseId is present', () => {
    expect(
      getMrpWarehouseLabel({ warehouseId: 'wh-1' }, (id) => (id === 'wh-1' ? 'Live Name' : undefined)),
    ).toBe('Live Name');
  });

  it('returns null for old unscoped rows (no invented attribution)', () => {
    expect(getMrpWarehouseLabel({}, () => 'Live Name')).toBeNull();
    expect(getMrpWarehouseLabel({})).toBeNull();
  });

  it('returns null when the id is unknown to lookup (never raw ids)', () => {
    expect(getMrpWarehouseLabel({ warehouseId: 'wh-gone' }, () => undefined)).toBeNull();
    expect(getMrpWarehouseLabel({ warehouseId: 'wh-gone' })).toBeNull();
  });
});
