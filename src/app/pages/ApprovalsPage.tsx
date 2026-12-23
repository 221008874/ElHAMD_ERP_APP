import { useCallback, useMemo, useState } from 'react';
import { useAuthStore } from '../../stores/authStore';
import {
  useApprovePurchaseOrder,
  useApproveRequisition,
  useCancelPurchaseOrder,
  usePurchaseOrderList,
  useRejectRequisition,
  useRequisitionList,
} from '../../modules/procurement/hooks/useProcurement';
import { useSupplierList } from '../../hooks/useSuppliers';
import { useUserList } from '../../hooks/useUsers';
import { useToast } from '../../components/feedback/toast/Toast';
import { Permissions } from '../../constants/permissions';
import { toUserMessage } from '../../lib/errorMessages';
import { ApprovalQueue } from '../components/approvals/ApprovalQueue';
import { ApprovalInspector } from '../components/approvals/ApprovalInspector';
import { LockIcon } from '../components/approvals/WarmBits';
import {
  toApprovalItems,
  type ApprovalPermissions,
  type DecisionAction,
} from '../components/approvals/approvalModel';

/**
 * In-progress decision for ONE document. Keyed by the document so a selection
 * change discards it implicitly (no reset effect needed).
 */
interface DecisionDraft {
  key: string;
  notes: string;
  notesError: string | null;
  actionError: string | null;
  pending: DecisionAction | null;
}

/**
 * Approval Centre (Stitch "تدفق الاعتمادات").
 *
 * Aggregates the pending approvals that already exist in the app and that this
 * user may act on:
 *  - purchase requisitions with status `submitted`  → approve / reject(reason)
 *  - purchase orders with status `draft`             → approve / cancel
 *
 * Each decision calls the SAME hooks (and therefore the same
 * `ProcurementService` methods and permission checks) the procurement pages
 * use, so no rule is duplicated or bypassed here.
 */
