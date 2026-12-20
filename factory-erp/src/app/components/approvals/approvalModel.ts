import { fmtNum, toDateSafe } from '../../../lib/arLocale';
import type { LineItem } from '../../../types/firebase/common';
import type { PurchaseOrder } from '../../../types/firebase/purchase_orders';
import type { PurchaseRequisition } from '../../../types/firebase/purchase_requisitions';

/** Normalised view-model for the Approval Centre.
 *
 * The two pending document families (submitted purchase requisitions and draft
 * purchase orders) have different shapes but the centre treats them uniformly:
 * one queue row, one inspector. This module owns that normalisation plus the
 * DISPLAY-ONLY pre-checks that decide whether a decision button is offered.
 *
 * IMPORTANT: nothing here enforces anything. The real guards live in
 * `ProcurementService` (`approveRequisition`, `rejectRequisition`,
 * `approvePurchaseOrder`, `cancelPurchaseOrder`) and run again on the server
 * side of every action. The `ownedByMe` flag mirrors exactly the same single
 * field comparison those methods use, only so the UI can explain a refusal
 * BEFORE the user clicks instead of after.
 */

export type ApprovalKind = 'requisition' | 'purchase_order';
export type StageState = 'done' | 'current' | 'upcoming';
export type DecisionAction = 'approve' | 'reject';

export interface ApprovalStage {
  key: string;
  label: string;
  state: StageState;
  /** Person responsible for / who performed the stage, when known. */
  actor?: string;
  /** Timestamp value (Firestore Timestamp, Date or ISO string). */
  at?: unknown;
  /** Short state text when there is no actor/date yet. */
  note?: string;
}

interface ApprovalItemBase {
  /** Stable list key: the same document id can exist in two families. */
  key: string;
  id: string;
  kindLabel: string;
  number: string;
  title: string;
  amount: number;
  meta: string;
  createdAt?: unknown;
  lines: LineItem[];
  stages: ApprovalStage[];
  /** Display-only mirror of the service's segregation-of-duties guard. */
  ownedByMe: boolean;
}

export interface RequisitionApprovalItem extends ApprovalItemBase {
  kind: 'requisition';
  record: PurchaseRequisition;
}

export interface PurchaseOrderApprovalItem extends ApprovalItemBase {
  kind: 'purchase_order';
  record: PurchaseOrder;
  /** Resolved supplier display name, when the supplier list is readable. */
  supplierName: string | null;
}

export type ApprovalItem = RequisitionApprovalItem | PurchaseOrderApprovalItem;

export interface ApprovalPermissions {
  canApprove: boolean;
  canWrite: boolean;
}

export interface ApprovalBuildInput {
  requisitions: PurchaseRequisition[];
  purchaseOrders: PurchaseOrder[];
  currentUserId?: string;
  userNameOf: (uid?: string | null) => string | null;
  supplierNameOf: (supplierId: string) => string | null;
}

export function approvalKey(kind: ApprovalKind, id: string): string {
  return `${kind}:${id}`;
}

export function sumLines(lines: LineItem[] | undefined): number {
  return (lines ?? []).reduce(
    (sum, line) => sum + (Number.isFinite(line.totalPrice) ? line.totalPrice : 0),
    0,
  );
}

function timeOf(value: unknown): number {
  return toDateSafe(value)?.getTime() ?? 0;
}

/** "المرحلة 3 من 4 • <detail>" from the stage list itself, never hardcoded. */
function stageMeta(stages: ApprovalStage[], detail: string): string {
  const index = stages.findIndex((stage) => stage.state === 'current');
  const position = index === -1 ? stages.length : index + 1;
  return `المرحلة ${fmtNum(position)} من ${fmtNum(stages.length)} • ${detail}`;
}

