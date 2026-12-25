import { useState, useCallback, useMemo } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../../../stores/authStore';
import { useDocumentList, useDocument } from '../hooks/useDocuments';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useProductList } from '../../../hooks/useProducts';
import { useCustomerList } from '../../../hooks/useCustomers';
import { useSupplierList } from '../../../hooks/useSuppliers';
import { useSalesOrderList } from '../../sales/hooks/useSales';
import { useProductionOrderList } from '../../production/hooks/useProduction';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DocumentUploader } from '../../../components/documents/DocumentUploader';
import { DocumentPreview } from '../../../components/documents/DocumentPreview';
import { useDocumentStore } from '../stores/documentStore';
import { productOption, customerOption, supplierOption, productionOrderOption, salesOrderOption } from '../../../lib/selectLabels';
import type { DocumentRecord } from '../../../types/firebase/documents';
import { documentService } from '../../../services/DocumentService';
import { productsService } from '../../../services/ProductsService';
import { customersService } from '../../../services/CustomersService';
import { suppliersService } from '../../../services/SuppliersService';
import { productionService } from '../../../services/ProductionService';
import { salesService } from '../../../services/SalesService';
import { toUserMessage } from '../../../lib/errorMessages';
import { cn } from '../../../lib/utils';

const PICKER_PAGE_SIZE = 25;

const MODULE_OPTIONS = [
  { value: 'general', label: 'عام' },
  { value: 'inventory', label: 'المخزون' },
  { value: 'production', label: 'الإنتاج' },
  { value: 'procurement', label: 'المشتريات' },
  { value: 'sales', label: 'المبيعات' },
  { value: 'quality', label: 'الجودة' },
  { value: 'master-data', label: 'البيانات الأساسية' },
];

const REF_TYPE_OPTIONS = [
  { value: 'general', label: 'عام' },
  { value: 'product', label: 'منتج' },
  { value: 'order', label: 'أمر' },
  { value: 'customer', label: 'عميل' },
  { value: 'supplier', label: 'مورد' },
];

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50, 100] as const;

// Display-only human labels. Raw module codes / reference ids are never row identity.
const moduleLabel = (value: string): string =>
  MODULE_OPTIONS.find((o) => o.value === value)?.label ?? '—';

const refTypeLabel = (value: string): string =>
  REF_TYPE_OPTIONS.find((o) => o.value === value)?.label ?? '—';

const formatDocDate = (doc: DocumentRecord): string =>
  doc.createdAt?.toDate?.()?.toLocaleDateString('ar-EG') ?? '—';

// `uploadedBy` is stored as a raw user id (see DocumentService). A bare uid
// carries no human meaning and no user map is loaded on this page, so only
// values that were stored human-readable (name/email) are shown; else '—'.
const displayUploader = (stored: string): string => {
  const v = (stored ?? '').trim();
  if (!v) return '—';
  return /[@\s]/.test(v) ? v : '—';
};

const fileExtension = (name: string): string =>
  (name.split('.').pop() ?? 'FILE').toUpperCase();

/** The base64 half of a data URL, which is what `DocumentPreview` consumes. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * File-type badge palette. The extension text itself is what carries the
 * meaning; the colour is decoration on top of it.
 */
const FILE_BADGE_CLASSES: Record<string, string> = {
  PDF: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  PNG: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  JPG: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  JPEG: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  XLSX: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  CSV: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  DOCX: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  DWG: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
};

const badgeClassFor = (name: string): string =>
  FILE_BADGE_CLASSES[fileExtension(name)]
  ?? 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant';

interface ResolvedReference {
  label: string;
  productName?: string;
  customerName?: string;
}

// The generic entity hooks are typed differently by the two tsconfigs this
// repo builds with (root `tsc --noEmit` vs the `tsc -b` project references), so
// their error channel is read through one explicit, honest cast rather than a
// property access that only one of them declares.
function readQueryError(query: unknown): Error | null {
  const error = (query as { error?: unknown } | null | undefined)?.error;
  if (!error) return null;
  return error instanceof Error ? error : new Error(String(error));
}