export default function ApprovalsPage() {
  const { user, hasPermission } = useAuthStore();
  const { toast } = useToast();

  const canApprove = hasPermission(Permissions.PROCUREMENT_APPROVE);
  const canWrite = hasPermission(Permissions.PROCUREMENT_WRITE);
  const permissions = useMemo<ApprovalPermissions>(
    () => ({ canApprove, canWrite }),
    [canApprove, canWrite],
  );

  // Both queries always run (hooks cannot be conditional); a source the user
  // cannot act on is simply ignored below, so its permission error is never
  // surfaced for a type that is not shown.
  const requisitionsQuery = useRequisitionList({ status: 'submitted', pageSize: 200 });
  const purchaseOrdersQuery = usePurchaseOrderList({ status: 'draft', pageSize: 200 });
  const { data: suppliersData } = useSupplierList({ pageSize: 200 });
  const canReadUsers = hasPermission(Permissions.USERS_READ);
  // `includeInactive`: this resolves the REQUESTER of pending items, which may
  // be a deactivated account; the active-only default would blank their name.
  const { data: usersData } = useUserList({ pageSize: 500, enabled: canReadUsers, includeInactive: true });

  const supplierNameById = useMemo(
    () => new Map((suppliersData?.data ?? []).map((supplier) => [supplier.id, supplier.name] as const)),
    [suppliersData],
  );
  const userNameById = useMemo(
    () => new Map((usersData?.data ?? []).map((account) => [account.id, account.displayName] as const)),
    [usersData],
  );
  const userNameOf = useCallback(
    (uid?: string | null) => (uid ? userNameById.get(uid) ?? null : null),
    [userNameById],
  );
  const supplierNameOf = useCallback(
    (supplierId: string) => supplierNameById.get(supplierId) ?? null,
    [supplierNameById],
  );

  const requisitionsRelevant = canApprove;
  const purchaseOrdersRelevant = canApprove || canWrite;

  const items = useMemo(() => {
    const requisitions = canApprove ? requisitionsQuery.data?.data ?? [] : [];
    const purchaseOrders = canApprove || canWrite ? purchaseOrdersQuery.data?.data ?? [] : [];
    return toApprovalItems({
      requisitions,
      purchaseOrders,
      currentUserId: user?.id,
      userNameOf,
      supplierNameOf,
    });
  }, [
    canApprove,
    canWrite,
    requisitionsQuery.data,
    purchaseOrdersQuery.data,
    user?.id,
    userNameOf,
    supplierNameOf,
  ]);

  const breakdown = useMemo(
    () => ({
      requisitions: items.filter((item) => item.kind === 'requisition').length,
      purchaseOrders: items.filter((item) => item.kind === 'purchase_order').length,
    }),
    [items],
  );

  // Selection: an explicit key wins, otherwise the first pending item. After an
  // action the key is cleared so the next item is shown automatically.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const selected = useMemo(
    () => items.find((item) => item.key === selectedKey) ?? items[0] ?? null,
    [items, selectedKey],
  );
  const resolvedKey = selected?.key ?? null;

  // Decision draft is KEYED by the selected document instead of being reset in
  // an effect: switching selection (or the selected item disappearing after an
  // action) simply stops matching, so stale notes/errors can never leak onto
  // another request, and no cascading render is triggered.
  const [draft, setDraft] = useState<DecisionDraft | null>(null);
  const currentDraft = draft && draft.key === resolvedKey ? draft : null;
  const notes = currentDraft?.notes ?? '';
  const notesError = currentDraft?.notesError ?? null;
  const actionError = currentDraft?.actionError ?? null;
  const pendingDecision = currentDraft?.pending ?? null;

  const patchDraft = useCallback(
    (patch: Partial<Omit<DecisionDraft, 'key'>>) => {
      if (!resolvedKey) return;
      setDraft((previous) => {
        const base: DecisionDraft =
          previous && previous.key === resolvedKey
            ? previous
            : { key: resolvedKey, notes: '', notesError: null, actionError: null, pending: null };
        return { ...base, ...patch };
      });
    },
    [resolvedKey],
  );

  const approveRequisition = useApproveRequisition();
  const rejectRequisition = useRejectRequisition();
  const approvePurchaseOrder = useApprovePurchaseOrder();
  const cancelPurchaseOrder = useCancelPurchaseOrder();
  const isPending =
    approveRequisition.isPending ||
    rejectRequisition.isPending ||
    approvePurchaseOrder.isPending ||
    cancelPurchaseOrder.isPending;

  const requestDecision = useCallback(
    (action: DecisionAction) => {
      if (!selected) return;
      // Requisition rejection persists the reason, so it is required here as
      // well as being the only note the service stores.
      if (action === 'reject' && selected.kind === 'requisition' && !notes.trim()) {
        patchDraft({
          notesError: 'سبب الرفض إلزامي عند رفض طلب الشراء.',
          actionError: null,
        });
        return;
      }
      patchDraft({ notesError: null, actionError: null, pending: action });
    },
    [selected, notes, patchDraft],
  );

  const confirmDecision = useCallback(async () => {
    if (!selected || !user || !pendingDecision) return;
    const action = pendingDecision;
    const isRequisition = selected.kind === 'requisition';
    try {
      if (isRequisition) {
        if (action === 'approve') {
          await approveRequisition.mutateAsync({
            id: selected.id,
            userId: user.id,
            userEmail: user.email,
          });
        } else {
          await rejectRequisition.mutateAsync({
            id: selected.id,
            userId: user.id,
            userEmail: user.email,
            reason: notes.trim(),
          });
        }
      } else if (action === 'approve') {
        await approvePurchaseOrder.mutateAsync({
          id: selected.id,
          userId: user.id,
          userEmail: user.email,
        });
      } else {
        await cancelPurchaseOrder.mutateAsync({
          id: selected.id,
          userId: user.id,
          userEmail: user.email,
        });
      }

      const number = selected.number;
      setDraft(null);
      setSelectedKey(null);
      toast({
        type: 'success',
        title: action === 'approve' ? 'تم الاعتماد' : isRequisition ? 'تم الرفض' : 'تم الإلغاء',
        description:
          action === 'approve'
            ? `تم اعتماد ${number}.`
            : isRequisition
              ? `تم رفض ${number} وإعادته لمقدم الطلب.`
              : `تم إلغاء أمر الشراء ${number}.`,
      });
    } catch (error) {
      patchDraft({
        pending: null,
        actionError: toUserMessage(error, { fallback: 'تعذّر تنفيذ القرار. أعد المحاولة.' }),
      });
    }
  }, [
    selected,
    user,
    pendingDecision,
    notes,
    patchDraft,
    approveRequisition,
    rejectRequisition,
    approvePurchaseOrder,
    cancelPurchaseOrder,
    toast,
  ]);

  const isLoading =
    (requisitionsRelevant && requisitionsQuery.isLoading) ||
    (purchaseOrdersRelevant && purchaseOrdersQuery.isLoading);
  const isFetching = requisitionsQuery.isFetching || purchaseOrdersQuery.isFetching;

  const queueError = useMemo(() => {
    const messages: string[] = [];
    if (requisitionsRelevant && requisitionsQuery.error) {
      messages.push(
        toUserMessage(requisitionsQuery.error, { fallback: 'تعذّر تحميل طلبات الشراء.' }),
      );
    }
    if (purchaseOrdersRelevant && purchaseOrdersQuery.error) {
      messages.push(
        toUserMessage(purchaseOrdersQuery.error, { fallback: 'تعذّر تحميل أوامر الشراء.' }),
      );
    }
    return messages.length > 0 ? messages.join(' ') : null;
  }, [
    requisitionsRelevant,
    purchaseOrdersRelevant,
    requisitionsQuery.error,
    purchaseOrdersQuery.error,
  ]);

  const { refetch: refetchRequisitions } = requisitionsQuery;
  const { refetch: refetchPurchaseOrders } = purchaseOrdersQuery;
  const retry = useCallback(() => {
    if (requisitionsRelevant) void refetchRequisitions();
    if (purchaseOrdersRelevant) void refetchPurchaseOrders();
  }, [requisitionsRelevant, purchaseOrdersRelevant, refetchRequisitions, refetchPurchaseOrders]);

  const hasAnyAccess = canApprove || canWrite;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            مركز القرار
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            سير عمل الاعتمادات والموافقات — راجع كل ما ينتظر قرارك في مكان واحد.
          </p>
        </div>
      </header>

      {!hasAnyAccess ? (
        <section
          aria-labelledby="approvals-no-access-heading"
          className="flex flex-col items-start gap-gutter-sm rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-section dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <LockIcon />
          </span>
          <h2
            id="approvals-no-access-heading"
            className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            لا تملك صلاحية الوصول إلى صندوق الاعتمادات
          </h2>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            اعتماد طلبات وأوامر الشراء يتطلب صلاحية اعتماد المشتريات (procurement:approve)،
            وإلغاء أمر شراء يتطلب صلاحية تعديل المشتريات (procurement:write). راجع مدير النظام إذا
            كنت تحتاج هذه الصلاحية.
          </p>
        </section>
      ) : (
        <>
          <div className="grid grid-cols-1 items-start gap-gutter-xl xl:grid-cols-12">
            <ApprovalQueue
              className="xl:col-span-4"
              items={items}
              selectedKey={resolvedKey}
              onSelect={(key) => {
                setSelectedKey(key);
                setDraft(null);
              }}
              isLoading={isLoading}
              isFetching={isFetching}
              error={queueError}
              onRetry={retry}
              breakdown={breakdown}
              permissions={permissions}
            />
            <ApprovalInspector
              className="xl:col-span-8"
              item={selected}
              permissions={permissions}
              notes={notes}
              onNotesChange={(value) => patchDraft({ notes: value, notesError: null })}
              notesError={notesError}
              actionError={actionError}
              pendingDecision={pendingDecision}
              onRequestDecision={requestDecision}
              onConfirmDecision={() => void confirmDecision()}
              onCancelDecision={() => patchDraft({ pending: null })}
              isPending={isPending}
            />
          </div>

          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            المصادر المدعومة في صندوق الاعتماد: طلبات الشراء «المُرسلة» وأوامر الشراء «المسودة».
            أنواع أخرى (مسيرات الرواتب، تسويات المخزون، أوامر الإنتاج…) لها شاشات اعتمادها الخاصة ولم
            تُربط بهذا الصندوق بعد.
          </p>
        </>
      )}
    </div>
  );
}
