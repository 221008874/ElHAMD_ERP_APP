import { useState } from 'react';
import { useLotList, useOrdersByLot, useCreateLot, useStartLot, useCompleteLot, useCancelLot } from '../hooks/useProduction';
import { toUserMessage } from '../../../lib/errorMessages';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { LoadingState } from '../../../components/feedback/LoadingState';
import { TextField, TextAreaField } from '../../../components/forms';
import { Link } from 'react-router-dom';
import type { ProductionLot } from '../../../types/firebase/production_lots';

const LOT_STATUS_STYLES: Record<ProductionLot['status'], string> = {
  planned: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300',
  in_progress: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  cancelled: 'bg-muted text-muted-foreground',
};

const LOT_STATUS_LABELS: Record<ProductionLot['status'], string> = {
  planned: 'مخطط',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتملة',
  cancelled: 'ملغاة',
};

function LotComponentLines({ lines, title }: { lines: Array<{ productId: string; productName: string; unit: string; quantity: number }>; title: string }) {
  if (!lines || lines.length === 0) return <p className="text-xs text-muted-foreground">{title}: —</p>;
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{title}:</p>
      <ul className="mt-0.5 space-y-0.5 text-sm">
        {lines.map((line) => (
          <li key={line.productId} className="flex items-center justify-between gap-2">
            <span>{line.productName || line.productId}</span>
            <bdi dir="ltr" className="font-mono tabular-nums">
              {Math.round(line.quantity * 1e4) / 1e4} {line.unit}
            </bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface CreateLotDialogProps {
  open: boolean;
  onClose: () => void;
}

function CreateLotDialog({ open, onClose }: CreateLotDialogProps) {
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const createLot = useCreateLot();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-lg bg-background p-5 shadow-lg">
        <h2 className="mb-4 text-lg font-semibold">تشغيلة إنتاج جديدة</h2>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            try {
              await createLot.mutateAsync({ name, notes: notes || undefined });
              setName('');
              setNotes('');
              onClose();
            } catch (err) {
              setError(toUserMessage(err, { fallback: 'تعذر إنشاء التشغيلة' }));
            }
          }}
        >
          <TextField
            label="اسم التشغيلة"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <TextAreaField
            label="ملاحظات (ماكينة، وردية، مرجع)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            تُنشأ التشغيلة كقشرة تخطيط. أضف أوامر الإنتاج (أحجام التعبئة) منها، ثم ابدأ التشغيلة لتسجيل الأوزان المُدخلة فعلياً في الماكينة.
          </p>
          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded-md border px-3 py-1.5 text-sm">إلغاء</button>
            <button
              type="submit"
              disabled={createLot.isPending || !name.trim()}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {createLot.isPending ? 'جاري الحفظ...' : 'حفظ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface LotDetailDialogProps {
  lot: ProductionLot;
  onClose: () => void;
}

function LotDetailDialog({ lot, onClose }: LotDetailDialogProps) {
  const { data: orders, isLoading } = useOrdersByLot(lot.id);
  const startLot = useStartLot();
  const completeLot = useCompleteLot();
  const cancelLot = useCancelLot();
  const [cancelReason, setCancelReason] = useState('');
  const [issuedText, setIssuedText] = useState('');
  const [error, setError] = useState('');

  const planned = lot.plannedQuantities ?? [];
  const issued = lot.issuedQuantities ?? [];

  const recordStart = async () => {
    setError('');
    let issuedQuantities: ProductionLot['issuedQuantities'] | undefined;
    if (issuedText.trim()) {
      // One line per component: `الكمية | اسم الصنف` — the operator copies from
      // the mix sheet. A name that matches no planned component is refused by
      // mapping it to itself (the service then normalizes it as its own row).
      issuedQuantities = issuedText
        .split('\n')
        .map((raw) => raw.trim())
        .filter(Boolean)
        .map((raw) => {
          const [qtyPart = '', ...rest] = raw.split('|');
          const namePart = rest.join('|').trim();
          const plannedLine = planned.find((p) => (p.productName || p.productId) === namePart);
          const productId = plannedLine?.productId ?? namePart;
          return {
            productId,
            productName: namePart || plannedLine?.productName || productId,
            unit: plannedLine?.unit ?? '',
            quantity: Number(qtyPart.trim()),
          };
        })
        .filter((line) => Number.isFinite(line.quantity) && line.productId);
    }
    try {
      await startLot.mutateAsync({ id: lot.id, issuedQuantities });
      onClose();
    } catch (e) {
      setError(toUserMessage(e, { fallback: 'تعذر بدء التشغيلة' }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-lg bg-background p-5 shadow-lg">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">
              <bdi dir="ltr" className="font-mono">{lot.lotNumber}</bdi> — {lot.name}
            </h2>
            <p className="text-sm text-muted-foreground">
              {LOT_STATUS_LABELS[lot.status]} · {lot.orderCount} أمر · إجمالي كمية التعبئة{' '}
              <bdi dir="ltr" className="font-mono">{lot.totalOrderQuantity}</bdi>
            </p>
            {lot.notes && <p className="mt-1 text-sm text-muted-foreground">{lot.notes}</p>}
          </div>
          <button onClick={onClose} className="rounded-md border px-3 py-1.5 text-sm">إغلاق</button>
        </div>

        <div className="mb-4 rounded-md border bg-muted/30 p-3">
          <LotComponentLines lines={planned} title="المطلوب المخطط (Σ أوامر الأعضاء)" />
          {issued.length > 0 && (
            <div className="mt-3">
              <LotComponentLines lines={issued} title="الأوزان المرحّلة (تنقص مع كل إتمام أمر)" />
            </div>
          )}
        </div>

        {lot.status === 'planned' && (
          <div className="mb-4 rounded-md border p-3">
            <p className="mb-2 text-sm font-medium">
              بدء التشغيلة — تسجيل الأوزان المُدخلة (اختياري، لكل سطر: <bdi dir="ltr">الكمية | اسم الصنف</bdi>)
            </p>
            <TextAreaField
              label="الأوزان الفعلية"
              value={issuedText}
              onChange={(e) => setIssuedText(e.target.value)}
            />
            <p className="mt-1 text-xs text-muted-foreground">اتركها فارغة لتسجيل الأوزان المخططة كما هي.</p>
            <button
              onClick={recordStart}
              disabled={startLot.isPending}
              className="mt-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {startLot.isPending ? 'جاري البدء...' : 'بدء التشغيلة'}
            </button>
          </div>
        )}

        {lot.status === 'in_progress' && (
          <div className="mb-4">
            <button
              onClick={async () => {
                setError('');
                try {
                  await completeLot.mutateAsync(lot.id);
                  onClose();
                } catch (e) {
                  setError(toUserMessage(e, { fallback: 'تعذر إغلاق التشغيلة' }));
                }
              }}
              disabled={completeLot.isPending}
              className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {completeLot.isPending ? 'جاري الإغلاق...' : 'إغلاق التشغيلة'}
            </button>
            <p className="mt-1 text-xs text-muted-foreground">يُسمح بالإغلاق بعد اكتمال أو إلغاء كل أوامر الأعضاء.</p>
          </div>
        )}

        {(lot.status === 'planned' || lot.status === 'in_progress') && lot.orderCount === 0 && (
          <div className="mb-4 rounded-md border border-destructive/40 p-3">
            <p className="mb-2 text-sm font-medium">إلغاء التشغيلة (فقط عندما لا تحتوي أوامر)</p>
            <TextField label="سبب الإلغاء" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
            <button
              onClick={async () => {
                setError('');
                try {
                  await cancelLot.mutateAsync({ id: lot.id, reason: cancelReason });
                  onClose();
                } catch (e) {
                  setError(toUserMessage(e, { fallback: 'تعذر إلغاء التشغيلة' }));
                }
              }}
              disabled={cancelLot.isPending || !cancelReason.trim()}
              className="mt-2 rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {cancelLot.isPending ? 'جاري الإلغاء...' : 'إلغاء التشغيلة'}
            </button>
          </div>
        )}

        {error && <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <div>
          <p className="mb-2 text-sm font-medium">أوامر الإنتاج الأعضاء</p>
          {isLoading && <p className="text-sm text-muted-foreground">جاري التحميل...</p>}
          {orders && orders.length === 0 && (
            <p className="text-sm text-muted-foreground">
              لا توجد أوامر بعد. أنشئ أوامر التعبئة من صفحة أوامر التشغيل واختر هذه التشغيلة في حقل «التشغيلة».
            </p>
          )}
          <ul className="space-y-2">
            {(orders ?? []).map((order) => (
              <li key={order.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-3">
                  <Link to={`/production/orders/${order.id}`} className="text-sm font-medium hover:underline">
                    <bdi dir="ltr" className="font-mono">{order.orderNumber}</bdi> — {order.quantity} وحدة
                  </Link>
                  <span className="text-xs text-muted-foreground">{order.status}</span>
                </div>
                {order.lotPlannedQuantities && order.lotPlannedQuantities.length > 0 && (
                  <div className="mt-2">
                    <LotComponentLines lines={order.lotPlannedQuantities} title="حصة هذا الأمر من التشغيلة" />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

export function ProductionLotsPage() {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const { data, isLoading, error } = useLotList({
    status: statusFilter || undefined,
    search: search || undefined,
    cursor: page > 0 ? page : undefined,
    pageSize: 20,
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [detailLot, setDetailLot] = useState<ProductionLot | null>(null);

  return (
    <EntityPageLayout
      title="تشغيلات الإنتاج"
      description="حِمل مواد واحد يدخل الماكينة مرة واحدة، وتُعبَّأ منه أحجام مختلفة — كل أمر تعبئة يُخصم من التشغيلة."
      actions={
        <button
          onClick={() => setCreateOpen(true)}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          تشغيلة جديدة
        </button>
      }
    >
      {error && (
        <div className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          تعذر تحميل التشغيلات: {error instanceof Error ? error.message : String(error)}
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-3">
        <input
          className="w-64 rounded-md border px-3 py-2 text-sm"
          placeholder="بحث برقم التشغيلة..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0); }}
        />
        <select
          className="rounded-md border px-3 py-2 text-sm"
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}
        >
          <option value="">كل الحالات</option>
          <option value="planned">مخطط</option>
          <option value="in_progress">قيد التنفيذ</option>
          <option value="completed">مكتملة</option>
          <option value="cancelled">ملغاة</option>
        </select>
      </div>

      {isLoading ? (
        <LoadingState message="جاري تحميل التشغيلات..." />
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 text-start">الرقم</th>
                <th className="px-3 py-2 text-start">الاسم</th>
                <th className="px-3 py-2 text-start">الحالة</th>
                <th className="px-3 py-2 text-start">الأوامر</th>
                <th className="px-3 py-2 text-start">إجمالي الكمية</th>
                <th className="px-3 py-2 text-start">المكونات</th>
              </tr>
            </thead>
            <tbody>
              {(data?.data ?? []).map((lot) => (
                <tr key={lot.id} className="cursor-pointer border-t hover:bg-muted/30" onClick={() => setDetailLot(lot)}>
                  <td className="px-3 py-2"><bdi dir="ltr" className="font-mono">{lot.lotNumber}</bdi></td>
                  <td className="px-3 py-2">{lot.name}</td>
                  <td className="px-3 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${LOT_STATUS_STYLES[lot.status]}`}>
                      {LOT_STATUS_LABELS[lot.status]}
                    </span>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{lot.orderCount}</td>
                  <td className="px-3 py-2 tabular-nums"><bdi dir="ltr">{lot.totalOrderQuantity}</bdi></td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {(lot.plannedQuantities ?? []).length} مكون
                  </td>
                </tr>
              ))}
              {(data?.data ?? []).length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    لا توجد تشغيلات بعد. أنشئ تشغيلة ثم اربط أوامر التعبئة بها.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <CreateLotDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      {detailLot && <LotDetailDialog lot={detailLot} onClose={() => setDetailLot(null)} />}
    </EntityPageLayout>
  );
}

export default ProductionLotsPage;
