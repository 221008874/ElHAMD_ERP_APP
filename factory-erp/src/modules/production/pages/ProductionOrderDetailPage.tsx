import { useParams, useNavigate, Link } from 'react-router-dom';
import { useProductionOrderById, useStagesByOrder } from '../hooks/useProduction';
import { useProductList } from '../../../hooks/useProducts';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { StatusBadge } from '../../../components/data-display/StatusBadge';

const fmt = (v: number) => v.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function JournalEntryLink({ entryId, label }: { entryId?: string; label: string }) {
  if (!entryId) return <span className="text-muted-foreground">-</span>;
  return (
    <Link
      to={`/accounting/journal-entries/${entryId}`}
      className="font-mono text-xs text-primary hover:underline"
    >
      {label}: {entryId.slice(0, 8)} ←
    </Link>
  );
}

function CostRow({ label, actual, expected }: { label: string; actual: number; expected?: number }) {
  return (
    <tr className="border-b hover:bg-muted/30">
      <td className="px-3 py-2 font-medium">{label}</td>
      <td className="px-3 py-2 text-end font-mono">{fmt(actual)}</td>
      {expected !== undefined && <td className="px-3 py-2 text-end font-mono">{fmt(expected)}</td>}
    </tr>
  );
}

function VarianceBar({ variance }: { variance: number }) {
  const absV = Math.abs(variance);
  const maxDisplay = 5000;
  const widthPct = Math.min(100, (absV / maxDisplay) * 100);

  return (
    <div className="flex items-center gap-2">
      <div className="h-3 w-24 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${variance < 0 ? 'bg-green-500' : 'bg-red-500'}`}
          style={{ width: `${widthPct}%` }}
        />
      </div>
      <span className={`font-mono text-sm font-semibold ${variance < 0 ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
        {variance < 0 ? '-' : '+'}{fmt(absV)}
      </span>
    </div>
  );
}

export default function ProductionOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: order, isLoading: orderLoading } = useProductionOrderById(id ?? null);
  const { data: stages, isLoading: stagesLoading } = useStagesByOrder(id ?? null);
  const { data: productsData } = useProductList({ pageSize: 500 });

  if (orderLoading || stagesLoading) return <LoadingState />;
  if (!order) return <div className="p-8 text-center text-muted-foreground">أمر الإنتاج غير موجود</div>;

  const products = productsData?.data ?? [];
  const product = products.find((p) => p.id === order.productId);
  const productName = product?.name ?? 'غير معروف';
  const hasCosts = order.totalProductionCost != null && order.totalProductionCost > 0;
  const hasExpected = order.expectedProductionCost != null;
  const remaining = Math.max(0, order.quantity - order.producedQuantity);
  const progressPct = order.quantity > 0 ? Math.min(100, Math.round((order.producedQuantity / order.quantity) * 100)) : null;

  return (
    <EntityPageLayout
      title={`أمر الإنتاج ${order.orderNumber}`}
      description={productName}
      actions={
        <button
          onClick={() => navigate('/production/orders')}
          className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
        >
          العودة للأوامر
        </button>
      }
    >
      <div className="space-y-6">
        {/* Order Info */}
        <div className="rounded-lg border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">معلومات الأمر</h3>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">رقم الأمر</p>
              <p className="font-medium">{order.orderNumber}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الحالة</p>
              <StatusBadge status={order.status} />
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المنتج</p>
              <p className="font-medium" title={order.productId}>{productName}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الكمية المخططة</p>
              <p className="font-mono">{order.quantity}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">الكمية الفعلية</p>
              <p className="font-mono">{order.producedQuantity}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المتبقي</p>
              <p className="font-mono">{remaining}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">نسبة الإنجاز</p>
              <p className="font-mono">{progressPct != null ? `${progressPct}%` : '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">المسؤول</p>
              <p>{order.assignedTo ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">تاريخ البداية</p>
              <p>{order.startDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">تاريخ النهاية</p>
              <p>{order.endDate?.toDate().toLocaleDateString('ar-EG') ?? '-'}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">أنشئ بواسطة</p>
              <p>{order.createdBy}</p>
            </div>
          </div>
        </div>

        {/* Cost Breakdown */}
        {hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">تحليل التكاليف</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">البند</th>
                    <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الفعلي</th>
                    {hasExpected && (
                      <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المتوقع</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  <CostRow label="المواد" actual={order.totalMaterialCost ?? 0} expected={order.expectedMaterialCost} />
                  <CostRow label="الأجور" actual={order.totalLaborCost ?? 0} expected={order.expectedLaborCost} />
                  <CostRow label="النفقات العامة" actual={order.totalOverheadCost ?? 0} expected={order.expectedOverheadCost} />
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/50 font-semibold">
                    <td className="px-3 py-2">الإجمالي</td>
                    <td className="px-3 py-2 text-end font-mono">{fmt(order.totalProductionCost ?? 0)}</td>
                    {hasExpected && (
                      <td className="px-3 py-2 text-end font-mono">{fmt(order.expectedProductionCost ?? 0)}</td>
                    )}
                  </tr>
                  {order.unitCost != null && (
                    <tr className="bg-muted/50 font-semibold">
                      <td className="px-3 py-2">تكلفة الوحدة</td>
                      <td className="px-3 py-2 text-end font-mono" colSpan={hasExpected ? 2 : 1}>{fmt(order.unitCost)}</td>
                    </tr>
                  )}
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Planned Costs (visible before completion) */}
        {!hasCosts && hasExpected && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">التكاليف المتوقعة (قبل الإكمال)</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">البند</th>
                    <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">المتوقع</th>
                  </tr>
                </thead>
                <tbody>
                  <CostRow label="المواد" actual={order.expectedMaterialCost ?? 0} />
                  <CostRow label="الأجور" actual={order.expectedLaborCost ?? 0} />
                  <CostRow label="النفقات العامة" actual={order.expectedOverheadCost ?? 0} />
                </tbody>
                <tfoot>
                  <tr className="border-t-2 bg-muted/50 font-semibold">
                    <td className="px-3 py-2">الإجمالي المتوقع</td>
                    <td className="px-3 py-2 text-end font-mono">{fmt(order.expectedProductionCost ?? 0)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* Variance Analysis */}
        {hasCosts && order.productionVariance != null && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">تحليل الانحرافات</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-xs text-muted-foreground">الانحراف الكلي</p>
                <VarianceBar variance={order.productionVariance} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">اتجاه الانحراف</p>
                <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                  order.productionVariance < 0
                    ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300'
                    : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300'
                }`}>
                  {order.productionVariance < 0 ? 'مواتي (أدناه الميزانية)' : 'غير مواتي (فوق الميزانية)'}
                </span>
              </div>
            </div>
            {hasExpected && (
              <div className="mt-3 overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">البند</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">فعلي</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">متوقع</th>
                      <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">الانحراف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[
                      { label: 'المواد', actual: order.totalMaterialCost ?? 0, expected: order.expectedMaterialCost ?? 0 },
                      { label: 'الأجور', actual: order.totalLaborCost ?? 0, expected: order.expectedLaborCost ?? 0 },
                      { label: 'النفقات العامة', actual: order.totalOverheadCost ?? 0, expected: order.expectedOverheadCost ?? 0 },
                    ].map((row) => {
                      const variance = row.actual - row.expected;
                      return (
                        <tr key={row.label} className="border-b hover:bg-muted/30">
                          <td className="px-3 py-2 font-medium">{row.label}</td>
                          <td className="px-3 py-2 text-end font-mono">{fmt(row.actual)}</td>
                          <td className="px-3 py-2 text-end font-mono">{fmt(row.expected)}</td>
                          <td className={`px-3 py-2 text-end font-mono font-medium ${variance < 0 ? 'text-green-700' : variance > 0 ? 'text-red-600' : ''}`}>
                            {variance < 0 ? '-' : ''}{fmt(Math.abs(variance))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Production Stages */}
        {stages && stages.length > 0 && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">مراحل الإنتاج</h3>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50">
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الم رقم</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الاسم</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">مركز العمل</th>
                    <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                    <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">وقت التشغيل</th>
                    <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">كمية مكتملة</th>
                  </tr>
                </thead>
                <tbody>
                  {stages.map((stage) => (
                    <tr key={stage.id} className="border-b hover:bg-muted/30">
                      <td className="px-3 py-2 font-mono">{stage.stepNumber}</td>
                      <td className="px-3 py-2">{stage.name}</td>
                      <td className="px-3 py-2">{stage.workCenterName ?? stage.workCenterId}</td>
                      <td className="px-3 py-2"><StatusBadge status={stage.status} /></td>
                      <td className="px-3 py-2 text-end font-mono">{stage.actualRunTimeMinutes != null ? `${stage.actualRunTimeMinutes} د` : '-'}</td>
                      <td className="px-3 py-2 text-end font-mono">{stage.quantityCompleted}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Journal Entries */}
        {hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <h3 className="mb-3 text-sm font-semibold text-muted-foreground">entries الدفتر اليومي</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال المواد (WIP / المخزون)</p>
                <JournalEntryLink entryId={order.materialIssueEntryId} label="MO" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال الأجور (WIP / تصفية التصنيع)</p>
                <JournalEntryLink entryId={order.laborEntryId} label="LA" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال النفقات العامة (WIP / التصنيع)</p>
                <JournalEntryLink entryId={order.overheadEntryId} label="OH" />
              </div>
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground mb-1">إدخال التسليم (مصنع / WIP)</p>
                <JournalEntryLink entryId={order.completionEntryId} label="FG" />
              </div>
              {order.varianceEntryId && (
                <div className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground mb-1">إدخال الانحراف (الانحرافات)</p>
                  <JournalEntryLink entryId={order.varianceEntryId} label="VA" />
                </div>
              )}
            </div>
          </div>
        )}

        {!hasCosts && (
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm text-muted-foreground text-center">
              لا توجد بيانات تكاليف متاحة. يتم حساب التكاليف عند إكمال أمر الإنتاج.
            </p>
          </div>
        )}
      </div>
    </EntityPageLayout>
  );
}
