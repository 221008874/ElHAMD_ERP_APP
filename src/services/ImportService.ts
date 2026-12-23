/**
 * Data import -- the counterpart of the export pipeline.
 *
 * Design rules, mirroring what the exports already guarantee:
 *
 *  - The SAME validators the forms use (the zod schemas in `src/schemas`) decide
 *    whether a row is acceptable. An import must not be a second, looser way to
 *    create a record.
 *  - Every row is written through the owning service's `createWithAudit`, so the
 *    permission check, the in-transaction validation, the code-uniqueness check
 *    and the audit entry are the existing ones -- never re-implemented here.
 *  - Nothing is written before a PREVIEW has shown the operator exactly what
 *    will be created, what is a duplicate and what is rejected, with the CSV
 *    line number of each.
 *  - A bad row never aborts the others: each result is reported per line.
 *
 * Deliberately not a generic "write anything to any collection" tool: the
 * targets are a closed registry, and each one names the service that owns it.
 */
import { z } from 'zod';
import { parseCsv, toTable } from '../lib/csv';
import { nextCode } from '../lib/codeGenerator';
import { COLLECTIONS } from '../constants/collections';
import { productImportSchema } from '../schemas/productSchema';
import { customerFormSchema } from '../schemas/customerSchema';
import { supplierFormSchema } from '../schemas/supplierSchema';
import { warehouseFormSchema } from '../schemas/warehouseSchema';
import { productsService } from './ProductsService';
import { customersService } from './CustomersService';
import { suppliersService } from './SuppliersService';
import { warehousesService } from './WarehousesService';
import { categoriesService } from './CategoriesService';

export type ImportTargetId = 'products' | 'customers' | 'suppliers' | 'warehouses';

/** The subset of a master-data service an import needs. */
interface ImportableService {
  createWithAudit(data: Record<string, unknown>, userId: string, userEmail: string): Promise<unknown>;
  getAllActive(): Promise<Array<{ id: string; code?: string; name?: string }>>;
}

export interface ImportColumn {
  header: string;
  label: string;
  required?: boolean;
  example: string;
  /**
   * Left out of the downloadable template: the value is not the operator's to
   * invent (the record code is generated on create). A file that still carries
   * the column is accepted -- an explicitly supplied value always wins.
   */
  omitFromTemplate?: boolean;
  /** Short Arabic note shown next to the column in the import screen. */
  note?: string;
}

/** Hands out a code that is free in the database AND in earlier rows of the file. */
type CodeAllocator = (prefix: string) => string;

export interface ImportRowContext {
  /** Values from the target's one-off `preload` lookup. */
  preloaded: Record<string, string>;
  allocateCode: CodeAllocator;
}

interface ImportTarget {
  id: ImportTargetId;
  label: string;
  collection: string;
  service: ImportableService;
  schema: z.ZodTypeAny;
  columns: ImportColumn[];
  /** Optional one-off lookup shared by every row (e.g. category name -> id). */
  preload?: () => Promise<Record<string, string>>;
  map: (row: Record<string, string>, ctx: ImportRowContext) => Record<string, unknown>;
}

/**
 * A numeric cell as a number, or the original string when it is not one, so the
 * schema reports a type error on the value the operator actually typed.
 *
 * Accepts what an Arabic Excel sheet produces: Arabic-Indic digits, thousands
 * separators and stray spaces.
 */
export function parseNumberCell(raw: string): number | string {
  const trimmed = raw.trim();
  if (trimmed === '') return raw;
  const latin = trimmed
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[,\u066C\s]/g, '')
    .replace(/\u066B/g, '.');
  const n = Number(latin);
  return Number.isFinite(n) ? n : raw;
}

const optional = (value: string | undefined): string | undefined =>
  value && value.trim() !== '' ? value.trim() : undefined;

/**
 * Item type from a spreadsheet cell: accepts the stored enum value or the
 * Arabic label an operator would actually type. Anything else is passed
 * through verbatim so the schema reports it against the row instead of the
 * import silently dropping the classification.
 */
export function itemTypeCell(raw: string): string {
  const byInput: Record<string, string> = {
    'مادة خام': 'raw_material',
    raw_material: 'raw_material',
    'نصف مصنّع': 'semi_finished',
    semi_finished: 'semi_finished',
    'منتج نهائي': 'finished_product',
    finished_product: 'finished_product',
  };
  const trimmed = raw.trim();
  return byInput[trimmed.toLowerCase()] ?? trimmed;
}

