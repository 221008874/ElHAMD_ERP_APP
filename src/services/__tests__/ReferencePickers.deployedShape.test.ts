/**
 * The master-data reference pickers (supplier, customer, warehouse, location,
 * product, category) and the cost-centre picker, asserted against the query
 * shape each one actually issues.
 *
 * The regression these lock down: every one of these reads used to be
 * `where(deletedAt == null) + where(isActive == true) + orderBy(name)`, which
 * needs an `(isActive, deletedAt, name)` composite that `firestore.indexes.json`
 * declared but was NEVER deployed to `elhamd-erp-b755a`. The reads failed at
 * runtime with FAILED_PRECONDITION and every dropdown rendered empty, while the
 * source, the index file and CI were all green.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ queryPaginated: vi.fn() }));

vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../BaseService', () => ({
  BaseService: class {
    collectionName: string;
    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }
    query = vi.fn();
    queryPaginated = (...args: unknown[]) => state.queryPaginated(...args);
  },
}));

const { suppliersService } = await import('../SuppliersService');
const { customersService } = await import('../CustomersService');
const { warehousesService } = await import('../WarehousesService');
const { locationsService } = await import('../LocationsService');
const { productsService } = await import('../ProductsService');
const { costCenterService } = await import('../CostCenterService');
const { usersService } = await import('../UsersService');
const { referencePickerConstraints, REFERENCE_PICKER_MAX_LIMIT } = await import('../referencePicker');

interface WhereConstraint {
  _field?: { segments?: string[] };
  _op?: string;
}

function constraintFields(constraints: unknown[]): string[] {
  return (constraints as WhereConstraint[]).map((c) => {
    const segments = c._field?.segments ?? [];
    return `${c._op ?? ''}:${segments.join('.')}`;
  });
}

const empty = { data: [], hasMore: false, lastCursor: undefined };

beforeEach(() => {
  vi.clearAllMocks();
  state.queryPaginated.mockResolvedValue(empty);
});

const masterDataPickers = [
  ['suppliers', suppliersService],
  ['customers', customersService],
  ['warehouses', warehousesService],
  ['locations', locationsService],
  ['products', productsService],
] as const;

describe.each(masterDataPickers)('%s reference picker', (_name, service) => {
  it('reads the deployed (deletedAt, name) shape, never an isActive equality', async () => {
    await service.listForPicker();

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string; limitCount: number },
    ];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
    expect(options.orderByField).toBe('name');
    expect(constraintFields(options.constraints)).not.toContain('==:isActive');
  });

  it('turns the debounced search into a server-side name range on the same shape', async () => {
    await service.listForPicker({ search: 'Alu' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(options.constraints).toEqual(referencePickerConstraints('deletedAt+name', 'Alu'));
  });

  it('is capped at the shared maximum whatever limit a caller passes', async () => {
    await service.listForPicker({ limit: 5000 });

    const [options] = state.queryPaginated.mock.calls[0] as [{ limitCount: number }];
    expect(options.limitCount).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });

  it('drops deactivated rows but keeps rows that never carried isActive', async () => {
    state.queryPaginated.mockResolvedValue({
      data: [
        { id: 'a', name: 'Live', isActive: true },
        { id: 'b', name: 'Off', isActive: false },
        { id: 'c', name: 'Legacy' },
      ],
      hasMore: false,
      lastCursor: undefined,
    });

    const result = await service.listForPicker();

    expect(result.data.map((r) => r.id)).toEqual(['a', 'c']);
  });

  it('offers the same shape through the list read the reference pages use', async () => {
    await service.listActive({ pageSize: 20 });

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string },
    ];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
    expect(options.orderByField).toBe('name');
  });

  it('drops deactivated rows from the list read too, and keeps includeInactive honest', async () => {
    state.queryPaginated.mockResolvedValue({
      data: [
        { id: 'a', name: 'Live', isActive: true },
        { id: 'b', name: 'Off', isActive: false },
      ],
      hasMore: false,
      lastCursor: undefined,
    });

    const active = await service.listActive({ pageSize: 20 });
    expect(active.data.map((r) => r.id)).toEqual(['a']);

    const all = await service.listActive({ pageSize: 20, includeInactive: true });
    expect(all.data.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('products listActive with a category filter', () => {
  it('stays on the deployed (deletedAt, categoryId, name) shape', async () => {
    await productsService.listActive({ pageSize: 20, categoryId: 'cat-1' });

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string },
    ];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt', '==:categoryId']);
    expect(options.orderByField).toBe('name');
  });

  it('combines the category equality with the name range without an isActive clause', async () => {
    await productsService.listActive({ pageSize: 20, categoryId: 'cat-1', search: 'Bol' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt', '==:categoryId', '>=:name', '<=:name']);
  });
});

describe('cost-centre picker', () => {
  it('reads a single-field name query, because cost_centers has NO deployed composite at all', async () => {
    await costCenterService.listForPicker();

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string; limitCount: number },
    ];
    expect(constraintFields(options.constraints)).toEqual([]);
    expect(options.orderByField).toBe('name');
  });

  it('never adds the isActive equality (cost_centers(isActive,name) is declared but not deployed)', async () => {
    await costCenterService.listForPicker({ search: 'Alu' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(constraintFields(options.constraints)).toEqual(['>=:name', '<=:name']);
    expect(options.constraints).toEqual(referencePickerConstraints('name', 'Alu'));
  });

  it('drops deactivated rows in the browser, so a legacy row stays selectable', async () => {
    state.queryPaginated.mockResolvedValue({
      data: [
        { id: 'cc1', code: 'C1', name: 'Live', isActive: true },
        { id: 'cc2', code: 'C2', name: 'Off', isActive: false },
        { id: 'cc3', code: 'C3', name: 'Legacy' },
      ],
      hasMore: false,
      lastCursor: undefined,
    });

    const result = await costCenterService.listForPicker();

    expect(result.data.map((r) => r.id)).toEqual(['cc1', 'cc3']);
  });
});

describe('employee (user) picker', () => {
  it('reads the deployed users(deletedAt, displayName) shape via the base list read', async () => {
    await usersService.listActive({ pageSize: 20 });

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string },
    ];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
    expect(options.orderByField).toBe('displayName');
  });

  it('drops deactivated staff in the browser, never with a server equality', async () => {
    state.queryPaginated.mockResolvedValue({
      data: [
        { id: 'u1', displayName: 'Live', isActive: true },
        { id: 'u2', displayName: 'Off', isActive: false },
      ],
      hasMore: false,
      lastCursor: undefined,
    });

    const result = await usersService.listActive({ pageSize: 20 });
    expect(result.data.map((u) => u.id)).toEqual(['u1']);
  });
});