/* ---------------------------------------------------------------------------
 * Warm (Stitch) presentation primitives, local to this screen.
 *
 * The shared TableToolbar / PaginationControls / EntityPageLayout are
 * cool-toned and app-wide; the warm design applies only to the redesigned
 * screens, so the warm header, toolbar, rows and pager live here instead of
 * restyling shared infrastructure every other page depends on. The upload
 * dialog, the delete confirm and the details drawer keep the shared,
 * behaviour-tested primitives exactly as before.
 * ------------------------------------------------------------------------- */

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function SearchIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function UploadIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M17 8l-5-5-5 5" />
      <path d="M12 3v12" />
    </svg>
  );
}

function EyeIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function DownloadIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 10l5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  );
}

/** A file with a magnifier: preview the CONTENT, as opposed to EyeIcon (details). */
function PreviewIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <circle cx="11.5" cy="14.5" r="2.5" />
      <path d="m13.5 16.5 2 2" />
    </svg>
  );
}

function TrashIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

function FolderOffIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7" />
      <path d="m2 2 20 20" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function ChevronIcon({ direction, className = '' }: { direction: 'start' | 'end'; className?: string }) {
  return (
    <svg {...iconProps} className={cn('rtl:scale-x-[-1]', className)}>
      {direction === 'start' ? <polyline points="15 18 9 12 15 6" /> : <polyline points="9 18 15 12 9 6" />}
    </svg>
  );
}

/** Pager button: warm outline, 40px tall, disabled at the ends. */
function warmPagerButton(disabled: boolean): string {
  return cn(
    'inline-flex min-h-10 items-center justify-center gap-1 rounded-warm border px-3 font-warm-label text-warm-label-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary',
    disabled
      ? 'cursor-not-allowed border-light-outline-variant text-light-on-surface-variant opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant'
      : 'border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container',
  );
}

const warmFieldClass =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-3 font-warm-body text-warm-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';