const address = (row: Record<string, string>) => ({
  line1: row.addressLine1 ?? '',
  city: row.city ?? '',
  country: row.country ?? '',
});

const TARGETS: Record<ImportTargetId, ImportTarget> = {
  products: {
    id: 'products',
    label: 'المنتجات',
    collection: COLLECTIONS.PRODUCTS,
    service: productsService as unknown as ImportableService,
    // The form requires an item type (it is what isolates materials from
    // finished products in the pickers), but a bulk import file is authored in
    // Excel without it. Imported rows stay UNCLASSIFIED -- selectable
    // everywhere -- and are classified on the products screen, rather than
    // being guessed from the row's other columns.
    schema: productImportSchema,
    columns: [
      { header: 'code', label: 'الكود', example: 'PRD-100', omitFromTemplate: true, note: 'يُنشأ تلقائيًا' },
      { header: 'name', label: 'الاسم', required: true, example: 'صامولة ستانلس 12 مم' },
      { header: 'category', label: 'الفئة (الاسم أو الكود)', required: true, example: 'المواد الخام' },
      { header: 'unit', label: 'الوحدة', required: true, example: 'قطعة' },
      { header: 'unitPrice', label: 'سعر البيع', required: true, example: '12.50' },
      { header: 'costPrice', label: 'سعر التكلفة', required: true, example: '9.75' },
      {
        header: 'itemType',
        label: 'نوع الصنف',
        example: 'مادة خام',
        note: 'اختياري — مادة خام / نصف مصنّع / منتج نهائي (اتركه فارغًا للتصنيف لاحقًا)',
      },
      { header: 'barcode', label: 'الباركود', example: '6221234567890', note: 'اختياري' },
      { header: 'description', label: 'الوصف', example: 'اختياري' },
    ],
    preload: async () => {
      const categories = await categoriesService.getAllActive();
      const lookup: Record<string, string> = {};
      for (const category of categories) {
        lookup[category.name.trim().toLowerCase()] = category.id;
        const code = (category as { code?: string }).code;
        if (code) lookup[code.trim().toLowerCase()] = category.id;
      }
      return lookup;
    },
    map: (row, { preloaded: lookup, allocateCode }) => ({
      code: optional(row.code) ?? allocateCode('PRD'),
      name: row.name,
      categoryId: lookup[(row.category ?? '').trim().toLowerCase()] ?? row.category,
      unit: row.unit,
      unitPrice: parseNumberCell(row.unitPrice ?? ''),
      costPrice: parseNumberCell(row.costPrice ?? ''),
      ...(optional(row.itemType) ? { itemType: itemTypeCell(row.itemType!) } : {}),
      ...(optional(row.barcode) ? { barcode: optional(row.barcode) } : {}),
      ...(optional(row.description) ? { description: optional(row.description) } : {}),
    }),
  },

  customers: {
    id: 'customers',
    label: 'العملاء',
    collection: COLLECTIONS.CUSTOMERS,
    service: customersService as unknown as ImportableService,
    schema: customerFormSchema,
    columns: [
      { header: 'code', label: 'الكود', example: 'CUST-010', omitFromTemplate: true, note: 'يُنشأ تلقائيًا' },
      { header: 'name', label: 'الاسم', required: true, example: 'مجموعة النيل للتجهيزات' },
      { header: 'contactPerson', label: 'جهة الاتصال', required: true, example: 'أحمد سمير' },
      { header: 'phone', label: 'الهاتف', required: true, example: '01001234567' },
      { header: 'email', label: 'البريد الإلكتروني', example: 'sales@example.com' },
      { header: 'addressLine1', label: 'العنوان', required: true, example: 'المنطقة الصناعية' },
      { header: 'city', label: 'المدينة', required: true, example: 'العاشر من رمضان' },
      { header: 'country', label: 'الدولة', required: true, example: 'مصر' },
      { header: 'taxId', label: 'الرقم الضريبي', example: '509-221-774' },
      { header: 'creditLimit', label: 'حد الائتمان', example: '50000' },
    ],
    map: (row, { allocateCode }) => ({
      code: optional(row.code) ?? allocateCode('CUS'),
      name: row.name,
      contactPerson: row.contactPerson,
      email: row.email ?? '',
      phone: row.phone,
      address: address(row),
      ...(optional(row.taxId) ? { taxId: optional(row.taxId) } : {}),
      ...(optional(row.creditLimit) ? { creditLimit: parseNumberCell(row.creditLimit!) } : {}),
    }),
  },

  suppliers: {
    id: 'suppliers',
    label: 'الموردون',
    collection: COLLECTIONS.SUPPLIERS,
    service: suppliersService as unknown as ImportableService,
    schema: supplierFormSchema,
    columns: [
      { header: 'code', label: 'الكود', example: 'SUP-010', omitFromTemplate: true, note: 'يُنشأ تلقائيًا' },
      { header: 'name', label: 'الاسم', required: true, example: 'شركة الدلتا للمعادن' },
      { header: 'contactPerson', label: 'جهة الاتصال', required: true, example: 'خالد الدسوقي' },
      { header: 'phone', label: 'الهاتف', required: true, example: '01119876543' },
      { header: 'email', label: 'البريد الإلكتروني', example: 'ap@delta.example' },
      { header: 'addressLine1', label: 'العنوان', required: true, example: 'المنطقة الصناعية الثالثة' },
      { header: 'city', label: 'المدينة', required: true, example: 'العاشر من رمضان' },
      { header: 'country', label: 'الدولة', required: true, example: 'مصر' },
      { header: 'taxId', label: 'الرقم الضريبي', example: '310-449-821' },
    ],
    map: (row, { allocateCode }) => ({
      code: optional(row.code) ?? allocateCode('SUP'),
      name: row.name,
      contactPerson: row.contactPerson,
      email: row.email ?? '',
      phone: row.phone,
      address: address(row),
      ...(optional(row.taxId) ? { taxId: optional(row.taxId) } : {}),
    }),
  },

  warehouses: {
    id: 'warehouses',
    label: 'المستودعات',
    collection: COLLECTIONS.WAREHOUSES,
    service: warehousesService as unknown as ImportableService,
    schema: warehouseFormSchema,
    columns: [
      { header: 'code', label: 'الكود', example: 'WH-100', omitFromTemplate: true, note: 'يُنشأ تلقائيًا' },
      { header: 'name', label: 'الاسم', required: true, example: 'مخزن الخامات' },
      { header: 'addressLine1', label: 'العنوان', required: true, example: 'مبنى الإنتاج A' },
      { header: 'city', label: 'المدينة', required: true, example: 'العاشر من رمضان' },
      { header: 'country', label: 'الدولة', required: true, example: 'مصر' },
      { header: 'notes', label: 'ملاحظات', example: 'اختياري' },
    ],
    map: (row, { allocateCode }) => ({
      code: optional(row.code) ?? allocateCode('WH'),
      name: row.name,
      address: address(row),
      ...(optional(row.notes) ? { notes: optional(row.notes) } : {}),
    }),
  },
};

