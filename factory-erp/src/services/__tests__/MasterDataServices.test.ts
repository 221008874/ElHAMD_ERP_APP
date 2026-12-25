import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTIONS } from '../../constants/collections';
import {
  supplierPaymentTermsForForm,
  supplierPaymentTermsLabel,
} from '../../types/firebase/suppliers';

const mockStore = vi.hoisted(() => ({
  data: {} as Record<string, Record<string, Record<string, unknown>>>,
  docCounter: 0,
}));

const mockTimestamp = { __timestamp: true };

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    resolveAuthContext: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
    // PHASE 5: master-data mutations now require their entity write permission.
    requirePermission: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
    requireAllPermissions: vi.fn().mockResolvedValue({ userId: 'u1', userEmail: 'u1@test.com' }),
  },
}));

vi.mock('firebase/firestore', () => {
  let activeConstraints: { field: string; op: string; value: unknown }[] = [];

  function nextId(): string {
    mockStore.docCounter += 1;
    return `auto-${mockStore.docCounter}`;
  }

  function getSnapshot(ref: { col: string; id: string }) {
    const data = mockStore.data[ref.col]?.[ref.id];
    if (!data) return { id: ref.id, exists: () => false, data: () => undefined };
    return { id: ref.id, exists: () => true, data: () => ({ ...data }) };
  }

  function matches(data: Record<string, unknown>): boolean {
    return activeConstraints.every((constraint) => {
      if (constraint.op === '==') return data[constraint.field] === constraint.value;
      if (constraint.op === 'in') return Array.isArray(constraint.value) && constraint.value.includes(data[constraint.field]);
      return true;
    });
  }

  function readDocs(q: unknown) {
    activeConstraints = [];
    const query = q as { col?: string; id?: string; constraints?: { field: string; op: string; value: unknown }[] };
    const collectionName = query.col ?? query.id ?? '';
    activeConstraints = query.constraints ?? [];
    const entries = Object.entries(mockStore.data[collectionName] ?? {}).filter(([, data]) => matches(data));
    return {
      docs: entries.map(([id, data]) => ({
        id,
        data: () => {
          const { id: _storedId, ...storedData } = data;
          return storedData;
        },
      })),
      size: entries.length,
    };
  }

  return {
    collection: (_db: unknown, name: string) => ({ id: name, collectionName: name }),
    doc: vi.fn((first: unknown, second?: string, third?: string) => {
      if (third !== undefined) return { col: second, id: third };
      if (second !== undefined) {
        const firstRef = first as { collectionName?: string; id?: string };
        return { col: firstRef.collectionName ?? firstRef.id ?? second, id: second };
      }
      const firstRef = first as { collectionName?: string; id: string };
      return { col: firstRef.collectionName ?? firstRef.id, id: nextId() };
    }),
    getDoc: vi.fn(async (ref: { col: string; id: string }) => getSnapshot(ref)),
    getDocs: vi.fn(async (q: unknown) => readDocs(q)),
    addDoc: vi.fn(async (ref: { id: string }, data: Record<string, unknown>) => {
      const id = nextId();
      mockStore.data[ref.id] ??= {};
      mockStore.data[ref.id]![id] = { id, ...data };
      return { col: ref.id, id };
    }),
    updateDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      if (mockStore.data[ref.col]?.[ref.id]) {
        mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
      }
    }),
    deleteDoc: vi.fn(async (ref: { col: string; id: string }) => {
      delete mockStore.data[ref.col]?.[ref.id];
    }),
    setDoc: vi.fn(async (ref: { col: string; id: string }, data: Record<string, unknown>) => {
      mockStore.data[ref.col] ??= {};
      mockStore.data[ref.col]![ref.id] = { id: ref.id, ...data };
    }),
    query: vi.fn((ref: { id: string }, ...constraints: { field: string; op: string; value: unknown }[]) => ({
      col: ref.id,
      constraints,
    })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ field, op, value })),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    getCountFromServer: vi.fn(async (q: unknown) => ({ data: () => ({ count: readDocs(q).size }) })),
    serverTimestamp: vi.fn(() => mockTimestamp),
    runTransaction: vi.fn(async (_db: unknown, operation: (transaction: unknown) => Promise<unknown>) => {
      const operations: (() => void)[] = [];
      const transaction = {
        get: vi.fn(async (ref: { col: string; id: string }) => getSnapshot(ref)),
        set: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          operations.push(() => {
            mockStore.data[ref.col] ??= {};
            mockStore.data[ref.col]![ref.id] = { id: ref.id, ...data };
          });
        }),
        update: vi.fn((ref: { col: string; id: string }, data: Record<string, unknown>) => {
          operations.push(() => {
            if (mockStore.data[ref.col]?.[ref.id]) {
              mockStore.data[ref.col]![ref.id] = { ...mockStore.data[ref.col]![ref.id], ...data };
            }
          });
        }),
        delete: vi.fn((ref: { col: string; id: string }) => {
          operations.push(() => {
            delete mockStore.data[ref.col]?.[ref.id];
          });
        }),
      };
      const result = await operation(transaction);
      operations.forEach((apply) => apply());
      return result;
    }),
    writeBatch: vi.fn(() => ({
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn(async () => {}),
    })),
  };
});

