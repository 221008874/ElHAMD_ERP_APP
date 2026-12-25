import { Permissions } from '../constants/permissions';

import { where, Timestamp, serverTimestamp, doc } from 'firebase/firestore';

import { BaseService, type PaginatedResult } from './BaseService';

import { AuthorizationService } from './AuthorizationService';

import { runBusinessTransaction, type TransactionContext } from './TransactionContext';

import { documentNumberService } from './DocumentNumberService';

import { lotService } from './LotService';

import { COLLECTIONS } from '../constants/collections';

import { assertNotInFuture, assertOnOrAfter } from './dateCompatibility';

import { assertParentExists, assertNoExistingClaim } from './parentDocument';

import type {

  QualityInspection,

  QualityInspectionCreate,

  InspectionResult,

} from '../types/firebase/quality_inspections';

import type { Ncr, NcrCreate } from '../types/firebase/ncr';

import type { Capa, CapaCreate, CapaAction } from '../types/firebase/capa';

import type { QualityDashboardSummary } from '../types/firebase/quality_metrics';

import { OPEN_CAPA_STATUSES } from '../lib/capaOpenStatus';

import { surfaceWarning } from '../lib/surfaceError';

import { InventoryTransactionService } from './InventoryTransactionService';

import { serialNumberService } from './SerialNumberService';

import type { StockLevel } from '../types/firebase/stock_levels';

import type { StockLot } from '../types/firebase/stock_lots';

import type { SerialNumber } from '../types/firebase/serial_numbers';

import type { SalesReturn, DeliveryReturnLedger } from '../types/firebase/sales_returns';



const ncrTransitions: Record<Ncr['status'], readonly Ncr['status'][]> = {

  open: ['investigating', 'containment', 'cancelled'],

  investigating: ['containment', 'corrective_action', 'cancelled'],

  containment: ['corrective_action', 'cancelled'],

  corrective_action: ['verified', 'closed', 'cancelled'],

  verified: ['closed', 'corrective_action'],

  closed: [],

  cancelled: [],

};



const capaTransitions: Record<Capa['status'], readonly Capa['status'][]> = {

  open: ['investigating', 'action_planned', 'cancelled'],

  investigating: ['action_planned', 'cancelled'],

  action_planned: ['implementing', 'cancelled'],

  implementing: ['verifying', 'cancelled'],

  verifying: ['effective', 'open', 'cancelled'],

  effective: ['closed', 'open'],

  closed: [],

  cancelled: [],

};



function requireTransition<T extends string>(transitions: Record<T, readonly T[]>, from: T, to: T, label: string): void {

  if (from === to || !transitions[from].includes(to)) {

    throw new Error(`Illegal ${label} transition from ${from} to ${to}`);

  }

}



function validateInspectionCompletion(

  inspectedQuantity: number,

  result: InspectionResult,

  passedQuantity: number,

  failedQuantity: number,

  holdQuantity: number,

): void {

  if (result === 'pending') throw new Error('Pending inspections cannot be completed');

  if (!Number.isFinite(inspectedQuantity) || inspectedQuantity <= 0) {

    throw new Error('Inspected quantity must be positive and finite');

  }

  if (![passedQuantity, failedQuantity, holdQuantity].every((quantity) => Number.isFinite(quantity) && quantity >= 0)) {

    throw new Error('Inspection result counts must be non-negative finite numbers');

  }

  if (passedQuantity + failedQuantity + holdQuantity > inspectedQuantity + 1e-9) {

    throw new Error('Inspection result counts cannot exceed inspected quantity');

  }

  if (result === 'pass' && (failedQuantity > 0 || holdQuantity > 0)) {

    throw new Error('A passing inspection cannot include failed or held quantity');

  }

  if (result === 'fail' && passedQuantity > 0) {

    throw new Error('A failed inspection cannot include passed quantity');

  }

}



export class QualityService {

  readonly inspections: BaseService<QualityInspection>;

  readonly ncrs: BaseService<Ncr>;

  readonly capas: BaseService<Capa>;



  constructor() {

    this.inspections = new BaseService<QualityInspection>(COLLECTIONS.QUALITY_INSPECTIONS);

    this.ncrs = new BaseService<Ncr>(COLLECTIONS.NCRS);

    this.capas = new BaseService<Capa>(COLLECTIONS.CAPAS);

  }



  // ── Inspections ──────────────────────────────────────────────────────────────



  /**

   * Write an inspection into a caller-owned transaction.

   *

   * `ProductionService` needs the inspection in the SAME commit as the stock

   * movement and the journal entries, but `documentNumberService.next()` opens

   * its own transaction. So the number is supplied by the caller (it is

   * allocated up front) and this method only writes into the given `ctx`.

   * `createInspection` wraps this same body in its own transaction.

   */

