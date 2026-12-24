import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useBomList, useCreateBom, useUpdateBom, useActivateBom, useArchiveBom, useActiveBoms, useOpenOrdersByBom } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { BomForm } from '../components/BomForm';
import { BomRevisionsDialog } from '../components/BomRevisionsDialog';
import { BomCostSheetDialog } from '../components/BomCostSheetDialog';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, flexRender, type SortingState } from '@tanstack/react-table';
import type { Bom } from '../../../types/firebase/boms';
import { filterProductsForUse } from '../../../types/firebase/products';
import type { BomFormData } from '../../../schemas/bomSchema';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { arDate, fmtNum, fmtTimestamp } from '../../../lib/arLocale';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toUserMessage } from '../../../lib/errorMessages';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { cn } from '../../../lib/utils';
import {
  Archive,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  History,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react';

const columnHelper = createColumnHelper<Bom>();

/* ── Warm status pill tones ─────────────────────────────────────────────────
 * `StatusBadge` keeps the canonical Arabic label (status is never conveyed by
 * colour alone); these classes only re-tone it into the warm palette.
 */
const BOM_STATUS_PILL: Record<string, string> = {
  draft: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  active: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  archived: 'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
  inactive: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

/* ── Warm control classes ───────────────────────────────────────────────── */
const headerPrimary =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors duration-100 hover:bg-light-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:focus-visible:ring-dark-primary';
const headerButton =
  'inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors duration-100 hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary';
const toolbarControl =
  'min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface px-gutter-md font-warm-body text-warm-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus-visible:ring-dark-primary';
const toolbarLabel = 'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';

const rowActionBase =
  'inline-flex min-h-[44px] items-center justify-center gap-1 whitespace-nowrap rounded-warm px-2.5 font-warm-label text-warm-label-sm transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const rowActionOutline =
  'border border-light-outline-variant text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container';
const rowActionWarning =
  'border border-light-warning text-light-warning hover:bg-light-warning-container/40 dark:border-dark-warning dark:text-dark-warning dark:hover:bg-dark-warning-container/40';
const rowActionPrimary =
  'bg-light-primary text-light-on-primary hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container';
const rowActionDanger =
  'border border-light-error text-light-error hover:bg-light-error-container/40 dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error-container/40';

const dialogPanel =
  'mt-gutter-sm grid grid-cols-1 gap-x-4 gap-y-1 rounded-warm-md border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface sm:grid-cols-[auto_1fr] dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface';
const dialogDt = 'text-light-on-surface-variant dark:text-dark-on-surface-variant';
const dialogDd = 'min-w-0 break-words';

/** A read that never resolves must not spin forever (same 15s contract the
 *  shared DataTable used). */
const LOADING_TIMEOUT_MS = 15_000;

function SortCaret({ direction }: { direction: 'asc' | 'desc' }) {
  return direction === 'asc'
    ? <ChevronUp className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />
    : <ChevronDown className="ms-1 inline-block h-3.5 w-3.5" aria-hidden="true" />;
}

/**
 * Map a stored BOM onto the form's shape.
 *
 * `effectiveFrom`/`effectiveTo` are Firestore `Timestamp`s on the document but
 * `yyyy-mm-dd` strings in the form (what a native date input accepts), so they
 * are converted here rather than at the input, and `Timestamp | Date | string |
 * missing` are all tolerated — a missing window means "always valid".
 */
function bomToFormDefaults(bom: Bom): Partial<BomFormData> {
  const toDateInput = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    const d = value instanceof Date ? value : (value as { toDate?: () => Date }).toDate?.();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
  };
  return {
    productId: bom.productId,
    name: bom.name,
    version: bom.version,
    notes: bom.notes ?? '',
    plantId: bom.plantId ?? '',
    effectiveFrom: toDateInput(bom.effectiveFrom),
    effectiveTo: toDateInput(bom.effectiveTo),
    items: (bom.items ?? []).map((item) => ({
      productId: item.productId,
      productCode: item.productCode,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      unitCost: item.unitCost,
      wastePercentage: item.wastePercentage,
    })),
  };
}

export default function BomsPage() {
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const fmtCurrency = useFormatCurrency();
  const { toast } = useToast();

  const [searchParams] = useSearchParams();
  // Backwards-compatible deep-link reader: seed the existing search state
  // from ?search= only; absent param keeps the default.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  // `?create=1` (quick-create FAB, dashboard) opens the same create dialog as
  // the page's own button; the hook removes the param when the dialog closes.
  const [createOpen, setCreateOpen] = useCreateQueryParam();
  const formOpen = createOpen && canWrite;
  /** The BOM being edited; null means the dialog is in CREATE mode. */
  const [editingBom, setEditingBom] = useState<Bom | null>(null);
  const [activateId, setActivateId] = useState<string | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [revisionsBom, setRevisionsBom] = useState<Bom | null>(null);
  const [costSheetBom, setCostSheetBom] = useState<Bom | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const cursor = page > 0 ? pageCursors[page - 1] : undefined;
  const { data: listData, isLoading, error, refetch } = useBomList({ cursor, pageSize, status: statusFilter || undefined, search: search || undefined });
  const { data: productsData } = useProductList({ pageSize: 200 });
  const { data: activeBomsData } = useActiveBoms();

  // The BOM's own product is something the plant MAKES.
  const productOptions = filterProductsForUse(productsData?.data ?? [], 'producible').map((p) => productOption(p));
  // Component lines are what gets CONSUMED: raw materials and sub-assemblies.
  const componentOptions = filterProductsForUse(productsData?.data ?? [], 'consumable').map((p) => productOption(p));
  const productNameById = new Map((productsData?.data ?? []).map((p) => [p.id, p.name] as const));
  const productCodeById = new Map((productsData?.data ?? []).map((p) => [p.id, p.code] as const));
  const { warehousesMap } = useReferenceData();
  const warehouseOptions = [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name }));

  const createMutation = useCreateBom();
  const updateMutation = useUpdateBom();
  const activateMutation = useActivateBom();
  const archiveMutation = useArchiveBom();

  const handleSearch = (value: string) => {
    setSearch(value);
    setPage(0);
  };

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  // `?create=1` must open a BLANK create dialog: an edit may have left
  // `editingBom` set, and without clearing it the deep link would reopen the
  // last-edited BOM in edit mode.
  const createParam = searchParams.get('create') === '1';
  useEffect(() => {
    if (createParam && canWrite) setEditingBom(null);
  }, [createParam, canWrite]);

  // A read that never settles (offline + empty cache) would otherwise spin the
  // skeleton forever. After the timeout the page reports an error it can retry.
  const [stalled, setStalled] = useState(false);
  const [wasLoading, setWasLoading] = useState(!!isLoading);
  if (wasLoading !== !!isLoading) {
    setWasLoading(!!isLoading);
    if (!isLoading) setStalled(false);
  }
  useEffect(() => {
    if (!isLoading) return;
    const timer = window.setTimeout(() => setStalled(true), LOADING_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [isLoading]);
  const effectiveError = error ?? (stalled && isLoading ? new Error('تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.') : null);

  const handleCreate = async (data: BomFormData) => {
    if (!user) return;
    // `unitCost` is optional in the FORM type so a fresh line can stay blank;
    // `bomFormSchema` refines it back to a number before this runs, so `?? 0`
    // is only a type narrowing and never changes a reachable value. (This total
    // is discarded by the service regardless — it re-derives it from `items`.)
    const totalCost = data.items.reduce(
      (s, i) => s + (i.unitCost ?? 0) * i.quantity * (1 + (i.wastePercentage || 0) / 100),
      0,
    );
    const prodById = new Map((productsData?.data ?? []).map((p) => [p.id, p]));
    try {
      await createMutation.mutateAsync({
        data: {
          productId: data.productId,
          name: data.name,
          version: data.version,
          items: data.items.map((i) => ({
            productId: i.productId,
            productCode: i.productCode || prodById.get(i.productId)?.code || '',
            productName: i.productName || prodById.get(i.productId)?.name || '',
            quantity: i.quantity,
            unit: i.unit,
            // Guaranteed numeric by the schema refinement above; `?? 0` only
            // narrows the optional form type. `ProductionService.normalizeBomItems`
            // re-validates and rejects a non-finite/negative cost regardless.
            unitCost: i.unitCost ?? 0,
            wastePercentage: i.wastePercentage,
          })),
          totalCost,
          notes: data.notes,
          plantId: data.plantId || undefined,
          effectiveFrom: data.effectiveFrom ? new Date(data.effectiveFrom) : undefined,
          effectiveTo: data.effectiveTo ? new Date(data.effectiveTo) : undefined,
        },
        userId: user.id,
        userEmail: user.email,
      });
      setCreateOpen(false);
      setEditingBom(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء قائمة المواد.' }) });
    }
  };

  /**
   * Save an EDIT to an existing BOM.
   *
   * `totalCost` is deliberately NOT sent: `ProductionService.updateBom` derives
   * it from the lines through the same boundary `createBom` uses, so a
   * client-supplied figure could never be persisted.
   */
  const handleEdit = async (data: BomFormData) => {
    if (!editingBom) return;
    try {
      await updateMutation.mutateAsync({
        id: editingBom.id,
        data: {
          items: data.items.map((i) => ({
            productId: i.productId,
            productCode: i.productCode || productCodeById.get(i.productId) || '',
            productName: i.productName || productNameById.get(i.productId) || '',
            quantity: i.quantity,
            unit: i.unit,
            unitCost: i.unitCost ?? 0,
            wastePercentage: i.wastePercentage,
          })),
          name: data.name,
          version: data.version,
          notes: data.notes,
          // '' is meaningful here: it CLEARS the plant (updateBom deletes the
          // field and moves the activation claim with it). `undefined` would
          // mean "leave it unchanged".
          plantId: data.plantId,
          effectiveFrom: data.effectiveFrom ? new Date(data.effectiveFrom) : null,
          effectiveTo: data.effectiveTo ? new Date(data.effectiveTo) : null,
        },
      });
      toast({
        type: 'success',
        title: 'تم التحديث',
        description: `تم تحديث بنود قائمة المواد "${editingBom.name}" (الإصدار ${data.version}).`,
      });
      setCreateOpen(false);
      setEditingBom(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث قائمة المواد.' }) });
    }
  };

  const openEdit = (bom: Bom) => {
    setEditingBom(bom);
    setCreateOpen(true);
  };

  const handleActivate = async () => {
    if (!user || !activateId) return;
    try {
      await activateMutation.mutateAsync({ id: activateId, userId: user.id, userEmail: user.email });
      setActivateId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تفعيل قائمة المواد.' }) });
    }
  };

  const handleArchive = async () => {
    if (!user || !archiveId) return;
    try {
      await archiveMutation.mutateAsync({ id: archiveId, userId: user.id, userEmail: user.email });
      setArchiveId(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل أرشفة قائمة المواد.' }) });
    }
  };

  const isMutationLoading = createMutation.isPending || updateMutation.isPending || activateMutation.isPending || archiveMutation.isPending;

  const activateBom = activateId ? (listData?.data ?? []).find((b) => b.id === activateId) ?? null : null;
  const archiveBom = archiveId ? (listData?.data ?? []).find((b) => b.id === archiveId) ?? null : null;
  const { data: archiveUsage } = useOpenOrdersByBom(archiveId);
  const archiveUsageLine = !archiveBom
    ? ''
    : archiveUsage === undefined
      ? ' جارٍ التحقق من الأوامر المفتوحة التي تستخدمها…'
      : archiveUsage.length === 0
        ? ' لا توجد أوامر إنتاج مفتوحة تستخدمها — الأرشفة آمنة.'
        : ` تحذير: ${archiveUsage.length} من أوامر الإنتاج المفتوحة تستخدمها (${archiveUsage.map((o) => o.orderNumber).join('، ')}) — ستُرفض الأرشفة حتى إكمالها أو إلغائها.`;
  // Tone of the archive safety box: neutral while the check is in flight,
  // success when safe, error when open orders block the archive.
  const archiveUsageTone = archiveUsage === undefined
    ? 'border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'
    : archiveUsage.length === 0
      ? 'border-light-success bg-light-success-container/30 text-light-on-success-container dark:border-dark-success dark:bg-dark-success-container/30 dark:text-dark-on-success-container'
      : 'border-light-error bg-light-error-container/30 text-light-on-error-container dark:border-dark-error dark:bg-dark-error-container/30 dark:text-dark-on-error-container';
  const activeBomVersionByProduct = new Map((activeBomsData ?? []).map((b) => [b.productId, b.version] as const));

  const bomWindow = (bom: { effectiveFrom?: { toDate?: () => Date }; effectiveTo?: { toDate?: () => Date } }) => {
    // `fmtTimestamp` pins the locale to ar-EG (C15); the bare `toDate?.()
    // .toLocaleDateString()` it replaced followed the BROWSER locale, so the
    // same window printed Latin digits on one machine and Arabic-Indic on
    // another.
    const from = bom.effectiveFrom ? fmtTimestamp(bom.effectiveFrom) : '—';
    const to = bom.effectiveTo ? fmtTimestamp(bom.effectiveTo) : '—';
    return from === '—' && to === '—' ? 'دائم' : `${from} → ${to}`;
  };

  /**
   * A5: the confirm dialogs' long `description` strings used to live entirely in
   * the non-scrolling header. They now scroll, but a 250-character sentence in
   * the header is still poor structure — so the FACTS moved into the scrolling
   * `children` slot as a definition list and the header keeps one short
   * question. No information was removed: every clause of the old description
   * still appears, either in the summary line or in the list.
   */
  const bomDetails = (bom: NonNullable<typeof activateBom>) => (
    <dl className={dialogPanel}>
      <dt className={dialogDt}>الاسم</dt>
      <dd className={dialogDd}>{bom.name}</dd>
      <dt className={dialogDt}>الإصدار</dt>
      <dd className={dialogDd}>
        <bdi dir="ltr">{bom.version}</bdi>
      </dd>
      <dt className={dialogDt}>المنتج</dt>
      <dd className={dialogDd}>{productNameById.get(bom.productId) ?? 'غير معروف'}</dd>
      <dt className={dialogDt}>عدد البنود</dt>
      <dd className={dialogDd}>
        <bdi dir="ltr">{fmtNum(bom.items.length)}</bdi>
      </dd>
      <dt className={dialogDt}>تكلفة الوحدة</dt>
      <dd className={dialogDd}>
        <bdi dir="ltr">{fmtCurrency(bom.totalCost)}</bdi>
      </dd>
      <dt className={dialogDt}>النافذة الزمنية</dt>
      <dd className={dialogDd}>{bomWindow(bom)}</dd>
    </dl>
  );

  /** C12: a `→` between two Arabic-wrapped operands is bidi-neutral and gets
   *  reordered, so the range renders with the arrow on the wrong side. An
   *  explicit flex row pins the operand order in both directions. */
  const rangeCell = (from: string, to: string) => (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <bdi dir="ltr">{from}</bdi>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="inline-block shrink-0 rtl:scale-x-[-1]"
      >
        <polyline points="9 18 15 12 9 6" />
      </svg>
      <bdi dir="ltr">{to}</bdi>
    </span>
  );

  const columns = [
    columnHelper.accessor('name', {
      header: 'اسم القائمة',
      enableSorting: true,
      cell: (info) => (
        <span className="font-warm-body text-warm-body-md font-semibold text-light-on-surface dark:text-dark-on-surface">
          {info.getValue()}
        </span>
      ),
    }),
    columnHelper.accessor('productId', {
      header: 'المنتج',
      cell: (info) => {
        const pid = info.getValue();
        const name = productNameById.get(pid);
        const code = productCodeById.get(pid);
        return (
          <span className="flex min-w-0 flex-col" title={pid}>
            <span className="truncate font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
              {name ?? 'غير معروف'}
            </span>
            {code && (
              <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" dir="ltr">
                {code}
              </span>
            )}
          </span>
        );
      },
    }),
    columnHelper.accessor('version', {
      header: 'الإصدار',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{info.getValue()}</bdi>,
      meta: { className: 'whitespace-nowrap' },
    }),
    columnHelper.accessor('plantId', {
      header: 'المصنع',
      cell: (info) => {
        const pid = info.getValue();
        return (
          <span className="font-warm-body text-warm-body-sm">
            {pid ? (warehousesMap.get(pid)?.name ?? pid) : 'عام'}
          </span>
        );
      },
      meta: { className: 'hidden lg:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'window',
      header: 'النافذة الزمنية',
      cell: (info) => {
        const row = info.row.original;
        const from = row.effectiveFrom ? fmtTimestamp(row.effectiveFrom as unknown as { toDate?: () => Date }) : '—';
        const to = row.effectiveTo ? fmtTimestamp(row.effectiveTo as unknown as { toDate?: () => Date }) : '—';
        if (from === '—' && to === '—') return <span className="font-warm-mono text-warm-mono-sm">دائم</span>;
        return <span className="font-warm-mono text-warm-mono-sm">{rangeCell(from, to)}</span>;
      },
      meta: { className: 'hidden md:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'itemCount',
      header: 'عدد البنود',
      cell: (info) => <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">{fmtNum(info.row.original.items.length)}</bdi>,
      meta: { className: 'text-end whitespace-nowrap' },
    }),
    columnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} className={BOM_STATUS_PILL[info.getValue()] ?? ''} />,
      meta: { className: 'whitespace-nowrap' },
    }),
    columnHelper.accessor('totalCost', {
      // Per ONE unit of the parent product: `BomItem.quantity` is a recipe
      // quantity for one finished unit and every consumer (order consumption,
      // MRP, costing) multiplies it by the produced quantity. Calling this
      // "الإجمالية" read as the cost of a whole batch.
      header: 'تكلفة الوحدة',
      cell: (info) => (
        <bdi dir="ltr" className="font-warm-mono text-warm-mono-md font-semibold tabular-nums">
          {fmtCurrency(info.getValue())}
        </bdi>
      ),
      meta: { className: 'text-end whitespace-nowrap' },
    }),
    columnHelper.accessor('createdAt', {
      header: 'أنشئ في',
      cell: (info) => {
        const val = info.getValue();
        // `arDate` normalises Timestamp | Date | string | missing to `ar-EG`
        // and never throws, so no presence pre-check is needed here.
        return <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm">{arDate(val, '')}</bdi>;
      },
      meta: { className: 'hidden xl:table-cell whitespace-nowrap' },
    }),
    columnHelper.display({
      id: 'actions',
      header: 'إجراءات',
      cell: (info) => {
        const row = info.row.original;
        return (
          /* E11: four inline `text-xs` buttons ≈334px in a single cell — wider
             than a 320px viewport, so the whole 10-column table was forced
             ~350px wider just to hold the actions. `flex-wrap` lets them reflow
             inside the cell, and each becomes a 44px touch target instead of
             ~14px of bare underlined text. */
          <div className="flex flex-wrap items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => setCostSheetBom(row)}
              className={cn(rowActionBase, rowActionOutline)}
            >
              <Calculator className="h-4 w-4" aria-hidden="true" />
              ورقة التكلفة
            </button>
            <button
              type="button"
              onClick={() => setRevisionsBom(row)}
              className={cn(rowActionBase, rowActionOutline)}
            >
              <History className="h-4 w-4" aria-hidden="true" />
              المراجعات
            </button>
            {row.status !== 'archived' && canWrite && (
              /* Editing the RECIPE. `updateBom` re-derives `totalCost` server-side
                 and the rules permit only the descriptive fields + items, so an
                 edit can never write a client-supplied total. Archived BOMs are
                 frozen and deliberately offer no edit action. */
              <button
                type="button"
                onClick={() => openEdit(row)}
                className={cn(rowActionBase, rowActionWarning)}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
                تعديل البنود
              </button>
            )}
            {row.status === 'draft' && canWrite && (
              <button
                type="button"
                onClick={() => setActivateId(row.id)}
                className={cn(rowActionBase, rowActionPrimary)}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                تفعيل
              </button>
            )}
            {row.status !== 'archived' && canWrite && (
              /* D: the only `text-red-600` in this cell with no `dark:` pair, so
                 in dark theme it stayed the light-theme red while the two
                 greens beside it switched. */
              <button
                type="button"
                onClick={() => setArchiveId(row.id)}
                className={cn(rowActionBase, rowActionDanger)}
              >
                <Archive className="h-4 w-4" aria-hidden="true" />
                أرشفة
              </button>
            )}
          </div>
        );
      },
      meta: { className: 'whitespace-nowrap' },
    }),
  ];

  const table = useReactTable({
    data: listData?.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    pageCount: listData?.hasMore ? page + 2 : page + 1,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;
  const rows = table.getRowModel().rows;
  const rowCount = rows.length;
  const hasFilters = !!search || !!statusFilter;

  const resetFilters = () => {
    handleSearch('');
    setStatusFilter('');
    setPage(0);
  };

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            قوائم المواد
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إعداد وإدارة تركيبات التصنيع والمكونات، الإصدارات والمراجعات، أوراق التكلفة، التفعيل والأرشفة
          </p>
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={() => { setEditingBom(null); setCreateOpen(true); }}
            className={headerPrimary}
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            قائمة مواد جديدة
          </button>
        )}
      </header>

      {/* Toolbar: search + status filter */}
      <section
        aria-label="أدوات البحث والتصفية"
        className="grid grid-cols-1 items-end gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md md:grid-cols-12 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
      >
        <div className="flex flex-col gap-1 md:col-span-8">
          <label htmlFor="bom-search" className={toolbarLabel}>بحث</label>
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true" />
            <input
              id="bom-search"
              type="search"
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="بحث في قوائم المواد..."
              className={cn(toolbarControl, 'ps-10 pe-gutter-md [&::-webkit-search-cancel-button]:appearance-none')}
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="مسح البحث"
                className="absolute end-gutter-xs top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1 md:col-span-4">
          <label htmlFor="bom-status" className={toolbarLabel}>الحالة</label>
          <select
            id="bom-status"
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
            className={toolbarControl}
          >
            <option value="">جميع الحالات</option>
            <option value="draft">مسودة</option>
            <option value="active">نشط</option>
            <option value="archived">مؤرشف</option>
          </select>
        </div>
      </section>

      {/* Content: skeleton → error → empty → table */}
      {isLoading && !stalled ? (
        <section
          aria-busy="true"
          aria-label="جارٍ تحميل قوائم المواد"
          className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <div className="flex flex-col gap-gutter-md">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-gutter-md">
                <div className="h-4 w-40 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="h-4 flex-1 animate-pulse rounded-warm-sm bg-light-surface-container-high dark:bg-dark-surface-container-high" />
                <div className="hidden h-4 w-24 animate-pulse rounded-warm-sm bg-light-surface-container-high sm:block dark:bg-dark-surface-container-high" />
                <div className="h-6 w-20 animate-pulse rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high" />
              </div>
            ))}
          </div>
        </section>
      ) : effectiveError ? (
        <section
          role="alert"
          className="flex flex-col items-center justify-center gap-gutter-md rounded-warm-md border border-light-error/40 bg-light-error-container/30 p-section text-center dark:border-dark-error/40 dark:bg-dark-error-container/30"
        >
          <TriangleAlert className="h-9 w-9 text-light-error dark:text-dark-error" aria-hidden="true" />
          <div>
            <h2 className="font-warm-headline text-warm-headline-sm text-light-error dark:text-dark-error">
              تعذّر تحميل قوائم المواد
            </h2>
            <p className="mt-1 max-w-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toUserMessage(effectiveError, { fallback: 'تحقق من اتصال الشبكة أو أعد المحاولة.' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-on-error transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error dark:bg-dark-error dark:text-dark-on-error dark:focus-visible:ring-dark-error"
          >
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
            إعادة المحاولة
          </button>
        </section>
      ) : rows.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <Layers className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="font-warm-headline text-warm-title-lg">لا توجد قوائم مواد مطابقة</h2>
          <p className="max-w-md font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {hasFilters
              ? 'جرّب تغيير عبارة البحث أو تصفية الحالة.'
              : 'لا توجد قوائم مواد بعد. أنشئ قائمة جديدة لبدء تعريف تركيبات التصنيع.'}
          </p>
          <div className="mt-gutter-xs flex flex-wrap items-center justify-center gap-gutter-sm">
            {hasFilters && (
              <button type="button" onClick={resetFilters} className={headerButton}>
                إعادة تعيين التصفية
              </button>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={() => { setEditingBom(null); setCreateOpen(true); }}
                className={headerPrimary}
              >
                <Plus className="h-5 w-5" aria-hidden="true" />
                قائمة مواد جديدة
              </button>
            )}
          </div>
        </section>
      ) : (
        <section
          aria-label="جدول قوائم المواد"
          className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
        >
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] border-collapse text-start" aria-label="جدول قوائم المواد">
              <caption className="sr-only">جدول قوائم المواد</caption>
              <thead className="border-b border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const canSort = header.column.getCanSort();
                      const sorted = header.column.getIsSorted();
                      const metaClass = (header.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = header.column.id === 'actions';
                      const headerContent = (
                        <span className="flex items-center gap-1">
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? <SortCaret direction="asc" /> : sorted === 'desc' ? <SortCaret direction="desc" /> : null}
                        </span>
                      );
                      return (
                        <th
                          key={header.id}
                          scope="col"
                          aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : canSort ? 'none' : undefined}
                          className={cn(
                            'whitespace-nowrap px-gutter-md py-gutter-md text-start align-middle font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant',
                            metaClass,
                            sticky && 'sticky end-0 z-20 border-s border-light-outline-variant bg-light-surface-container text-start dark:border-dark-outline-variant dark:bg-dark-surface-container',
                          )}
                        >
                          {canSort ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              className="cursor-pointer select-none rounded-warm-sm hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
                            >
                              {headerContent}
                            </button>
                          ) : headerContent}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="group bg-light-surface-container-lowest align-middle transition-colors hover:bg-light-surface-container-low dark:bg-dark-surface-container-lowest dark:hover:bg-dark-surface-container"
                  >
                    {row.getVisibleCells().map((cell) => {
                      const metaClass = (cell.column.columnDef.meta as Record<string, unknown> | undefined)?.className as string | undefined;
                      const sticky = cell.column.id === 'actions';
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            'px-gutter-md py-gutter-md align-middle',
                            metaClass,
                            sticky && 'sticky end-0 z-10 border-s border-light-outline-variant bg-light-surface-container-lowest group-hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:group-hover:bg-dark-surface-container',
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant bg-light-surface-container-low px-gutter-lg py-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface-variant">
            <span>
              عرض{' '}
              <bdi dir="ltr" className="font-warm-mono tabular-nums">
                {rowCount === 0 ? 0 : page * pageSize + 1}–{page * pageSize + rowCount}
              </bdi>{' '}
              قائمة
            </span>
            <span>
              الصفحة <bdi dir="ltr" className="font-warm-mono">{page + 1}</bdi> من{' '}
              <bdi dir="ltr" className="font-warm-mono">{pageCount}</bdi>
            </span>
          </footer>
        </section>
      )}

      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      {/* Create / edit dialog. The form owns its own submit button, so the
          dialog deliberately gets no `onSave` (a footer save would submit
          nothing). */}
      <FormDialog
        open={formOpen}
        onOpenChange={setCreateOpen}
        title={editingBom ? `تعديل بنود: ${editingBom.name}` : 'قائمة مواد جديدة'}
        isLoading={isMutationLoading}
        size="lg"
      >
        <BomForm
          key={editingBom?.id ?? 'create'}
          onSave={editingBom ? handleEdit : handleCreate}
          isLoading={isMutationLoading}
          defaultValues={editingBom ? bomToFormDefaults(editingBom) : undefined}
          productOptions={productOptions}
          componentOptions={componentOptions}
          products={productsData?.data ?? []}
          warehouseOptions={warehouseOptions}
          activeBomVersionByProduct={activeBomVersionByProduct}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!activateId}
        title="تفعيل قائمة المواد"
        description={activateBom
          ? `تفعيل قائمة المواد "${activateBom.name}" (الإصدار ${activateBom.version}) للمنتج ${productNameById.get(activateBom.productId) ?? 'غير معروف'}؟ ستصبح متاحة لأوامر الإنتاج الجديدة.`
          : 'هل أنت متأكد من تفعيل قائمة المواد هذه؟ ستكون متاحة لأوامر الإنتاج.'}
        onConfirm={handleActivate}
        onOpenChange={(next) => { if (!next) setActivateId(null); }}
        isLoading={activateMutation.isPending}
      >
        {activateBom ? (
          <>
            {bomDetails(activateBom)}
            <p className="mt-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              ملاحظة: ستصبح هذه القائمة معتمدة لأوامر الإنتاج الجديدة، ويمكن أرشفتها لاحقاً لعكس التفعيل.
            </p>
          </>
        ) : undefined}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!archiveId}
        title="أرشفة قائمة المواد"
        description={archiveBom
          ? `أرشفة قائمة المواد "${archiveBom.name}" (الإصدار ${archiveBom.version}) للمنتج ${productNameById.get(archiveBom.productId) ?? 'غير معروف'}؟ لن تكون متاحة لأوامر الإنتاج الجديدة، وتبقى الأوامر القائمة على بنودها.`
          : 'هل أنت متأكد من أرشفة قائمة المواد هذه؟'}
        variant="destructive"
        onConfirm={handleArchive}
        onOpenChange={(next) => { if (!next) setArchiveId(null); }}
        isLoading={archiveMutation.isPending}
      >
        {archiveBom ? (
          <>
            {bomDetails(archiveBom)}
            {archiveUsageLine && (
              <p className={cn('mt-gutter-sm rounded-warm-md border p-gutter-md font-warm-body text-warm-body-sm', archiveUsageTone)}>
                {archiveUsageLine.trim()}
              </p>
            )}
          </>
        ) : undefined}
      </ConfirmDialog>

      <BomRevisionsDialog
        bom={revisionsBom}
        onOpenChange={(open) => {
          if (!open) setRevisionsBom(null);
        }}
        canWrite={canWrite}
      />
      {costSheetBom && (
        <BomCostSheetDialog
          bom={costSheetBom}
          products={productsData?.data ?? []}
          onClose={() => setCostSheetBom(null)}
        />
      )}
    </div>
  );
}
