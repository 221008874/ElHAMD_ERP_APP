/**
 * "What can I do next, and why not?" for one production order.
 *
 * The order screen already refuses the right things (permissions in particular
 * are checked per transition, because start/short-close/cancel also write
 * inventory and completion also posts accounting). What it did NOT do was say
 * so: an action the caller lacked permission for was simply absent, and a
 * button disabled by the two-person control carried its reason only in a
 * hover title. Both read identically to "there is nothing to do here".
 *
 * This module turns the same facts the page already computes into one plain
 * sentence, so the operator never has to be told out of band why a step is
 * missing or how to take it. Pure, so every branch is unit-testable.
 */

import type { ProductionOrderStatus } from '../../types/firebase';

export type OrderGuidanceTone = 'action' | 'waiting' | 'done';

export interface OrderGuidance {
  tone: OrderGuidanceTone;
  /** Short label for the panel. */
  heading: string;
  /** One sentence: what to do, or why nothing can be done yet. */
  message: string;
}

export interface OrderGuidanceInput {
  status: ProductionOrderStatus | string;
  /** Completed via the early-close path rather than a full run. */
  shortClosed?: boolean;
  /** Who created the order. */
  createdBy?: string | null;
  /** The signed-in user's document id. */
  currentUserId?: string | null;
  /** production:approve */
  canApprove: boolean;
  /** production:write + inventory:write (start / short-close / cancel) */
  canRunInventoryStep: boolean;
  /** canRunInventoryStep + accounting:write + accounting:post */
  canCompleteOrder: boolean;
  /** Units still to be produced, for the completion sentence. */
  remainingQuantity?: number;
}

const HEADINGS: Record<OrderGuidanceTone, string> = {
  action: 'الخطوة التالية',
  waiting: 'بانتظار',
  done: 'اكتملت دورة الأمر',
};

function guidance(tone: OrderGuidanceTone, message: string): OrderGuidance {
  return { tone, heading: HEADINGS[tone], message };
}

export function orderGuidance(input: OrderGuidanceInput): OrderGuidance {
  switch (input.status) {
    case 'pending': {
      // The two-person control is the strongest reason: it applies even to a
      // caller who holds production:approve, so it is reported first.
      if (input.createdBy && input.currentUserId && input.createdBy === input.currentUserId) {
        return guidance(
          'waiting',
          'بانتظار اعتماد مستخدم آخر: لا يمكنك اعتماد أمر أنشأته بنفسك، ولو كنت تملك صلاحية الاعتماد.',
        );
      }
      if (!input.canApprove) {
        return guidance(
          'waiting',
          'بانتظار الاعتماد من مسؤول يملك صلاحية «اعتماد الإنتاج». بعد الاعتماد يلزم بدء التنفيذ بزر منفصل.',
        );
      }
      return guidance(
        'action',
        'اعتمد الأمر أولاً. الاعتماد لا يبدأ التنفيذ — بعد ذلك اضغط «بدء» لحجز المواد وفتح أول مرحلة.',
      );
    }

    case 'approved': {
      if (!input.canRunInventoryStep) {
        return guidance(
          'waiting',
          'بدء التنفيذ يتطلب صلاحية «كتابة الإنتاج» و«كتابة المخزون» معاً، لأن البدء يحجز المواد من المخزون.',
        );
      }
      return guidance(
        'action',
        'ابدأ التنفيذ: سيُحجز العدد المطلوب من قائمة المواد من المستودع وتُفتح أول مرحلة إنتاج.',
      );
    }

    case 'processing':
    case 'partially_completed': {
      const remaining = input.remainingQuantity;
      const remainingText = typeof remaining === 'number' && remaining > 0
        ? ` المتبقي ${remaining} وحدة.`
        : '';
      if (input.canCompleteOrder) {
        return guidance(
          'action',
          `سجّل ما تم إنتاجه (كلياً أو جزئياً) بزر «إكمال».${remainingText} عند الإكمال تُحتسب التكاليف وتُرحّل قيود المخزون والمحاسبة.`,
        );
      }
      if (!input.canRunInventoryStep) {
        return guidance(
          'waiting',
          'لا يمكنك تنفيذ عمليات هذا الأمر: الإكمال والإغلاق المبكر والإلغاء تتطلب صلاحية كتابة المخزون (والإكمال يحتاج صلاحيات المحاسبة).',
        );
      }
      return guidance(
        'waiting',
        `يمكنك «الإغلاق المبكر» لترك الكمية غير المنتجة، أو «الإلغاء» إن لم تكن المواد قد استُهلكت.${remainingText} إكمال الإنتاج يتطلب صلاحيات المحاسبة (كتابة وترحيل).`,
      );
    }

    case 'completed':
      return guidance(
        'done',
        input.shortClosed
          ? 'أُغلق الأمر مبكراً: الكمية غير المنتجة لم تُصنع، والمواد المنصرفة والمنتجات المسجلة محفوظة. راجع التكاليف والقيود أدناه.'
          : 'اكتمل الأمر: احتُسبت التكاليف ورُحّلت قيودها. راجع التكاليف والقيود أدناه.',
      );

    case 'cancelled':
      return guidance('done', 'أُلغي هذا الأمر. لا تُنفّذ عليه عمليات، لكن سجله يبقى للتدقيق.');

    default:
      return guidance('action', 'راجع تفاصيل الأمر وحالته قبل تنفيذ أي عملية.');
  }
}