  async createInspectionInTxn(

    ctx: TransactionContext,

    data: QualityInspectionCreate,

    inspectionNumber: string,

  ): Promise<QualityInspection> {

    assertNotInFuture(data.scheduledDate, 'Scheduled date');

    if (data.referenceType !== 'manual') {

      const parentCollection = {

        stock_lot: COLLECTIONS.STOCK_LOTS,

        serial_number: COLLECTIONS.SERIAL_NUMBERS,

        production_order: COLLECTIONS.PRODUCTION_ORDERS,

        purchase_receipt: COLLECTIONS.GOODS_RECEIPTS,

        sales_return: COLLECTIONS.SALES_RETURNS,

      }[data.referenceType];

      if (parentCollection) {

        await assertParentExists(ctx, parentCollection, data.referenceId, 'Inspection reference');

      }

    }

    if (data.referenceType === 'purchase_receipt' && data.referenceId) {

      const existing = await this.inspections.query({

        constraints: [where('referenceId', '==', data.referenceId)],

      });

      assertNoExistingClaim(

        existing,

        (i) => i.referenceType === 'purchase_receipt' && !['completed', 'cancelled'].includes(i.status),

        'An inspection already exists for this reference',

      );

    }

    const ref = doc(ctx.collectionRef(COLLECTIONS.QUALITY_INSPECTIONS));

    const docData: QualityInspection = {

      ...data,

      id: ref.id,

      inspectionNumber,

      status: 'scheduled',

      scheduledDate: Timestamp.fromDate(data.scheduledDate),

      inspectedQuantity: data.inspectedQuantity,

      passedQuantity: 0,

      failedQuantity: 0,

      holdQuantity: 0,

      qualityHoldQuantity: data.qualityHoldQuantity ?? 0,

      qualityHoldReleasedQuantity: 0,

      checks: data.checks,

      createdBy: ctx.userId,

      createdAt: Timestamp.now(),

      updatedAt: Timestamp.now(),

    };

    ctx.set(ref, docData);

    return docData;

  }



  async createInspection(data: QualityInspectionCreate): Promise<QualityInspection> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    if (!Number.isFinite(data.inspectedQuantity) || data.inspectedQuantity <= 0) {

      throw new Error('Inspected quantity must be positive and finite');

    }

    if (data.qualityHoldQuantity !== undefined && (!Number.isFinite(data.qualityHoldQuantity) || data.qualityHoldQuantity < 0)) {

      throw new Error('Quality hold quantity must be a non-negative finite number');

    }



    const inspectionNumber = await documentNumberService.next('QI');