export default function DocumentsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  // In-app viewer: stored documents are fetched through the audited service,
  // a file picked for upload is read locally (no server round trip).
  const [preview, setPreview] = useState<{ doc: DocumentRecord; mimeType: string; content: string } | null>(null);
  const [localPreview, setLocalPreview] = useState<{ fileName: string; mimeType: string; content: string } | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [uploadModule, setUploadModule] = useState('');
  const [uploadRefType, setUploadRefType] = useState('general');
  const [uploadRefId, setUploadRefId] = useState('');
  const [refSearch, setRefSearch] = useState('');
  const queryClient = useQueryClient();

  const [pageSize, setPageSize] = useState(20);
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('documents:write');
  const canReadProducts = hasPermission('products:read');
  const canReadCustomers = hasPermission('customers:read');
  const canReadSuppliers = hasPermission('suppliers:read');
  const canReadProduction = hasPermission('production:read');
  const canReadSales = hasPermission('sales:read');

  const { data: listData, isLoading, error, refetch } = useDocumentList({
    search: search || undefined,
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    includeInactive: true,
  });

  const { data: detailsDocument } = useDocument(detailsId);

  const pageDocuments = useMemo(() => listData?.data ?? [], [listData]);
  const pickerOpen = formOpen && uploadRefType !== 'general';
  const needsProductOptions = pickerOpen && uploadRefType === 'product';
  const needsCustomerOptions = pickerOpen && uploadRefType === 'customer';
  const needsSupplierOptions = pickerOpen && uploadRefType === 'supplier';
  const needsOrderOptions = pickerOpen && uploadRefType === 'order';

  const { data: productList } = useProductList({
    pageSize: PICKER_PAGE_SIZE,
    search: needsProductOptions ? refSearch || undefined : undefined,
    enabled: needsProductOptions && canReadProducts,
  });
  const { data: customerList } = useCustomerList({
    pageSize: PICKER_PAGE_SIZE,
    search: needsCustomerOptions ? refSearch || undefined : undefined,
    enabled: needsCustomerOptions && canReadCustomers,
  });
  const { data: supplierList } = useSupplierList({
    pageSize: PICKER_PAGE_SIZE,
    search: needsSupplierOptions ? refSearch || undefined : undefined,
    enabled: needsSupplierOptions && canReadSuppliers,
  });
  const { data: salesOrders } = useSalesOrderList({
    pageSize: PICKER_PAGE_SIZE,
    enabled: needsOrderOptions && canReadSales,
  });
  const { data: productionOrders } = useProductionOrderList({
    pageSize: PICKER_PAGE_SIZE,
    enabled: needsOrderOptions && canReadProduction,
  });

  const pickerError = [
    needsProductOptions && !canReadProducts ? 'products:read' : null,
    needsCustomerOptions && !canReadCustomers ? 'customers:read' : null,
    needsSupplierOptions && !canReadSuppliers ? 'suppliers:read' : null,
    needsOrderOptions && !canReadProduction ? 'production:read' : null,
    needsOrderOptions && !canReadSales ? 'sales:read' : null,
  ].filter(Boolean) as string[];

  const pickerFailed = readQueryError(productList)
    ?? readQueryError(customerList)
    ?? readQueryError(supplierList)
    ?? readQueryError(salesOrders)
    ?? readQueryError(productionOrders);

  // Row labels are resolved one document at a time, only for the reference ids
  // actually on screen. Loading every product/customer/supplier/order to
  // decorate 20 rows was 1500+ reads per page visit and a guaranteed
  // permission failure for a documents-only account.
  const refTargets = useMemo(() => {
    const map = new Map<string, { type: string; id: string }>();
    for (const doc of [...pageDocuments, ...(detailsDocument ? [detailsDocument] : [])]) {
      const refId = (doc.referenceId ?? '').trim();
      if (!refId || refId === 'general') continue;
      map.set(`${doc.referenceType}:${refId}`, { type: doc.referenceType, id: refId });
    }
    return [...map.values()];
  }, [pageDocuments, detailsDocument]);

  const referenceQueries = useQueries({
    queries: refTargets.map((target) => {
      const canRead = target.type === 'product' ? canReadProducts
        : target.type === 'customer' ? canReadCustomers
        : target.type === 'supplier' ? canReadSuppliers
        : canReadProduction || canReadSales;
      return {
        queryKey: ['documents', 'ref', target.type, target.id],
        queryFn: async (): Promise<ResolvedReference | null> => {
          if (target.type === 'product') {
            const p = await productsService.getById(target.id);
            return p ? { label: productOption(p).label, productName: p.name } : null;
          }
          if (target.type === 'customer') {
            const c = await customersService.getById(target.id);
            return c ? { label: customerOption({ id: c.id, code: c.code, name: c.name }).label, customerName: c.name } : null;
          }
          if (target.type === 'supplier') {
            const s = await suppliersService.getById(target.id);
            return s ? { label: supplierOption(s).label } : null;
          }
          if (canReadProduction) {
            const o = await productionService.productionOrders.getById(target.id);
            if (o) {
              const product = o.productId && canReadProducts ? await productsService.getById(o.productId) : null;
              const base = productionOrderOption(
                { id: o.id, orderNumber: o.orderNumber, quantity: o.quantity, status: o.status },
                product?.name ?? '',
              );
              return { label: `إنتاج: ${base.label}`, productName: product?.name };
            }
          }
          if (canReadSales) {
            const o = await salesService.salesOrders.getById(target.id);
            if (o) {
              const customer = o.customerId && canReadCustomers ? await customersService.getById(o.customerId) : null;
              const base = salesOrderOption(
                { id: o.id, soNumber: o.soNumber, total: o.total, itemsCount: o.items?.length },
                customer?.name ?? '',
              );
              return { label: `بيع: ${base.label}`, customerName: customer?.name };
            }
          }
          return null;
        },
        enabled: canRead,
        staleTime: 5 * 60 * 1000,
      };
    }),
  });

  const resolvedRefs = useMemo(() => {
    const map = new Map<string, ResolvedReference | null>();
    refTargets.forEach((target, i) => {
      map.set(`${target.type}:${target.id}`, referenceQueries[i]?.data ?? null);
    });
    return map;
  }, [refTargets, referenceQueries]);

  // Entity picker options follow the reference type; the stored value is
  // always the document id (free text only for general references).
  const referenceOptions = useMemo(() => {
    switch (uploadRefType) {
      case 'product':
        return [{ value: '', label: 'اختياري' }, ...(productList?.data ?? []).map((p) => productOption(p))];
      case 'customer':
        return [{ value: '', label: 'اختياري' }, ...(customerList?.data ?? []).map((c) => customerOption({ id: c.id, code: c.code, name: c.name }))];
      case 'supplier':
        return [{ value: '', label: 'اختياري' }, ...(supplierList?.data ?? []).map((s) => supplierOption(s))];
      case 'order': {
        const productNameOf = (id: string) => (productList?.data ?? []).find((p) => p.id === id)?.name ?? '';
        const customerNameOf = (id: string) => (customerList?.data ?? []).find((c) => c.id === id)?.name ?? '';
        return [
          { value: '', label: 'اختياري' },
          ...(productionOrders?.data ?? []).map((o) => {
            const base = productionOrderOption({ id: o.id, orderNumber: o.orderNumber, quantity: o.quantity, status: o.status }, productNameOf(o.productId));
            return { ...base, label: `إنتاج: ${base.label}` };
          }),
          ...(salesOrders?.data ?? []).map((o) => {
            const base = salesOrderOption({ id: o.id, soNumber: o.soNumber, total: o.total, itemsCount: o.items?.length }, customerNameOf(o.customerId));
            return { ...base, label: `بيع: ${base.label}` };
          }),
        ];
      }
      default:
        return [];
    }
  }, [uploadRefType, productList, customerList, supplierList, salesOrders, productionOrders]);

  // Display-only: resolve a row's linked record to a human identity using the
  // per-reference lookups already issued for this page. Never returns a raw
  // internal id.
  const referenceLabelOf = useCallback((doc: DocumentRecord): string => {
    const refId = (doc.referenceId ?? '').trim();
    if (!refId || refId === 'general') return refTypeLabel(doc.referenceType);
    const resolved = resolvedRefs.get(`${doc.referenceType}:${refId}`);
    if (resolved) return resolved.label;
    switch (doc.referenceType) {
      case 'product':
        return 'منتج غير متوفر';
      case 'customer':
        return 'عميل غير متوفر';
      case 'supplier':
        return 'مورد غير متوفر';
      case 'order':
        return 'أمر غير متوفر';
      default:
        return refTypeLabel(doc.referenceType);
    }
  }, [resolvedRefs]);

  const {
    currentFile, isUploading, isDownloading, isDeleting,
    setCurrentFile, uploadDocument, clearCurrentFile,
  } = useDocumentStore();

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setPage(0);
    setPageCursors({});
  }, []);

  const handleDelete = useCallback(async () => {
    if (!deleteId) return;
    setDeleteError(null);
    try {
      await documentService.deleteDocument(deleteId, user?.id ?? '', user?.email ?? '');
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      setDeleteId(null);
    } catch (err) {
      setDeleteError(toUserMessage(err, { fallback: 'فشل حذف المستند.' }));
    }
  }, [deleteId, user, queryClient]);

  const handleUploadSelected = useCallback(async (file: File) => {
    setCurrentFile(file);
    setUploadError(null);
    setDownloadError(null);
    setFormOpen(true);
  }, [setCurrentFile, setFormOpen]);

  const handleUploadSubmit = useCallback(async () => {
    if (!currentFile) return;
    const module = uploadModule.trim();
    if (!module) {
      setUploadError('يرجى اختيار الوحدة.');
      return;
    }
    setUploadError(null);
    const referenceType = uploadRefType || 'general';
    const referenceId = uploadRefId.trim() || 'general';
    try {
      await uploadDocument({
        file: currentFile,
        module,
        referenceType,
        referenceId,
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      await queryClient.invalidateQueries({ queryKey: ['documents'] });
      clearCurrentFile();
      setFormOpen(false);
    } catch (err) {
      setUploadError(toUserMessage(err, { fallback: 'فشل رفع المستند.' }));
    }
  }, [currentFile, uploadModule, uploadRefType, uploadRefId, user, uploadDocument, queryClient, clearCurrentFile, setFormOpen]);

  const handleDownload = useCallback(async (doc: DocumentRecord) => {
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      setDownloadError(null);
      const result = await documentService.getDownloadUrl(doc.id, userId, userEmail);
      const binaryStr = atob(result.content);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: result.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(toUserMessage(err, { fallback: 'فشل تحميل المستند.' }));
    }
  }, [user]);

  /**
   * Open a stored document in the in-app viewer.
   *
   * Same governed read as a download (`documents:read`, server-side reference
   * access check), but audited as a VIEW so the trail distinguishes reading a
   * document on screen from taking its bytes off the system.
   */
  const handlePreview = useCallback(async (doc: DocumentRecord) => {
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      setPreviewError(null);
      setPreviewLoadingId(doc.id);
      const result = await documentService.getDownloadUrl(doc.id, userId, userEmail, 'view');
      setPreview({ doc, mimeType: result.mimeType || doc.mimeType, content: result.content });
    } catch (err) {
      setPreviewError(toUserMessage(err, { fallback: 'فشل عرض المستند.' }));
    } finally {
      setPreviewLoadingId(null);
    }
  }, [user]);

  /** Preview the file selected in the upload form, before anything is uploaded. */
  const handlePreviewSelectedFile = useCallback(async () => {
    if (!currentFile) return;
    try {
      setUploadError(null);
      const content = await fileToBase64(currentFile);
      setLocalPreview({
        fileName: currentFile.name,
        mimeType: currentFile.type || 'application/octet-stream',
        content,
      });
    } catch {
      setUploadError('تعذّرت قراءة الملف المحدد للمعاينة.');
    }
  }, [currentFile]);

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} بايت`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
  };
  const detailsFields: DetailField[] = detailsDocument ? [
    { label: 'الاسم', value: detailsDocument.name },
    { label: 'النوع', value: detailsDocument.type },
    { label: 'الوحدة', value: moduleLabel(detailsDocument.module) },
    { label: 'نوع المرجع', value: refTypeLabel(detailsDocument.referenceType) },
    { label: 'المرجع', value: referenceLabelOf(detailsDocument) },
    { label: 'الحجم', value: formatSize(detailsDocument.size) },
    { label: 'رفع بواسطة', value: displayUploader(detailsDocument.uploadedBy) },
    { label: 'الحالة', value: <StatusBadge status={detailsDocument.type ?? 'file'} /> },
    { label: 'أنشئ في', value: formatDocDate(detailsDocument) },
  ] : [];

  const deleteDocument = (listData?.data ?? []).find((d: DocumentRecord) => d.id === deleteId) ?? null;

  const totalItems = listData?.totalCount;
  const rangeFrom = pageDocuments.length === 0 ? 0 : page * pageSize + 1;
  const rangeTo = page * pageSize + pageDocuments.length;
  const hasNextPage = Boolean(listData?.hasMore);

  const goToNextPage = useCallback(() => {
    const cursor = listData?.lastCursor;
    if (cursor !== undefined) {
      setPageCursors((prev) => ({ ...prev, [page]: cursor }));
    }
    setPage((p) => p + 1);
  }, [listData?.lastCursor, page]);

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            مكتبة المستندات
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            أرشيف مركزي للمرفقات، رسومات التصنيع، فواتير الموردين، وتقارير الفحص المرتبطة بالعمليات
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => { setCurrentFile(null); setUploadModule(''); setUploadRefType('general'); setUploadRefId(''); setUploadError(null); setFormOpen(true); }}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs whitespace-nowrap rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary"
          >
            <UploadIcon className="h-5 w-5" />
            <span>رفع مستند جديد</span>
          </button>
        )}
      </header>

      {/* Search & count */}
      <section
        aria-label="البحث في المستندات"
        className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="relative min-w-[240px] flex-1">
          <SearchIcon className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <input
            type="search"
            aria-label="بحث في المستندات"
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            placeholder="ابحث باسم الملف..."
            className={cn(warmFieldClass, 'ps-10 pe-3 [&::-webkit-search-cancel-button]:appearance-none')}
          />
        </div>
        <span className="rounded-warm bg-light-surface-container px-3 py-1.5 font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
          {totalItems !== undefined
            ? <><bdi dir="ltr">{totalItems}</bdi> مستند</>
            : <><bdi dir="ltr">{pageDocuments.length}</bdi> مستند في الصفحة</>}
        </span>
      </section>

      {/* Document rows */}
      <section aria-label="قائمة المستندات" aria-busy={isLoading} className="flex flex-col gap-gutter-sm">
        {isLoading ? (
          <div className="flex flex-col gap-gutter-sm" role="status" aria-live="polite">
            <span className="sr-only">جارٍ تحميل المستندات…</span>
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <div className="flex items-center gap-gutter-md">
                  <div className="h-7 w-12 shrink-0 rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 w-2/3 rounded bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                    <div className="h-2.5 w-1/2 rounded bg-light-surface-container dark:bg-dark-surface-container" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-between gap-gutter-md rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-xl text-center sm:flex-row sm:text-start dark:border-dark-error dark:bg-dark-error-container/30"
          >
            <div className="flex flex-col items-center gap-gutter-md sm:flex-row">
              <AlertIcon className="h-8 w-8 shrink-0 text-light-error dark:text-dark-error" />
              <div>
                <h2 className="font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
                  تعذّر تحميل المستندات
                </h2>
                <p className="mt-1 font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {toUserMessage(error, { fallback: 'تعذّر تحميل المستندات.' })}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => { void refetch(); }}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-md text-light-on-error transition-colors hover:bg-light-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : pageDocuments.length === 0 ? (
          <div className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-low p-gutter-xl text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <FolderOffIcon className="h-9 w-9 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <div className="font-warm-headline text-warm-title-md">
              {search ? 'لا توجد مستندات مطابقة' : 'لا توجد مستندات'}
            </div>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {search
                ? 'جرّب تعديل كلمات البحث.'
                : 'لم يتم رفع أي مستندات بعد'}
            </p>
          </div>
        ) : (
          pageDocuments.map((doc: DocumentRecord) => {
            const meta = [
              moduleLabel(doc.module),
              referenceLabelOf(doc),
              formatDocDate(doc),
              formatSize(doc.size),
              displayUploader(doc.uploadedBy),
            ].join(' · ');
            return (
              // `flex-wrap` + `min-w-0`: the action buttons are in a wrapping
              // row, so at 320px the filename column shrinks instead of pushing
              // the row wider than the viewport.
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md transition-colors hover:border-light-outline dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:hover:border-dark-outline"
              >
                <span className={cn('inline-flex shrink-0 items-center justify-center rounded-warm px-2.5 py-1.5 font-warm-mono text-warm-mono-sm font-semibold', badgeClassFor(doc.name))}>
                  {fileExtension(doc.name)}
                </span>
                <div className="min-w-0 flex-1 basis-full sm:basis-0">
                  {/* D5: every `truncate` is paired with a `title`, so a long
                      filename stays recoverable once it is ellipsised. */}
                  <p title={doc.name} className="truncate font-warm-mono text-warm-body-md font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {doc.name}
                  </p>
                  <p title={meta} className="mt-0.5 truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {meta}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* `min-h-[44px] sm:min-h-7`: 44px touch target on phones,
                      compact on pointer devices. */}
                  <button
                    type="button"
                    onClick={() => setDetailsId(doc.id)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 sm:min-h-7 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                  >
                    <EyeIcon className="h-4 w-4" />
                    <span>عرض</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePreview(doc)}
                    disabled={previewLoadingId !== null}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 sm:min-h-7 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                  >
                    <PreviewIcon className="h-4 w-4" />
                    <span>{previewLoadingId === doc.id ? 'جارٍ العرض…' : 'معاينة'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(doc)}
                    disabled={isDownloading}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary disabled:opacity-50 sm:min-h-7 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
                  >
                    <DownloadIcon className="h-4 w-4" />
                    <span>تحميل</span>
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      onClick={() => { setDeleteError(null); setDeleteId(doc.id); }}
                      disabled={isDeleting}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-error transition-colors hover:bg-light-error-container/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error disabled:opacity-50 sm:min-h-7 dark:border-dark-outline-variant dark:text-dark-error dark:hover:bg-dark-error-container/50 dark:focus-visible:ring-dark-error"
                    >
                      <TrashIcon className="h-4 w-4" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </section>

      {(downloadError || previewError) && (
        <div
          role="alert"
          className="flex items-center gap-gutter-sm rounded-warm-md border border-light-error bg-light-error-container/30 p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error dark:bg-dark-error-container/30 dark:text-dark-on-error-container"
        >
          <AlertIcon className="h-4 w-4 shrink-0" />
          <span>{downloadError ?? previewError}</span>
        </div>
      )}

      {/* Pagination */}
      <nav
        aria-label="التنقل بين الصفحات"
        className="flex flex-wrap items-center justify-between gap-gutter-md border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          <label htmlFor="documents-page-size">صفوف لكل صفحة</label>
          <select
            id="documents-page-size"
            value={pageSize}
            onChange={(e) => handlePageSizeChange(Number(e.target.value))}
            className="min-h-10 rounded-warm border border-light-outline-variant bg-light-surface px-2 font-warm-mono text-warm-mono-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
          <span>
            <bdi dir="ltr">{rangeFrom}–{rangeTo}</bdi>
            {totalItems !== undefined ? ` من ${totalItems}` : ''}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-center gap-1">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className={warmPagerButton(page === 0)}
          >
            <ChevronIcon direction="start" className="h-4 w-4" />
            <span>السابق</span>
          </button>
          <span role="status" className="flex items-center gap-1 px-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الصفحة
            <strong className="text-light-on-surface dark:text-dark-on-surface">{page + 1}</strong>
          </span>
          <button
            type="button"
            onClick={goToNextPage}
            disabled={!hasNextPage}
            className={warmPagerButton(!hasNextPage)}
          >
            <span>التالي</span>
            <ChevronIcon direction="end" className="h-4 w-4" />
          </button>
        </div>
      </nav>

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title={currentFile ? 'رفع مستند' : 'إضافة بيانات المستند'}
        onSave={handleUploadSubmit}
        saveLabel="رفع"
        isLoading={isUploading}
        error={uploadError}
      >
        <DocumentUploader onUpload={handleUploadSelected} isLoading={isUploading} error={null} />
        <div className="space-y-3">
          {/* These three native selects sat beside the `h-10` form controls in
              the same dialog at ~34px, and their `<label>`s had no `htmlFor`, so
              an unlabelled control announced only its selected value. `h-10`
              aligns them with everything else and `htmlFor`/`id` names them. */}
          <div className="space-y-1.5">
            <label htmlFor="upload-module" className="text-sm font-medium leading-snug">الوحدة *</label>
            <select
              id="upload-module"
              value={uploadModule}
              onChange={(e) => setUploadModule(e.target.value)}
              className="h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <option value="">اختر الوحدة...</option>
              {MODULE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="upload-ref-type" className="text-sm font-medium leading-snug">نوع المرجع</label>
            <select
              id="upload-ref-type"
              value={uploadRefType}
              onChange={(e) => { setUploadRefType(e.target.value); setUploadRefId(''); }}
              className="h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {REF_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="upload-ref-id" className="text-sm font-medium leading-snug">رقم المرجع</label>
            {uploadRefType === 'general' ? (
              <input
                id="upload-ref-id"
                type="text"
                value={uploadRefId}
                onChange={(e) => setUploadRefId(e.target.value)}
                placeholder="اختياري"
                className="h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              />
            ) : (
              <>
                <input
                  id="upload-ref-search"
                  type="search"
                  aria-label="ابحث لتضييق الخيارات"
                  placeholder="ابحث لتضييق الخيارات…"
                  value={refSearch}
                  onChange={(e) => setRefSearch(e.target.value)}
                  className="h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                />
                {pickerError.length > 0 && (
                  <p role="alert" className="text-xs text-light-error dark:text-dark-error">
                    {`لا تملك صلاحية قراءة: ${pickerError.join('، ')}`}
                  </p>
                )}
                {pickerFailed && (
                  <p role="alert" className="text-xs text-light-error dark:text-dark-error">
                    {/* `${pickerFailed.message}` put the raw rejection straight
                        into the picker hint — an English fragment under an Arabic
                        prefix. `toUserMessage` guarantees Arabic-only here. */}
                    {`تعذّر تحميل الخيارات: ${toUserMessage(pickerFailed, { fallback: 'تعذّر تحميل الخيارات.' })}`}
                  </p>
                )}
                <select
                  id="upload-ref-id"
                  value={uploadRefId}
                  onChange={(e) => setUploadRefId(e.target.value)}
                  className="h-10 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  {referenceOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                {(productList?.hasMore || customerList?.hasMore || supplierList?.hasMore || productionOrders?.hasMore || salesOrders?.hasMore) && (
                  <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {`يتم عرض أحدث ${PICKER_PAGE_SIZE} عنصراً فقط — استخدم البحث للوصول إلى ما هو أقدم.`}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        {currentFile && (
          <div className="rounded-warm-lg border p-3">
            <p title={currentFile.name} className="max-w-full truncate text-sm font-medium">{currentFile.name}</p>
            <p className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{`${(currentFile.size / 1024 / 1024).toFixed(2)} MB`}</p>
            {/* Preview before uploading: the file never leaves the browser. */}
            <button
              type="button"
              onClick={() => void handlePreviewSelectedFile()}
              className="mt-2 inline-flex min-h-[36px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant px-3 font-warm-label text-warm-label-sm text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
            >
              <PreviewIcon className="h-4 w-4" />
              <span>معاينة الملف المحدد</span>
            </button>
          </div>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={() => setDeleteId(null)}
        title="حذف المستند"
        description={
          deleteDocument
            ? `سيتم حذف المستند "${deleteDocument.name}" نهائياً من GitHub. هل تريد المتابعة؟`
            : 'سيتم حذف هذا المستند نهائياً من GitHub. هل تريد المتابعة؟'
        }
        variant="destructive"
        confirmLabel="حذف"
        onConfirm={handleDelete}
        isLoading={isDeleting}
      >
        {deleteError && (
          <p className="text-sm text-light-error dark:text-dark-error">{deleteError}</p>
        )}
      </ConfirmDialog>

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsDocument?.name ?? 'تفاصيل المستند'}
        fields={detailsFields}
      />

      {preview && (
        <DocumentPreview
          mimeType={preview.mimeType}
          content={preview.content}
          fileName={preview.doc.name}
          onClose={() => setPreview(null)}
          onDownload={() => void handleDownload(preview.doc)}
        />
      )}
      {localPreview && (
        <DocumentPreview
          mimeType={localPreview.mimeType}
          content={localPreview.content}
          fileName={localPreview.fileName}
          onClose={() => setLocalPreview(null)}
        />
      )}
    </div>
  );
}