export function importTargets(): Array<{ id: ImportTargetId; label: string; columns: ImportColumn[] }> {
  return (Object.keys(TARGETS) as ImportTargetId[]).map((id) => ({
    id,
    label: TARGETS[id].label,
    columns: TARGETS[id].columns,
  }));
}

/**
 * A ready-to-edit CSV: the header row plus one example row.
 *
 * Columns marked `omitFromTemplate` (the record code) are left out: asking the
 * operator to invent a code is how you get a sheet full of `1`, `2`, `3` in the
 * code column. The importer still accepts a file that carries them, and an
 * explicit value wins. The Excel template (`lib/importWorkbook`) applies the
 * same rule but carries no example row.
 */
export function buildImportTemplate(targetId: ImportTargetId): string {
  const target = TARGETS[targetId];
  const columns = target.columns.filter((c) => !c.omitFromTemplate);
  const header = columns.map((c) => c.header).join(',');
  const example = columns.map((c) => (c.example.includes(',') ? `"${c.example}"` : c.example)).join(',');
  return `\uFEFF${header}\n${example}\n`;
}

export type ImportRowStatus = 'valid' | 'duplicate' | 'error';

export interface ImportRow {
  /** CSV line number: the header is line 1, the first data row is line 2. */
  line: number;
  raw: Record<string, string>;
  status: ImportRowStatus;
  message?: string;
  data?: Record<string, unknown>;
}

export interface ImportPreview {
  target: ImportTargetId;
  headers: string[];
  missingColumns: string[];
  unknownColumns: string[];
  rows: ImportRow[];
  validCount: number;
  duplicateCount: number;
  errorCount: number;
}

