/**
 * ImportService -- the import counterpart of the export pipeline.
 *
 * The contract: the SAME zod schemas as the forms decide acceptability, nothing
 * is written before a preview, and each row is written through the owning
 * service (permission + uniqueness + audit), with per-line results.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../ProductsService', () => ({
  productsService: { createWithAudit: vi.fn(), getAllActive: vi.fn() },
}));
vi.mock('../CustomersService', () => ({
  customersService: { createWithAudit: vi.fn(), getAllActive: vi.fn() },
}));
vi.mock('../SuppliersService', () => ({
  suppliersService: { createWithAudit: vi.fn(), getAllActive: vi.fn() },
}));
vi.mock('../WarehousesService', () => ({
  warehousesService: { createWithAudit: vi.fn(), getAllActive: vi.fn() },
}));
vi.mock('../CategoriesService', () => ({
  categoriesService: { getAllActive: vi.fn() },
}));
vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { productsService } = await import('../ProductsService');
const { categoriesService } = await import('../CategoriesService');
const {
  parseNumberCell, importTargets, buildImportTemplate, previewImport, runImport,
} = await import('../ImportService');

const ACTOR = { userId: 'u1', userEmail: 'u@example.com' };

const productCsv = (rows: string[]) =>
  ['code,name,category,unit,unitPrice,costPrice', ...rows].join('\n');

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(productsService.getAllActive).mockResolvedValue([{ id: 'P1', code: 'PRD-100', name: 'موجود' }] as never);
  vi.mocked(categoriesService.getAllActive).mockResolvedValue([{ id: 'cat-1', name: 'المواد الخام' }] as never);
});

describe('parseNumberCell', () => {
  it('accepts the shapes an Arabic Excel sheet produces', () => {
    expect(parseNumberCell('12.5')).toBe(12.5);
    expect(parseNumberCell('1,234.50')).toBe(1234.5);
    expect(parseNumberCell('١٢٣٤')).toBe(1234);
    expect(parseNumberCell(' 7 ')).toBe(7);
  });

  it('returns the original string when it is not a number, so the schema reports it', () => {
    expect(parseNumberCell('abc')).toBe('abc');
    expect(parseNumberCell('')).toBe('');
  });
});

describe('importTargets / buildImportTemplate', () => {
  it('lists the closed registry of importable targets', () => {
    expect(importTargets().map((t) => t.id).sort()).toEqual(['customers', 'products', 'suppliers', 'warehouses']);
  });

  it('builds a BOM-prefixed template with the header row and one example', () => {
    const csv = buildImportTemplate('warehouses');
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const [header, example] = csv.replace(/^\uFEFF/, '').trim().split('\n');
    expect(header).toBe('code,name,addressLine1,city,country,notes');
    expect(example!.split(',')).toHaveLength(6);
  });
});

describe('previewImport', () => {
  it('marks a row valid and resolves the category name to its id', async () => {
    const preview = await previewImport('products', productCsv(['PRD-200,صامولة,المواد الخام,قطعة,12.5,9']));

    expect(preview.validCount).toBe(1);
    expect(preview.rows[0]!.data).toMatchObject({ code: 'PRD-200', categoryId: 'cat-1', unitPrice: 12.5, costPrice: 9 });
  });

  it('reports a schema error with its CSV line number', async () => {
    const preview = await previewImport('products', productCsv(['PRD-201,,المواد الخام,قطعة,12.5,9']));

    expect(preview.errorCount).toBe(1);
    expect(preview.rows[0]!.line).toBe(2);
    expect(preview.rows[0]!.message).toMatch(/name/);
  });

  it('flags a code that already exists in the collection', async () => {
    const preview = await previewImport('products', productCsv(['PRD-100,صامولة,المواد الخام,قطعة,12.5,9']));

    expect(preview.duplicateCount).toBe(1);
    expect(preview.rows[0]!.message).toMatch(/موجود مسبقاً/);
  });

  it('flags a code repeated inside the same file', async () => {
    const preview = await previewImport('products', productCsv([
      'PRD-300,أ,المواد الخام,قطعة,1,1',
      'PRD-300,ب,المواد الخام,قطعة,1,1',
    ]));

    expect(preview.validCount).toBe(1);
    expect(preview.duplicateCount).toBe(1);
    expect(preview.rows[1]!.message).toMatch(/مكرر داخل الملف/);
  });

  it('refuses a file that is missing a required column, without reading rows', async () => {
    const preview = await previewImport('products', 'code,name\nPRD-1,x');

    expect(preview.missingColumns).toEqual(['category', 'unit', 'unitPrice', 'costPrice']);
    expect(preview.rows).toEqual([]);
    expect(productsService.getAllActive).not.toHaveBeenCalled();
  });

  it('reports unknown columns but still imports the known ones', async () => {
    const csv = 'code,name,category,unit,unitPrice,costPrice,colour\nPRD-400,صامولة,المواد الخام,قطعة,1,1,أحمر';
    const preview = await previewImport('products', csv);

    expect(preview.unknownColumns).toEqual(['colour']);
    expect(preview.validCount).toBe(1);
  });
});

describe('runImport', () => {
  it('creates only the valid rows and reports the failing line', async () => {
    vi.mocked(productsService.createWithAudit)
      .mockResolvedValueOnce({ id: 'PRD-500' } as never)
      .mockRejectedValueOnce(new Error('الكود مستخدم بالفعل'));

    const csv = productCsv([
      'PRD-500,أ,المواد الخام,قطعة,1,1',
      'PRD-501,ب,المواد الخام,قطعة,1,1',
      'PRD-502,ج,المواد الخام,قطعة,1,1',
    ]);
    const progress: number[] = [];
    const outcome = await runImport('products', csv, ACTOR, (done) => progress.push(done));

    expect(outcome.created).toBe(2);
    expect(outcome.failed).toEqual([{ line: 3, message: 'الكود مستخدم بالفعل' }]);
    expect(progress).toEqual([1, 2, 3]);
    expect(productsService.createWithAudit).toHaveBeenCalledTimes(3);
    expect(productsService.createWithAudit).toHaveBeenCalledWith(expect.objectContaining({ code: 'PRD-500' }), 'u1', 'u@example.com');
  });

  it('writes nothing when every row is a duplicate or invalid', async () => {
    const outcome = await runImport('products', productCsv(['PRD-100,أ,المواد الخام,قطعة,1,1']), ACTOR);

    expect(outcome).toEqual({ created: 0, failed: [] });
    expect(productsService.createWithAudit).not.toHaveBeenCalled();
  });
});