function toRequisitionItem(
  req: PurchaseRequisition,
  input: ApprovalBuildInput,
): RequisitionApprovalItem {
  const lines = req.items ?? [];
  const requester =
    input.userNameOf(req.requestedByUserId) ?? (req.requestedBy?.trim() || 'مستخدم النظام');
  const ownedByMe =
    !!input.currentUserId &&
    (req.requestedByUserId === input.currentUserId || req.createdBy === input.currentUserId);

  const subject = lines[0] ? lines[0].productName || lines[0].productCode : '';
  let title = 'طلب شراء بدون بنود';
  if (subject) {
    title = lines.length > 1 ? `${subject} و${fmtNum(lines.length - 1)} صنف آخر` : subject;
  }

  const stages: ApprovalStage[] = [
    { key: 'raised', label: 'مقدم الطلب', state: 'done', actor: requester, at: req.createdAt },
    {
      key: 'submitted',
      label: 'إرسال للاعتماد',
      state: 'done',
      actor: input.userNameOf(req.submittedBy) ?? requester,
      at: req.submittedAt ?? req.updatedAt,
    },
    { key: 'decision', label: 'قرار اعتماد المشتريات', state: 'current', note: 'بانتظار التوقيع' },
    { key: 'next', label: 'تحويل إلى أمر شراء', state: 'upcoming', note: 'يبدأ بعد الاعتماد' },
  ];

  return {
    kind: 'requisition',
    kindLabel: 'طلب شراء',
    key: approvalKey('requisition', req.id),
    id: req.id,
    number: req.prNumber,
    title,
    amount: sumLines(lines),
    meta: stageMeta(stages, req.department?.trim() || 'قسم غير محدد'),
    createdAt: req.createdAt,
    lines,
    stages,
    ownedByMe,
    record: req,
  };
}

function toPurchaseOrderItem(
  po: PurchaseOrder,
  input: ApprovalBuildInput,
): PurchaseOrderApprovalItem {
  const lines = po.items ?? [];
  const supplier = input.supplierNameOf(po.supplierId);
  const creator = input.userNameOf(po.orderedBy) ?? undefined;
  const ownedByMe = !!input.currentUserId && po.orderedBy === input.currentUserId;

  const stages: ApprovalStage[] = [
    { key: 'created', label: 'إنشاء أمر الشراء', state: 'done', actor: creator, at: po.createdAt },
    { key: 'decision', label: 'اعتماد المشتريات', state: 'current', note: 'بانتظار التوقيع' },
    { key: 'send', label: 'إرسال للمورد', state: 'upcoming', note: 'بعد الاعتماد' },
    { key: 'receive', label: 'الاستلام والترحيل', state: 'upcoming', note: 'عند وصول البضاعة' },
  ];

  return {
    kind: 'purchase_order',
    kindLabel: 'أمر شراء',
    key: approvalKey('purchase_order', po.id),
    id: po.id,
    number: po.poNumber,
    title: supplier ? `أمر شراء — ${supplier}` : 'أمر شراء',
    amount: po.total,
    meta: stageMeta(stages, lines.length > 0 ? `${fmtNum(lines.length)} بنود` : 'بدون بنود'),
    createdAt: po.createdAt,
    lines,
    stages,
    ownedByMe,
    record: po,
    supplierName: supplier,
  };
}

/** Merges both pending families into one queue, newest document first. */
export function toApprovalItems(input: ApprovalBuildInput): ApprovalItem[] {
  const items: ApprovalItem[] = [
    ...input.requisitions.map((req) => toRequisitionItem(req, input)),
    ...input.purchaseOrders.map((po) => toPurchaseOrderItem(po, input)),
  ];
  return items.sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt));
}

/**
 * Why the APPROVE action is unavailable, or null when it is available.
 * Mirrors `approveRequisition` / `approvePurchaseOrder`.
 */
export function approvalBlockReason(
  item: ApprovalItem,
  permissions: ApprovalPermissions,
): string | null {
  if (item.ownedByMe) {
    return 'لا يمكنك اعتماد مستند أنشأته بنفسك (فصل المهام). اطلب من مستخدم آخر الاعتماد.';
  }
  if (!permissions.canApprove) {
    return 'يتطلب صلاحية اعتماد المشتريات (procurement:approve).';
  }
  return null;
}

/**
 * Why the REJECT / CANCEL action is unavailable, or null when it is available.
 * Requisition rejection shares the approve guards; purchase-order cancellation
 * only requires write access (the service has no ownership guard there).
 */
export function destructiveBlockReason(
  item: ApprovalItem,
  permissions: ApprovalPermissions,
): string | null {
  if (item.kind === 'requisition') {
    if (item.ownedByMe) return 'لا يمكنك رفض طلب شراء قدمته بنفسك (فصل المهام).';
    if (!permissions.canApprove) return 'يتطلب صلاحية اعتماد المشتريات (procurement:approve).';
    return null;
  }
  if (!permissions.canWrite) return 'يتطلب صلاحية تعديل المشتريات (procurement:write).';
  return null;
}

/** True when at least one decision can be taken on this item. */
export function isActionable(item: ApprovalItem, permissions: ApprovalPermissions): boolean {
  return (
    approvalBlockReason(item, permissions) === null ||
    destructiveBlockReason(item, permissions) === null
  );
}
