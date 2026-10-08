import { useState, useEffect, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { useTransferList, useTransferById, useCreateTransfer, useApproveTransfer, useCompleteTransfer, useCancelTransfer, useStockLevel } from '../hooks/useInventory';
import { useProductList } from '../../../hooks/useProducts';
import { useWarehouseList } from '../../../hooks/useWarehouses';
import { useDefaultWarehouseId } from '../../../hooks/useGeneralSettings';
import { useUserList } from '../../../hooks/useUsers';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { DataTable } from '../../../components/data-table/DataTable';
import { TableToolbar } from '../../../components/data-table/TableToolbar';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { OperationDocument, type OperationDocInput } from '../../operations/components/OperationDocuments';
import { DocumentChain } from '../../../components/documents/DocumentChain';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../../components/master-data/DetailsDrawer';
import type { DetailField } from '../../../components/master-data/DetailsDrawer';
import { TextField } from '../../../components/forms/TextField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { SelectField } from '../../../components/forms/SelectField';
import { productOption, warehouseOption } from '../../../lib/selectLabels';
import { TransferStatusBadge } from '../components/TransferStatusBadge';
import { useToast } from '../../../components/feedback/toast/Toast';
import type { StockTransfer } from '../../../types/firebase/stock_transfers';
import type { TransferItem } from '../../../types/firebase/stock_transfers';
import { toUserMessage } from '../../../lib/errorMessages';

function formatTransferDate(ts: { toDate(): Date } | undefined | null): string {
  if (!ts) return '—';
  try { return ts.toDate().toLocaleDateString('ar-EG'); } catch { return '—'; }
}

/**
 * Human transfer identity: the sequential `transferNumber` (TRF-000001…) when
 * present, route fallback for legacy docs that predate numbering.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function transferDisplayLabel(
  transferNumber: string | undefined | null,
  routeFallback: string,
): string {
  const n = transferNumber?.trim();
  return n ? n : routeFallback;
}

/** How many transfer items a table cell spells out before collapsing to "+N". */
const MAX_ITEM_LINES = 3;

export default function StockTransfersPage() {
  const [search, setSearch] = useState('');
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(0);
  const [pageCursors, setPageCursors] = useState<Record<number, unknown>>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [actionId, setActionId] = useState<string | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'complete' | 'cancel' | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  // Stakeholder-facing verification document for the selected transfer.
  const [printDoc, setPrintDoc] = useState<OperationDocInput | null>(null);

  const pageSize = 20;
  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('inventory:write');
  const canCreateTransfer = hasPermission('inventory:transfer');
  const { toast } = useToast();

  const { data: listData, isLoading, error, refetch } = useTransferList({
    cursor: page > 0 ? pageCursors[page - 1] : undefined,
    pageSize,
    search: search || undefined,
  });
  // Display-only deep-link isolation: movement ?search= links carry a Firestore
  // doc id, but the server list prefix-matches notes — so an exact by-id
  // lookup merges the single hit first. Gated on ?search= presence (null id
  // keeps the hook disabled, so no extra read otherwise).
  const deepLinkTerm = (searchParams.get('search') ?? '').trim();
  const { data: deepLinkedTransfer } = useTransferById(deepLinkTerm || null);
  const tableRows = useMemo(() => {
    const rows = listData?.data ?? [];
    if (deepLinkTerm && deepLinkedTransfer && !rows.some((r) => r.id === deepLinkedTransfer.id)) {
      return [deepLinkedTransfer, ...rows];
    }
    return rows;
  }, [listData, deepLinkedTransfer, deepLinkTerm]);

  const createMutation = useCreateTransfer();
  const approveMutation = useApproveTransfer();
  const completeMutation = useCompleteTransfer();
  const cancelMutation = useCancelTransfer();

  const { data: productsData } = useProductList({ pageSize: 500 });
  const { data: warehousesData } = useWarehouseList({ pageSize: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const warehouseNameById = useMemo(
    () => new Map((warehousesData?.data ?? []).map((w) => [w.id, w.name] as const)),
    [warehousesData],
  );
  const productById = useMemo(
    () => new Map((productsData?.data ?? []).map((p) => [p.id, p] as const)),
    [productsData],
  );
  const userById = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.id, u.displayName] as const)),
    [userList],
  );
  const userByEmail = useMemo(
    () => new Map((userList?.data ?? []).map((u) => [u.email, u.displayName] as const)),
    [userList],
  );

  const warehouseName = useCallback(
    (id: string) => warehouseNameById.get(id) ?? '—',
    [warehouseNameById],
  );

  // C12 (consistent choice): a route is expressed with the two Arabic
  // connectors `من … إلى …` and NO arrow glyph at all. A `→`/`←` is
  // bidi-neutral and gets re-ordered inside an RTL paragraph, so it is never
  // used here; where a direction genuinely has to be drawn (the
  // before/after chevron in `StockAdjustmentsPage`) it is an SVG with
  // `rtl:scale-x-[-1]`. The string is kept as a string because it is also the
  // toast/dialog-text form of the same sentence.
  const routeOf = useCallback(
    (t: StockTransfer) => `من ${warehouseName(t.sourceWarehouseId)} إلى ${warehouseName(t.destinationWarehouseId)}`,
    [warehouseName],
  );

  const identityOf = useCallback(
    (t: StockTransfer) => transferDisplayLabel(t.transferNumber, routeOf(t)),
    [routeOf],
  );

  const resolveUserDisplay = useCallback(
    (raw: string | null | undefined) => {
      if (!raw || !raw.trim()) return '—';
      const byId = userById.get(raw);
      if (byId) return byId;
      if (raw.includes('@')) return userByEmail.get(raw) ?? raw;
      return '—';
    },
    [userById, userByEmail],
  );

  const itemLineLabel = useCallback(
    (item: TransferItem) => {
      const name = item.productName?.trim()
        ? item.productName
        : (productById.get(item.productId)?.name ?? '—');
      const unit = productById.get(item.productId)?.unit;
      return `${name} × ${item.quantity}${unit ? ` ${unit}` : ''}`;
    },
    [productById],
  );

  /**
   * JSX twin of `itemLineLabel` for places where the text is rendered inside a
   * bidi run (audit C11).
   *
   * `×` (U+00D7) is BIDI-NEUTRAL. Written between an Arabic product name and a
   * Latin-digit quantity in an RTL paragraph, it does not stay where it was
   * written: the neutral run resolves against the surrounding levels and the
   * separator migrates relative to the number, so "صنف × 5" reads as though the
   * quantity belonged to something else. The separator AND the digits are placed
   * together in a single `dir="ltr"` isolate, which pins them as one atomic run.
   * The Arabic unit stays OUTSIDE the isolate.
   */
  const itemLine = useCallback(
    (item: TransferItem) => {
      const name = item.productName?.trim()
        ? item.productName
        : (productById.get(item.productId)?.name ?? '—');
      const unit = productById.get(item.productId)?.unit;
      return (
        <span className="block truncate" title={itemLineLabel(item)}>
          {name}{' '}
          <bdi dir="ltr" className="whitespace-nowrap">× {item.quantity}</bdi>
          {unit ? ` ${unit}` : ''}
        </span>
      );
    },
    [productById, itemLineLabel],
  );

  const describeItems = useCallback(
    (items: TransferItem[]) => (items.length === 0 ? '—' : items.map(itemLineLabel).join('، ')),
    [itemLineLabel],
  );

  useEffect(() => {
    if (listData?.lastCursor && !isLoading) {
      setPageCursors((prev) => ({ ...prev, [page]: listData.lastCursor }));
    }
  }, [listData?.lastCursor, page, isLoading]);

  const handleSearch = useCallback((value: string) => {
    setSearch(value);
    setPage(0);
    setPageCursors({});
  }, []);

  useEffect(() => {
    // Deep-link support (display only): prefill the existing local search from
    // ?search=. Absent/empty param preserves current behavior (empty search).
    // A doc-id term additionally isolates via the deepLinkedTransfer merge above.
    const q = searchParams.get('search') ?? '';
    if (q) {
      setSearch(q);
      setPage(0);
    }
  }, [searchParams]);

  const [formProductId, setFormProductId] = useState('');
  const [formSourceWarehouse, setFormSourceWarehouse] = useState('');
  const [formDestWarehouse, setFormDestWarehouse] = useState('');
  const [formQuantity, setFormQuantity] = useState(1);
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const defaultWarehouseId = useDefaultWarehouseId();

  // C-14: read-only on-hand context for the selected product + source warehouse
  const { data: currentLevel, isLoading: levelLoading } = useStockLevel(
    formProductId || null,
    formSourceWarehouse || null,
  );
  const currentQty = currentLevel?.quantity ?? 0;
  const selectedProduct = productsData?.data?.find((p) => p.id === formProductId);

  const openCreate = useCallback(() => {
    setFormProductId('');
    setFormSourceWarehouse(defaultWarehouseId ?? '');
    setFormDestWarehouse('');
    setFormQuantity(1);
    setFormNotes('');
    setFormError(null);
    setFormOpen(true);
  }, [setFormOpen, defaultWarehouseId]);

  const handleCreate = useCallback(async () => {
    const product = productsData?.data?.find((p) => p.id === formProductId);
    // Validate before the round trip. Every one of these is a service invariant
    // (InventoryService: distinct warehouses, positive finite quantity, product
    // in scope), and the service's messages are ENGLISH, so a violation used to
    // surface as 'فشل إنشاء التحويل.' with no field named. The warning line below
    // the fields was prose, not a guard.
    if (!formSourceWarehouse) { setFormError('اختر المستودع المصدر.'); return; }
    if (!formDestWarehouse) { setFormError('اختر مستودع الوجهة.'); return; }
    if (formSourceWarehouse === formDestWarehouse) {
      setFormError('يجب أن يختلف المستودع المصدر عن مستودع الوجهة.');
      return;
    }
    if (!formProductId) { setFormError('اختر المنتج.'); return; }
    if (!Number.isFinite(formQuantity) || formQuantity <= 0) {
      setFormError('الكمية يجب أن تكون رقماً أكبر من صفر.');
      return;
    }
    setFormError(null);
    try {
      const created = await createMutation.mutateAsync({
        data: {
          sourceWarehouseId: formSourceWarehouse,
          destinationWarehouseId: formDestWarehouse,
          items: [{
            productId: formProductId,
            productName: product?.name ?? '',
            quantity: formQuantity,
          }],
          notes: formNotes,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      const route = `من ${warehouseName(formSourceWarehouse)} إلى ${warehouseName(formDestWarehouse)}`;
      const num = created.transferNumber?.trim();
      toast({ type: 'success', title: 'تم إنشاء التحويل', description: num ? `تم إنشاء التحويل ${num} (${route}) بنجاح.` : `تم إنشاء تحويل المخزون ${route} بنجاح.` });
      setFormOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء التحويل.' }) });
    }
  }, [formProductId, formSourceWarehouse, formDestWarehouse, formQuantity, formNotes, user, createMutation, productsData, toast, warehouseName, setFormOpen]);

  const handleAction = useCallback(async () => {
    if (!actionId || !actionType) return;
    const userId = user?.id ?? '';
    const userEmail = user?.email ?? '';
    try {
      if (actionType === 'approve') await approveMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'complete') await completeMutation.mutateAsync({ id: actionId, userId, userEmail });
      else if (actionType === 'cancel') await cancelMutation.mutateAsync({ id: actionId, userId, userEmail });
      const target = tableRows.find((t) => t.id === actionId);
      const route = target ? routeOf(target) : '';
      const num = target?.transferNumber?.trim();
      toast({ type: 'success', title: 'تمت العملية بنجاح', description: target ? (num ? `${num} — ${route}` : route) : undefined });
      setActionId(null);
      setActionType(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشلت العملية.' }) });
    }
  }, [actionId, actionType, user, approveMutation, completeMutation, cancelMutation, toast, tableRows, routeOf]);

  const triggerAction = useCallback((id: string, type: 'approve' | 'complete' | 'cancel') => {
    setActionId(id);
    setActionType(type);
  }, []);

  const productOptions = useMemo(() => (productsData?.data ?? []).map((p) => productOption(p)), [productsData]);

  const warehouseOptions = useMemo(() => (warehousesData?.data ?? []).map((w) => warehouseOption({ id: w.id, code: w.code, name: w.name, city: w.address?.city })), [warehousesData]);

  const actionDialogBase = actionType === 'approve' ? 'موافقة على التحويل'
    : actionType === 'complete' ? 'إكمال التحويل'
    : 'إلغاء التحويل';

  const actionTransfer = useMemo(
    () => tableRows.find((t) => t.id === actionId) ?? null,
    [tableRows, actionId],
  );
  const actionIdentity = actionTransfer ? identityOf(actionTransfer) : '';
  const actionDialogTitle = actionIdentity ? `${actionDialogBase} ${actionIdentity}` : actionDialogBase;
  const actionRoute = actionTransfer ? routeOf(actionTransfer) : '';
  const actionItemsSummary = actionTransfer ? describeItems(actionTransfer.items ?? []) : '';

  const actionDialogDescription = actionType === 'approve'
    ? 'هل توافق على تحويل المخزون هذا؟ لن تتحرك الكميات الآن؛ ستُرحّل عند الإكمال.'
    : actionType === 'complete'
      ? 'هل تريد إكمال هذا التحويل؟ سيؤدي الإكمال إلى ترحيل حركات المخزون (خصم من المصدر وإضافة إلى الوجهة).'
      : 'هل تريد إلغاء تحويل المخزون هذا؟ الإلغاء نهائي ولا يمكن التراجع عنه.';

  const detailsTransfer = useMemo(
    () => tableRows.find((t) => t.id === detailsId) ?? null,
    [tableRows, detailsId],
  );
  const detailsFields: DetailField[] = detailsTransfer ? [
    { label: 'رقم التحويل', value: identityOf(detailsTransfer) },
    { label: 'المسار', value: routeOf(detailsTransfer) },
    { label: 'الحالة', value: <TransferStatusBadge status={detailsTransfer.status} /> },
    {
      label: 'الأصناف',
      value: (detailsTransfer.items ?? []).length === 0 ? '—' : (
        <div className="space-y-0.5">
          {(detailsTransfer.items ?? []).map((item, idx) => (
            <div key={`${item.productId}-${idx}`}>{itemLine(item)}</div>
          ))}
        </div>
      ),
    },
    { label: 'ملاحظات', value: detailsTransfer.notes?.trim() ? detailsTransfer.notes : '—' },
    { label: 'أنشئ بواسطة', value: resolveUserDisplay(detailsTransfer.createdBy) },
    { label: 'التاريخ', value: formatTransferDate(detailsTransfer.createdAt) },
    ...(detailsTransfer.approvedBy ? [{ label: 'اعتُمد بواسطة', value: resolveUserDisplay(detailsTransfer.approvedBy) }] : []),
     ...(detailsTransfer.completedBy ? [{ label: 'أُكمل بواسطة', value: resolveUserDisplay(detailsTransfer.completedBy) }] : []),
     { label: 'سلسلة المستندات', value: <DocumentChain documentId={detailsTransfer.id} documentType="stock_transfer" /> },
   ] : [];

  const columns = useMemo<ColumnDef<StockTransfer>[]>(() => [
    { accessorKey: 'transferNumber', header: 'رقم التحويل', enableSorting: true, cell: ({ row }) => transferDisplayLabel(row.original.transferNumber, routeOf(row.original)) },
    { accessorKey: 'status', header: 'الحالة', cell: ({ row }) => <TransferStatusBadge status={row.original.status} />, enableSorting: true },
    { accessorKey: 'sourceWarehouseId', header: 'من', enableSorting: true, cell: ({ row }) => warehouseName(row.original.sourceWarehouseId) },
    { accessorKey: 'destinationWarehouseId', header: 'إلى', enableSorting: true, cell: ({ row }) => warehouseName(row.original.destinationWarehouseId) },
    {
      id: 'items',
      header: 'العناصر',
      meta: { className: 'max-w-[220px]' },
      cell: ({ row }) => {
        const items = row.original.items ?? [];
        if (items.length === 0) return <span className="text-muted-foreground">—</span>;
        // E10: the cell used to render EVERY item, so a 20-item transfer produced
        // a 20-line row that blew the table's row height up by an order of
        // magnitude. It is now clamped to MAX_ITEM_LINES with an explicit
        // "+N" overflow marker, and the complete list is one click away in the
        // details drawer (which the "عرض" action already opens).
        const shown = items.slice(0, MAX_ITEM_LINES);
        const extra = items.length - shown.length;
        return (
          <div className="text-xs">
            {shown.map((item, idx) => (
              <div key={`${item.productId}-${idx}`}>{itemLine(item)}</div>
            ))}
            {extra > 0 && (
              <div className="text-muted-foreground" title={describeItems(items)}>
                +{extra} عنصر آخر
              </div>
            )}
          </div>
        );
      },
    },
    { accessorKey: 'createdAt', header: 'التاريخ', enableSorting: true, meta: { className: 'whitespace-nowrap tabular-nums' }, cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatTransferDate(row.original.createdAt)}</span> },
    { accessorKey: 'createdBy', header: 'أنشئ بواسطة', enableSorting: true, meta: { className: 'max-w-[10rem]' }, cell: ({ row }) => <span className="block truncate" title={resolveUserDisplay(row.original.createdBy)}>{resolveUserDisplay(row.original.createdBy)}</span> },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const transfer = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive'; disabled?: boolean }> = [
          { label: 'عرض', onClick: () => setDetailsId(transfer.id) },
          // Stakeholder document: printable, verification-stamped transfer slip.
          { label: 'مستند', onClick: () => setPrintDoc({ kind: 'stock-transfer', transfer }) },
        ];
        if (transfer.status === 'draft' && canWrite) {
          items.push({ label: 'موافقة', onClick: () => triggerAction(transfer.id, 'approve') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        if (transfer.status === 'approved' && canWrite) {
          items.push({ label: 'إكمال', onClick: () => triggerAction(transfer.id, 'complete') });
          items.push({ label: 'إلغاء', onClick: () => triggerAction(transfer.id, 'cancel'), variant: 'destructive' });
        }
        if (items.length === 0) return <span className="text-xs text-muted-foreground">-</span>;
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, triggerAction, warehouseName, routeOf, itemLine, describeItems, resolveUserDisplay]);

  const table = useReactTable({
    data: tableRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    pageCount: listData?.hasMore ? page + 2 : page + 1,
    manualPagination: true,
  });

  const pageCount = listData?.hasMore ? page + 2 : page + 1;

  const mutationLoading = approveMutation.isPending || completeMutation.isPending || cancelMutation.isPending;

  return (
    <EntityPageLayout
      title="تحويلات المخزون"
      description="تحويل المخزون بين المستودعات"
      actions={canCreateTransfer ?         <button onClick={openCreate} className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">إنشاء تحويل</button> : undefined}
    >
      <TableToolbar searchValue={search} onSearchChange={handleSearch} searchPlaceholder="بحث في التحويلات..." />
      <DataTable table={table} isLoading={isLoading} error={error instanceof Error ? error : null} onRefresh={refetch} enableColumnResizing />
      <PaginationControls
        pageIndex={page}
        pageCount={pageCount}
        totalItems={-1}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
      />

      <FormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        title="إنشاء تحويل مخزون"
        onSave={handleCreate}
        isLoading={createMutation.isPending}
        error={formError}
      >
        <SelectField label="المستودع المصدر" options={warehouseOptions} value={formSourceWarehouse} onChange={(e) => { setFormSourceWarehouse(e.target.value); if (formError) setFormError(null); }} placeholder="اختر المستودع المصدر" />
        <SelectField label="المستودع الوجهة" options={warehouseOptions} value={formDestWarehouse} onChange={(e) => { setFormDestWarehouse(e.target.value); if (formError) setFormError(null); }} placeholder="اختر المستودع الوجهة" />
        <SelectField label="المنتج" options={productOptions} value={formProductId} onChange={(e) => { setFormProductId(e.target.value); if (formError) setFormError(null); }} placeholder="اختر المنتج" />
        <div className="grid gap-2 sm:grid-cols-2">
          <TextField label="الكمية" type="number" min={1} value={formQuantity} onChange={(e) => { setFormQuantity(Number(e.target.value)); if (formError) setFormError(null); }} />
          <div className="flex items-end">
            <div className="w-full">
              <label className="text-xs font-medium text-muted-foreground">الرصيد المتاح في المصدر</label>
              <div className="mt-1 h-9 rounded-md border bg-muted px-3 py-2 text-sm font-mono tabular-nums flex items-center">
                {levelLoading ? (
                  <span className="text-muted-foreground">جاري التحميل…</span>
                ) : (
                  <>
                    {currentQty}
                    {selectedProduct?.unit && <span className="ml-1 text-muted-foreground">{selectedProduct.unit}</span>}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
        <TextAreaField label="ملاحظات" value={formNotes} onChange={(e) => setFormNotes(e.target.value)} placeholder="ملاحظات التحويل" />
        <p className="text-xs text-muted-foreground">تنبيه: يجب أن يختلف المستودع المصدر عن مستودع الوجهة.</p>
        {selectedProduct?.unit && (
          <p className="text-xs text-muted-foreground">الوحدة: {selectedProduct.unit}</p>
        )}
      </FormDialog>

      <ConfirmDialog
        open={!!actionId}
        onOpenChange={() => { setActionId(null); setActionType(null); }}
        title={actionDialogTitle}
        description={actionDialogDescription}
        variant={actionType === 'cancel' ? 'destructive' : undefined}
        confirmLabel={actionType === 'approve' ? 'موافقة' : actionType === 'complete' ? 'إكمال' : 'إلغاء'}
        onConfirm={handleAction}
        isLoading={mutationLoading}
      >
        {actionTransfer && (
          <div className="space-y-1 text-sm">
            <p><span className="text-muted-foreground">رقم التحويل: </span>{identityOf(actionTransfer)}</p>
            <p><span className="text-muted-foreground">المسار: </span>{actionRoute}</p>
            <p><span className="text-muted-foreground">الأصناف: </span>{actionItemsSummary}</p>
          </div>
        )}
      </ConfirmDialog>

      <DetailsDrawer
        open={!!detailsId}
        onOpenChange={() => setDetailsId(null)}
        title={detailsTransfer ? `تحويل ${identityOf(detailsTransfer)}` : 'تفاصيل التحويل'}
        fields={detailsFields}
      />

      <OperationDocument open={!!printDoc} onClose={() => setPrintDoc(null)} doc={printDoc} />
    </EntityPageLayout>
  );
}
