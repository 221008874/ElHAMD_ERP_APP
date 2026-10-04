import { useMemo, useState } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useProcurementDashboard, usePurchaseOrderList, useGoodsReceiptList } from '../hooks/useProcurement';
import { useNcrList, useInspectionList } from '../../quality/hooks/useQuality';
import {
  OPEN_PO_STATUSES,
  findNcrBlockedGrs,
  findQualityHolds,
  findPutAwayShortfalls,
  findOverduePOs,
  totalPutAwayRemaining,
} from '../lib/dashboardAlerts';
import { ProcurementSummaryCards } from '../components/ProcurementSummaryCards';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import { useNavigate } from 'react-router-dom';

export default function ProcurementDashboardPage() {
  const { hasPermission } = useAuthStore();
  const navigate = useNavigate();
  const fmtCurrency = useFormatCurrency();
  const { data: summary, isLoading, error: summaryError, refetch: refetchSummary } = useProcurementDashboard();
  // DISPLAY ONLY: read-only sums over loaded POs (no service/logic change).
  const { data: poData, isLoading: poLoading, error: poError } = usePurchaseOrderList({ pageSize: 200 });
  // DISPLAY ONLY: alert reads (list queries only — no mutation/service change).
  // GRs back both the NCR-blocked and the put-away cards (one shared read);
  // NCRs/inspections come from the existing quality list reads.
  const { data: grData, isLoading: grLoading, error: grError } = useGoodsReceiptList({ pageSize: 200 });
  const { data: ncrData, isLoading: ncrLoading, error: ncrError } = useNcrList({ limit: 200 });
  const { data: inspectionData, isLoading: inspectionLoading, error: inspectionError } = useInspectionList({ limit: 200 });
  // A failed read must never render as a measured zero: a manager would read
  // "nothing is overdue" / "no blocked receipts" when the data was never retrieved.
  const loadError = summaryError ?? poError ?? grError ?? ncrError ?? inspectionError ?? null;

  const canWrite = hasPermission('procurement:write');
  const canApprove = hasPermission('procurement:approve');

  const [now] = useState(() => Date.now());
  const amounts = useMemo(() => {
    const open = (poData?.data ?? []).filter((po) => OPEN_PO_STATUSES.includes(po.status));
    const openValue = open.reduce((s, po) => s + (po.total ?? 0), 0);
    // Same rule as before (open + past expectedDelivery), via the shared helper.
    const overdue = findOverduePOs(open, now);
    const overdueValue = overdue.reduce((s, po) => s + (po.total ?? 0), 0);
    return { openValue, overdueCount: overdue.length, overdueValue };
  }, [poData?.data, now]);

  // DISPLAY ONLY: quality/put-away alerts over the loaded windows (same
  // 200-row convention as the PO sums above — counts reflect loaded rows).
  const alerts = useMemo(() => {
    const blocked = findNcrBlockedGrs(grData?.data ?? [], ncrData ?? []);
    const holds = findQualityHolds(inspectionData ?? []);
    const shortfalls = findPutAwayShortfalls(grData?.data ?? []);
    return {
      blocked,
      holds,
      shortfalls,
      shortfallUnits: totalPutAwayRemaining(shortfalls),
    };
  }, [grData?.data, ncrData, inspectionData]);

  return (
    <EntityPageLayout
      title="لوحة التحكم - المشتريات"
      description="نظرة عامة على طلبات الشراء والأوامر والاستلامات"
      actions={
        canWrite && (
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => navigate('/procurement/requisitions')}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              عرض الطلبات
            </button>
            {canApprove && (
              <button
                onClick={() => navigate('/procurement/purchase-orders')}
                className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
              >
                عرض أوامر الشراء
              </button>
            )}
          </div>
        )
      }
    >
      <div className="space-y-6">
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <span>
              تعذّر تحميل بيانات لوحة المشتريات. الأرقام أدناه غير محدّثة ولا تعبّر عن
              حالة أوامر الشراء الفعلية.
            </span>
            <button
              type="button"
              onClick={() => void refetchSummary()}
              className="rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              إعادة المحاولة
            </button>
          </div>
        )}
        <ProcurementSummaryCards summary={summary} isLoading={isLoading} />
        {/*
          `grid-cols-1 sm:grid-cols-3` for THREE cards (audit B34/B35/B59).
          - `grid-cols-2` at 320px gave 69px tracks, so a `text-2xl`
            `fmtCurrency(1234567.89)` (~150px) ran straight through the card border.
          - `sm:grid-cols-3` was ALSO wrong for three cards: it left the third one
            alone on row 2 with two empty slots beside it. Three columns divides
            three cards evenly, so the single-row `sm` layout is the correct one
            and no content had to be added to make it work.
          The figures themselves drop to `text-xl` below `sm` and carry
          `tabular-nums break-words` so digits line up and never overflow.
        */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="إجمالي قيمة أوامر الشراء المفتوحة (معتمدة/مرسلة/مستلمة جزئياً)"
            className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">قيمة الأوامر المفتوحة</p>
            <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-emerald-700 dark:text-emerald-400">
              {poLoading || loadError ? '…' : fmtCurrency(amounts.openValue)}
            </p>
          </button>
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="أوامر مفتوحة تجاوزت تاريخ التسليم المتوقع"
            className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">أوامر متأخرة التسليم</p>
            <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-red-600 dark:text-red-400">
              {poLoading || loadError ? '…' : amounts.overdueCount}
            </p>
          </button>
          <button
            type="button"
            onClick={() => navigate('/procurement/purchase-orders')}
            title="قيمة الأوامر المتأخرة"
            className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
          >
            <p className="text-sm text-muted-foreground">قيمة المتأخرات</p>
            <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-amber-700 dark:text-amber-400">
              {poLoading || loadError ? '…' : fmtCurrency(amounts.overdueValue)}
            </p>
          </button>
        </div>
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">تنبيهات الجودة والتسكين</h3>
          {/* Same three-cards / three-columns rebalancing as the row above. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => navigate('/procurement/goods-receipts')}
              title="استلامات مرحّلة عليها تقارير عدم مطابقة مفتوحة — تحتاج تصرفاً (إرجاع للمورد / معالجة). القائمة تعرض شارة عدم مطابقة لكل استلام."
              className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
            >
              <p className="text-sm text-muted-foreground">استلامات محجوبة بتقرير عدم مطابقة</p>
              <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-red-600 dark:text-red-400">
                {grLoading || ncrLoading ? '…' : alerts.blocked.length}
              </p>
            </button>
            <button
              type="button"
              onClick={() => navigate('/quality/inspections')}
              title="فحوصات مكتملة بنتيجة رفض أو مشروط، أو بكمية محتجزة."
              className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
            >
              <p className="text-sm text-muted-foreground">فحوصات محتجزة</p>
              <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-amber-700 dark:text-amber-400">
                {inspectionLoading ? '…' : alerts.holds.length}
              </p>
            </button>
            <button
              type="button"
              onClick={() => navigate('/procurement/goods-receipts')}
              title="استلامات مرحّلة لم يُستكمل تسكين أصنافها في البنات (الكمية المستلمة ناقص المُسكّن)."
              className="rounded-lg border bg-card p-4 text-start text-card-foreground shadow-sm transition-colors hover:bg-accent"
            >
              <p className="text-sm text-muted-foreground">باقي التسكين</p>
              <p className="mt-1 break-words text-xl font-bold tabular-nums sm:text-2xl text-blue-700 dark:text-blue-400">
                {grLoading ? '…' : alerts.shortfalls.length}
              </p>
              {!grLoading && alerts.shortfalls.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">وحدات متبقية: {alerts.shortfallUnits}</p>
              )}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            بطاقة التأخير الرابعة (أوامر متأخرة التسليم) معروضة أعلاه ضمن بطاقات القيم.
          </p>
          <p className="text-xs text-muted-foreground">
            الأعداد والقيم محسوبة من أحدث 200 سجل محمّل — افتح القوائم للأرقام الكاملة.
          </p>
        </div>
      </div>
    </EntityPageLayout>
  );
}
