import { vi, describe, it, expect, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ queryPaginated: vi.fn() }));

vi.mock('../../lib/firebase', () => ({ auth: {}, db: {} }));

vi.mock('../BaseService', () => ({
  BaseService: class {
    collectionName = 'widgets';
    queryPaginated = (...args: unknown[]) => state.queryPaginated(...args);
  },
}));

const { categoriesService, CATEGORY_PICKER_PAGE_LIMIT, CATEGORY_PICKER_MAX_LIMIT } = await import('../CategoriesService');
const { referencePickerConstraints, REFERENCE_PICKER_PAGE_LIMIT, REFERENCE_PICKER_MAX_LIMIT } = await import('../referencePicker');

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

const page = (data: Array<Record<string, unknown>>) => ({ data, hasMore: false, lastCursor: undefined });

beforeEach(() => {
  vi.clearAllMocks();
  state.queryPaginated.mockResolvedValue(page([]));
});

describe('CategoriesService.listForPicker', () => {
  it('reads one bounded page of live rows on the shape the deployed indexes serve', async () => {
    await categoriesService.listForPicker();

    const [options] = state.queryPaginated.mock.calls[0] as [
      { constraints: unknown[]; orderByField: string; limitCount: number },
    ];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
    expect(options.orderByField).toBe('name');
    expect(options.limitCount).toBe(CATEGORY_PICKER_PAGE_LIMIT);
  });

  it('turns the search term into a server-side name range, not a browser-side filter', async () => {
    await categoriesService.listForPicker({ search: 'Zul' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt', '>=:name', '<=:name']);
  });

  it('never asks for more than the cap, whatever limit the caller passes', async () => {
    await categoriesService.listForPicker({ limit: 5000 });

    const [options] = state.queryPaginated.mock.calls[0] as [{ limitCount: number }];
    expect(options.limitCount).toBe(CATEGORY_PICKER_MAX_LIMIT);
  });

  it('drops deactivated rows from the offered options', async () => {
    state.queryPaginated.mockResolvedValue(page([
      { id: 'c1', name: 'Live', isActive: true },
      { id: 'c2', name: 'Off', isActive: false },
      { id: 'c3', name: 'Legacy' },
    ]));

    const result = await categoriesService.listForPicker();

    expect(result.data.map((c) => c.id)).toEqual(['c1', 'c3']);
  });

  it('reports that more rows exist instead of presenting a truncated list as complete', async () => {
    state.queryPaginated.mockResolvedValue({ data: [{ id: 'c1', name: 'Live', isActive: true }], hasMore: true, lastCursor: undefined });

    const result = await categoriesService.listForPicker();

    expect(result.hasMore).toBe(true);
  });

  it('builds the same constraints as the shared shape helper, so the two cannot drift', async () => {
    await categoriesService.listForPicker({ search: 'Zul' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(options.constraints).toEqual(referencePickerConstraints('deletedAt+name', 'Zul'));
  });

  it('exposes the shared cap, not a per-service number', () => {
    expect(CATEGORY_PICKER_PAGE_LIMIT).toBe(REFERENCE_PICKER_PAGE_LIMIT);
    expect(CATEGORY_PICKER_MAX_LIMIT).toBe(REFERENCE_PICKER_MAX_LIMIT);
  });
});
