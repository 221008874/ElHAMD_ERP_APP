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
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DocumentUploader } from '../../../components/documents/DocumentUploader';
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

export default function DocumentsPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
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

  const { data: listData, isLoading, error } = useDocumentList({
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

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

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

  return (
    <EntityPageLayout
      title="مكتبة المستندات"
      description="أرشفة الشهادات الهندسية، فواتير الموردين، ورسومات التشغيل المرتبطة بالسجلات."
      actions={canWrite ? <button onClick={() => { setCurrentFile(null); setUploadModule(''); setUploadRefType('general'); setUploadRefId(''); setUploadError(null); setFormOpen(true); }} className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 text-label-lg text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
        رفع مستند جديد
      </button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في المستندات..." />

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : error ? (
        <p className="py-8 text-center text-sm text-destructive">
          {`فشل في تحميل المستندات: ${toUserMessage(error, { fallback: 'تعذّر تحميل المستندات.' })}`}
        </p>
      ) : !listData?.data?.length ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
          لم يتم رفع أي مستندات بعد
        </p>
      ) : (
        <div className="space-y-1">
          {listData.data.map((doc: DocumentRecord) => (
            // `flex-wrap` + `min-w-0`: the three action buttons were in a
            // non-wrapping `gap-2` row, so at 320px they either squeezed the
            // filename to nothing or pushed the row wider than the viewport.
            <div key={doc.id} className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2.5 text-sm">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-bold text-muted-foreground">
                {doc.name.split('.').pop()?.toUpperCase() ?? 'FILE'}
              </span>
              <div className="min-w-0 flex-1 basis-full sm:basis-0">
                {/* D5: every `truncate` is paired with a `title`, so a long
                    filename stays recoverable once it is ellipsised. */}
                <p title={doc.name} className="truncate font-medium">{doc.name}</p>
                <p title={`${moduleLabel(doc.module)} · ${referenceLabelOf(doc)} · ${formatDocDate(doc)} · ${formatSize(doc.size)} · ${displayUploader(doc.uploadedBy)}`} className="truncate text-xs text-muted-foreground">
                  {`${moduleLabel(doc.module)} · ${referenceLabelOf(doc)} · ${formatDocDate(doc)} · ${formatSize(doc.size)} · ${displayUploader(doc.uploadedBy)}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/*
                  `min-h-[44px] sm:min-h-7`: the row actions were 28px tall, well
                  under the 44px touch target used elsewhere in the app. The 44px
                  floor applies on phones only, where touch is the input.
                */}
                <button
                  onClick={() => setDetailsId(doc.id)}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-7"
                >
                  عرض
                </button>
                <button
                  onClick={() => handleDownload(doc)}
                  disabled={isDownloading}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-7"
                >
                  تحميل
                </button>
                {canWrite && (
                  <button
                    onClick={() => { setDeleteError(null); setDeleteId(doc.id); }}
                    disabled={isDeleting}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-md px-2 text-xs text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-7"
                  >
                    حذف
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {downloadError && (
        <p className="py-2 text-center text-sm text-destructive">{downloadError}</p>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={handlePageSizeChange}
      />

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
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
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
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                />
                {pickerError.length > 0 && (
                  <p role="alert" className="text-xs text-destructive">
                    {`لا تملك صلاحية قراءة: ${pickerError.join('، ')}`}
                  </p>
                )}
                {pickerFailed && (
                  <p role="alert" className="text-xs text-destructive">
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
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm shadow-xs transition-colors hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  {referenceOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                {(productList?.hasMore || customerList?.hasMore || supplierList?.hasMore || productionOrders?.hasMore || salesOrders?.hasMore) && (
                  <p className="text-xs text-muted-foreground">
                    {`يتم عرض أحدث ${PICKER_PAGE_SIZE} عنصراً فقط — استخدم البحث للوصول إلى ما هو أقدم.`}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        {currentFile && (
          <div className="rounded-lg border p-3">
            <p title={currentFile.name} className="max-w-full truncate text-sm font-medium">{currentFile.name}</p>
            <p className="text-xs text-muted-foreground">{`${(currentFile.size / 1024 / 1024).toFixed(2)} MB`}</p>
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
          <p className="text-sm text-destructive">{deleteError}</p>
        )}
      </ConfirmDialog>

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsDocument?.name ?? 'تفاصيل المستند'}
        fields={detailsFields}
      />
    </EntityPageLayout>
  );
}