const { categoriesService } = await import('../CategoriesService');
const { productsService } = await import('../ProductsService');
const { suppliersService } = await import('../SuppliersService');
const { customersService } = await import('../CustomersService');
const { warehousesService } = await import('../WarehousesService');
const { locationsService } = await import('../LocationsService');
const { employeesService } = await import('../EmployeesService');

function seed(collection: string, id: string, data: Record<string, unknown>): void {
  mockStore.data[collection] ??= {};
  mockStore.data[collection]![id] = { id, deletedAt: null, isActive: true, ...data };
}

function activeReferenceData(id: string): Record<string, unknown> {
  return { id, name: id, isActive: true, deletedAt: null };
}

beforeEach(() => {
  mockStore.data = {};
  mockStore.docCounter = 0;
});

describe('master data validation', () => {
  // ───────────────────────────────────────────────────────────────────────────
  // `isActive` is required by firestore.rules for six of the seven master-data
  // collections, but nothing in the service layer supplied it - each page injected
  // it into its own payload. That is the same shape as the payroll defect (a
  // required key no service guarantees), and it fails as `permission-denied`
  // because the schema validators run outside the owner bypass in `hasPerm`.
  //
  // These cases deliberately OMIT `isActive` from the payload. The mocked store
  // writes exactly what the service hands it (see the `transaction.set` mock
  // above - no injection there), so this asserts the service's own contribution
  // rather than a fixture's.
  // ───────────────────────────────────────────────────────────────────────────

  it.each([
    ['category', COLLECTIONS.CATEGORIES, categoriesService, { code: 'CAT-NEW', name: 'New category' }],
    ['product', COLLECTIONS.PRODUCTS, productsService, {
      code: 'PRD-NEW', name: 'New product', categoryId: 'CAT-1', unitPrice: 1, costPrice: 1, unit: 'pcs',
    }],
    ['supplier', COLLECTIONS.SUPPLIERS, suppliersService, {
      code: 'SUP-NEW', name: 'New supplier', contactPerson: 'Contact', email: 'a@b.co', phone: '1', address: 'Addr',
    }],
    ['customer', COLLECTIONS.CUSTOMERS, customersService, {
      code: 'CUS-NEW', name: 'New customer', contactPerson: 'Contact', email: 'a@b.co', phone: '1', address: 'Addr',
    }],
    ['warehouse', COLLECTIONS.WAREHOUSES, warehousesService, {
      code: 'WH-NEW', name: 'New warehouse', address: 'Addr',
    }],
    ['location', COLLECTIONS.LOCATIONS, locationsService, {
      code: 'LOC-NEW', name: 'New location', warehouseId: 'WH-1',
    }],
    ['employee', COLLECTIONS.EMPLOYEES, employeesService, {
      code: 'EMP-NEW', userId: 'user-1', fullName: 'New Employee',
      hireDate: new Date('2026-01-01'), status: 'active', salary: { basic: 100 },
      payrollExpenseAccountId: 'ACC-SALARY',
    }],
  ])('defaults isActive when the caller omits it (%s)', async (_name, collection, service, data) => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    seed(COLLECTIONS.WAREHOUSES, 'WH-1', activeReferenceData('WH-1'));
    // An employee must be bound to a live, non-deleted user account - the one
    // reference check EmployeesService makes that the others do not.
    seed(COLLECTIONS.USERS, 'user-1', {
      firebaseUid: 'user-1', email: 'u1@test.com', displayName: 'Linked User',
      roleId: 'viewer-role', isActive: true, deletedAt: null,
    });
    // And to a postable leaf expense account: an employee's gross pay is
    // charged there, so a missing or non-expense account is refused at create
    // rather than blocking the next payroll approval.
    seed(COLLECTIONS.ACCOUNTS, 'ACC-SALARY', {
      code: '5300', name: 'Salary expense', accountType: 'expense',
      isActive: true, deletedAt: null,
    });
    // No pre-seed of the record under test: seeding the same `code` would trip
    // the duplicate-code guard and fail for the wrong reason.

    const created = await service.createWithAudit(
      data as Record<string, unknown>, 'u1', 'u1@test.com',
    ) as { id?: string };

    const stored = mockStore.data[collection]?.[String(created?.id)];
    expect(stored, `${collection}/${String(created?.id)} was not written`).toBeDefined();
    expect(stored?.isActive, `${collection}/${String(created?.id)} was written without isActive`).toBe(true);
  });

  it('respects an explicit isActive: false rather than defaulting it to true', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    await warehousesService.createWithAudit({
      code: 'WH-OFF', name: 'Retired warehouse', address: 'Addr', isActive: false,
    }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.WAREHOUSES]?.['WH-OFF']?.isActive).toBe(false);
  });

  it('normalizes codes, uses deterministic IDs, and looks up by code', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    const product = await productsService.createWithAudit({
      code: ' p-1 ',
      name: 'Product',
      categoryId: 'CAT-1',
      unitPrice: 1,
      costPrice: 1,
      unit: 'pcs',
      isActive: true,
    }, 'u1', 'u1@test.com');

    expect(product.id).toBe('P-1');
    expect(mockStore.data[COLLECTIONS.PRODUCTS]?.['P-1']?.code).toBe('P-1');
    expect((await productsService.getByCode(' p-1 '))?.id).toBe('P-1');
  });

  it.each([
    ['supplier', COLLECTIONS.SUPPLIERS, suppliersService, { code: 'sup-1' }],
    ['customer', COLLECTIONS.CUSTOMERS, customersService, { code: 'cus-1' }],
    ['warehouse', COLLECTIONS.WAREHOUSES, warehousesService, { code: 'wh-1' }],
  ])('rejects duplicate %s codes including legacy IDs', async (_name, collection, service, data) => {
    seed(collection, 'legacy-id', { code: data.code, name: 'Existing' });
    await expect(service.createWithAudit({ ...data, code: ` ${data.code} ` }, 'u1', 'u1@test.com')).rejects.toThrow(/already in use/);
    expect(Object.keys(mockStore.data[collection] ?? {})).toEqual(['legacy-id']);
  });

  it('rejects duplicate product codes and invalid category references', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    seed(COLLECTIONS.PRODUCTS, 'legacy-product', { code: 'PRD-1', name: 'Existing', categoryId: 'CAT-1' });

    await expect(productsService.createWithAudit({
      code: ' prd-1 ',
      name: 'Duplicate',
      categoryId: 'CAT-1',
      unitPrice: 1,
      costPrice: 1,
      unit: 'pcs',
      isActive: true,
    }, 'u1', 'u1@test.com')).rejects.toThrow(/already in use/);

    await expect(productsService.createWithAudit({
      code: 'PRD-2',
      name: 'Invalid category',
      categoryId: 'missing-category',
      unitPrice: 1,
      costPrice: 1,
      unit: 'pcs',
      isActive: true,
    }, 'u1', 'u1@test.com')).rejects.toThrow(/Invalid Category reference/);
    expect(mockStore.data[COLLECTIONS.PRODUCTS]?.['PRD-2']).toBeUndefined();
  });

  it('rejects invalid category parents and prevents parent changes on edit', async () => {
    seed(COLLECTIONS.CATEGORIES, 'PARENT-1', activeReferenceData('PARENT-1'));
    await expect(categoriesService.createWithAudit({ name: 'Child', parentId: 'missing', isActive: true }, 'u1', 'u1@test.com')).rejects.toThrow(/Invalid Category reference/);
    expect(mockStore.data[COLLECTIONS.CATEGORIES]?.['PARENT-1']).toBeDefined();

    seed(COLLECTIONS.CATEGORIES, 'CHILD-1', { name: 'Child', parentId: 'PARENT-1', isActive: true });
    await expect(categoriesService.updateWithAudit('CHILD-1', { parentId: 'OTHER' }, 'u1', 'u1@test.com')).rejects.toThrow(/parent cannot be changed/);
    expect(mockStore.data[COLLECTIONS.CATEGORIES]?.['CHILD-1']?.parentId).toBe('PARENT-1');
  });

  it('requires valid warehouses for locations and prevents warehouse changes on edit', async () => {
    await expect(locationsService.createWithAudit({ warehouseId: 'missing', code: 'LOC-1', name: 'Invalid', isActive: true }, 'u1', 'u1@test.com')).rejects.toThrow(/Invalid Warehouse reference/);
    expect(mockStore.data[COLLECTIONS.LOCATIONS]?.['LOC-1']).toBeUndefined();

    seed(COLLECTIONS.WAREHOUSES, 'WH-1', activeReferenceData('WH-1'));
    seed(COLLECTIONS.WAREHOUSES, 'WH-2', activeReferenceData('WH-2'));
    seed(COLLECTIONS.LOCATIONS, 'LOC-1', { warehouseId: 'WH-1', code: 'LOC-1', name: 'Location', isActive: true });
    await expect(locationsService.updateWithAudit('LOC-1', { warehouseId: 'WH-2' }, 'u1', 'u1@test.com')).rejects.toThrow(/warehouse cannot be changed/);
    expect(mockStore.data[COLLECTIONS.LOCATIONS]?.['LOC-1']?.warehouseId).toBe('WH-1');
  });

  it('does not change codes when edit payloads contain the unchanged code', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    seed(COLLECTIONS.WAREHOUSES, 'WH-1', activeReferenceData('WH-1'));
    seed(COLLECTIONS.PRODUCTS, 'PRODUCT-OLD', { code: 'PRD-OLD', name: 'Product', categoryId: 'CAT-1' });
    seed(COLLECTIONS.SUPPLIERS, 'SUP-OLD', { code: 'SUP-OLD', name: 'Supplier' });
    seed(COLLECTIONS.CUSTOMERS, 'CUS-OLD', { code: 'CUS-OLD', name: 'Customer' });
    seed(COLLECTIONS.WAREHOUSES, 'WAREHOUSE-OLD', { code: 'WH-OLD', name: 'Warehouse' });
    seed(COLLECTIONS.LOCATIONS, 'LOCATION-OLD', { code: 'LOC-OLD', name: 'Location', warehouseId: 'WH-1' });

    await productsService.updateWithAudit('PRODUCT-OLD', { code: 'PRD-OLD', name: 'Updated product' }, 'u1', 'u1@test.com');
    await suppliersService.updateWithAudit('SUP-OLD', { code: 'SUP-OLD', name: 'Updated supplier' }, 'u1', 'u1@test.com');
    await customersService.updateWithAudit('CUS-OLD', { code: 'CUS-OLD', name: 'Updated customer' }, 'u1', 'u1@test.com');
    await warehousesService.updateWithAudit('WAREHOUSE-OLD', { code: 'WH-OLD', name: 'Updated warehouse' }, 'u1', 'u1@test.com');
    await locationsService.updateWithAudit('LOCATION-OLD', { code: 'LOC-OLD', name: 'Updated location', warehouseId: 'WH-1' }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.PRODUCTS]?.['PRODUCT-OLD']?.code).toBe('PRD-OLD');
    expect(mockStore.data[COLLECTIONS.SUPPLIERS]?.['SUP-OLD']?.code).toBe('SUP-OLD');
    expect(mockStore.data[COLLECTIONS.CUSTOMERS]?.['CUS-OLD']?.code).toBe('CUS-OLD');
    expect(mockStore.data[COLLECTIONS.WAREHOUSES]?.['WAREHOUSE-OLD']?.code).toBe('WH-OLD');
    expect(mockStore.data[COLLECTIONS.LOCATIONS]?.['LOCATION-OLD']?.code).toBe('LOC-OLD');
  });

  it('rejects attempted code changes without writing the record', async () => {
    seed(COLLECTIONS.SUPPLIERS, 'SUP-OLD', { code: 'SUP-OLD', name: 'Supplier' });
    await expect(suppliersService.updateWithAudit('SUP-OLD', { code: 'SUP-NEW' }, 'u1', 'u1@test.com')).rejects.toThrow(/code cannot be changed/);
    expect(mockStore.data[COLLECTIONS.SUPPLIERS]?.['SUP-OLD']?.code).toBe('SUP-OLD');
  });

  it('filters inactive records by default and includes them only when requested', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-ACTIVE', activeReferenceData('CAT-ACTIVE'));
    seed(COLLECTIONS.CATEGORIES, 'CAT-INACTIVE', { ...activeReferenceData('CAT-INACTIVE'), isActive: false });
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    seed(COLLECTIONS.PRODUCTS, 'PRD-ACTIVE', { code: 'PRD-ACTIVE', name: 'Active', categoryId: 'CAT-1' });
    seed(COLLECTIONS.PRODUCTS, 'PRD-INACTIVE', { code: 'PRD-INACTIVE', name: 'Inactive', categoryId: 'CAT-1', isActive: false });

    const activeCategories = await categoriesService.listActive({ pageSize: 20 });
    const allCategories = await categoriesService.listActive({ pageSize: 20, includeInactive: true });
    const activeProducts = await productsService.listActive({ pageSize: 20 });
    const allProducts = await productsService.listActive({ pageSize: 20, includeInactive: true });

    expect(activeCategories.data.map((record) => record.id)).toEqual(['CAT-ACTIVE', 'CAT-1']);
    expect(allCategories.data.map((record) => record.id)).toEqual(['CAT-ACTIVE', 'CAT-INACTIVE', 'CAT-1']);
    expect(activeProducts.data.map((record) => record.id)).toEqual(['PRD-ACTIVE']);
    expect(allProducts.data.map((record) => record.id)).toEqual(['PRD-ACTIVE', 'PRD-INACTIVE']);
  });

  it('keeps inactive master records inactive during generic edits', async () => {
    seed(COLLECTIONS.CATEGORIES, 'CAT-1', activeReferenceData('CAT-1'));
    seed(COLLECTIONS.CATEGORIES, 'CAT-INACTIVE', { ...activeReferenceData('CAT-INACTIVE'), isActive: false });
    seed(COLLECTIONS.PRODUCTS, 'PRD-INACTIVE', { code: 'PRD-INACTIVE', name: 'Archived product', categoryId: 'CAT-1', isActive: false });

    await categoriesService.updateWithAudit('CAT-INACTIVE', { name: 'Updated category', isActive: true }, 'u1', 'u1@test.com');
    await productsService.updateWithAudit('PRD-INACTIVE', { name: 'Updated product', isActive: true }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.CATEGORIES]?.['CAT-INACTIVE']).toMatchObject({ name: 'Updated category', isActive: false });
    expect(mockStore.data[COLLECTIONS.PRODUCTS]?.['PRD-INACTIVE']).toMatchObject({ name: 'Updated product', isActive: false });
  });

  it('writes structured supplier payment terms on create', async () => {
    await suppliersService.createWithAudit({
      code: 'sup-terms',
      name: 'Structured terms',
      paymentTerms: { type: 'net', days: 30, discountPercent: 2 },
    }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.SUPPLIERS]?.['SUP-TERMS']?.paymentTerms).toEqual({
      type: 'net',
      days: 30,
      discountPercent: 2,
    });
  });

  it('normalizes legacy supplier payment terms on create', async () => {
    await suppliersService.createWithAudit({
      code: 'sup-legacy-create',
      name: 'Legacy create',
      paymentTerms: '2/10 Net 45',
    }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.SUPPLIERS]?.['SUP-LEGACY-CREATE']?.paymentTerms).toEqual({
      type: 'net',
      days: 45,
      discountPercent: 2,
    });
  });

  it('reads and edits legacy string supplier payment terms without undefined display', async () => {
    seed(COLLECTIONS.SUPPLIERS, 'SUP-LEGACY-EDIT', {
      code: 'SUP-LEGACY-EDIT',
      name: 'Legacy edit',
      paymentTerms: 'Net 30',
    });

    const legacy = await suppliersService.getById('SUP-LEGACY-EDIT');
    const formTerms = supplierPaymentTermsForForm(legacy?.paymentTerms);
    expect(legacy?.paymentTerms).toBe('Net 30');
    expect(formTerms).toEqual({ type: 'net', days: 30 });
    expect(supplierPaymentTermsLabel(legacy?.paymentTerms)).toBe('Net 30');

    await suppliersService.updateWithAudit('SUP-LEGACY-EDIT', { paymentTerms: formTerms }, 'u1', 'u1@test.com');

    expect(mockStore.data[COLLECTIONS.SUPPLIERS]?.['SUP-LEGACY-EDIT']?.paymentTerms).toEqual({
      type: 'net',
      days: 30,
    });
  });
});
