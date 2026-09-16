import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMrpDashboard, useMrpRuns, useMrpResults, useMrpPlannedOrders, useRunMrp, useApprovePlannedOrder, useCancelPlannedOrder, useConvertToRequisition } from '../hooks/useMrp';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { useAuthStore } from '../../../stores/authStore';
import type { MrpRun, MrpResult, MrpPlannedOrder } from '../../../types/firebase';
import { useToast } from '../../../components/feedback/toast/Toast';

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

  const handleRunMrp = async () => {
    try {
      await runMrpMutation.mutateAsync();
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
            onClick={handleRunMrp}
            disabled={runMrpMutation.isPending}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {runMrpMutation.isPending ? 'جاري تشغيل MRP...' : 'تشغيل MRP'}
          </button>
        )
      }
    >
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
                {summary.totalShortageCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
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
            {/* Results (Component Requirements) */}
            <div>
              <h3 className="mb-3 text-lg font-semibold">متطلبات المكونات</h3>
              {resultsLoading ? (
                <LoadingState />
              ) : results && results.length > 0 ? (
                <div className="rounded-lg border overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b">
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المكون</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاحتياج الإجمالي</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">المتوفر</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الاحتياج الصافي</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الكمية المقترحة</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">تكلفة النقص</th>
                        <th className="px-4 py-2 text-start font-medium text-muted-foreground">الحالة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r: MrpResult) => (
                        <tr key={r.id} className="border-b hover:bg-muted/50">
                          <td className="px-4 py-2">
                            <div>
                              {r.productionOrderId ? (
                                <Link to={`/production/orders/${r.productionOrderId}`} className="font-medium text-primary hover:underline">{r.orderNumber}</Link>
                              ) : (
                                <span className="font-medium">{r.orderNumber}</span>
                              )}
                              <span className="me-2 text-muted-foreground">{r.productCode}</span>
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
                          <td className="px-4 py-2 text-start">
                            {r.shortageCost > 0
                              ? r.shortageCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                              : '-'}
                          </td>
                          <td className="px-4 py-2">
                            <StatusBadge status={r.disposition} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                            {po.sourceOrderIds.length > 0 ? (
                              <Link to={`/production/orders/${po.sourceOrderIds[0]}`} className="text-primary hover:underline">{po.orderNumber}</Link>
                            ) : (
                              po.orderNumber
                            )}
                          </td>
                          <td className="px-4 py-2">
                            <div>
                              <span className="font-medium">{po.productName}</span>
                              <span className="me-2 text-muted-foreground">{po.productCode}</span>
                            </div>
                          </td>
                          <td className="px-4 py-2 text-start">{po.quantity} {po.unit}</td>
                          <td className="px-4 py-2 text-start">{po.unitCost.toLocaleString()}</td>
                          <td className="px-4 py-2 text-start font-medium">
                            {po.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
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
                              <Link to="/procurement/requisitions" className="text-primary hover:underline text-xs">{po.prNumber}</Link>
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
                                      onClick={() => approveMutation.mutate(po.id)}
                                      disabled={approveMutation.isPending}
                                      className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50"
                                    >
                                       موافقة
                                    </button>
                                    <button
                                      onClick={() => convertMutation.mutate(po.id)}
                                      disabled={convertMutation.isPending}
                                      className="text-xs text-blue-600 hover:underline disabled:opacity-50"
                                    >
                                       تحويل إلى طلب شراء
                                    </button>
                                  </>
                                )}
                                <button
                                  onClick={() => cancelMutation.mutate(po.id)}
                                  disabled={cancelMutation.isPending}
                                  className="text-xs text-red-600 hover:underline disabled:opacity-50"
                                >
                                   إلغاء
                                </button>
                              </div>
                            )}
                            {po.status === 'approved' && canProcure && (
                              <button
                                onClick={() => convertMutation.mutate(po.id)}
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
    </EntityPageLayout>
  );
}