    return runBusinessTransaction({

      operation: async (ctx) => this.createInspectionInTxn(ctx, data, inspectionNumber),

      audit: {

        action: 'create',

        resource: COLLECTIONS.QUALITY_INSPECTIONS,

        resourceId: (r) => r.id,

        metadata: { inspectionNumber, inspectionType: data.inspectionType },

      },

    });  }



  async startInspection(id: string): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);

        const snap = await ctx.get(ref);

        const data = snap.data();

        if (!data) throw new Error('Inspection not found');

        if (data.status !== 'scheduled') throw new Error('Only scheduled inspections can be started');

        const performedDate = Timestamp.now();

        assertNotInFuture(performedDate, 'Performed date');

        assertOnOrAfter(performedDate, data.scheduledDate, 'Performed date', 'Scheduled date');

        ctx.update(ref, {

          status: 'in_progress',

          performedDate,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'start', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id },

    });

  }



  async completeInspection(

    id: string,

    result: InspectionResult,

    checks: QualityInspection['checks'],

    passedQuantity: number,

    failedQuantity: number,

    holdQuantity: number,

    notes?: string,

  ): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);

        const snap = await ctx.get(ref);

        const data = snap.data();

        if (!data) throw new Error('Inspection not found');

        if (data.status !== 'in_progress') throw new Error('Only in-progress inspections can be completed');

        validateInspectionCompletion(data.inspectedQuantity, result, passedQuantity, failedQuantity, holdQuantity);

        ctx.update(ref, {

          status: 'completed',

          result,

          checks,

          passedQuantity,

          failedQuantity,

          holdQuantity,

          notes,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'complete', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id, metadata: { result } },

    });



    if (result === 'pass') {

      // Post-commit: the completion above is already saved. A failed release

      // must not be reported as a failed completion (the old behaviour told the

      // user «فشل إتمام الفحص» and hid that the stock was still held).

      try {

        await this.releaseInspectionStock(id);

      } catch (e) {

        console.error('Failed to release inspection stock', id, e);

        surfaceWarning({

          title: 'لم يُحرَّر المخزون المحتجز',

          description:

            'تم إكمال الفحص بنجاح، لكن تعذّر تحرير الكمية المحتجزة في المخزون. '

            + 'راجع مسؤول المخزون لتحرير الحجز حتى لا يبقى المخزون محتجزاً بلا سبب.',

        });

      }

    }



    // Post-commit linkage (additive, best-effort): a failed inspection

    // quarantines the inspected lot, and a failed/conditional inspection

    // drafts an NCR carrying the inspection's references. This never fails

    // the completion itself — but a linkage error is NOT silent: the

    // inspection is already recorded as failed while its NCR does not exist,

    // so the nonconformance disappears from the quality system and nobody is

    // told. Mirrors `ProcurementService.postGoodsReceipt`'s

    // `inspectionFailures` + `surfaceWarning` pattern.

    if (result === 'fail' || result === 'conditional') {

      try {

        await this.linkFailedInspection(id, result, failedQuantity, holdQuantity, notes);

      } catch (e) {

        console.error('Failed to link failed inspection', id, e);

        // The inspection itself is recorded — only the derived NCR is missing —

        // so this is a caveat on a committed write, not a failure of it.

        surfaceWarning({

          title: 'تعذّر إنشاء تقرير عدم المطابقة تلقائياً',

          description:

            'تم إكمال الفحص وتسجيله كـ«'

            + (result === 'fail' ? 'فاشل' : 'مشروط')

            + '»، لكن لم يتم إنشاء تقرير عدم المطابقة تلقائياً. أنشئ التقرير يدوياً من شاشة الجودة '

            + 'حتى لا تُفقد حالة عدم المطابقة من سجل الجودة.',

        });

      }

    }

  }



  async releaseInspectionStock(id: string, releaseQuantity?: number): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);
    if (releaseQuantity !== undefined && (!Number.isFinite(releaseQuantity) || releaseQuantity < 0)) {
      throw new Error('Release quantity must be a finite non-negative number');
    }
    const inspection = await this.inspections.getById(id);
    if (!inspection) throw new Error('Inspection not found');
    if (inspection.status !== 'completed' || (inspection.result !== 'pass' && inspection.result !== 'conditional')) {
      throw new Error('Only completed passing or conditional inspections can release stock');
    }
    if (inspection.referenceType === 'sales_return') return;
    const holdQuantity = Math.max(0, inspection.qualityHoldQuantity ?? 0);
    const releasedQuantity = Math.max(0, inspection.qualityHoldReleasedQuantity ?? 0);
    if (holdQuantity <= releasedQuantity) return;

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(
      inspection.productId,
      inspection.warehouseId ?? '',
    );
    const lot = inspection.lotNumber
      ? await lotService.getStockLot(inspection.lotNumber, inspection.productId, inspection.warehouseId ?? '')
      : null;
    const serial = inspection.serialNumber
      ? await serialNumberService.getSerialNumber(inspection.serialNumber)
      : null;
    if (inspection.lotNumber && !lot) throw new Error(`Inspection lot ${inspection.lotNumber} was not found`);
    if (inspection.serialNumber && !serial) throw new Error(`Inspection serial ${inspection.serialNumber} was not found`);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const inspectionRef = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);
        const lotRef = lot ? ctx.docRef(COLLECTIONS.STOCK_LOTS, lot.id) : null;
        const serialRef = serial ? ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, serial.id) : null;
        const [inspectionSnap, stockSnap, lotSnap, serialSnap] = await Promise.all([
          ctx.get(inspectionRef),
          ctx.get(stockRef),
          lotRef ? ctx.get(lotRef) : Promise.resolve(null),
          serialRef ? ctx.get(serialRef) : Promise.resolve(null),
        ]);
        const current = inspectionSnap.data() as QualityInspection | undefined;
        const stock = stockSnap.data() as StockLevel | undefined;
        if (!current || current.status !== 'completed' || (current.result !== 'pass' && current.result !== 'conditional')) {
          throw new Error('Inspection is no longer a completed passing inspection');
        }
        if (!stock) throw new Error('Stock level not found for quality release');
        const remaining = Math.max(0, (current.qualityHoldQuantity ?? 0) - (current.qualityHoldReleasedQuantity ?? 0));
        if (remaining <= 0) return;
        // Previously released accepted stock must not count again on a retry.
        const acceptedRemaining = Math.max(0, (current.passedQuantity ?? 0) - (current.qualityHoldReleasedQuantity ?? 0));
        const toRelease = releaseQuantity === undefined
          ? remaining
          : Math.min(remaining, releaseQuantity);
        const release = Math.min(toRelease, acceptedRemaining);
        if (release <= 0) return;
        const quarantined = InventoryTransactionService.num(stock.quarantinedQuantity);
        if (quarantined + 1e-9 < release) throw new Error('Insufficient quarantine hold to release');
        const nextQuarantined = quarantined - release;
        ctx.update(stockRef, {
          quarantinedQuantity: nextQuarantined,
          availableQuantity: InventoryTransactionService.availableOf({ ...stock, quarantinedQuantity: nextQuarantined }),
        });

        const currentLot = lotSnap?.data() as StockLot | undefined;
        if (lotRef) {
          if (!currentLot) throw new Error('Inspection lot was not found');
          const lotHeld = InventoryTransactionService.num(currentLot.quarantinedQuantity);
          if (lotHeld + 1e-9 < release) throw new Error('Insufficient lot quarantine hold to release');
          const nextLotHeld = Math.max(0, lotHeld - release);
          ctx.update(lotRef, {
            quarantinedQuantity: nextLotHeld,
            availableQuantity: InventoryTransactionService.availableOf({ ...currentLot, quarantinedQuantity: nextLotHeld }),
            status: nextLotHeld > 0 ? 'quarantine' : 'active',
            qualityStatus: nextLotHeld > 0 ? 'conditional' : 'passed',
          });
        }
        const currentSerial = serialSnap?.data() as SerialNumber | undefined;
        if (serialRef) {
          if (!currentSerial) throw new Error('Inspection serial was not found');
          ctx.update(serialRef, { qualityStatus: 'passed' });
        }
        ctx.update(inspectionRef, { qualityHoldReleasedQuantity: (current.qualityHoldReleasedQuantity ?? 0) + release, updatedAt: serverTimestamp() });
      },
      audit: { action: 'INSPECTION_STOCK_RELEASED', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: id },
    });
  }
  async releaseCustomerReturnStock(returnId: string, inspectionId: string): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    const inspection = await this.inspections.getById(inspectionId);

    if (!inspection) throw new Error('Customer return inspection not found');

    if (inspection.referenceType !== 'sales_return' || inspection.referenceId !== returnId) {

      throw new Error('Inspection is not linked to this customer return');

    }

    if (inspection.status !== 'completed' || inspection.result !== 'pass') {

      throw new Error('Only a completed passing inspection can release customer return stock');

    }

    const returns = new BaseService<SalesReturn>(COLLECTIONS.SALES_RETURNS);

    const ledgers = new BaseService<DeliveryReturnLedger>(COLLECTIONS.DELIVERY_RETURN_LEDGERS);

    const salesReturn = await returns.getById(returnId);

    if (!salesReturn || salesReturn.status !== 'posted') throw new Error('Customer return is not posted');

    const ledger = await ledgers.getById(salesReturn.deliveryId);

    const entry = ledger?.entries.find((candidate) => candidate.returnId === returnId);

    if (!ledger || !entry || entry.status !== 'returned') throw new Error('Customer return stock ownership is not available for release');

    const productItems = entry.items.filter((item) => item.productId === inspection.productId);

    if (productItems.length === 0) throw new Error('Customer return inspection product is not in the return ownership');

    const ownedQuantity = productItems.reduce((sum, item) => sum + item.quantity, 0);

    const quantity = inspection.qualityHoldQuantity ?? ownedQuantity;

    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > ownedQuantity + 1e-9) throw new Error('Customer return quality hold quantity is invalid');

    const lotIds = [...new Set(productItems.flatMap((item) => item.lotAllocations.map((allocation) => allocation.lotId)))];

    const serialIds = [...new Set(productItems.flatMap((item) => item.serialNumberIds))];

    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(inspection.productId, salesReturn.warehouseId);

    const lotDocuments = await Promise.all(lotIds.map((lotId) => new BaseService<StockLot>(COLLECTIONS.STOCK_LOTS).getById(lotId)));

    const serialDocuments = await Promise.all(serialIds.map((serialId) => new BaseService<SerialNumber>(COLLECTIONS.SERIAL_NUMBERS).getById(serialId)));

    if (lotIds.some((_, index) => !lotDocuments[index])) throw new Error('Customer return lot was not found');

    if (serialIds.some((_, index) => !serialDocuments[index])) throw new Error('Customer return serial was not found');



    await runBusinessTransaction({

      operation: async (ctx) => {

        const inspectionRef = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, inspectionId);

        const returnRef = ctx.docRef(COLLECTIONS.SALES_RETURNS, returnId);

        const ledgerRef = ctx.docRef(COLLECTIONS.DELIVERY_RETURN_LEDGERS, salesReturn.deliveryId);

        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId);

        const lotRefs = lotIds.map((lotId) => ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId));

        const serialRefs = serialIds.map((serialId) => ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, serialId));

        const reads = await Promise.all([

          ctx.get(inspectionRef), ctx.get(returnRef), ctx.get(ledgerRef), ctx.get(stockRef),

          ...lotRefs.map((ref) => ctx.get(ref)), ...serialRefs.map((ref) => ctx.get(ref)),

        ]);

        const currentInspection = reads[0]?.data() as QualityInspection | undefined;

        const currentReturn = reads[1]?.data() as SalesReturn | undefined;

        const currentLedger = reads[2]?.data() as DeliveryReturnLedger | undefined;

        const stock = reads[3]?.data() as StockLevel | undefined;

        if (!currentInspection || currentInspection.status !== 'completed' || currentInspection.result !== 'pass') {

          throw new Error('Customer return inspection is no longer a completed passing inspection');

        }

        if (!currentReturn || currentReturn.status !== 'posted') throw new Error('Customer return is not posted');

        const currentEntry = currentLedger?.entries.find((candidate) => candidate.returnId === returnId);

        if (!currentLedger || !currentEntry || currentEntry.status !== 'returned') throw new Error('Customer return stock ownership is not available for release');

        if (!stock) throw new Error('Customer return stock level was not found');

        const alreadyReleased = currentInspection.qualityHoldReleasedQuantity ?? 0;

        const remaining = Math.max(0, quantity - alreadyReleased);

        if (remaining <= 0) return;

        const quarantined = InventoryTransactionService.num(stock.quarantinedQuantity);

        if (quarantined + 1e-9 < remaining) throw new Error('Insufficient customer return quarantine hold to release');

        const nextQuarantined = quarantined - remaining;

        ctx.update(stockRef, {

          quarantinedQuantity: nextQuarantined,

          availableQuantity: InventoryTransactionService.availableOf({ ...stock, quarantinedQuantity: nextQuarantined }),

        });

        for (const [index, lotRef] of lotRefs.entries()) {

          const lot = reads[4 + index]?.data() as StockLot | undefined;

          if (!lot) throw new Error('Customer return lot was not found');

          const quantityToRelease = productItems.flatMap((item) => item.lotAllocations).filter((allocation) => allocation.lotId === lot.id).reduce((sum, allocation) => sum + allocation.quantity, 0);

          const nextHeld = Math.max(0, InventoryTransactionService.num(lot.quarantinedQuantity) - quantityToRelease);

          ctx.update(lotRef, {

            quarantinedQuantity: nextHeld,

            availableQuantity: InventoryTransactionService.availableOf({ ...lot, quarantinedQuantity: nextHeld }),

            status: nextHeld > 0 ? 'quarantine' : 'active',

            qualityStatus: nextHeld > 0 ? 'conditional' : 'passed',

          });

        }

        for (const [index, serialRef] of serialRefs.entries()) {

          const serial = reads[4 + lotRefs.length + index]?.data() as SerialNumber | undefined;

          if (!serial) throw new Error('Customer return serial was not found');

          ctx.update(serialRef, { status: 'in_stock', qualityStatus: 'passed' });

        }

        ctx.update(inspectionRef, { qualityHoldReleasedQuantity: alreadyReleased + remaining, updatedAt: serverTimestamp() });

      },

      audit: { action: 'CUSTOMER_RETURN_STOCK_RELEASED', resource: COLLECTIONS.SALES_RETURNS, resourceId: returnId, metadata: { inspectionId } },

    });

  }



  private async linkFailedInspection(

    inspectionId: string,

    result: InspectionResult,

    failedQuantity: number,

    holdQuantity: number,

    notes?: string,

  ): Promise<void> {

    const inspection = await this.inspections.getById(inspectionId);

    if (!inspection) return;

    const auth = await AuthorizationService.resolveAuthContext();



    if (inspection.referenceType === 'stock_lot' && inspection.referenceId) {

      try {

        await lotService.quarantineLot(

          inspection.referenceId,

          `حجر صحي تلقائي: ${result === 'fail' ? 'فشل' : 'مشروط'} الفحص ${inspection.inspectionNumber}`,

          auth.userId,

          auth.userEmail,

          result === 'fail' ? 'failed' : 'conditional',

        );

      } catch (e) {

        // Best-effort: the reference may be a lot number rather than a lot

        // document id, or the lot may be gone. The NCR below still links it.

        console.error('Auto-quarantine skipped for inspection', inspectionId, e);

      }

    }



    await this.createNcr({

      title: `عدم مطابقة من الفحص ${inspection.inspectionNumber}`,

      description: `نتيجة الفحص: ${result}. ${notes ?? inspection.notes ?? ''} (فحص ${inspection.inspectionNumber} للمنتج ${inspection.productName})`,

      severity: result === 'fail' ? 'major' : 'minor',

      source: 'inspection',

      productId: inspection.productId,

      productCode: inspection.productCode,

      productName: inspection.productName,

      lotNumber: inspection.lotNumber,

      serialNumber: inspection.serialNumber,

      productionOrderId: inspection.referenceType === 'production_order' ? inspection.referenceId : undefined,

      goodsReceiptId: inspection.referenceType === 'purchase_receipt' ? inspection.referenceId : undefined,

      warehouseId: inspection.warehouseId,

      warehouseName: inspection.warehouseName,

      affectedQuantity: failedQuantity + (result === 'conditional' ? holdQuantity : 0),

      reportedBy: inspection.inspectorId,

      reportedByName: inspection.inspectorName,

    });

  }



  /**

   * Open (non-closed, non-cancelled) NCRs linked to a goods receipt.

   * Used as an additive guard by GR posting. Single-field query +

   * client-side status filter: no composite index needed.

   */

  async getOpenNcrsForGr(goodsReceiptId: string): Promise<Ncr[]> {

    const ncrs = await this.ncrs.query({

      constraints: [where('goodsReceiptId', '==', goodsReceiptId)],

      limitCount: 50,

    });

    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');

  }



  /**

   * Open (non-closed, non-cancelled) NCRs for a product. Used as an

   * additive guard by delivery completion (narrowed there to judged-bad or

   * critical stock so unrelated minor NCRs don't halt daily sales).

   */

  async getOpenNcrsForProduct(productId: string): Promise<Ncr[]> {

    const ncrs = await this.ncrs.query({

      constraints: [where('productId', '==', productId)],

      limitCount: 50,

    });

    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');

  }



  /** Open NCRs across several products (return-dialog pickers; `in` caps at 10). */

  async getOpenNcrsForProducts(productIds: string[]): Promise<Ncr[]> {

    const ids = [...new Set(productIds)].slice(0, 10);

    if (ids.length === 0) return [];

    const ncrs = await this.ncrs.query({

      constraints: [where('productId', 'in', ids)],

      limitCount: 50,

    });

    return ncrs.filter((n) => n.status !== 'closed' && n.status !== 'cancelled');

  }



  async cancelInspection(id: string): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.QUALITY_INSPECTIONS, id);

        const snap = await ctx.get(ref);

        const data = snap.data();

        if (!data) throw new Error('Inspection not found');

        if (data.status !== 'scheduled' && data.status !== 'in_progress') {

          throw new Error('Only scheduled or in-progress inspections can be cancelled');

        }

        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });

      },

      audit: { action: 'cancel', resource: COLLECTIONS.QUALITY_INSPECTIONS, resourceId: () => id },

    });

  }



  async listInspections(filters: {

    inspectionType?: string;

    status?: string;

    result?: string;

    productId?: string;

    limit?: number;

  } = {}) {

    const constraints = [];

    if (filters.inspectionType) constraints.push(where('inspectionType', '==', filters.inspectionType));

    if (filters.status) constraints.push(where('status', '==', filters.status));

    if (filters.result) constraints.push(where('result', '==', filters.result));

    if (filters.productId) constraints.push(where('productId', '==', filters.productId));



    return this.inspections.query({

      constraints,

      orderByField: 'scheduledDate',

      orderDirection: 'desc',

      limitCount: filters.limit ?? 50,

    });

  }



  async getInspectionById(id: string) {

    return this.inspections.getById(id);

  }



  async listInspectionsPage(filters: {

    inspectionType?: string;

    status?: string;

    result?: string;

    productId?: string;

    pageSize?: number;

    cursor?: unknown;

  } = {}): Promise<PaginatedResult<QualityInspection>> {

    const constraints = [];

    if (filters.inspectionType) constraints.push(where('inspectionType', '==', filters.inspectionType));

    if (filters.status) constraints.push(where('status', '==', filters.status));

    if (filters.result) constraints.push(where('result', '==', filters.result));

    if (filters.productId) constraints.push(where('productId', '==', filters.productId));



    return this.inspections.queryPaginated({

      constraints,

      orderByField: 'scheduledDate',

      orderDirection: 'desc',

      limitCount: filters.pageSize ?? 50,

      cursor: filters.cursor,

    });

  }



  // ── NCRs ─────────────────────────────────────────────────────────────────────



  async createNcr(data: NcrCreate): Promise<Ncr> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);



    const ncrNumber = await documentNumberService.next('NCR');



    return runBusinessTransaction({

      operation: async (ctx) => {

        const reportedDate = Timestamp.now();

        assertNotInFuture(reportedDate, 'Reported date');

        if (data.goodsReceiptId) {

          await assertParentExists(ctx, COLLECTIONS.GOODS_RECEIPTS, data.goodsReceiptId, 'Goods receipt');

        }

        if (data.productionOrderId) {

          await assertParentExists(ctx, COLLECTIONS.PRODUCTION_ORDERS, data.productionOrderId, 'Production order');

        }

        if (data.customerId) {

          await assertParentExists(ctx, COLLECTIONS.CUSTOMERS, data.customerId, 'Customer');

        }

        if (data.productId) {

          await assertParentExists(ctx, COLLECTIONS.PRODUCTS, data.productId, 'Product');

        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.NCRS));

        const docData: Ncr = {

          ...data,

          id: ref.id,

          ncrNumber,

          status: 'open',

          reportedDate,

          affectedQuantity: data.affectedQuantity,

          createdBy: ctx.userId,

          createdAt: Timestamp.now(),

          updatedAt: Timestamp.now(),

        };

        ctx.set(ref, docData);

        return docData;

      },

      audit: {

        action: 'create',

        resource: COLLECTIONS.NCRS,

        resourceId: (r) => r.id,

        metadata: { ncrNumber, severity: data.severity, source: data.source },

      },

    });

  }



  async updateNcrStatus(id: string, status: Ncr['status']): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.NCRS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Ncr | undefined;

        if (!current) throw new Error('NCR not found');

        requireTransition(ncrTransitions, current.status, status, 'NCR');

        ctx.update(ref, { status, updatedAt: serverTimestamp() });

      },

      audit: { action: 'update_status', resource: COLLECTIONS.NCRS, resourceId: () => id, metadata: { status } },

    });

  }



  async investigateNcr(

    id: string,

    rootCause: string,

    rootCauseCategory: Ncr['rootCauseCategory'],

    options?: { assignee?: string; targetDate?: Date },

  ): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.NCRS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Ncr | undefined;

        if (!current) throw new Error('NCR not found');

        requireTransition(ncrTransitions, current.status, 'investigating', 'NCR');

        const update: Record<string, unknown> = {

          status: 'investigating',

          rootCause,

          rootCauseCategory,

          updatedAt: serverTimestamp(),

        };

        // Optional G04 ownership fields: only persisted when provided, so old

        // NCRs and old 3-arg callers are unaffected.

        if (options?.assignee) update.assignee = options.assignee;

        if (options?.targetDate) update.targetDate = Timestamp.fromDate(options.targetDate);

        ctx.update(ref, update);

      },

      audit: { action: 'investigate', resource: COLLECTIONS.NCRS, resourceId: () => id },

    });

  }



  async dispositionNcr(

    id: string,

    disposition: Ncr['disposition'],

    dispositionBy: string,

    dispositionNotes?: string,

  ): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.NCRS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Ncr | undefined;

        if (!current) throw new Error('NCR not found');

        requireTransition(ncrTransitions, current.status, 'corrective_action', 'NCR');

        ctx.update(ref, {

          status: 'corrective_action',

          disposition,

          dispositionBy,

          dispositionDate: Timestamp.now(),

          dispositionNotes,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'disposition', resource: COLLECTIONS.NCRS, resourceId: () => id, metadata: { disposition } },

    });

  }



  async closeNcr(id: string, actualCost?: number): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.NCRS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Ncr | undefined;

        if (!current) throw new Error('NCR not found');

        if (current.status !== 'corrective_action' && current.status !== 'verified') {

          throw new Error(`Illegal NCR transition from ${current.status} to closed`);

        }

        ctx.update(ref, {

          status: 'closed',

          actualCost,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'close', resource: COLLECTIONS.NCRS, resourceId: () => id },

    });

  }



  async listNcrs(filters: {

    severity?: string;

    status?: string;

    source?: string;

    productId?: string;

    productionOrderId?: string;

    limit?: number;

  } = {}) {

    const constraints = [];

    if (filters.severity) constraints.push(where('severity', '==', filters.severity));

    if (filters.status) constraints.push(where('status', '==', filters.status));

    if (filters.source) constraints.push(where('source', '==', filters.source));

    if (filters.productId) constraints.push(where('productId', '==', filters.productId));

    if (filters.productionOrderId) constraints.push(where('productionOrderId', '==', filters.productionOrderId));



    return this.ncrs.query({

      constraints,

      orderByField: 'reportedDate',

      orderDirection: 'desc',

      limitCount: filters.limit ?? 50,

    });

  }



  async getNcrById(id: string) {

    return this.ncrs.getById(id);

  }



  async listNcrsPage(filters: {

    severity?: string;

    status?: string;

    source?: string;

    productId?: string;

    productionOrderId?: string;

    pageSize?: number;

    cursor?: unknown;

  } = {}): Promise<PaginatedResult<Ncr>> {

    const constraints = [];

    if (filters.severity) constraints.push(where('severity', '==', filters.severity));

    if (filters.status) constraints.push(where('status', '==', filters.status));

    if (filters.source) constraints.push(where('source', '==', filters.source));

    if (filters.productId) constraints.push(where('productId', '==', filters.productId));

    if (filters.productionOrderId) constraints.push(where('productionOrderId', '==', filters.productionOrderId));



    return this.ncrs.queryPaginated({

      constraints,

      orderByField: 'reportedDate',

      orderDirection: 'desc',

      limitCount: filters.pageSize ?? 50,

      cursor: filters.cursor,

    });

  }



  // ── CAPAs ────────────────────────────────────────────────────────────────────



  async createCapa(data: CapaCreate): Promise<Capa> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    if (!Array.isArray(data.actions) || data.actions.length === 0) {

      throw new Error('CAPA must contain at least one action');

    }



    const capaNumber = await documentNumberService.next('CAPA');



    return runBusinessTransaction({

      operation: async (ctx) => {

        assertNotInFuture(data.targetDate, 'Target date');

        if (data.ncrId) {

          await assertParentExists(ctx, COLLECTIONS.NCRS, data.ncrId, 'NCR');

        }

        const ref = doc(ctx.collectionRef(COLLECTIONS.CAPAS));

        const actions: CapaAction[] = data.actions.map((a, i) => ({

          ...a,

          id: `action-${i + 1}`,

          status: 'pending' as const,

        }));



        const docData: Capa = {

          ...data,

          id: ref.id,

          capaNumber,

          status: 'open',

          actions,

           targetDate: Timestamp.fromDate(data.targetDate as Date),

          createdBy: ctx.userId,

          createdAt: Timestamp.now(),

          updatedAt: Timestamp.now(),

        };

        ctx.set(ref, docData);

        return docData;

      },

      audit: {

        action: 'create',

        resource: COLLECTIONS.CAPAS,

        resourceId: (r) => r.id,

        metadata: { capaNumber, capaType: data.capaType, priority: data.priority },

      },

    });

  }



  async updateCapaStatus(id: string, status: Capa['status']): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.CAPAS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Capa | undefined;

        if (!current) throw new Error('CAPA not found');

        requireTransition(capaTransitions, current.status, status, 'CAPA');

        const update: Record<string, unknown> = { status, updatedAt: serverTimestamp() };

        if (status === 'closed' || status === 'effective') {

          update.completedDate = Timestamp.now();

        }

        ctx.update(ref, update);

      },

      audit: { action: 'update_status', resource: COLLECTIONS.CAPAS, resourceId: () => id, metadata: { status } },

    });

  }



  async completeCapaAction(

    capaId: string,

    actionId: string,

    completedNotes: string,

  ): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    if (!completedNotes?.trim()) throw new Error('CAPA completion notes are required');



    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.CAPAS, capaId);

        const snap = await ctx.get(ref);

        const capa = snap.data() as Capa | undefined;

        if (!capa) throw new Error('CAPA not found');

        if (capa.status !== 'action_planned' && capa.status !== 'implementing') {

          throw new Error(`CAPA actions can only be completed from action_planned or implementing, not ${capa.status}`);

        }

        const action = capa.actions.find((candidate) => candidate.id === actionId);

        if (!action) throw new Error('CAPA action not found');

        if (action.status === 'completed') throw new Error('CAPA action is already completed');

        const completedDate = Timestamp.now();

        assertNotInFuture(completedDate, 'Completion date');

        assertOnOrAfter(completedDate, capa.targetDate, 'Completion date', 'Target date');

        const updatedActions = capa.actions.map((candidate) =>

          candidate.id === actionId

            ? { ...candidate, status: 'completed' as const, completedNotes: completedNotes.trim(), completedDate }

            : candidate,

        );

        const newStatus = updatedActions.every((candidate) => candidate.status === 'completed') ? 'verifying' : capa.status;

        ctx.update(ref, {

          actions: updatedActions,

          status: newStatus,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'complete_action', resource: COLLECTIONS.CAPAS, resourceId: () => capaId, metadata: { actionId } },

    });

  }



  async verifyCapa(

    id: string,

    verificationResult: Capa['verificationResult'],

    verifiedBy: string,

  ): Promise<void> {

    await AuthorizationService.requirePermission(Permissions.QUALITY_WRITE);

    if (!['effective', 'partially_effective', 'ineffective'].includes(verificationResult ?? '')) {

      throw new Error('Invalid CAPA verification result');

    }

    const newStatus = verificationResult === 'effective' ? 'effective' : 'open';



    await runBusinessTransaction({

      operation: async (ctx) => {

        const ref = ctx.docRef(COLLECTIONS.CAPAS, id);

        const snap = await ctx.get(ref);

        const current = snap.data() as Capa | undefined;

        if (!current) throw new Error('CAPA not found');

        requireTransition(capaTransitions, current.status, newStatus, 'CAPA');

        ctx.update(ref, {

          verificationResult,

          verificationDate: Timestamp.now(),

          verifiedBy,

          status: newStatus,

          updatedAt: serverTimestamp(),

        });

      },

      audit: { action: 'verify', resource: COLLECTIONS.CAPAS, resourceId: () => id, metadata: { verificationResult } },

    });

  }



  async listCapas(filters: {

    capaType?: string;

    status?: string;

    priority?: string;

    assignedTo?: string;

    limit?: number;

  } = {}) {

    const constraints = [];

    if (filters.capaType) constraints.push(where('capaType', '==', filters.capaType));

    if (filters.status) constraints.push(where('status', '==', filters.status));

    if (filters.priority) constraints.push(where('priority', '==', filters.priority));

    if (filters.assignedTo) constraints.push(where('assignedTo', '==', filters.assignedTo));



    return this.capas.query({

      constraints,

      orderByField: 'targetDate',

      orderDirection: 'asc',

      limitCount: filters.limit ?? 50,

    });

  }



  async getCapaById(id: string) {

    return this.capas.getById(id);

  }



  // ── Dashboard ────────────────────────────────────────────────────────────────



  async getDashboardSummary(): Promise<QualityDashboardSummary> {

    const [openNcrs, openCapas, overdueCapas, scheduledThisWeek, pendingInspections, criticalNcrs] =

      await Promise.all([

        // `verified` counts as OPEN. A verified NCR means the corrective action is

        // done but QA has not yet signed the goods off, and that is exactly the

        // state in which the goods must stay blocked: `postGoodsReceipt` refuses

        // to book a GR while `getOpenNcrsForGr` returns rows, and that guard

        // treats `verified` as open. This KPI list was the only place that

        // disagreed, so a `verified` NCR blocked posting while the dashboard

        // reported 0 open. Mirrors `isOpenNcr` in modules/procurement/lib/dashboardAlerts.ts

        // (which pins this rule in dashboardAlerts.test.ts) and

        // `getOpenNcrsForGr` above.

        this.ncrs.query({ constraints: [where('status', 'in', ['open', 'investigating', 'containment', 'corrective_action', 'verified'])], limitCount: 100 }),

        // CAPA: `verifying` IS open (approved decision) — the corrective actions

        // are done but the CAPA is not signed off, and `capaTransitions` lets it

        // fall back to `open`, so it is unresolved work. Both queries read the one

        // shared list in src/lib/capaOpenStatus.ts, so the KPI and the CAPA page

        // can no longer disagree about what "open" means.

        this.capas.query({ constraints: [where('status', 'in', [...OPEN_CAPA_STATUSES])], limitCount: 100 }),

        this.capas.query({ constraints: [where('status', 'in', [...OPEN_CAPA_STATUSES]), where('targetDate', '<', Timestamp.now())], limitCount: 100 }),

        this.inspections.query({ constraints: [where('status', '==', 'scheduled')], limitCount: 100 }),

        this.inspections.query({ constraints: [where('status', '==', 'in_progress')], limitCount: 100 }),

        // `!= 'closed'` also matches `cancelled`, so this counted cancelled NCRs

        // as critical-open while the openNcrs query above did not. Pin it to the

        // same explicit set.

        this.ncrs.query({ constraints: [where('severity', '==', 'critical'), where('status', 'in', ['open', 'investigating', 'containment', 'corrective_action', 'verified'])], limitCount: 100 }),

      ]);



    // Compute first-pass yield from recent inspections

    const recentInspections = await this.inspections.query({

      constraints: [where('status', '==', 'completed')],

      orderByField: 'performedDate',

      orderDirection: 'desc',

      limitCount: 100,

    });

    const totalRecent = recentInspections.length;

    const passedRecent = recentInspections.filter((i) => i.result === 'pass').length;

    const currentYield = totalRecent > 0 ? Math.round((passedRecent / totalRecent) * 10000) / 100 : 0;



    // NCR trend (last 6 months) — bucket NCRs by reported month

    const now = new Date();

    const monthKeys: string[] = [];

    for (let i = 5; i >= 0; i--) {

      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));

      monthKeys.push(d.toISOString().slice(0, 7));

    }

    const sixMonthsStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));

    const trendNcrs = await this.ncrs.query({

      constraints: [where('reportedDate', '>=', Timestamp.fromDate(sixMonthsStart))],

      limitCount: 1000,

    });

    const countsByPeriod = new Map(monthKeys.map((period) => [period, 0]));

    for (const ncr of trendNcrs) {

      const raw: unknown = ncr.reportedDate;

      const reportedDate = raw && typeof raw === 'object' && typeof (raw as { toDate?: unknown }).toDate === 'function'

        ? (raw as { toDate(): Date }).toDate()

        : (raw as Date);

      const period = reportedDate.toISOString().slice(0, 7);

      if (countsByPeriod.has(period)) {

        countsByPeriod.set(period, (countsByPeriod.get(period) ?? 0) + 1);

      }

    }

    const ncrTrend = monthKeys.map((period) => ({ period, count: countsByPeriod.get(period) ?? 0 }));



    return {

      openNcrs: openNcrs.length,

      openCapas: openCapas.length,

      overdueCapas: overdueCapas.length,

      scheduledThisWeek: scheduledThisWeek.length,

      pendingInspections: pendingInspections.length,

      currentYield,

      yieldNumerator: passedRecent,

      yieldDenominator: totalRecent,

      criticalNcrs: criticalNcrs.length,

      ncrTrend,

    };

  }

}



export const qualityService = new QualityService();

