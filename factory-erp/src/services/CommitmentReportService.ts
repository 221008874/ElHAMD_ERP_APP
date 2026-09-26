import { where, type QueryConstraint } from 'firebase/firestore';
import { COLLECTIONS } from '../constants/collections';
import type { PurchaseOrder } from '../types/firebase/purchase_orders';
import type { SalesOrder } from '../types/firebase/sales_orders';
import type { GoodsReceipt } from '../types/firebase/goods_receipts';
import type { Delivery } from '../types/firebase/deliveries';
import { BaseService } from './BaseService';

export interface PoCommitment {
  poId: string;
  poNumber: string;
  supplierId: string;
  supplierName?: string;
  orderedValue: number;
  receivedValue: number;
  openValue: number;
  status: string;
}

export interface SoCommitment {
  soId: string;
  soNumber: string;
  customerId: string;
  orderedValue: number;
  deliveredValue: number;
  openValue: number;
  status: string;
}

export interface OpenCommitmentsReport {
  asOf: Date;
  poCommitments: PoCommitment[];
  soCommitments: SoCommitment[];
  totalPoOpen: number;
  totalSoOpen: number;
  grandTotalOpen: number;
}

/** Firestore caps `in` at 30 disjunctions per query. */
const IN_CHUNK = 30;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

interface FetchOptions {
  /** Chunked queries per run, executed in parallel instead of sequentially. */
  parallelChunkLimit?: number;
}

async function fetchGrouped<T extends { id: string }>(
  service: BaseService<T>,
  field: string,
  parentIds: string[],
  extraConstraints: QueryConstraint[],
  options: FetchOptions,
): Promise<Map<string, T[]>> {
  const grouped = new Map<string, T[]>();
  if (parentIds.length === 0) return grouped;

  const groups = chunks(parentIds, IN_CHUNK);
  const parallelLimit = options.parallelChunkLimit ?? groups.length;
  const failures: string[] = [];

  for (let start = 0; start < groups.length; start += parallelLimit) {
    const slice = groups.slice(start, start + parallelLimit);
    const results = await Promise.all(
      slice.map(async (ids) => {
        try {
          return await service.query({
            constraints: [where(field, 'in', ids), ...extraConstraints],
          });
        } catch {
          failures.push(ids.join(','));
          return [] as T[];
        }
      }),
    );
    for (const docs of results) {
      for (const doc of docs) {
        const key = (doc as unknown as Record<string, string>)[field];
        if (!key) continue;
        const list = grouped.get(key) ?? [];
        list.push(doc);
        grouped.set(key, list);
      }
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `Commitment read incomplete: ${failures.length} of ${groups.length} chunk(s) failed for ${field} (${failures.join(' | ')})`,
    );
  }
  return grouped;
}

class CommitmentReportService {
  /**
   * Open PO/SO value as of a date.
   *
   * The previous shape awaited one goods_receipts query per open PO and one
   * deliveries query per open SO inside a for loop, i.e. one round trip per
   * document. Receipts are now fetched with `in` queries over 30 parent ids at
   * a time and the chunks run in parallel, so the round trips scale with
   * ceil(parents / 30) instead of parents. A chunk that fails aborts the whole
   * report rather than silently reporting an inflated open value: an honest
   * error beats a number that says the company owes nothing.
   */
  async getOpenCommitments(asOf: Date = new Date(), options: FetchOptions = {}): Promise<OpenCommitmentsReport> {
    const poSvc = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    const soSvc = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    const grSvc = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
    const delSvc = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);

    // Open PO: approved/sent/partially_received, not cancelled/completed, not shortClosed
    const [openPos, openSos] = await Promise.all([
      poSvc.query({
        constraints: [where('status', 'in', ['approved', 'sent', 'partially_received'])],
      }),
      soSvc.query({
        constraints: [where('status', 'in', ['approved', 'partially_delivered'])],
      }),
    ]);

    const withinAsOf = (doc: { createdAt?: { toDate?: () => Date } }): boolean => {
      const created = doc.createdAt?.toDate?.();
      return !created || created.getTime() <= asOf.getTime();
    };

    const filteredPos = openPos.filter((po) => {
      if ((po as unknown as { shortClosed?: boolean }).shortClosed) return false;
      if (po.status === 'cancelled' || po.status === 'completed') return false;
      return withinAsOf(po as unknown as { createdAt?: { toDate?: () => Date } });
    });
    const filteredSos = openSos.filter((so) => {
      if ((so as unknown as { shortClosed?: boolean }).shortClosed) return false;
      if (so.status === 'cancelled' || so.status === 'completed') return false;
      return withinAsOf(so as unknown as { createdAt?: { toDate?: () => Date } });
    });

    const [grsByPo, deliveriesBySo] = await Promise.all([
      fetchGrouped(grSvc, 'purchaseOrderId', filteredPos.map((po) => po.id), [where('status', '==', 'posted')], options),
      fetchGrouped(delSvc, 'salesOrderId', filteredSos.map((so) => so.id), [where('status', '==', 'completed')], options),
    ]);

    const lineValue = (l: { totalPrice?: number; quantity: number; unitPrice: number }): number =>
      l.totalPrice ?? l.quantity * l.unitPrice;

    const poCommitments: PoCommitment[] = [];
    let totalPoOpen = 0;
    for (const po of filteredPos) {
      const orderedValue = po.items.reduce((s, l) => s + lineValue(l), 0);
      let receivedValue = 0;
      for (const gr of grsByPo.get(po.id) ?? []) {
        const grDate =
          (gr as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.()
          ?? (gr as unknown as { postedAt?: { toDate?: () => Date } }).postedAt?.toDate?.()
          ?? new Date(0);
        if (grDate.getTime() > asOf.getTime()) continue;
        receivedValue += gr.items.reduce((s, l) => s + lineValue(l), 0);
      }
      const openValue = Math.max(0, Math.round((orderedValue - receivedValue) * 100) / 100);
      if (openValue <= 0.005) continue; // fully received
      poCommitments.push({
        poId: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        orderedValue,
        receivedValue,
        openValue,
        status: po.status,
      });
      totalPoOpen += openValue;
    }

    const soCommitments: SoCommitment[] = [];
    let totalSoOpen = 0;
    for (const so of filteredSos) {
      const orderedValue = so.items.reduce((s, l) => s + lineValue(l), 0);
      let deliveredValue = 0;
      for (const del of deliveriesBySo.get(so.id) ?? []) {
        const delDate = (del as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.() ?? new Date(0);
        if (delDate.getTime() > asOf.getTime()) continue;
        deliveredValue += del.items.reduce((s, l) => s + lineValue(l), 0);
      }
      const openValue = Math.max(0, Math.round((orderedValue - deliveredValue) * 100) / 100);
      if (openValue <= 0.005) continue;
      soCommitments.push({
        soId: so.id,
        soNumber: so.soNumber,
        customerId: so.customerId,
        orderedValue,
        deliveredValue,
        openValue,
        status: so.status,
      });
      totalSoOpen += openValue;
    }

    totalPoOpen = Math.round(totalPoOpen * 100) / 100;
    totalSoOpen = Math.round(totalSoOpen * 100) / 100;
    return {
      asOf,
      poCommitments,
      soCommitments,
      totalPoOpen,
      totalSoOpen,
      grandTotalOpen: Math.round((totalPoOpen + totalSoOpen) * 100) / 100,
    };
  }
}

export const commitmentReportService = new CommitmentReportService();