function zoneErrorMessage(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const field = issue.path.join('.');
      return field ? `${field}: ${issue.message}` : issue.message;
    })
    .join(' · ');
}

/**
 * Validate a CSV against a target WITHOUT writing anything.
 *
 * A row is a `duplicate` when its code already exists in the collection (best
 * effort: the code set is one capped read, and the service re-checks inside its
 * transaction), and an `error` when the schema rejects it.
 */
export async function previewImport(targetId: ImportTargetId, csvText: string): Promise<ImportPreview> {
  const target = TARGETS[targetId];
  const table = toTable(parseCsv(csvText));

  const expected = target.columns.map((c) => c.header);
  // Only REQUIRED columns block an import: a file that omits `barcode` or
  // `description` is complete, because those columns are optional in the form
  // too. Treating every mapped column as mandatory rejected perfectly good files.
  const required = target.columns.filter((c) => c.required).map((c) => c.header);
  const missingColumns = required.filter((h) => !table.headers.includes(h));
  const unknownColumns = table.headers.filter((h) => !expected.includes(h));

  if (missingColumns.length > 0) {
    return {
      target: targetId, headers: table.headers, missingColumns, unknownColumns,
      rows: [], validCount: 0, duplicateCount: 0, errorCount: 0,
    };
  }

  const existing = new Set(
    (await target.service.getAllActive())
      .map((row) => (row.code ?? '').trim().toUpperCase())
      .filter(Boolean),
  );
  const preloaded = target.preload ? await target.preload() : {};
  const seenInFile = new Set<string>();

  /**
   * Codes the generator must skip: everything already stored, plus the codes
   * handed out to earlier rows of THIS file (otherwise two rows without a code
   * would both become PRD-101).
   */
  const reserved = new Set(existing);
  const allocateCode: CodeAllocator = (prefix) => {
    const code = nextCode([...reserved], { prefix });
    reserved.add(code.toUpperCase());
    return code;
  };

  const rows: ImportRow[] = table.rows.map((raw, index) => {
    const line = index + 2;
    const data = target.map(raw, { preloaded, allocateCode });
    const parsed = target.schema.safeParse(data);
    if (!parsed.success) {
      return { line, raw, status: 'error', message: zoneErrorMessage(parsed.error) };
    }

    const code = String((parsed.data as { code?: string }).code ?? '').trim().toUpperCase();
    if (code) {
      if (existing.has(code)) {
        return { line, raw, status: 'duplicate', message: `الكود موجود مسبقاً: ${code}` };
      }
      if (seenInFile.has(code)) {
        return { line, raw, status: 'duplicate', message: `الكود مكرر داخل الملف: ${code}` };
      }
      seenInFile.add(code);
    }

    return { line, raw, status: 'valid', data: parsed.data as Record<string, unknown> };
  });

  return {
    target: targetId,
    headers: table.headers,
    missingColumns,
    unknownColumns,
    rows,
    validCount: rows.filter((r) => r.status === 'valid').length,
    duplicateCount: rows.filter((r) => r.status === 'duplicate').length,
    errorCount: rows.filter((r) => r.status === 'error').length,
  };
}

export interface ImportOutcome {
  created: number;
  failed: Array<{ line: number; message: string }>;
}

/**
 * Write the valid rows, one service call each.
 *
 * One row per call is deliberate: `createWithAudit` is the only path that runs
 * the permission check, the in-transaction uniqueness check and the audit entry
 * together, and a failure on one row must not discard the rows that succeeded.
 * The operator gets the exact CSV line of every failure back.
 */
export async function runImport(
  targetId: ImportTargetId,
  csvText: string,
  actor: { userId: string; userEmail: string },
  onProgress?: (done: number, total: number) => void,
): Promise<ImportOutcome> {
  const target = TARGETS[targetId];
  const preview = await previewImport(targetId, csvText);
  const valid = preview.rows.filter((r) => r.status === 'valid');

  const failed: ImportOutcome['failed'] = [];
  let created = 0;

  for (const [index, row] of valid.entries()) {
    try {
      await target.service.createWithAudit(row.data!, actor.userId, actor.userEmail);
      created += 1;
    } catch (error) {
      failed.push({ line: row.line, message: error instanceof Error ? error.message : String(error) });
    }
    onProgress?.(index + 1, valid.length);
  }

  return { created, failed };
}
