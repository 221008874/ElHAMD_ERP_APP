import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMrpDashboard, useMrpRuns, useMrpResults, useMrpPlannedOrders, useRunMrp, useApprovePlannedOrder, useCancelPlannedOrder, useConvertToRequisition } from '../hooks/useMrp';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import type { MrpRun, MrpResult, MrpPlannedOrder } from '../../../types/firebase';
import { getMrpWarehouseLabel } from '../../../types/firebase/mrp';
import { useWarehousesMap } from '../../../hooks/useReferenceData';
import { warehouseOption } from '../../../lib/selectLabels';
import { useToast } from '../../../components/feedback/toast/Toast';

/**
 * Run-scope dialog. Mounted ONLY while open so its warehouse query never
 * runs on page load (and never affects the read-only dashboard queries).
 */
function MrpRunDialog({
  onClose,
  onRun,
  isRunning,
}: {
  onClose: () => void;
  onRun: (scope?: { warehouseId: string; warehouseName: string }) => void;
  isRunning: boolean;
}) {
  const warehousesMap = useWarehousesMap();
  const [warehouseId, setWarehouseId] = useState('');
  const options = useMemo(
    () => [...warehousesMap.entries()].map(([id, w]) => warehouseOption({ id, code: w.code, name: w.name })),
    [warehousesMap],
  );
  const selected = options.find((o) => o.value === warehouseId);

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title="تشغيل MRP"
      description="حساب خطة المتطلبات من أوامر الإنتاج المفتوحة ومصادر الطلب الأخرى."
      confirmLabel="تشغيل"
      isLoading={isRunning}
      confirmDisabled={warehouseId !== '' && !selected}
      onConfirm={() => {
        if (!selected) {
          onRun(undefined);
        } else {
          onRun({ warehouseId: selected.value, warehouseName: selected.label });
        }
      }}
    >
      <label htmlFor="mrp-scope-warehouse" className="mb-1 block text-sm font-medium">
        نطاق المستودع (اختياري)
      </label>
      <select
        id="mrp-scope-warehouse"
        value={warehouseId}
        onChange={(e) => setWarehouseId(e.target.value)}
        disabled={isRunning}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      >
        <option value="">كل المستودعات</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.code ? `${o.label} · ${o.code}` : o.label}
          </option>
        ))}
      </select>
      <p className="mt-2 text-xs text-muted-foreground">
        عند اختيار مستودع تُحسب الكميات المتوفرة والصافية مقابل رصيد ذلك المستودع فقط، ويُعرض النطاق على كل صف مخطط. اتركه فارغًا لحساب الإجمالي عبر كل المستودعات كما قبل.
      </p>
    </ConfirmDialog>
  );
}

