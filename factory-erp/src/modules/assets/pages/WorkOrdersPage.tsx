import { useState, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useReactTable, getCoreRowModel, getSortedRowModel, getPaginationRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { useWorkOrderList, useCreateWorkOrder, useStartWorkOrder, useCompleteWorkOrder, useCancelWorkOrder } from '../hooks/useMaintenance';
import { useCreateQueryParam } from '../../../hooks/useCreateQueryParam';
import { useSparePartList, useAssetList } from '../hooks/useAsset';
import { useUserList } from '../../../hooks/useUsers';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { DataTable } from '../../../components/data-table/DataTable';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { TextField } from '../../../components/forms/TextField';
import { SelectField } from '../../../components/forms/SelectField';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { assetOption, productOption } from '../../../lib/selectLabels';
import { ScanButton } from '../../../components/ux/ScanButton';
import type { MaintenanceWorkOrder, MaintenanceStatus, MaintenanceType, MaintenancePriority, SparePart, Asset } from '../../../types/firebase';

const workOrderColumnHelper = createColumnHelper<MaintenanceWorkOrder>();
import { useToast } from '../../../components/feedback/toast/Toast';

interface PartLine {
  sparePart: SparePart;
  quantity: number;
}

const statusFilters = [
  { value: '', label: 'جميع الحالات' },
  { value: 'scheduled', label: 'مجدول' },
  { value: 'in_progress', label: 'قيد التنفيذ' },
  { value: 'completed', label: 'مكتمل' },
  { value: 'cancelled', label: 'ملغي' },
];

const typeOptions = [
  { value: 'preventive', label: 'وقائي' },
  { value: 'corrective', label: 'تصحيحي' },
  { value: 'emergency', label: 'طوارئ' },
  { value: 'predictive', label: 'تنبؤي' },
];

const priorityOptions = [
  { value: 'low', label: 'منخفض' },
  { value: 'medium', label: 'متوسط' },
  { value: 'high', label: 'مرتفع' },
  { value: 'critical', label: 'حرج' },
];

export default function WorkOrdersPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('assets:write');
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  // URL-search-param support (navigation/display only): `?search=` seeds the
  // local search box, e.g. from the maintenance dashboard identity links.
  // Filtering is client-side over the loaded rows; no payload changes.
  const [search, setSearch] = useState(() => searchParams.get('search') ?? '');
  const [statusFilter, setStatusFilter] = useState('');
  const [formOpen, setFormOpen] = useCreateQueryParam();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 20 });
  const [form, setForm] = useState({
    title: '', description: '', maintenanceType: 'preventive' as MaintenanceType,
    priority: 'medium' as MaintenancePriority, assetTag: '', assetName: '', assetId: '',
    scheduledDate: new Date().toISOString().slice(0, 10), estimatedDurationMinutes: '60',
    assignedToName: '', taskDescription: '',
  });
  const [completeTarget, setCompleteTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [startTarget, setStartTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MaintenanceWorkOrder | null>(null);
  const [completeForm, setCompleteForm] = useState({ completionNotes: '', actualCost: '', downtimeHours: '', actualDurationMinutes: '' });
  const [partsLines, setPartsLines] = useState<PartLine[]>([]);
  const [selectedPartId, setSelectedPartId] = useState('');
  const [selectedPartQty, setSelectedPartQty] = useState('1');
  const [formError, setFormError] = useState('');

  const { data: workOrders, isLoading } = useWorkOrderList({ status: (statusFilter || undefined) as MaintenanceStatus | undefined });
  const { data: spareParts } = useSparePartList({ limit: 500 });
  const { data: assets } = useAssetList({ limit: 500 });
  const { data: userList } = useUserList({ pageSize: 500 });

  const assigneeOptions = useMemo(() => {
    const rows = userList?.data ?? [];
    return [{ value: '', label: 'اختياري' }, ...rows.map((u) => ({ value: u.displayName, label: u.displayName }))];
  }, [userList]);

  const assetOptions = useMemo(() => {
    const rows = assets ?? [];
    return [{ value: '', label: 'اختر الأصل' }, ...rows.map((a) => assetOption({ id: a.id, assetTag: a.assetTag, name: a.name, location: a.location ?? a.warehouseName, status: a.status }))];
  }, [assets]);

  // Display-only lookup: asset doc -> status/location context, from the already-loaded list.
  const assetById = useMemo(() => {
    const m = new Map<string, Asset>();
    for (const a of assets ?? []) m.set(a.id, a);
    return m;
  }, [assets]);

  // Client-side search over the loaded rows (space-separated tokens, OR-matched
  // so dashboard links can pre-filter several identities at once).
  const visibleWorkOrders = useMemo(() => {
    const tokens = search.trim().split(/\s+/).filter(Boolean).map((t) => t.toLowerCase());
    if (tokens.length === 0) return workOrders;
    return (workOrders ?? []).filter((wo) => {
      const hay = `${wo.workOrderNumber} ${wo.title} ${wo.assetTag} ${wo.assetName} ${wo.assignedToName ?? ''}`.toLowerCase();
      return tokens.some((t) => hay.includes(t));
    });
  }, [workOrders, search]);

  const priorityLabel = (p: MaintenanceWorkOrder['priority']) =>
    priorityOptions.find((o) => o.value === p)?.label ?? p;
  const typeLabel = (t: MaintenanceWorkOrder['maintenanceType']) =>
    typeOptions.find((o) => o.value === t)?.label ?? t;

  const handleAssetPick = (assetId: string) => {
    const a = (assets ?? []).find((x) => x.id === assetId);
    setForm((f) => ({ ...f, assetId, assetTag: a?.assetTag ?? '', assetName: a?.name ?? '' }));
  };
  const createMutation = useCreateWorkOrder();
  const startMutation = useStartWorkOrder();
  const completeMutation = useCompleteWorkOrder();
  const cancelMutation = useCancelWorkOrder();

  const addPartLine = () => {
    if (!selectedPartId) return;
    const part = (spareParts ?? []).find((p) => p.id === selectedPartId);
    if (!part) return;
    const qty = Math.max(1, Number(selectedPartQty) || 1);
    setPartsLines((prev) => {
      const existing = prev.find((l) => l.sparePart.id === part.id);
      if (existing) {
        return prev.map((l) => (l.sparePart.id === part.id ? { ...l, quantity: l.quantity + qty } : l));
      }
      return [...prev, { sparePart: part, quantity: qty }];
    });
    setSelectedPartId('');
    setSelectedPartQty('1');
  };

  const handleCreate = async () => {
    if (!form.title || !form.assetId) { setFormError('العنوان والأصل مطلوبان'); return; }
    try {
      await createMutation.mutateAsync({
        title: form.title, description: form.description || undefined,
        maintenanceType: form.maintenanceType, priority: form.priority,
        assetId: form.assetId || form.assetTag, assetTag: form.assetTag, assetName: form.assetName,
        scheduledDate: new Date(form.scheduledDate),
        estimatedDurationMinutes: Number(form.estimatedDurationMinutes),
        assignedToName: form.assignedToName || undefined,
        tasks: form.taskDescription ? [{ description: form.taskDescription, stepNumber: 1 }] : [],
      });
      setFormOpen(false);
      setForm({ title: '', description: '', maintenanceType: 'preventive', priority: 'medium', assetTag: '', assetName: '', assetId: '', scheduledDate: new Date().toISOString().slice(0, 10), estimatedDurationMinutes: '60', assignedToName: '', taskDescription: '' });
    } catch { setFormError('فشل في إنشاء أمر العمل'); }
  };

  const handleComplete = async () => {
    if (!completeTarget) return;
    try {
    // NOTE: spare-part stock deduction + usage records happen atomically
    // inside completeWorkOrder (single transaction). Do NOT call
    // recordSparePartUsage here too — that double-decrements stock and
    // writes duplicate usage docs.
    await completeMutation.mutateAsync({
      id: completeTarget.id,
      completionNotes: completeForm.completionNotes || undefined,
      actualCost: completeForm.actualCost ? Number(completeForm.actualCost) : undefined,
      downtimeHours: completeForm.downtimeHours ? Number(completeForm.downtimeHours) : undefined,
      actualDurationMinutes: completeForm.actualDurationMinutes ? Number(completeForm.actualDurationMinutes) : undefined,
      partsUsed: partsLines.map((l) => ({
        sparePartId: l.sparePart.id,
        sparePartCode: l.sparePart.code,
        sparePartName: l.sparePart.name,
        quantity: l.quantity,
        unitCost: l.sparePart.unitCost,
        totalCost: l.quantity * l.sparePart.unitCost,
      })),
    });
    setCompleteTarget(null);
    setCompleteForm({ completionNotes: '', actualCost: '', downtimeHours: '', actualDurationMinutes: '' });
    setPartsLines([]);
    setSelectedPartId('');
    setSelectedPartQty('1');
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إتمام أمر العمل.' });
    }
  };

  const columns = [
    workOrderColumnHelper.accessor('workOrderNumber', {
      header: 'رقم أمر العمل',
      cell: (info) => <span className="font-medium">{info.getValue()}</span>,
    }),
    workOrderColumnHelper.accessor('title', {
      header: 'العنوان',
      cell: (info) => <span className="block max-w-[200px] truncate" title={info.getValue()}>{info.getValue()}</span>,
    }),
    workOrderColumnHelper.accessor('maintenanceType', {
      header: 'النوع',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    workOrderColumnHelper.accessor('priority', {
      header: 'الأولوية',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    workOrderColumnHelper.display({
      id: 'asset',
      header: 'الأصل',
      cell: (info) => {
        const wo = info.row.original;
        const a = assetById.get(wo.assetId);
        return (
          <span>
            <span className="font-medium">{wo.assetName}</span>
            {wo.assetTag && (
              <span className="block text-xs text-muted-foreground">{wo.assetTag}</span>
            )}
            {a && (
              <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs">
                <StatusBadge status={a.status} />
                {(a.location || a.warehouseName) && (
                  <span className="text-muted-foreground">{a.location || a.warehouseName}</span>
                )}
              </span>
            )}
          </span>
        );
      },
    }),
    workOrderColumnHelper.accessor((wo) => wo.scheduledDate.seconds * 1000, {
      id: 'scheduledDate',
      header: 'المجدول',
      cell: (info) => <span>{new Date(info.getValue()).toLocaleDateString()}</span>,
    }),
    workOrderColumnHelper.accessor((wo) => wo.assignedToName ?? '', {
      id: 'assignee',
      header: 'المسؤول',
      cell: (info) => info.getValue() || '-',
    }),
    workOrderColumnHelper.display({
      id: 'parts',
      header: 'قطع الغيار',
      cell: (info) => {
        const wo = info.row.original;
        return wo.partsUsed && wo.partsUsed.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {wo.partsUsed.map((p) => (
              <Link
                key={p.sparePartId}
                to="/assets/spare-parts"
                className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-900"
                title={`${p.sparePartName} (${p.sparePartCode}) — ${p.quantity}`}
              >
                {p.sparePartName}
                <span className="text-blue-500 dark:text-blue-400">×{p.quantity}</span>
              </Link>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    }),
    workOrderColumnHelper.accessor('status', {
      header: 'الحالة',
      cell: (info) => <StatusBadge status={info.getValue()} />,
    }),
    workOrderColumnHelper.display({
      id: 'actions',
      header: 'الإجراءات',
      cell: (info) => {
        const wo = info.row.original;
        return canWrite ? (
          <div className="flex gap-2">
            {wo.status === 'scheduled' && (
              <button onClick={() => setStartTarget(wo)} disabled={startMutation.isPending} className="text-xs text-blue-600 hover:underline disabled:opacity-50">بدء</button>
            )}
            {wo.status === 'in_progress' && (
              <button onClick={() => setCompleteTarget(wo)} disabled={completeMutation.isPending} className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50">إكمال</button>
            )}
            {(wo.status === 'scheduled' || wo.status === 'in_progress') && (
              <button onClick={() => setCancelTarget(wo)} disabled={cancelMutation.isPending} className="text-xs text-muted-foreground hover:underline disabled:opacity-50">إلغاء</button>
            )}
          </div>
        ) : null;
      },
    }),
  ];

  const table = useReactTable({
    data: visibleWorkOrders ?? [],
    columns,
    state: { sorting, pagination },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  return (
    <EntityPageLayout
      title="أوامر صيانة العمل"
      description="تتبع وإدارة مهام الصيانة"
      actions={canWrite && (
        <button onClick={() => setFormOpen(true)} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">أمر عمل جديد</button>
      )}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <SelectField value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} options={statusFilters} className="w-44" />
          <TextField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث برقم الأمر أو الأصل…" className="w-64" aria-label="بحث في أوامر العمل" />
        </div>

        <DataTable
          table={table}
          isLoading={isLoading}
          ariaLabel="جدول أوامر العمل"
          emptyMessage="لم يتم العثور على أوامر عمل."
          enableColumnResizing
        />
        <PaginationControls
          pageIndex={table.getState().pagination.pageIndex}
          pageCount={table.getPageCount()}
          totalItems={(visibleWorkOrders ?? []).length}
          pageSize={table.getState().pagination.pageSize}
          onPageChange={(index) => table.setPageIndex(index)}
          onPageSizeChange={(size) => table.setPageSize(size)}
        />
      </div>

      <FormDialog open={formOpen} onOpenChange={(open) => setFormOpen(open)} title="أمر عمل جديد" onSave={handleCreate} saveLabel="إنشاء" isLoading={createMutation.isPending} error={formError}>
        <TextField label="العنوان" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required />
        <TextAreaField label="الوصف" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
        <SelectField label="النوع" value={form.maintenanceType} onChange={(e) => setForm((f) => ({ ...f, maintenanceType: e.target.value as MaintenanceType }))} options={typeOptions} />
        <SelectField label="الأولوية" value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as MaintenancePriority }))} options={priorityOptions} />
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <SelectField label="الأصل" value={form.assetId} onChange={(e) => handleAssetPick(e.target.value)} options={assetOptions} required />
          </div>
          <ScanButton onScan={(v) => {
            const found = (assets ?? []).find((a) => a.assetTag === v || a.id === v);
            if (found) handleAssetPick(found.id);
          }} />
        </div>
        <TextField label="التاريخ المجدول" type="date" value={form.scheduledDate} onChange={(e) => setForm((f) => ({ ...f, scheduledDate: e.target.value }))} />
        <TextField label="المدة التقديرية (دقيقة)" type="number" value={form.estimatedDurationMinutes} onChange={(e) => setForm((f) => ({ ...f, estimatedDurationMinutes: e.target.value }))} />
        <SelectField label="المسؤول" value={form.assignedToName} onChange={(e) => setForm((f) => ({ ...f, assignedToName: e.target.value }))} options={assigneeOptions} />
        <TextField label="وصف المهمة" value={form.taskDescription} onChange={(e) => setForm((f) => ({ ...f, taskDescription: e.target.value }))} />
      </FormDialog>

      <FormDialog open={!!completeTarget} onOpenChange={(open) => setCompleteTarget(open ? completeTarget : null)} title={`إكمال ${completeTarget?.workOrderNumber ?? ''}`} onSave={handleComplete} saveLabel="إكمال" isLoading={completeMutation.isPending}>
        {completeTarget && (
          <div className="rounded bg-muted p-3 text-xs space-y-1">
            <p><span className="font-medium">الأصل:</span> {completeTarget.assetName}{completeTarget.assetTag ? ` (${completeTarget.assetTag})` : ''}</p>
            <p><span className="font-medium">المشكلة:</span> {completeTarget.title}{completeTarget.description ? ` — ${completeTarget.description}` : ''}</p>
            <p><span className="font-medium">النوع:</span> {typeLabel(completeTarget.maintenanceType)} · <span className="font-medium">الأولوية:</span> {priorityLabel(completeTarget.priority)}</p>
            {completeTarget.partsUsed && completeTarget.partsUsed.length > 0 && (
              <p><span className="font-medium">قطع مسجلة:</span> {completeTarget.partsUsed.length} · التكلفة {completeTarget.partsUsed.reduce((s, p) => s + p.totalCost, 0).toLocaleString()}</p>
            )}
          </div>
        )}
        <TextAreaField label="ملاحظات الإكمال" value={completeForm.completionNotes} onChange={(e) => setCompleteForm((f) => ({ ...f, completionNotes: e.target.value }))} />
        <TextField label="التكلفة الفعلية" type="number" value={completeForm.actualCost} onChange={(e) => setCompleteForm((f) => ({ ...f, actualCost: e.target.value }))} />
        <TextField label="ساعات التوقف" type="number" value={completeForm.downtimeHours} onChange={(e) => setCompleteForm((f) => ({ ...f, downtimeHours: e.target.value }))} />
        <TextField label="المدة الفعلية (دقيقة)" type="number" value={completeForm.actualDurationMinutes} onChange={(e) => setCompleteForm((f) => ({ ...f, actualDurationMinutes: e.target.value }))} />

        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="text-sm font-medium">قطع الغيار المستخدمة</p>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <SelectField
                label="القطعة"
                value={selectedPartId}
                onChange={(e) => setSelectedPartId(e.target.value)}
                options={(spareParts ?? [])
                  .filter((p) => p.stockQuantity > 0)
                  .map((p) => productOption({ id: p.id, code: p.code, name: p.name }, { availableQty: p.stockQuantity }))}
                placeholder="اختر قطعة"
              />
            </div>
            <ScanButton onScan={(v) => {
              const found = (spareParts ?? []).find((p) => p.code === v || p.id === v);
              if (found) setSelectedPartId(found.id);
            }} />
            <div className="w-24">
              <TextField
                label="الكمية"
                type="number"
                min={1}
                value={selectedPartQty}
                onChange={(e) => setSelectedPartQty(e.target.value)}
              />
            </div>
            <button
              type="button"
              onClick={addPartLine}
              disabled={!selectedPartId}
              className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium ring-offset-background transition-colors hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              إضافة
            </button>
          </div>
          {partsLines.length > 0 && (
            <div className="space-y-1">
              {partsLines.map((line) => (
                <div key={line.sparePart.id} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-sm">
                  <span className="font-medium">{line.sparePart.name}</span>
                  <span className="text-muted-foreground">
                    {line.quantity} × {line.sparePart.unitCost.toFixed(2)} = {(line.quantity * line.sparePart.unitCost).toFixed(2)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPartsLines((prev) => prev.filter((l) => l.sparePart.id !== line.sparePart.id))}
                    className="text-xs text-red-600 hover:underline"
                  >
                    إزالة
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </FormDialog>

      {/* Start confirm: names the target + consequence; same mechanics (start with id only) */}
      <ConfirmDialog
        open={!!startTarget}
        onOpenChange={(open) => { if (!open) setStartTarget(null); }}
        title="بدء أمر العمل"
        description={startTarget ? `سيبدأ أمر العمل ${startTarget.workOrderNumber} (${startTarget.title}) على الأصل ${startTarget.assetName}. سينتقل إلى قيد التنفيذ.` : ''}
        confirmLabel="تأكيد البدء"
        onConfirm={() => { if (startTarget) startMutation.mutate(startTarget.id); setStartTarget(null); }}
        isLoading={startMutation.isPending}
      />

      {/* Cancel confirm: names the target + consequence; no reason input (cancel service takes id only) */}
      <ConfirmDialog
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title="إلغاء أمر العمل"
        description={cancelTarget ? `سيتم إلغاء أمر العمل ${cancelTarget.workOrderNumber} (${cancelTarget.title}) على الأصل ${cancelTarget.assetName}. لن يمكن تنفيذه بعد الإلغاء.` : ''}
        confirmLabel="تأكيد الإلغاء"
        variant="destructive"
        onConfirm={() => { if (cancelTarget) cancelMutation.mutate(cancelTarget.id); setCancelTarget(null); }}
        isLoading={cancelMutation.isPending}
      />
    </EntityPageLayout>
  );
}
