import { useMemo } from 'react';
import { DocPrintDialog, type DocLine } from '../../../components/feedback/DocPrintDialog';
import { useReferenceData } from '../../../hooks/useReferenceData';
import { toDateSafe } from '../../../lib/arLocale';
import { useFormatCurrency } from '../../../hooks/useCurrencySymbol';
import type { LineItem } from '../../../types/firebase/common';
import type { GoodsReceipt } from '../../../types/firebase/goods_receipts';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import type { SalesOrder } from '../../../types/firebase/sales_orders';
import type { StockTransfer, TransferItem } from '../../../types/firebase/stock_transfers';

/**
 * Operation verification documents.
 *
 * Stakeholder-facing printable documents for operations that move value or
 * stock: purchase orders, goods receipts, stock transfers and sales orders.
 * Each document carries the company letterhead, the parties involved, the
 * accountable users (prepared/approved/completed) and — via DocPrintDialog —
 * the governance footer (generator identity, export id, SHA-256) recorded in
 * the audit trail, so any printed copy can be verified by management.
 */

export type OperationDocInput =
  | { kind: 'purchase-order'; po: PurchaseOrder }
  | { kind: 'goods-receipt'; gr: GoodsReceipt; poNumber?: string }
  | { kind: 'stock-transfer'; transfer: StockTransfer }
  | { kind: 'sales-order'; so: SalesOrder };

const STATUS_LABELS: Record<string, string> = {
  // Purchase order
  draft: 'مسودة', approved: 'معتمد', sent: 'مُرسل', partially_received: 'استلام جزئي',
  completed: 'مكتمل', cancelled: 'ملغي',
  // Goods receipt
  received: 'مُستلم', posted: 'مُرحّل',
  // Stock transfer shares draft/approved/completed/cancelled
  // Sales order
  pending: 'قيد الانتظار', processing: 'قيد التنفيذ', partially_delivered: 'تسليم جزئي',
  partially_completed: 'إتمام جزئي', shipped: 'مُشحن',
};

const statusLabel = (s: string): string => STATUS_LABELS[s] ?? s;

const fmtDate = (v: unknown): string => toDateSafe(v)?.toLocaleDateString('ar-EG') ?? '—';

function itemLine(
  it: LineItem | TransferItem,
  fmt: (n: number) => string,
): DocLine {
  const productCode = 'productCode' in it ? it.productCode : undefined;
  const unit = 'unit' in it ? it.unit : undefined;
  const unitPrice = 'unitPrice' in it && typeof it.unitPrice === 'number' ? it.unitPrice : undefined;
  const totalPrice = 'totalPrice' in it && typeof it.totalPrice === 'number' ? it.totalPrice : undefined;
  return {
    code: productCode,
    name: it.productName,
    quantity: String(it.quantity),
    unit: unit ?? '',
    unitPrice: unitPrice != null ? fmt(unitPrice) : '',
    total: totalPrice != null ? fmt(totalPrice) : '',
  };
}

export function OperationDocument({ open, onClose, doc, extraFields = [] }: {
  open: boolean;
  onClose: () => void;
  doc: OperationDocInput | null;
  /** Caller-resolved context lines appended to the standard header fields. */
  extraFields?: Array<{ label: string; value: string }>;
}) {
  const { supplierName, customerName, warehouseName } = useReferenceData();
  const fmt = useFormatCurrency();

  const content = useMemo(() => {
    if (!doc) return null;

    if (doc.kind === 'purchase-order') {
      const { po } = doc;
      return {
        title: 'أمر شراء',
        docNumber: `رقم أمر الشراء: ${po.poNumber}`,
        reportCode: 'purchase-order',
        fields: [
          { label: 'المورد', value: supplierName(po.supplierId) },
          ...(po.warehouseId ? [{ label: 'مستودع الاستلام', value: warehouseName(po.warehouseId) }] : []),
          ...(po.expectedDelivery ? [{ label: 'التسليم المتوقع', value: fmtDate(po.expectedDelivery) }] : []),
          { label: 'الحالة', value: statusLabel(po.status) },
          ...extraFields,
        ],
        lines: (po.items ?? []).map((it) => itemLine(it, fmt)),
        totals: [
          { label: 'المجموع الفرعي', value: fmt(po.subtotal) },
          { label: 'الضريبة', value: fmt(po.tax) },
          { label: 'الإجمالي', value: fmt(po.total), strong: true },
        ],
        notes: po.notes,
      };
    }

    if (doc.kind === 'goods-receipt') {
      const { gr, poNumber } = doc;
      return {
        title: 'سند استلام بضائع',
        docNumber: `رقم الاستلام: ${gr.grNumber}`,
        reportCode: 'goods-receipt',
        fields: [
          ...(poNumber ? [{ label: 'أمر الشراء', value: poNumber }] : []),
          { label: 'المستودع', value: warehouseName(gr.warehouseId) },
          { label: 'الحالة', value: statusLabel(gr.status) },
          ...(gr.postedAt ? [{ label: 'تاريخ الترحيل', value: fmtDate(gr.postedAt) }] : []),
          ...extraFields,
        ],
        lines: (gr.items ?? []).map((it) => itemLine(it, fmt)),
        totals: [],
        notes: gr.notes,
      };
    }

    if (doc.kind === 'stock-transfer') {
      const { transfer } = doc;
      return {
        title: 'سند تحويل مخزون',
        docNumber: `رقم التحويل: ${transfer.transferNumber ?? transfer.id}`,
        reportCode: 'stock-transfer',
        fields: [
          { label: 'من مستودع', value: warehouseName(transfer.sourceWarehouseId) },
          { label: 'إلى مستودع', value: warehouseName(transfer.destinationWarehouseId) },
          { label: 'الحالة', value: statusLabel(transfer.status) },
          ...extraFields,
        ],
        lines: (transfer.items ?? []).map((it) => itemLine(it, fmt)),
        totals: [],
        notes: transfer.notes,
      };
    }

    const { so } = doc;
    return {
      title: 'أمر بيع',
      docNumber: `رقم الأمر: ${so.soNumber}`,
      reportCode: 'sales-order',
      fields: [
        { label: 'العميل', value: customerName(so.customerId) },
        ...(so.warehouseId ? [{ label: 'المستودع', value: warehouseName(so.warehouseId) }] : []),
        ...(so.deliveryDate ? [{ label: 'تاريخ التسليم المطلوب', value: fmtDate(so.deliveryDate) }] : []),
        { label: 'الحالة', value: statusLabel(so.status) },
        ...extraFields,
      ],
      lines: (so.items ?? []).map((it) => itemLine(it, fmt)),
      totals: [
        ...(so.discountTotal && so.discountTotal > 0 ? [{ label: 'الخصم', value: fmt(so.discountTotal) }] : []),
        { label: 'الضريبة', value: fmt(so.tax) },
        { label: 'الإجمالي', value: fmt(so.total), strong: true },
      ],
      notes: so.notes,
    };
  }, [doc, supplierName, customerName, warehouseName, fmt, extraFields]);

  if (!content) return null;

  return (
    <DocPrintDialog
      open={open}
      onClose={onClose}
      title={content.title}
      docNumber={content.docNumber}
      reportCode={content.reportCode}
      fields={content.fields}
      lines={content.lines}
      totals={content.totals}
      notes={content.notes}
    />
  );
}