export default function MrpDashboardPage() {
  const { hasPermission } = useAuthStore();
  const canWrite = hasPermission('production:write');
  const canProcure = hasPermission('procurement:write');

  const { data: summary, isLoading: summaryLoading } = useMrpDashboard();
  const { data: runs, isLoading: runsLoading } = useMrpRuns();
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const { data: results, isLoading: resultsLoading } = useMrpResults(selectedRunId ?? '');
  const { data: plannedOrders, isLoading: plannedLoading } = useMrpPlannedOrders(selectedRunId ?? '');

  const runMrpMutation = useRunMrp();
  const approveMutation = useApprovePlannedOrder();
  const cancelMutation = useCancelPlannedOrder();
  const convertMutation = useConvertToRequisition();
  const { toast } = useToast();
  const fmtCurrency = useFormatCurrency();
  const [confirm, setConfirm] = useState<{ kind: 'approve' | 'convert' | 'cancel'; order: MrpPlannedOrder } | null>(null);
  const [runDialogOpen, setRunDialogOpen] = useState(false);

  const formatPlannedTarget = (po: MrpPlannedOrder) =>
    `${po.orderNumber} — ${po.productName} (${po.productCode}) — الكمية ${po.quantity} ${po.unit} — التكلفة الإجمالية ${fmtCurrency(po.totalCost)} — مدة التسليم ${po.leadTimeDays} يوم — مطلوب بحلول ${new Date(po.requiredByDate.seconds * 1000).toLocaleDateString()}${getMrpWarehouseLabel(po) ? ` — المستودع ${getMrpWarehouseLabel(po)}` : ''}`;

  const confirmCopy = confirm
    ? confirm.kind === 'approve'
      ? {
          title: 'تأكيد الموافقة على الأمر المخطط',
          description: `الموافقة على ${formatPlannedTarget(confirm.order)}؟ ستتغير الحالة إلى «موافق عليه» ولن يُنشأ طلب شراء تلقائيًا.`,
          confirmLabel: 'موافقة',
          variant: 'default' as const,
        }
      : confirm.kind === 'convert'
        ? {
            title: 'تأكيد التحويل إلى طلب شراء',
            description: `تحويل ${formatPlannedTarget(confirm.order)} إلى طلب شراء؟ سيُنشأ طلب شراء بالكمية والتكلفة أعلاه وستتغير الحالة إلى «محول إلى طلب شراء».`,
            confirmLabel: 'تحويل إلى طلب شراء',
            variant: 'default' as const,
          }
        : {
            title: 'تأكيد إلغاء الأمر المخطط',
            description: `إلغاء ${formatPlannedTarget(confirm.order)}؟ سيُحول الأمر إلى «ملغي» ولن يمكن تحويله إلى طلب شراء بعد ذلك.`,
            confirmLabel: 'تأكيد الإلغاء',
            variant: 'destructive' as const,
          }
    : null;

  const dispositionLabel: Record<string, string> = {
    planned: 'مخطط',
    ordered: 'تم الطلب',
    fulfilled: 'مُلبّى',
    ignored: 'مُتجاهَل',
  };

  const handleRunMrp = async (scope?: { warehouseId: string; warehouseName: string }) => {
    try {
      await runMrpMutation.mutateAsync(scope ? { warehouseId: scope.warehouseId, warehouseName: scope.warehouseName } : undefined);
      setRunDialogOpen(false);
      toast({ type: 'success', title: 'اكتمل التشغيل', description: 'تم حساب خطة المتطلبات.' });
    } catch (err) {
      toast({ type: 'error', title: 'خطأ', description: err instanceof Error ? err.message : 'فشل تشغيل MRP.' });
    }
  };

  return (
    <EntityPageLayout
      title="لوحة التحكم - تخطيط المتطلبات"
      description="تخطيط متطلبات المواد — حساب احتياجات المواد من أوامر الإنتاج"
      actions={
        canWrite && (
          <button
            onClick={() => setRunDialogOpen(true)}
            disabled={runMrpMutation.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {runMrpMutation.isPending ? 'جاري تشغيل MRP...' : 'تشغيل MRP'}
          </button>
        )
      }
    >
      {runDialogOpen && (
        <MrpRunDialog
          onClose={() => setRunDialogOpen(false)}
          onRun={handleRunMrp}
          isRunning={runMrpMutation.isPending}
        />
      )}
      <div className="space-y-6">
        {/* Summary Cards */}
        {summaryLoading ? (
          <LoadingState />
        ) : summary && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">آخر تشغيل</p>
              <p className="mt-1 text-2xl font-bold text-blue-600 dark:text-blue-400">
                {summary.lastRunAt
                  ? new Date(summary.lastRunAt.seconds * 1000).toLocaleDateString()
                  : 'Never'}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">أوامر مخططة معلقة</p>
              <p className="mt-1 text-2xl font-bold text-amber-700 dark:text-amber-400">
                {summary.pendingPlannedOrders}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">تكلفة النقص الإجمالية</p>
              <p className="mt-1 text-2xl font-bold text-red-600 dark:text-red-400">
                {fmtCurrency(summary.totalShortageCost)}
              </p>
            </div>
            <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-sm">
              <p className="text-sm text-muted-foreground">عناصر مخزون منخفض</p>
              <p className="mt-1 text-2xl font-bold text-purple-600 dark:text-purple-400">
                {summary.lowStockItems}
              </p>
            </div>
          </div>
        )}

        {/* Run History */}
        <div>
          <h3 className="mb-3 text-lg font-semibold">سجل تشغيل MRP</h3>
          {runsLoading ? (
            <LoadingState />
          ) : runs && runs.length > 0 ? (
            <div className="rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم التشغيل</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">النطاق</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">الأوامر</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">المكونات</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">النقص</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">أوامر مخططة</th>
                    <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((run: MrpRun) => (
                    <tr
                      key={run.id}
                      className={`border-b hover:bg-muted/50 cursor-pointer ${selectedRunId === run.id ? 'bg-muted/30' : ''}`}
                      onClick={() => setSelectedRunId(run.id)}
                    >
                      <td className="px-4 py-2 font-medium">{run.runNumber}</td>
                      <td className="px-4 py-2">
                        <StatusBadge status={run.status} />
                      </td>
                      <td className="px-4 py-2">{getMrpWarehouseLabel(run) ?? 'كل المستودعات'}</td>
                      <td className="px-4 py-2">{run.productionOrdersProcessed}</td>
                      <td className="px-4 py-2">{run.componentsAnalyzed}</td>
                      <td className="px-4 py-2">
                        <span className={run.shortagesFound > 0 ? 'text-red-600 font-medium' : ''}>
                          {run.shortagesFound}
                        </span>
                      </td>
                      <td className="px-4 py-2">{run.plannedOrdersGenerated}</td>
                      <td className="px-4 py-2">
                        <button
                          onClick={(e) => { e.stopPropagation(); setSelectedRunId(run.id); }}
                          className="text-xs text-blue-600 hover:underline"
                        >
                          عرض التفاصيل
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">لا توجد تشغيلات MRP بعد. انقر "تشغيل MRP" للبدء.</p>
          )}
        </div>

        {/* Selected Run Details */}
        {selectedRunId && (
          <div className="space-y-6">
            {(() => {
              const selectedRun = runs?.find((r: MrpRun) => r.id === selectedRunId);
              const scopeLabel = selectedRun ? getMrpWarehouseLabel(selectedRun) : null;
              return scopeLabel ? (
                <p className="rounded-md border bg-muted/40 px-4 py-2 text-sm text-muted-foreground">
                  نطاق التشغيل: {scopeLabel} — حُسبت الكميات المتوفرة والصافية مقابل رصيد هذا المستودع فقط.
                </p>
              ) : null;
            })()}
            {/* Results (Component Requirements) */}
            <div>
              <h3 className="mb-3 text-lg font-semibold">متطلبات المكونات</h3>
              {resultsLoading ? (
                <LoadingState />
              ) : results && results.length > 0 ? (
                <>
                <div className="rounded-lg border overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المكون</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاحتياج الإجمالي</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المتوفر</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاحتياج الصافي</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية المقترحة</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة الوحدة (من BOM)</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">مهلة التوريد</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة النقص</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r: MrpResult) => (
                        <tr key={r.id} className="border-b hover:bg-muted/50">
                          <td className="px-4 py-2">
                            <div>
                              <span className="font-medium">{r.productName || r.productCode}</span>
                              {r.productName ? (
                                <span className="me-2 text-muted-foreground">{r.productCode}</span>
                              ) : null}
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              أمر الإنتاج:{' '}
                              {r.productionOrderId ? (
                                <Link to={`/production/orders/${r.productionOrderId}`} className="text-primary hover:underline">{r.orderNumber}</Link>
                              ) : (
                                <span>{r.orderNumber}</span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2 text-start">{r.grossRequirement.toFixed(1)} {r.unit}</td>
                          <td className="px-4 py-2 text-start">
                            <Link to={`/inventory/stock-levels?productId=${r.productId}`} className="text-primary hover:underline">{r.availableStock.toFixed(1)} {r.unit}</Link>
                          </td>
                          <td className="px-4 py-2 text-start font-medium">
                            <span className={r.netRequirement > 0 ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-400'}>
                              {r.netRequirement.toFixed(1)} {r.unit}
                            </span>
                          </td>
                          <td className="px-4 py-2 text-start">{r.suggestedOrderQuantity} {r.unit}</td>
                          <td className="px-4 py-2 text-start" title="سعر الوحدة من قائمة المواد (BOM)">{fmtCurrency(r.unitCost)}</td>
                          <td className="px-4 py-2 text-start">{r.leadTimeDays} يوم</td>
                          <td className="px-4 py-2 text-start">
                            {r.shortageCost > 0
                              ? fmtCurrency(r.shortageCost)
                              : '-'}
                          </td>
                          <td className="px-4 py-2">
                            <StatusBadge status={r.disposition} />
                            <span className="ms-1 text-xs text-muted-foreground">({dispositionLabel[r.disposition] ?? r.disposition})</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">الحالة: مخطط = بانتظار الشراء • تم الطلب = أُدرج في أمر مخطط • مُلبّى = تم تأمين الكمية • مُتجاهَل = مستبعد من الخطة.</p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">لا توجد نتائج مكونات لهذا التشغيل.</p>
              )}
            </div>

            {/* Planned Orders */}
            <div>
              <h3 className="mb-3 text-lg font-semibold">أوامر الشراء المخططة</h3>
              {plannedLoading ? (
                <LoadingState />
              ) : plannedOrders && plannedOrders.length > 0 ? (
                <div className="rounded-lg border overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">رقم الأمر</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المنتج</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المورد</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المستودع</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة الوحدة</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">التكلفة الإجمالية</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">مدة التسليم</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">مطلوب بحلول</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">طلب الشراء</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plannedOrders.map((po: MrpPlannedOrder) => (
                        <tr key={po.id} className="border-b hover:bg-muted/50">
                          <td className="px-4 py-2 font-medium">
                            <div>{po.orderNumber}</div>
                            {po.sourceOrderIds.length > 0 && (
                              <div className="mt-0.5 text-xs font-normal text-muted-foreground">
                                أوامر المصدر ({po.sourceOrderIds.length}):{' '}
                                {po.sourceOrderIds.map((id, i) => (
                                  <span key={id}>
                                    {i > 0 && '، '}
                                    <Link to={`/production/orders/${id}`} title={id} className="text-primary hover:underline">أمر {i + 1}</Link>
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <div>
                              <span className="font-medium">{po.productName}</span>
                              <span className="me-2 text-muted-foreground">{po.productCode}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2" title={po.supplierId ?? ''}>{po.supplierName ?? '—'}</td>
                          <td className="px-4 py-2">{getMrpWarehouseLabel(po) ?? '—'}</td>
                          <td className="px-4 py-2 text-start">{po.quantity} {po.unit}</td>
                          <td className="px-4 py-2 text-start">{fmtCurrency(po.unitCost)}</td>
                          <td className="px-4 py-2 text-start font-medium">
                            {fmtCurrency(po.totalCost)}
                          </td>
                          <td className="px-4 py-2">{po.leadTimeDays} يوم</td>
                          <td className="px-4 py-2">
                            {new Date(po.requiredByDate.seconds * 1000).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-2">
                            <StatusBadge status={po.status} />
                          </td>
                          <td className="px-4 py-2">
                            {po.prNumber && po.purchaseRequisitionId ? (
                              <Link to={`/procurement/requisitions?search=${encodeURIComponent(po.prNumber)}`} className="text-primary hover:underline text-xs">{po.prNumber}</Link>
                            ) : (
                              <span className="text-muted-foreground text-xs">-</span>
                            )}
                          </td>
                          <td className="px-4 py-2">
                            {po.status === 'pending' && (
                              <div className="flex gap-2">
                                {canProcure && (
                                  <>
                                    <button
                                      onClick={() => setConfirm({ kind: 'approve', order: po })}
                                      disabled={approveMutation.isPending}
                                      className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                                    >
                                       موافقة
                                    </button>
                                    <button
                                      onClick={() => setConfirm({ kind: 'convert', order: po })}
                                      disabled={convertMutation.isPending}
                                      className="text-xs text-blue-600 hover:underline disabled:opacity-50"
                                    >
                                       تحويل إلى طلب شراء
                                    </button>
                                  </>
                                )}
                                <button
                                  onClick={() => setConfirm({ kind: 'cancel', order: po })}
                                  disabled={cancelMutation.isPending}
                                  className="text-xs text-red-600 hover:underline disabled:opacity-50"
                                >
                                   إلغاء
                                </button>
                              </div>
                            )}
                            {po.status === 'approved' && canProcure && (
                              <button
                                onClick={() => setConfirm({ kind: 'convert', order: po })}
                                disabled={convertMutation.isPending}
                                className="text-xs text-blue-600 hover:underline disabled:opacity-50"
                              >
                                 تحويل إلى طلب شراء
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">لا توجد أوامر مخططة لهذا التشغيل.</p>
              )}
            </div>
          </div>
        )}
      </div>
      {confirm && confirmCopy && (
        <ConfirmDialog
          open
          onOpenChange={() => setConfirm(null)}
          title={confirmCopy.title}
          description={confirmCopy.description}
          confirmLabel={confirmCopy.confirmLabel}
          variant={confirmCopy.variant}
          isLoading={
            confirm.kind === 'approve'
              ? approveMutation.isPending
              : confirm.kind === 'convert'
                ? convertMutation.isPending
                : cancelMutation.isPending
          }
          onConfirm={() => {
            if (confirm.kind === 'approve') approveMutation.mutate(confirm.order.id);
            else if (confirm.kind === 'convert') convertMutation.mutate(confirm.order.id);
            else cancelMutation.mutate(confirm.order.id);
            setConfirm(null);
          }}
        />
      )}
    </EntityPageLayout>
  );
}
