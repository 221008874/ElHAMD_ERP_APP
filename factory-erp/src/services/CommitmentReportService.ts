import { where } from 'firebase/firestore';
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

class CommitmentReportService {
  async getOpenCommitments(asOf: Date = new Date()): Promise<OpenCommitmentsReport> {
    const poSvc = new BaseService<PurchaseOrder>(COLLECTIONS.PURCHASE_ORDERS);
    const soSvc = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    const grSvc = new BaseService<GoodsReceipt>(COLLECTIONS.GOODS_RECEIPTS);
    const delSvc = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);

    // Open PO: approved/sent/partially_received, not cancelled/completed, not shortClosed
    const openPos = await poSvc.query({
      constraints: [where('status', 'in', ['approved', 'sent', 'partially_received'])],
    });
    // filter shortClosed and future dates? asOf not needed for PO since status drives, but include only createdAt <= asOf
    const filteredPos = openPos.filter((po) => {
      if ((po as unknown as { shortClosed?: boolean }).shortClosed) return false;
      if (po.status === 'cancelled' || po.status === 'completed') return false;
      const created = (po as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.();
      if (created && created.getTime() > asOf.getTime()) return false;
      return true;
    });

    const poCommitments: PoCommitment[] = [];
    let totalPoOpen = 0;
    for (const po of filteredPos) {
      const orderedValue = po.items.reduce((s, l) => s + (l.totalPrice ?? l.quantity * l.unitPrice), 0);
      // sum received from GRs
      let receivedValue = 0;
      try {
        const grs = await grSvc.query({
          constraints: [where('purchaseOrderId', '==', po.id)],
        });
        for (const gr of grs) {
          if (gr.status !== 'posted') continue;
          const grDate = (gr as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.() ?? (gr as unknown as { postedAt?: { toDate?: () => Date } }).postedAt?.toDate?.() ?? new Date(0);
          if (grDate.getTime() > asOf.getTime()) continue;
          receivedValue += gr.items.reduce((s, l) => s + (l.totalPrice ?? l.quantity * l.unitPrice), 0);
        }
      } catch { /* best-effort */ }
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

    const openSos = await soSvc.query({
      constraints: [where('status', 'in', ['approved', 'partially_delivered'])],
    });
    const filteredSos = openSos.filter((so) => {
      if ((so as unknown as { shortClosed?: boolean }).shortClosed) return false;
      if (so.status === 'cancelled' || so.status === 'completed') return false;
      const created = (so as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.();
      if (created && created.getTime() > asOf.getTime()) return false;
      return true;
    });

    const soCommitments: SoCommitment[] = [];
    let totalSoOpen = 0;
    for (const so of filteredSos) {
      const orderedValue = so.items.reduce((s, l) => s + (l.totalPrice ?? l.quantity * l.unitPrice), 0);
      let deliveredValue = 0;
      try {
        const deliveries = await delSvc.query({
          constraints: [where('salesOrderId', '==', so.id)],
        });
        for (const del of deliveries) {
          if (del.status !== 'completed') continue;
          const delDate = (del as unknown as { createdAt?: { toDate?: () => Date } }).createdAt?.toDate?.() ?? new Date(0);
          if (delDate.getTime() > asOf.getTime()) continue;
          deliveredValue += del.items.reduce((s, l) => s + (l.totalPrice ?? l.quantity * l.unitPrice), 0);
        }
      } catch { /* best-effort */ }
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
