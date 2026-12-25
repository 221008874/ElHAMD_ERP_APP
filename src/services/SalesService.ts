import { where, Timestamp, doc, query, collection, getDocs, serverTimestamp, type DocumentReference, type DocumentSnapshot, type QueryConstraint } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BaseService, type PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction, runBusinessBatch, type TransactionContext } from './TransactionContext';
import { documentNumberService } from './DocumentNumberService';
import { InventoryTransactionService } from './InventoryTransactionService';
import { accountingEventHandler } from './AccountingEventHandler';
import { accountingSettingsService, accountingService } from './AccountingService';
import { accountBalanceService } from './AccountBalanceService';
import { fiscalPeriodService } from './FiscalPeriodService';
import { resolvePostingAccounts } from './postingAccounts';
import { qualityService } from './QualityService';
import { ProductsService } from './ProductsService';
import { AccountingPostingError } from '../types/errors';
import { customerInvoiceService } from './CustomerInvoiceService';
import { priceListService } from './PriceListService';
import { customersService } from './CustomersService';
import { REFERENCE_PICKER_MAX_LIMIT } from './referencePicker';
import { COLLECTIONS } from '../constants/collections';
import { tryToMillis, type DateLike } from './dateCompatibility';
import { notifyUsers } from './NotificationFanout';
import { Permissions } from '../constants/permissions';
import type { Customer } from '../types/firebase/customers';
import type { CustomerInvoice } from '../types/firebase/customer_invoices';
import type { Quotation, QuotationCreate, QuotationItem, QuotationUpdate } from '../types/firebase/quotations';
import type { LineItem } from '../types/firebase/common';
import type { SalesOrder, SalesOrderCreate, SalesOrderBackorder } from '../types/firebase/sales_orders';
import type { Delivery, DeliveryCreate } from '../types/firebase/deliveries';
import type { PickList, PickListLine, PickListLotAllocation } from '../types/firebase/pick_lists';
import type { StockBinBalance } from '../types/firebase/stock_bin_balances';
import { lotService, LotService } from './LotService';
import { serialNumberService } from './SerialNumberService';
import type {
  SalesReturn,
  SalesReturnCreate,
  DeliveryReturnLedger,
  DeliveryReturnLedgerEntry,
  DeliveryReturnLedgerState,
  DeliveryReturnEntryStatus,
} from '../types/firebase/sales_returns';
import type { JournalLine, JournalEntryStatus } from '../types/firebase/journal_entries';
import type { StockLevel } from '../types/firebase/stock_levels';
import type { StockLot } from '../types/firebase/stock_lots';
import type { InventoryReservation, InventoryReservationReleaseReason } from '../types/firebase/inventory_reservations';
import type { Warehouse } from '../types/firebase/warehouses';

const round2 = (n: number) => Math.round(n * 100) / 100;

type SalesLineAmounts = {
  grossAmount: number;
  discountAmount: number;
  netAmount: number;
  taxAmount: number;
};

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function getSalesLineAmounts(line: LineItem, quantity = line.quantity): SalesLineAmounts {
  const lineQuantity = Number.isFinite(quantity) ? quantity : 0;
  const sourceQuantity = numberOrZero(line.quantity);
  const ratio = sourceQuantity > 0 ? lineQuantity / sourceQuantity : 0;
  const unitPrice = numberOrZero(line.unitPrice);
  const sourceGross = unitPrice > 0 ? sourceQuantity * unitPrice : numberOrZero(line.totalPrice);
  const grossAmount = round2(sourceQuantity > 0 ? sourceGross * ratio : unitPrice > 0 ? lineQuantity * unitPrice : sourceGross);
  const discountRate = Math.min(100, Math.max(0, numberOrZero(line.discountRate)));
  const rawDiscount = line.discountAmount != null
    ? numberOrZero(line.discountAmount) * ratio
    : line.discountRate != null
      ? (grossAmount * discountRate) / 100
      : 0;
  const discountAmount = round2(Math.min(grossAmount, Math.max(0, rawDiscount)));
  const netAmount = round2(grossAmount - discountAmount);
  const taxRate = Math.min(100, Math.max(0, numberOrZero(line.taxRate)));
  const rawTax = line.taxAmount != null
    ? numberOrZero(line.taxAmount) * ratio
    : line.taxRate != null
      ? (netAmount * taxRate) / 100
      : 0;
  return {
    grossAmount,
    discountAmount,
    netAmount,
    taxAmount: round2(Math.max(0, rawTax)),
  };
}

export function normalizeSalesLineForQuantity(line: LineItem, quantity: number): LineItem {
  const amounts = getSalesLineAmounts(line, quantity);
  const normalized: LineItem = {
    ...line,
    quantity,
    totalPrice: amounts.grossAmount,
  };
  if (line.discountAmount == null && line.discountRate == null) {
    delete normalized.discountAmount;
  } else {
    normalized.discountAmount = amounts.discountAmount;
  }
  if (line.taxAmount == null && line.taxRate == null) {
    delete normalized.taxAmount;
  } else {
    normalized.taxAmount = amounts.taxAmount;
  }
  return normalized;
}

function canonicalizeSalesLine(source: LineItem, incoming: LineItem): LineItem {
  const normalized = normalizeSalesLineForQuantity(source, incoming.quantity);
  const result: LineItem = {
    ...normalized,
    ...incoming,
    productId: source.productId,
    productCode: source.productCode,
    productName: source.productName,
    unit: source.unit,
    quantity: normalized.quantity,
    unitPrice: normalized.unitPrice,
    totalPrice: normalized.totalPrice,
  };
  if (source.discountRate == null) {
    delete result.discountRate;
  } else {
    result.discountRate = source.discountRate;
  }
  if (normalized.discountAmount == null) {
    delete result.discountAmount;
  } else {
    result.discountAmount = normalized.discountAmount;
  }
  if (source.taxRate == null) {
    delete result.taxRate;
  } else {
    result.taxRate = source.taxRate;
  }
  if (normalized.taxAmount == null) {
    delete result.taxAmount;
  } else {
    result.taxAmount = normalized.taxAmount;
  }
  if (source.unitCost == null) {
    delete result.unitCost;
  } else {
    result.unitCost = source.unitCost;
  }
  return result;
}

/**
 * The delivery line a return line came from.
 *
 * A delivery can repeat a product across lines (a sales order can repeat it),
 * so matching by product id alone prices every return line from the FIRST one.
 * Prefer the candidate whose commercial terms the return line was copied from,
 * and fall back to the first delivered line only when no terms distinguish them.
 */
function findDeliverySourceLine(lines: LineItem[], item: LineItem): LineItem | undefined {
  const candidates = lines.filter((line) => line.productId === item.productId);
  if (candidates.length <= 1) return candidates[0];
  const terms = (line: LineItem) => ({
    unitPrice: line.unitPrice,
    discountRate: line.discountRate ?? 0,
    taxRate: line.taxRate ?? 0,
  });
  const wanted = terms(item);
  return (
    candidates.find((line) => {
      const t = terms(line);
      return t.unitPrice === wanted.unitPrice
        && t.discountRate === wanted.discountRate
        && t.taxRate === wanted.taxRate;
    })
    ?? candidates.find((line) => line.unitPrice === wanted.unitPrice)
    ?? candidates[0]
  );
}

/**
 * Refuse an UNKNOWN unit cost; accept a DECLARED zero.
 *
 * `MaterialCostingService` draws the same distinction for BOM components
 * (`Product.costPrice > 0` wins, else the BOM snapshot, and a non-finite value
 * is refused outright). The sales path used `numberOrZero`, which collapsed
 * "not configured" into "priced at zero" and produced a balanced-but-wrong
 * entry that relieved no inventory.
 *
 * A declared `0` is still legal and still means what it says: the goods are
 * free to the company. It is only the ABSENT or non-finite case that is
 * refused, because that is the case where a human would read the result as a
 * real cost.
 */
function requireUsableUnitCost(
  costPrice: unknown,
  line: { productId?: string; productName?: string; productCode?: string },
  context: string,
): number {
  if (typeof costPrice !== 'number' || !Number.isFinite(costPrice) || costPrice < 0) {
    const label = line.productName || line.productCode || line.productId || 'unknown product';
    throw new Error(
      `Product "${label}" has no usable cost price (resolved: ${String(costPrice)}) — `
      + `cost of goods sold cannot be booked for this ${context}. Set the product's cost price first.`,
    );
  }
  return costPrice;
}

/**
 * The cost the SALES side books for a delivered line.
 *
 * The line's own `unitCost` snapshot wins when it is usable; otherwise the
 * caller-resolved product master cost is used. A resolved value of 0 is passed
 * through deliberately — see `requireUsableUnitCost`.
 */
function deliveryUnitCost(line: LineItem, fallback: number | undefined): number {
  return line.unitCost != null && Number.isFinite(line.unitCost) && line.unitCost >= 0
    ? line.unitCost
    : numberOrZero(fallback);
}

function getLineLotAllocations(line: PickListLine): PickListLotAllocation[] {
  const source = line.lotAllocations?.length
    ? line.lotAllocations
    : line.lotId
      ? [{ lotId: line.lotId, quantity: line.pickedQty ?? 0 }]
      : [];
  const allocations = new Map<string, number>();
  for (const allocation of source) {
    allocations.set(allocation.lotId, (allocations.get(allocation.lotId) ?? 0) + allocation.quantity);
  }
  return [...allocations.entries()].map(([lotId, quantity]) => ({ lotId, quantity }));
}

type PreparedReservationLine = {
  productId: string;
  productName: string;
  warehouseId: string;
  quantity: number;
  stockLevelId: string;
};

type OwnedReservationLine = PreparedReservationLine & {
  reservationId: string;
};

type ReservationReadState = {
  line: OwnedReservationLine;
  stockRef: DocumentReference;
  stockSnap: DocumentSnapshot;
  reservationRef: DocumentReference | null;
  reservationSnap: DocumentSnapshot | null;
};

type ReleasedReservation = {
  productId: string;
  stockLevelId: string;
  reservationId: string;
  quantity: number;
};

export function salesOrderReservationId(salesOrderId: string, stockLevelId: string): string {
  return `${salesOrderId.length}:${salesOrderId}:${stockLevelId.length}:${stockLevelId}`;
}

/**
 * G03 — single source of truth for quotation totals (used by the service AND
 * the quotation-form preview so both always agree).
 *
 * Per line: gross = qty × unitPrice (stored as totalPrice, unchanged
 * semantics); discount = discountAmount ?? gross × discountRate% (clamped to
 * [0, gross]); tax = taxAmount ?? (gross − discount) × taxRate%. Headers:
 * subtotal = Σ gross, discountTotal = Σ discount, tax = Σ tax,
 * total = subtotal − discountTotal + tax. Old lines without discount/tax
 * fields compute exactly as before (0 discount, 0 tax).
 */
export function computeQuotationTotals<T extends LineItem>(items: T[]): {
  items: T[];
  subtotal: number;
  discountTotal: number;
  tax: number;
  total: number;
} {
  if (!items || items.length === 0) {
    throw new Error('Quotation must contain at least one line');
  }
  let subtotal = 0;
  let discountTotal = 0;
  let tax = 0;
  const normalized = items.map((line, idx) => {
    const label = `line ${idx + 1}`;
    const quantity = Number(line.quantity) || 0;
    const unitPrice = Number(line.unitPrice) || 0;
    if (!(quantity > 0)) throw new Error(`Invalid quantity on quotation ${label}: quantity must be positive`);
    if (!(unitPrice >= 0)) throw new Error(`Invalid unit price on quotation ${label}: price cannot be negative`);
    const gross = round2(quantity * unitPrice);
    const discountRate = Math.min(100, Math.max(0, Number(line.discountRate) || 0));
    const rawDiscount = line.discountAmount != null ? Number(line.discountAmount) || 0 : round2((gross * discountRate) / 100);
    const discount = round2(Math.min(Math.max(0, rawDiscount), gross));
    const net = round2(gross - discount);
    const taxRate = Math.min(100, Math.max(0, Number(line.taxRate) || 0));
    const lineTax = round2(Math.max(0, line.taxAmount != null ? Number(line.taxAmount) || 0 : round2((net * taxRate) / 100)));
    subtotal = round2(subtotal + gross);
    discountTotal = round2(discountTotal + discount);
    tax = round2(tax + lineTax);
    const out = {
      ...line,
      quantity,
      unitPrice,
      totalPrice: gross,
      discountAmount: discount,
      taxAmount: lineTax,
    } as T;
    if (line.discountRate != null) out.discountRate = discountRate;
    if (line.taxRate != null) out.taxRate = taxRate;
    return out;
  });
  return { items: normalized, subtotal, discountTotal, tax, total: round2(subtotal - discountTotal + tax) };
}

const QUOTATION_PRICE_TOLERANCE = 0.005;

type QuotationPriceOverride = {
  productId: string;
  productName: string;
  quotationUnitPrice: number;
  priceListUnitPrice: number;
  reason: string;
};

function toDate(value: unknown): Date | null {
  const ms = tryToMillis(value as DateLike);
  return ms === null ? null : new Date(ms);
}

function quotationExpiryTime(validUntil: unknown): number {
  const date = toDate(validUntil);
  if (!date) throw new Error('Quotation expiry date is missing or invalid');
  const expiry = new Date(date);
  expiry.setHours(23, 59, 59, 999);
  return expiry.getTime();
}

function assertQuotationNotExpired(validUntil: unknown, quoteNumber?: string): void {
  if (quotationExpiryTime(validUntil) < Date.now()) {
    throw new Error(`Quotation ${quoteNumber ?? ''} expired and cannot be approved or converted`.replace(/\s+/g, ' ').trim());
  }
}

function quotationDraftFingerprint(quotation: Quotation): string {
  return JSON.stringify({
    customerId: quotation.customerId,
    validUntil: quotationExpiryTime(quotation.validUntil),
    items: quotation.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      priceListUnitPrice: item.priceListUnitPrice ?? null,
      priceListOverrideReason: item.priceListOverrideReason ?? null,
      discountRate: item.discountRate ?? null,
      discountAmount: item.discountAmount ?? null,
      taxRate: item.taxRate ?? null,
      taxAmount: item.taxAmount ?? null,
    })),
    notes: quotation.notes ?? null,
  });
}

/**
 * A bounded page plus the total row count.
 *
 * `total` is `number | null` on purpose: `null` means the count query FAILED
 * (permission denied, offline, missing index), which is not the same as 0. The
 * list pages render page controls from this number, and a control that claims
 * "1 page, 0 rows" when it simply could not count is worse than one that says it
 * does not know.
 */
export interface PaginatedSalesList<T> extends PaginatedResult<T> {
  total: number | null;
}

export class SalesService {
  readonly customers: BaseService<Customer>;
  readonly quotations: BaseService<Quotation>;
  readonly salesOrders: BaseService<SalesOrder>;
  readonly deliveries: BaseService<Delivery>;
  readonly salesReturns: BaseService<SalesReturn>;
  readonly deliveryReturnLedgers: BaseService<DeliveryReturnLedger>;
  readonly pickLists: BaseService<PickList>;
  readonly stockLevels: BaseService<StockLevel>;
  readonly binBalances: BaseService<StockBinBalance>;
  readonly warehouses: BaseService<Warehouse>;
  private readonly productsService: ProductsService;

  constructor() {
    this.customers = new BaseService<Customer>(COLLECTIONS.CUSTOMERS);
    this.quotations = new BaseService<Quotation>(COLLECTIONS.QUOTATIONS);
    this.salesOrders = new BaseService<SalesOrder>(COLLECTIONS.SALES_ORDERS);
    this.deliveries = new BaseService<Delivery>(COLLECTIONS.DELIVERIES);
    this.salesReturns = new BaseService<SalesReturn>(COLLECTIONS.SALES_RETURNS);
    this.deliveryReturnLedgers = new BaseService<DeliveryReturnLedger>(COLLECTIONS.DELIVERY_RETURN_LEDGERS);
    this.pickLists = new BaseService<PickList>(COLLECTIONS.PICK_LISTS);
    this.stockLevels = new BaseService<StockLevel>(COLLECTIONS.STOCK_LEVELS);
    this.binBalances = new BaseService<StockBinBalance>(COLLECTIONS.STOCK_BIN_BALANCES);
    this.warehouses = new BaseService<Warehouse>(COLLECTIONS.WAREHOUSES);
    this.productsService = ProductsService.getInstance();
  }

  private async prepareReservationLines(items: LineItem[], warehouseId: string): Promise<PreparedReservationLine[]> {
    const aggregated = InventoryTransactionService.aggregateByProduct(
      items,
      (item) => InventoryTransactionService.num(item.quantity),
      (item, quantity) => ({ ...item, quantity }),
    );
    return Promise.all(
      aggregated.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, warehouseId);
        return {
          productId: item.productId,
          productName: item.productName,
          warehouseId,
          quantity: InventoryTransactionService.num(item.quantity),
          stockLevelId,
        };
      }),
    );
  }

  private assertPreparedReservationLines(
    prepared: PreparedReservationLine[],
    items: LineItem[],
    warehouseId: string,
  ): void {
    const expected = InventoryTransactionService.aggregateByProduct(
      items,
      (item) => InventoryTransactionService.num(item.quantity),
      (item, quantity) => ({ ...item, quantity }),
    );
    if (
      expected.length !== prepared.length
      || expected.some((item) => {
        const match = prepared.find((line) => line.productId === item.productId);
        return !match
          || match.warehouseId !== warehouseId
          || InventoryTransactionService.num(item.quantity) !== match.quantity;
      })
    ) {
      throw new Error('Sales reservation lines changed before the transaction started; retry the operation');
    }
  }

  private async readReservationStates(
    ctx: TransactionContext,
    salesOrderId: string | null | undefined,
    lines: PreparedReservationLine[],
  ): Promise<ReservationReadState[]> {
    return Promise.all(
      lines.map(async (line) => {
        const stockRef = ctx.docRef(COLLECTIONS.STOCK_LEVELS, line.stockLevelId);
        if (!salesOrderId) {
          return {
            line: { ...line, reservationId: '' },
            stockRef,
            stockSnap: await ctx.get(stockRef),
            reservationRef: null,
            reservationSnap: null,
          };
        }
        const reservationId = salesOrderReservationId(salesOrderId, line.stockLevelId);
        const reservationRef = ctx.docRef(COLLECTIONS.INVENTORY_RESERVATIONS, reservationId);
        const [stockSnap, reservationSnap] = await Promise.all([ctx.get(stockRef), ctx.get(reservationRef)]);
        return { line: { ...line, reservationId }, stockRef, stockSnap, reservationRef, reservationSnap };
      }),
    );
  }

  private ownedReservedQuantity(
    salesOrderId: string,
    line: OwnedReservationLine,
    data: InventoryReservation | undefined,
  ): number {
    if (!data) return 0;
    if (
      data.salesOrderId !== salesOrderId
      || data.productId !== line.productId
      || data.warehouseId !== line.warehouseId
      || data.stockLevelId !== line.stockLevelId
    ) {
      throw new Error(`Reservation ownership mismatch for sales order ${salesOrderId}, product ${line.productId}`);
    }
    const reservedQuantity = InventoryTransactionService.num(data.reservedQuantity);
    if (reservedQuantity < 0) {
      throw new Error(`Reservation ${line.reservationId} has an invalid reserved quantity`);
    }
    if (data.status === 'active') return reservedQuantity;
    if (reservedQuantity !== 0) {
      throw new Error(`Reservation ${line.reservationId} is ${data.status} but still has ${reservedQuantity} reserved`);
    }
    return 0;
  }

  private releaseReadReservations(
    ctx: TransactionContext,
    salesOrderId: string,
    states: ReservationReadState[],
    reason: Extract<InventoryReservationReleaseReason, 'cancelled' | 'short_closed'>,
  ): ReleasedReservation[] {
    const actions: Array<{ state: ReservationReadState; data: StockLevel; releaseQuantity: number }> = [];
    for (const state of states) {
      const stockData = state.stockSnap.data() as StockLevel | undefined;
      if (!stockData) {
        throw new Error(`Stock level not found for reservation (product ${state.line.productId})`);
      }
      const reservationData = state.reservationSnap?.data() as InventoryReservation | undefined;
      const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
      const ownedQuantity = this.ownedReservedQuantity(salesOrderId, state.line, reservationData);
      if (!reservationData && reservedNow > 1e-9) {
        throw new Error(
          `Sales order ${salesOrderId} has no reservation ownership record for product ${state.line.productId}; reconcile reserved stock before releasing it`,
        );
      }
      const releaseQuantity = reservationData ? ownedQuantity : 0;
      if (releaseQuantity > reservedNow + 1e-9) {
        throw new Error(
          `Stock reservation mismatch for product ${state.line.productId}: order owns ${releaseQuantity}, stock level has ${reservedNow}`,
        );
      }
      if (releaseQuantity > 0) actions.push({ state, data: stockData, releaseQuantity });
    }

    for (const action of actions) {
      if (!action.state.reservationRef || !action.state.reservationSnap) {
        throw new Error(`Reservation ownership read is missing for product ${action.state.line.productId}`);
      }
      const reservation = action.state.reservationSnap.data() as InventoryReservation;
      const reservedNow = InventoryTransactionService.num(action.data.reservedQuantity);
      const reservedQuantity = reservedNow - action.releaseQuantity;
      ctx.update(action.state.stockRef, {
        reservedQuantity,
        availableQuantity: InventoryTransactionService.availableOf({ ...action.data, reservedQuantity }),
      });
      ctx.update(action.state.reservationRef, {
        reservedQuantity: 0,
        releasedQuantity: InventoryTransactionService.num(reservation.releasedQuantity) + action.releaseQuantity,
        status: 'released',
        releaseReason: reason,
        releasedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    return actions.map(({ state, releaseQuantity }) => ({
      productId: state.line.productId,
      stockLevelId: state.line.stockLevelId,
      reservationId: state.line.reservationId,
      quantity: releaseQuantity,
    }));
  }

  private deliveryReservationQuantity(
    delivery: Delivery,
    line: OwnedReservationLine,
    stockData: StockLevel,
    reservationData: InventoryReservation | undefined,
  ): number {
    if (!reservationData) {
      const availableQuantity = InventoryTransactionService.availableOf(stockData);
      if (availableQuantity + 1e-9 < line.quantity) {
        throw new Error(
          `Delivery ${delivery.deliveryNumber} cannot consume ${line.quantity} of ${line.productName}: only ${availableQuantity} unreserved units are available and the sales order has no reservation ownership record`,
        );
      }
      return 0;
    }
    const ownedQuantity = this.ownedReservedQuantity(delivery.salesOrderId, line, reservationData);
    if (ownedQuantity + 1e-9 < line.quantity) {
      throw new Error(
        `Delivery ${delivery.deliveryNumber} exceeds the reservation owned by sales order ${delivery.salesOrderId} for ${line.productName}: own ${ownedQuantity}, requested ${line.quantity}`,
      );
    }
    const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
    if (reservedNow + 1e-9 < line.quantity) {
      throw new Error(
        `Stock reservation mismatch for ${line.productName}: delivery requires ${line.quantity}, stock level has ${reservedNow}`,
      );
    }
    return line.quantity;
  }

  /**
   * Customers for a reference picker or a name map.
   *
   * `isActive: true` rides the shared master-data picker read (deployed
   * `customers(deletedAt, name)` composite, `isActive` dropped in the browser),
   * rather than `where('isActive','==',true)`. The equality alone would be
   * served by the automatic single-field index and still work, but it silently
   * excludes legacy customer rows that never carried the field, which must stay
   * selectable. `isActive: false` genuinely means "explicitly deactivated" and
   * keeps the single equality.
   */
  async getCustomersByStatus(isActive: boolean): Promise<Customer[]> {
    if (isActive) {
      const page = await customersService.listForPicker({ limit: REFERENCE_PICKER_MAX_LIMIT });
      return page.data;
    }
    return this.customers.query({
      constraints: [where('isActive', '==', isActive)],
    });
  }

  async getQuotationsByStatus(status: string): Promise<Quotation[]> {
    return this.quotations.query({
      constraints: [where('status', '==', status)],
    });
  }

  /**
   * Bounded, cursor-paginated quotations, with the TOTAL the list pages need to
   * render `PaginationControls`.
   *
   * Why this exists: `useSalesQuotations` reads the whole collection and the
   * page then paginates it in the browser, so a quotation list costs one read
   * per quotation ever created. This is the server-side replacement — the
   * filters go INSIDE the query (never after it), so no row can be skipped by
   * filtering a page.
   *
   * `total` comes from a count aggregation, which is one read regardless of how
   * many rows match. It is deliberately separate from `hasMore`: the control
   * needs a page count, the cursor walk needs to know whether to stop.
   */
  async listQuotations(params: {
    pageSize?: number;
    cursor?: unknown;
    status?: string;
  } = {}): Promise<PaginatedSalesList<Quotation>> {
    return this.paginatedList(this.quotations, 'createdAt', params);
  }

  /** Bounded, cursor-paginated deliveries. See `listQuotations`. */
  async listDeliveries(params: {
    pageSize?: number;
    cursor?: unknown;
    status?: string;
    salesOrderId?: string;
  } = {}): Promise<PaginatedSalesList<Delivery>> {
    return this.paginatedList(this.deliveries, 'createdAt', params);
  }

  /** Bounded, cursor-paginated sales returns. See `listQuotations`. */
  async listSalesReturns(params: {
    pageSize?: number;
    cursor?: unknown;
    status?: string;
    deliveryId?: string;
  } = {}): Promise<PaginatedSalesList<SalesReturn>> {
    return this.paginatedList(this.salesReturns, 'createdAt', params);
  }

  /**
   * The shared shape behind the three list methods: one filtered page plus the
   * total, with no way for a caller to forget the limit.
   */
  private async paginatedList<T extends { id: string }>(
    service: BaseService<T>,
    orderByField: string,
    params: { pageSize?: number; cursor?: unknown; status?: string; [k: string]: unknown },
  ): Promise<PaginatedSalesList<T>> {
    const constraints: QueryConstraint[] = [];
    if (params.status) constraints.push(where('status', '==', params.status));
    if (params.salesOrderId) constraints.push(where('salesOrderId', '==', params.salesOrderId));
    if (params.deliveryId) constraints.push(where('deliveryId', '==', params.deliveryId));
    const [page, total] = await Promise.all([
      service.queryPaginated({
        constraints,
        orderByField,
        orderDirection: 'desc',
        limitCount: params.pageSize ?? 20,
        cursor: params.cursor,
      }),
      service.count(constraints).catch(() => null),
    ]);
    return {
      data: page.data,
      hasMore: page.hasMore,
      lastCursor: page.lastCursor,
      // `null` means "could not be counted", which the UI must be able to tell
      // apart from 0 — the same distinction the inventory negative-stock KPI
      // makes. A page that cannot say how many rows exist must not say "1".
      total,
    };
  }

  async getOrdersByStatus(status: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('status', '==', status)],
    });
  }

  /**
   * Bounded, cursor-paginated sales orders for pickers and reports. The web
   * client SDK cannot do a server-side prefix search without a composite index
   * on (soNumber) + orderBy, so `search` is applied against the returned page
   * only — callers treat the result as "the most recent N orders", never as
   * "every order matching the term".
   */
  async listSalesOrders(params: {
    pageSize?: number;
    cursor?: unknown;
    status?: string;
    search?: string;
  } = {}): Promise<PaginatedResult<SalesOrder>> {
    const constraints: QueryConstraint[] = [];
    if (params.status) constraints.push(where('status', '==', params.status));
    const page = await this.salesOrders.queryPaginated({
      constraints,
      orderByField: 'createdAt',
      orderDirection: 'desc',
      limitCount: params.pageSize ?? 20,
      cursor: params.cursor,
    });
    const term = params.search?.trim();
    if (!term) return page;
    // Applied to the returned PAGE only (the client SDK cannot do a prefix
    // search without a composite index) - the parameter used to be accepted and
    // silently ignored, which made callers believe they had filtered.
    const lower = term.toLowerCase();
    return {
      ...page,
      data: page.data.filter((order) => order.id === term
        || [order.soNumber, order.customerId, order.orderedBy, order.status].join(' ').toLowerCase().includes(lower)),
    };
  }

  async getOrdersByCustomer(customerId: string): Promise<SalesOrder[]> {
    return this.salesOrders.query({
      constraints: [where('customerId', '==', customerId)],
    });
  }

  private async enforceQuotationPricing(
    customerId: string,
    items: QuotationItem[],
    asOf = new Date(),
  ): Promise<{ items: QuotationItem[]; overrides: QuotationPriceOverride[] }> {
    const prices = await priceListService.getEffectivePrices(customerId, items.map((item) => item.productId), asOf);
    const overrides: QuotationPriceOverride[] = [];
    const normalized = items.map((item, index) => {
      const listPrice = prices.get(item.productId) ?? null;
      const result: QuotationItem = { ...item };
      if (listPrice == null) {
        delete result.priceListUnitPrice;
        delete result.priceListOverrideReason;
        return result;
      }
      const unitPrice = Number(item.unitPrice);
      const matches = Math.abs(unitPrice - listPrice) <= QUOTATION_PRICE_TOLERANCE;
      result.priceListUnitPrice = listPrice;
      if (matches) {
        delete result.priceListOverrideReason;
        return result;
      }
      const reason = item.priceListOverrideReason?.trim();
      if (!reason) {
        throw new Error(
          `Price list mismatch on quotation line ${index + 1} for ${item.productName || item.productId}: entered ${unitPrice}, active price ${listPrice}. Provide a price list override reason.`,
        );
      }
      result.priceListOverrideReason = reason;
      overrides.push({
        productId: item.productId,
        productName: item.productName,
        quotationUnitPrice: unitPrice,
        priceListUnitPrice: listPrice,
        reason,
      });
      return result;
    });
    return { items: normalized, overrides };
  }

  async createQuotation(data: QuotationCreate): Promise<Quotation> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    if (quotationExpiryTime(data.validUntil) < Date.now()) {
      throw new Error('Quotation validUntil must be today or later');
    }
    const computed = computeQuotationTotals(data.items);
    const pricing = await this.enforceQuotationPricing(data.customerId, computed.items);
    const quoteNumber = await documentNumberService.next('QTE');
    return runBusinessBatch({
      operation: async (ctx) => {
        const ref = doc(ctx.collectionRef(COLLECTIONS.QUOTATIONS));
        const docData = {
          ...data,
          items: pricing.items,
          subtotal: computed.subtotal,
          discountTotal: computed.discountTotal,
          tax: computed.tax,
          total: computed.total,
          validUntil: Timestamp.fromDate(data.validUntil),
          quoteNumber,
          status: 'draft' as const,
          createdBy: ctx.userId,
        };
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as Quotation;
      },
      audit: [
        {
          action: 'create',
          resource: COLLECTIONS.QUOTATIONS,
          resourceId: (r) => r.id,
          metadata: { data: { ...data, items: pricing.items } },
        },
        ...(pricing.overrides.length > 0
          ? [{
              action: 'PRICE_LIST_OVERRIDE',
              resource: COLLECTIONS.QUOTATIONS,
              resourceId: (result: Quotation) => result.id,
              metadata: { quoteNumber, overrides: pricing.overrides },
            }]
          : []),
      ],
    });
  }

  async updateQuotation(id: string, data: QuotationUpdate): Promise<Quotation> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    const quotation = await this.quotations.getById(id);
    if (!quotation) throw new Error('Quotation not found');
    if (quotation.status !== 'draft') {
      throw new Error(`Quotation cannot be edited from status ${quotation.status}`);
    }
    if (data.validUntil && quotationExpiryTime(data.validUntil) < Date.now()) {
      throw new Error('Quotation validUntil must be today or later');
    }
    const computed = computeQuotationTotals(data.items ?? quotation.items);
    const pricing = await this.enforceQuotationPricing(quotation.customerId, computed.items);
    const preparedFingerprint = quotationDraftFingerprint(quotation);
    const validUntil = data.validUntil ? Timestamp.fromDate(data.validUntil) : quotation.validUntil;
    const hasNotesUpdate = Object.prototype.hasOwnProperty.call(data, 'notes');
    return runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.QUOTATIONS, id);
        const fresh = (await ctx.get(ref)).data() as Quotation | undefined;
        if (!fresh) throw new Error('Quotation not found');
        if (fresh.status !== 'draft') {
          throw new Error(`Quotation cannot be edited from status ${fresh.status}`);
        }
        if (quotationDraftFingerprint(fresh) !== preparedFingerprint) {
          throw new Error('Quotation changed before the update completed; retry the operation');
        }
        const update = {
          items: pricing.items,
          subtotal: computed.subtotal,
          discountTotal: computed.discountTotal,
          tax: computed.tax,
          total: computed.total,
          validUntil,
          ...(hasNotesUpdate ? { notes: data.notes?.trim() || undefined } : {}),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        };
        ctx.update(ref, update);
        return { ...fresh, ...update, id } as Quotation;
      },
      audit: [
        {
          action: 'update',
          resource: COLLECTIONS.QUOTATIONS,
          resourceId: id,
          metadata: { data: { items: pricing.items, validUntil, notes: data.notes } },
        },
        ...(pricing.overrides.length > 0
          ? [{
              action: 'PRICE_LIST_OVERRIDE',
              resource: COLLECTIONS.QUOTATIONS,
              resourceId: id,
              metadata: { quoteNumber: quotation.quoteNumber, overrides: pricing.overrides },
            }]
          : []),
      ],
    });
  }

  async approveQuotation(id: string): Promise<void> {
    const authCtx = await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);
    const quotation = await this.quotations.getById(id);
    if (!quotation) throw new Error('Quotation not found');
    if (quotation.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own quotation');
    }
    if (quotation.status !== 'draft') {
      throw new Error(`Only draft quotations can be approved; current status is ${quotation.status}`);
    }
    assertQuotationNotExpired(quotation.validUntil, quotation.quoteNumber);
    const pricing = await this.enforceQuotationPricing(quotation.customerId, quotation.items);
    const preparedFingerprint = quotationDraftFingerprint(quotation);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.QUOTATIONS, id);
        const fresh = (await ctx.get(ref)).data() as Quotation | undefined;
        if (!fresh) throw new Error('Quotation not found');
        if (fresh.status !== 'draft') {
          throw new Error(`Only draft quotations can be approved; current status is ${fresh.status}`);
        }
        assertQuotationNotExpired(fresh.validUntil, fresh.quoteNumber);
        if (quotationDraftFingerprint(fresh) !== preparedFingerprint) {
          throw new Error('Quotation changed before approval completed; retry the operation');
        }
        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
      },
      audit: [
        {
          action: 'QUOTATION_APPROVED',
          resource: COLLECTIONS.QUOTATIONS,
          resourceId: id,
          metadata: { quoteNumber: quotation.quoteNumber, items: quotation.items },
        },
        ...(pricing.overrides.length > 0
          ? [{
              action: 'PRICE_LIST_OVERRIDE',
              resource: COLLECTIONS.QUOTATIONS,
              resourceId: id,
              metadata: { quoteNumber: quotation.quoteNumber, stage: 'approval', overrides: pricing.overrides },
            }]
          : []),
      ],
    });
  }

  async convertToOrder(quotationId: string, data: SalesOrderCreate): Promise<SalesOrder> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    const quotation = await this.quotations.getById(quotationId);
    if (!quotation) throw new Error('Quotation not found');
    if (quotation.status === 'converted' || quotation.salesOrderId) {
      throw new Error('Quotation already converted to a sales order');
    }
    if (quotation.status !== 'approved') {
      throw new Error('Quotation must be approved before conversion to a sales order');
    }
    assertQuotationNotExpired(quotation.validUntil, quotation.quoteNumber);
    const soNumber = await documentNumberService.next('SO');
    return runBusinessTransaction({
      operation: async (ctx) => {
        const quoteRef = ctx.docRef(COLLECTIONS.QUOTATIONS, quotationId);
        const quoteSnap = await ctx.get(quoteRef);
        const quoteData = quoteSnap.data() as Quotation | undefined;
        if (!quoteData) throw new Error('Quotation not found');
        if (quoteData.status === 'converted' || quoteData.salesOrderId) {
          throw new Error('Quotation already converted to a sales order');
        }
        if (quoteData.status !== 'approved') {
          throw new Error('Quotation must be approved before conversion to a sales order');
        }
        assertQuotationNotExpired(quoteData.validUntil, quoteData.quoteNumber);

        const computed = computeQuotationTotals(quoteData.items);
        const orderRef = doc(ctx.collectionRef(COLLECTIONS.SALES_ORDERS));
        const orderData = {
          ...data,
          customerId: quoteData.customerId,
          quotationId,
          items: computed.items,
          subtotal: computed.subtotal,
          discountTotal: computed.discountTotal,
          tax: computed.tax,
          total: computed.total,
          notes: quoteData.notes,
          deliveryDate: data.deliveryDate ? Timestamp.fromDate(data.deliveryDate) : undefined,
          soNumber,
          status: 'pending' as const,
          orderedBy: ctx.userId,
          costCenterId: data.costCenterId,
        };
        ctx.set(orderRef, orderData);

        const convertedAt = serverTimestamp();
        ctx.update(quoteRef, {
          status: 'converted',
          salesOrderId: orderRef.id,
          salesOrderNumber: soNumber,
          convertedBy: ctx.userId,
          convertedAt,
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });

        return { id: orderRef.id, ...orderData } as SalesOrder;
      },
      audit: [
        {
          action: 'create',
          resource: COLLECTIONS.SALES_ORDERS,
          resourceId: (r) => r.id,
          metadata: { data, sourceQuotation: quotationId },
        },
        {
          action: 'QUOTATION_CONVERTED',
          resource: COLLECTIONS.QUOTATIONS,
          resourceId: quotationId,
          metadata: { quoteNumber: quotation.quoteNumber, soNumber },
        },
      ],
    });
  }

  /** Delivered totals per product across COMPLETED deliveries for one order. */
  async getDeliveredByProduct(salesOrderId: string): Promise<Map<string, number>> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.DELIVERIES),
        where('salesOrderId', '==', salesOrderId),
        where('status', '==', 'completed'),
      ),
    );
    const delivered = new Map<string, number>();
    for (const d of snap.docs) {
      for (const item of (d.data() as Delivery).items ?? []) {
        delivered.set(item.productId, (delivered.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return delivered;
  }

  /** Backorder snapshot: ordered vs delivered vs remaining per SO line. */
  async getSalesOrderBackorder(salesOrderId: string): Promise<SalesOrderBackorder[]> {
    const order = await this.salesOrders.getById(salesOrderId);
    if (!order) throw new Error('Sales order not found');
    const delivered = await this.getDeliveredByProduct(salesOrderId);
    return order.items.map((line) => {
      const deliveredQty = delivered.get(line.productId) ?? 0;
      return {
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        unit: line.unit,
        orderedQty: line.quantity,
        deliveredQty,
        remainingQty: Math.max(0, line.quantity - deliveredQty),
      };
    });
  }

  /**
   * No over-delivery: every delivery already created (pending, shipped or
   * completed) plus the incoming one may not exceed the ordered quantity.
   *
   * `committed` must include OPEN deliveries, not only completed ones: a
   * pending delivery has already promised the goods, and counting only
   * completed ones let two pending deliveries each take the full ordered
   * quantity.
   */
  private assertDeliveryWithinOrdered(
    order: SalesOrder,
    committed: Map<string, number>,
    incoming: Delivery['items'],
  ): void {
    const orderedByProduct = new Map<string, number>();
    for (const line of order.items) {
      orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
    }
    for (const item of incoming) {
      if (!item.productId || !(item.quantity > 0)) {
        throw new Error(`Invalid delivery line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      if (!orderedByProduct.has(item.productId)) {
        throw new Error(`Product ${item.productName ?? item.productId} is not on sales order ${order.soNumber}`);
      }
      const orderedQty = orderedByProduct.get(item.productId) ?? 0;
      const cumulative = (committed.get(item.productId) ?? 0) + item.quantity;
      if (cumulative - orderedQty > 1e-9) {
        throw new Error(
          `Over-delivery blocked for ${item.productName ?? item.productId}: ordered ${orderedQty}, already committed ${committed.get(item.productId) ?? 0}, incoming ${item.quantity}`,
        );
      }
    }
  }

  /**
   * Every non-cancelled delivery of an order.
   *
   * The deliveries are re-read inside the creating transaction so one that was
   * completed or edited in between is counted with its fresh quantities. A
   * delivery CREATED concurrently is still invisible (the client SDK cannot run
   * a query inside a transaction); the deterministic over-delivery cases are
   * closed here, the simultaneous-create race is documented as residual.
   */
  private async readCommittedDeliveryIds(salesOrderId: string): Promise<string[]> {
    const snap = await getDocs(
      query(collection(db, COLLECTIONS.DELIVERIES), where('salesOrderId', '==', salesOrderId)),
    );
    return snap.docs
      // Defensive against a historic document: the delivery lifecycle never
      // produces 'cancelled' (firestore.rules allows pending/shipped/completed
      // only), but an old or hand-written row that carries it must not be
      // counted as committed stock.
      .filter((d) => String((d.data() as Delivery).status) !== 'cancelled')
      .map((d) => d.id);
  }

  async createDelivery(data: DeliveryCreate, opts: { creditOverrideReason?: string } = {}): Promise<Delivery> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    if (!data.items || data.items.length === 0) {
      throw new Error('Delivery must contain at least one line');
    }
    const salesOrderId = typeof data.salesOrderId === 'string' ? data.salesOrderId.trim() : '';
    if (!salesOrderId) {
      throw new Error('Delivery requires a linked sales order');
    }
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;

    const deliveryNumber = await documentNumberService.next('DEL');
    const pickNumber = await documentNumberService.next('PCK');

    let creditReservation: Awaited<ReturnType<typeof customerInvoiceService.reserveCustomerCredit>> | null = null;
    try {
      const order = await this.salesOrders.getById(salesOrderId);
      if (!order) {
        throw new Error('Sales order not found');
      }
      const committedDeliveryIds = await this.readCommittedDeliveryIds(salesOrderId);
      creditReservation = await customerInvoiceService.reserveCustomerCredit(order.customerId, order.total, {
        excludeOrderId: order.id,
        overrideReason: creditOverrideReason,
        reservationKey: `delivery:${order.id}`,
      });

      return runBusinessTransaction({
        operation: async (ctx) => {
          const orderRef = ctx.docRef(COLLECTIONS.SALES_ORDERS, salesOrderId);
          const orderSnap = await ctx.get(orderRef);
          if (!orderSnap.exists()) throw new Error('Sales order not found');
          const freshOrder = orderSnap.data() as SalesOrder;
          if (!Array.isArray(freshOrder.items) || freshOrder.items.length === 0) {
            throw new Error('Linked sales order has no valid delivery lines');
          }
          const orderCustomerId = typeof freshOrder.customerId === 'string' ? freshOrder.customerId.trim() : '';
          const deliveryCustomerId = typeof data.customerId === 'string' ? data.customerId.trim() : '';
          if (!orderCustomerId || !deliveryCustomerId) {
            throw new Error('Delivery and linked sales order require a valid customer');
          }
          if (deliveryCustomerId !== orderCustomerId) {
            throw new Error(`Delivery customer must match sales order customer ${orderCustomerId}`);
          }
          const orderWarehouseId = typeof freshOrder.warehouseId === 'string' ? freshOrder.warehouseId.trim() : '';
          const requestedWarehouseId = typeof data.warehouseId === 'string' ? data.warehouseId.trim() : '';
          let warehouseId: string;
          if (orderWarehouseId) {
            if (requestedWarehouseId && requestedWarehouseId !== orderWarehouseId) {
              throw new Error(`Delivery warehouse must match sales order warehouse ${orderWarehouseId}`);
            }
            warehouseId = orderWarehouseId;
          } else {
            if (!requestedWarehouseId) {
              throw new Error('Delivery requires a warehouse when the sales order has none');
            }
            const warehouse = await this.warehouses.getById(requestedWarehouseId);
            if (!warehouse) {
              throw new Error('Warehouse not found');
            }
            if (warehouse.isActive !== true) {
              throw new Error(`Warehouse ${requestedWarehouseId} is not active`);
            }
            warehouseId = requestedWarehouseId;
          }
          if (freshOrder.shortClosed) {
            throw new Error('Sales order was short-closed; no further deliveries can be created');
          }
          if (freshOrder.status !== 'approved' && freshOrder.status !== 'partially_delivered') {
            throw new Error('Deliveries can only be created against an approved sales order');
          }
          const committed = new Map<string, number>();
          const committedSnaps = await Promise.all(
            committedDeliveryIds.map((deliveryId) => ctx.get(ctx.docRef(COLLECTIONS.DELIVERIES, deliveryId))),
          );
          for (const committedSnap of committedSnaps) {
            const committedData = committedSnap.data() as Delivery | undefined;
            // See readCommittedDeliveryIds: 'cancelled' is outside the delivery
            // lifecycle but tolerated for a historic document.
            if (!committedData || String(committedData.status) === 'cancelled') continue;
            for (const item of committedData.items ?? []) {
              committed.set(item.productId, (committed.get(item.productId) ?? 0) + item.quantity);
            }
          }
          this.assertDeliveryWithinOrdered(freshOrder, committed, data.items);

          const deliveryItems = await Promise.all(data.items.map(async (item) => {
            const sourceLine = findDeliverySourceLine(freshOrder.items, item);
            if (!sourceLine) {
              throw new Error(`Product ${item.productName ?? item.productId} is not on sales order ${freshOrder.soNumber}`);
            }
            const product = await this.productsService.getById(sourceLine.productId);
            if (!product) {
              throw new Error(`Product not found: ${sourceLine.productId}`);
            }
            return {
              ...canonicalizeSalesLine(sourceLine, item),
              unitCost: requireUsableUnitCost(product.costPrice, sourceLine, 'delivery'),
            };
          }));
          const orderNet = freshOrder.items.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
          const taxTotal = round2(deliveryItems.reduce((sum, line) => {
            const amounts = getSalesLineAmounts(line);
            const lineTax = line.taxAmount != null
              ? amounts.taxAmount
              : orderNet > 0
                ? (amounts.netAmount * (freshOrder.tax ?? 0)) / orderNet
                : 0;
            return sum + lineTax;
          }, 0));

          const deliveryCreditOverride = creditOverrideReason
            ? { reason: creditOverrideReason, orderTotal: freshOrder.total }
            : undefined;

          const ref = doc(ctx.collectionRef(COLLECTIONS.DELIVERIES));
          const docData = {
            ...data,
            // orderSnap.id, NOT freshOrder.id: snapshot DATA never carries the
            // document id, so reading `.id` off it stored `undefined` here and
            // stripped salesOrderId from every delivery — orphaning the order's
            // reservation so its stock stayed reserved after completion.
            salesOrderId: orderSnap.id,
            customerId: freshOrder.customerId,
            warehouseId,
            items: deliveryItems,
            deliveryNumber,
            status: 'pending' as const,
            taxTotal,
          };
          ctx.set(ref, docData);
          const pickRef = doc(ctx.collectionRef(COLLECTIONS.PICK_LISTS));
          const pickLines: PickListLine[] = deliveryItems.map((item) => ({
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            unit: item.unit,
            requiredQty: item.quantity,
            pickedQty: 0,
          }));
          ctx.set(pickRef, {
            pickNumber,
            deliveryId: ref.id,
            // orderSnap.id, NOT freshOrder.id: snapshot DATA never carries the
            // document id, so reading `.id` off it stored `undefined` here and
            // stripped salesOrderId from every delivery — orphaning the order's
            // reservation so its stock stayed reserved after completion.
            salesOrderId: orderSnap.id,
            warehouseId,
            status: 'draft' as const,
            lines: pickLines,
            createdBy: ctx.userId,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
          });
          if (deliveryCreditOverride) {
            ctx.addAuditEntry('CREDIT_OVERRIDE', COLLECTIONS.DELIVERIES, ref.id, {
              deliveryNumber,
              reason: deliveryCreditOverride.reason,
              orderTotal: deliveryCreditOverride.orderTotal,
            });
          }
          return { id: ref.id, ...docData } as Delivery;
        },
        audit: {
          action: 'create',
          resource: COLLECTIONS.DELIVERIES,
          resourceId: (r) => r.id,
          metadata: { data },
        },
      });
    } finally {
      if (creditReservation) {
        await customerInvoiceService.releaseCustomerCreditReservation(
          creditReservation.customerId,
          creditReservation.reservationKey,
        ).catch(() => undefined);
      }
    }
  }

  /** Dispatch step: pending → shipped (records carrier/tracking). */
  async shipDelivery(id: string, shipment: { carrier?: string; trackingNumber?: string; pickedBy?: string; packedBy?: string } = {}): Promise<void> {
    const delivery = await this.deliveries.getById(id);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'pending') throw new Error('Only pending deliveries can be shipped');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.DELIVERIES, id);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Delivery not found');
        if (snap.data()?.status !== 'pending') throw new Error('Only pending deliveries can be shipped');
        ctx.update(ref, {
          status: 'shipped',
          carrier: shipment.carrier,
          trackingNumber: shipment.trackingNumber,
          pickedBy: shipment.pickedBy,
          packedBy: shipment.packedBy,
          shippedBy: ctx.userId,
          shippedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      },
      audit: {
        action: 'SHIPPED',
        resource: COLLECTIONS.DELIVERIES,
        resourceId: id,
        metadata: { deliveryNumber: delivery.deliveryNumber, ...shipment },
      },
    });
  }

  /** Short-close an approved/partially-delivered order: remainders are cancelled. */
  async shortCloseSalesOrder(id: string, reason: string): Promise<void> {
    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (!reason?.trim()) throw new Error('A short-close reason is required');
    if (order.status !== 'approved' && order.status !== 'partially_delivered') {
      throw new Error('Only approved or partially delivered sales orders can be short-closed');
    }
    if (order.shortClosed) throw new Error('Sales order is already short-closed');
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const prepared = order.warehouseId ? await this.prepareReservationLines(order.items, order.warehouseId) : [];

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as SalesOrder | undefined;
        if (!data) throw new Error('Sales order not found');
        if (data.status !== 'approved' && data.status !== 'partially_delivered') {
          throw new Error('Only approved or partially delivered sales orders can be short-closed');
        }
        if (data.shortClosed) throw new Error('Sales order is already short-closed');
        if (data.warehouseId) this.assertPreparedReservationLines(prepared, data.items, data.warehouseId);

        const reservationStates = data.warehouseId
          ? await this.readReservationStates(ctx, id, prepared)
          : [];
        const releasedReservations = this.releaseReadReservations(
          ctx,
          id,
          reservationStates,
          'short_closed',
        );

        ctx.update(ref, {
          status: 'completed',
          shortClosed: true,
          shortCloseReason: reason.trim(),
          shortClosedAt: Timestamp.now(),
          shortClosedBy: ctx.userId,
          updatedAt: serverTimestamp(),
        });
        return releasedReservations;
      },
      audit: {
        action: 'SO_SHORT_CLOSED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: (releasedReservations) => ({
          soNumber: order.soNumber,
          reason: reason.trim(),
          releasedReservations,
        }),
      },
    });
  }

  async confirmSalesOrder(id: string, opts: { creditOverrideReason?: string } = {}): Promise<void> {
    const authCtx = await AuthorizationService.requirePermission(Permissions.SALES_APPROVE);

    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (order.createdBy === authCtx.userId) {
      throw new Error('Cannot approve your own sales order');
    }
    if (order.status !== 'pending') throw new Error('Only pending sales orders can be confirmed');
    if (!order.warehouseId) throw new Error('Sales order must have a warehouse to reserve stock');

    // Credit-limit gate: confirming reserves stock and commits exposure.
    const creditOverrideReason = opts.creditOverrideReason?.trim() || undefined;
    const creditReservation = await customerInvoiceService.reserveCustomerCredit(order.customerId, order.total, {
      excludeOrderId: id,
      overrideReason: creditOverrideReason,
      reservationKey: `sales_order:${id}`,
    });

    try {
      const prepared = await this.prepareReservationLines(order.items, order.warehouseId);

      await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as SalesOrder | undefined;
        if (!data) throw new Error('Sales order not found');
        if (data.status !== 'pending') throw new Error('Only pending sales orders can be confirmed');
        if (!data.warehouseId) throw new Error('Sales order warehouse changed before confirmation; retry the operation');
        this.assertPreparedReservationLines(prepared, data.items, data.warehouseId);

        const reservationStates = await this.readReservationStates(ctx, id, prepared);
        const stockUpdates: Array<{
          state: ReservationReadState;
          reservationRef: DocumentReference;
          stockData: StockLevel;
          reservedQuantity: number;
        }> = [];
        for (const state of reservationStates) {
          const stockData = state.stockSnap.data() as StockLevel | undefined;
          if (!stockData) {
            throw new Error(`Stock level not found for reservation (product ${state.line.productName})`);
          }
          if (state.reservationSnap?.data()) {
            throw new Error(`Reservation ownership already exists for sales order ${id}, product ${state.line.productId}`);
          }
          if (!state.reservationRef) {
            throw new Error(`Reservation ownership reference is missing for product ${state.line.productId}`);
          }
          if (!(state.line.quantity > 0)) {
            throw new Error(`Invalid reservation quantity for product ${state.line.productName}`);
          }
          const availableQuantity = InventoryTransactionService.availableOf(stockData);
          if (availableQuantity + 1e-9 < state.line.quantity) {
            throw new Error(
              `Insufficient available stock for ${state.line.productName}: have ${availableQuantity}, need ${state.line.quantity}`,
            );
          }
          stockUpdates.push({
            state,
            reservationRef: state.reservationRef,
            stockData,
            reservedQuantity: InventoryTransactionService.num(stockData.reservedQuantity) + state.line.quantity,
          });
        }

        for (const update of stockUpdates) {
          ctx.set(update.reservationRef, {
            id: update.state.line.reservationId,
            salesOrderId: id,
            salesOrderNumber: data.soNumber,
            productId: update.state.line.productId,
            warehouseId: update.state.line.warehouseId,
            stockLevelId: update.state.line.stockLevelId,
            originalQuantity: update.state.line.quantity,
            reservedQuantity: update.state.line.quantity,
            consumedQuantity: 0,
            releasedQuantity: 0,
            status: 'active',
          });
          ctx.update(update.state.stockRef, {
            reservedQuantity: update.reservedQuantity,
            availableQuantity: InventoryTransactionService.availableOf({
              ...update.stockData,
              reservedQuantity: update.reservedQuantity,
            }),
          });
        }

        ctx.update(ref, {
          status: 'approved',
          approvedBy: ctx.userId,
          approvedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (creditOverrideReason) {
          ctx.addAuditEntry('CREDIT_OVERRIDE', COLLECTIONS.SALES_ORDERS, id, {
            soNumber: order.soNumber,
            reason: creditOverrideReason,
            orderTotal: order.total,
          });
        }
      },
      audit: {
        action: 'CONFIRMED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: {
          soNumber: order.soNumber,
          previousStatus: order.status,
          newStatus: 'approved',
          warehouseId: order.warehouseId,
          items: order.items,
          creditOverrideReason: creditOverrideReason ?? null,
        },
      },
    });
    } finally {
      if (creditReservation) {
        await customerInvoiceService.releaseCustomerCreditReservation(
          creditReservation.customerId,
          creditReservation.reservationKey,
        ).catch(() => undefined);
      }
    }

    // Fan out: sales approvers see new confirmations for oversight; the
    // AR/credit team cares because exposure just committed.
    await notifyUsers({
      permissions: [Permissions.SALES_APPROVE, Permissions.ACCOUNTING_WRITE],
      excludeUserIds: [],
      title: 'تم تأكيد أمر بيع',
      message: `تم تأكيد أمر البيع ${order.soNumber} وحجز المخزون المرتبط به.`,
      type: 'success',
      link: '/sales/orders',
    });
  }

  async cancelSalesOrder(id: string, reason?: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);

    const order = await this.salesOrders.getById(id);
    if (!order) throw new Error('Sales order not found');
    if (order.status === 'completed' || order.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already cancelled sales order');
    }

    const prepared = order.warehouseId ? await this.prepareReservationLines(order.items, order.warehouseId) : [];

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_ORDERS, id);
        const snap = await ctx.get(ref);
        const data = snap.data() as SalesOrder | undefined;
        if (!data) throw new Error('Sales order not found');
        if (data.status === 'completed' || data.status === 'cancelled') {
          throw new Error('Cannot cancel a completed or already cancelled sales order');
        }

        const ownsStock = data.status === 'approved' || data.status === 'partially_delivered';
        if (ownsStock && data.warehouseId) {
          this.assertPreparedReservationLines(prepared, data.items, data.warehouseId);
        }
        const reservationStates = ownsStock && data.warehouseId
          ? await this.readReservationStates(ctx, id, prepared)
          : [];
        const releasedReservations = this.releaseReadReservations(
          ctx,
          id,
          reservationStates,
          'cancelled',
        );

        ctx.update(ref, {
          status: 'cancelled',
          ...(reason !== undefined ? { cancelReason: reason } : {}),
          cancelledBy: ctx.userId,
          cancelledAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return releasedReservations;
      },
      audit: {
        action: 'CANCELLED',
        resource: COLLECTIONS.SALES_ORDERS,
        resourceId: id,
        metadata: (releasedReservations) => ({
          soNumber: order.soNumber,
          previousStatus: order.status,
          newStatus: 'cancelled',
          releasedStock: releasedReservations,
          ...(reason !== undefined ? { reason } : {}),
        }),
      },
    });
  }

  private attachDeliveryInventoryAllocations(
    items: LineItem[],
    lotAllocations: Array<{ lotId: string; productId: string; quantity: number }>,
    serialAllocations: Array<{ serialNumberId: string; productId: string }>,
  ): LineItem[] {
    const attachedProducts = new Set<string>();
    return items.map((item) => {
      if (attachedProducts.has(item.productId)) return item;
      attachedProducts.add(item.productId);
      const lots = lotAllocations
        .filter((allocation) => allocation.productId === item.productId)
        .sort((a, b) => a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0)
        .map((allocation) => ({ lotId: allocation.lotId, quantity: allocation.quantity }));
      const serialNumberIds = serialAllocations
        .filter((allocation) => allocation.productId === item.productId)
        .sort((a, b) => a.serialNumberId < b.serialNumberId ? -1 : a.serialNumberId > b.serialNumberId ? 1 : 0)
        .map((allocation) => allocation.serialNumberId);
      return {
        ...item,
        ...(lots.length > 0 ? { lotAllocations: lots } : {}),
        ...(serialNumberIds.length > 0 ? { serialNumberIds } : {}),
      };
    });
  }

  /**
   * Snapshot the lot identities carried by each delivery line, keyed by line
   * index. A delivery consumes the aggregate stock level and the picked
   * allocations, so the lot/serial numbers are only recoverable from the
   * document if they are recorded with the completion itself. This snapshot
   * is what a later return or an audit reads to know which physical units
   * left.
   *
   * Same line order as the delivery items, so index i maps to items[i].
   */
  private snapshotDeliveryLotAllocations(
    items: LineItem[],
    completed: LineItem[],
  ): Array<Array<{ lotId: string; quantity: number }>> {
    return items.map((item, index) => {
      const allocations = completed[index]?.lotAllocations?.length
        ? completed[index]!.lotAllocations
        : item.lotAllocations;
      if (!allocations || allocations.length === 0) return [];
      return allocations
        .filter((allocation) => Number.isFinite(allocation.quantity) && allocation.quantity > 0)
        .map((allocation) => ({ lotId: allocation.lotId, quantity: allocation.quantity }));
    });
  }

  /** Same shape for serial-controlled lines: the serial ids that left. */
  private snapshotDeliverySerialNumberIds(
    items: LineItem[],
    completed: LineItem[],
  ): string[][] {
    return items.map((item, index) => {
      const ids = completed[index]?.serialNumberIds?.length
        ? completed[index]!.serialNumberIds
        : item.serialNumberIds;
      return ids ?? [];
    });
  }

  async completeDelivery(id: string): Promise<void> {
    await AuthorizationService.requireAllPermissions([
      Permissions.SALES_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const delivery = await this.deliveries.getById(id);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'pending' && delivery.status !== 'shipped') {
      throw new Error('Only pending or shipped deliveries can be completed');
    }

    // Quality gate (additive): block only when an open NCR for the same
    // product was judged bad (scrap / return-to-supplier) or is critical and
    // still unjudged. Minor/major open NCRs don't halt daily sales. Runs
    // outside the transaction (queries can't run inside one on the client SDK).
    for (const item of delivery.items) {
      const openNcrs = await qualityService.getOpenNcrsForProduct(item.productId);
      const blocking = openNcrs.filter(
        (n) =>
          n.disposition === 'scrap' ||
          n.disposition === 'return_to_supplier' ||
          (!n.disposition && n.severity === 'critical'),
      );
      if (blocking.length > 0) {
        throw new Error(
          `لا يمكن إتمام التوصيل: يوجد تقرير عدم مطابقة مفتوح يمنع بيع ${item.productName} (${blocking.map((n) => n.ncrNumber).join('، ')})`,
        );
      }
    }

    const prepared = await this.prepareReservationLines(delivery.items, delivery.warehouseId);

    // Fetch product costs for COGS calculation
    const productCosts = new Map<string, number>();
    for (const item of delivery.items) {
      const product = await this.productsService.getById(item.productId);
      // A MISSING product, or one whose costPrice is absent/non-finite, used to
      // resolve to 0 here. That produced `Dr AR 100 / Cr Rev 100 / Dr COGS 0 /
      // Cr Inv 0`: a balanced entry, so nothing caught it, and stock was never
      // relieved while gross profit absorbed the entire cost of the goods.
      //
      // An EXPLICIT costPrice of 0 remains legal (a declared zero, same as a
      // free BOM component) — it is UNKNOWN that is refused, because unknown and
      // zero are indistinguishable once they are both written as 0.
      if (!product) {
        throw new Error(
          `Product ${item.productId} (${item.productName || 'unknown'}) was not found — cost of goods sold cannot be computed for delivery ${delivery.deliveryNumber}`,
        );
      }
      productCosts.set(item.productId, requireUsableUnitCost(product.costPrice, item, 'delivery'));
    }

    const customer = await this.customers.getById(delivery.customerId);
    if (!customer) throw new Error('Customer not found');

    const linkedOrder = delivery.salesOrderId
      ? await this.salesOrders.getById(delivery.salesOrderId)
      : null;
    const soNumber = linkedOrder?.soNumber ?? '';
    let deliveryTax = (delivery as { taxTotal?: number }).taxTotal;
    if (deliveryTax == null && linkedOrder) {
      const orderValue = linkedOrder.items.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
      const deliveryValue = delivery.items.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
      deliveryTax = orderValue > 0 ? Math.round(((linkedOrder.tax ?? 0) * deliveryValue) / orderValue * 100) / 100 : 0;
    }
    deliveryTax = deliveryTax ?? 0;

    // Option A: resolve and prepare the accounting entry BEFORE the transaction
    // (documentNumberService runs its own transaction and resolveEntry reads
    // settings/accounts non-transactionally — neither can run inside the
    // pending transaction). The journal is then posted INLINE inside the same
    // business transaction as the delivery/inventory writes, so completion is
    // atomic on the real SDK.
    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }

    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_DELIVERY',
      sourceDocumentId: id,
      sourceModule: 'sales',
      description: `تسليم ${delivery.deliveryNumber} - ${customer.name}`,
      entryDate,
      data: {
        deliveryNumber: delivery.deliveryNumber,
        deliveryId: id,
        soNumber,
        customerId: delivery.customerId,
        customerName: customer.name,
        taxTotal: deliveryTax,
        costCenterId: (linkedOrder as unknown as { costCenterId?: string })?.costCenterId,
        items: delivery.items.map((item) => {
          const amounts = getSalesLineAmounts(item);
          const unitCost = deliveryUnitCost(item, productCosts.get(item.productId));
          return {
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            unitCost,
            totalPrice: amounts.grossAmount,
            grossAmount: amounts.grossAmount,
            discountAmount: amounts.discountAmount,
            netAmount: amounts.netAmount,
            taxAmount: amounts.taxAmount,
            totalCost: unitCost * item.quantity,
          };
        }),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this delivery.',
        'autoPostDisabledOrAccountMissing',
      );
    }

    // The sales-delivery journal lines (Dr AR / Cr Rev + Dr COGS / Cr Inv)
    // come from the AccountingEventHandler's resolveEntry — the single source
    // of truth for posting logic. Balance upserts need the resolved Account
    // objects, resolved here (before the transaction).
    const salesLines: JournalLine[] = resolved.lines.map((l, idx) => ({
      ...l,
      id: `line-${idx + 1}`,
    }));
    const accountIds = [...new Set(salesLines.map((l) => l.accountId))];
    const accounts = await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'sales delivery posting');

    // Cumulative delivered quantities (completed deliveries only, excluding
    // this one) for the partial-vs-complete decision inside the transaction.
    const priorDelivered = delivery.salesOrderId
      ? await this.getDeliveredByProduct(delivery.salesOrderId)
      : new Map<string, number>();

    // Pick/pack gate: an open (draft/picking) pick list means the warehouse
    // has not confirmed the pick — completion is blocked. Deliveries that
    // predate pick lists (none exist) keep the legacy path.
    const pickLists = await this.getPickListsByDelivery(id);
    const openPick = pickLists.find((p) => p.status === 'draft' || p.status === 'picking');
    if (openPick) {
      throw new Error(`Pick list ${openPick.pickNumber} must be packed before completing delivery ${delivery.deliveryNumber}`);
    }

    const deliveryProducts = [...new Set(delivery.items.map((item) => item.productId))];
    const tracking = await Promise.all(
      deliveryProducts.map(async (productId) => ({
        productId,
        lots: await lotService.getLotsByProduct(productId, delivery.warehouseId),
        serials: await serialNumberService.getSerialNumbersByProduct(productId, delivery.warehouseId),
      })),
    );
    const requiredByProduct = new Map<string, number>();
    for (const item of delivery.items) {
      requiredByProduct.set(item.productId, (requiredByProduct.get(item.productId) ?? 0) + item.quantity);
    }
    const lotAllocationMap = new Map<string, { lotId: string; productId: string; quantity: number }>();
    const lotAllocationQuantityByProduct = new Map<string, number>();
    const serialAllocationMap = new Map<string, { serialNumberId: string; productId: string }>();
    const serialAllocationCountByProduct = new Map<string, number>();
    for (const pick of pickLists) {
      for (const line of pick.lines) {
        for (const allocation of getLineLotAllocations(line)) {
          if (!Number.isFinite(allocation.quantity) || allocation.quantity <= 0) {
            throw new Error(`Selected lot ${allocation.lotId} has an invalid picked quantity`);
          }
          const existing = lotAllocationMap.get(allocation.lotId);
          if (existing && existing.productId !== line.productId) {
            throw new Error(`Selected lot ${allocation.lotId} is allocated to multiple products`);
          }
          lotAllocationMap.set(allocation.lotId, {
            lotId: allocation.lotId,
            productId: line.productId,
            quantity: (existing?.quantity ?? 0) + allocation.quantity,
          });
          lotAllocationQuantityByProduct.set(
            line.productId,
            (lotAllocationQuantityByProduct.get(line.productId) ?? 0) + allocation.quantity,
          );
        }
        for (const serialNumberId of line.serialNumberIds ?? []) {
          const existing = serialAllocationMap.get(serialNumberId);
          if (existing && existing.productId !== line.productId) {
            throw new Error(`Selected serial ${serialNumberId} is allocated to multiple products`);
          }
          if (!existing) {
            serialAllocationMap.set(serialNumberId, { serialNumberId, productId: line.productId });
            serialAllocationCountByProduct.set(
              line.productId,
              (serialAllocationCountByProduct.get(line.productId) ?? 0) + 1,
            );
          }
        }
      }
    }
    for (const item of delivery.items) {
      if (!item.serialNumber) continue;
      if (item.quantity !== 1) throw new Error(`Serial-controlled delivery line ${item.serialNumber} must have quantity 1`);
      const serial = await serialNumberService.getSerialNumber(item.serialNumber);
      if (!serial) throw new Error(`Serial number ${item.serialNumber} was not found`);
      if (serial.productId !== item.productId || serial.warehouseId !== delivery.warehouseId) {
        throw new Error(`Serial number ${item.serialNumber} does not match the delivery warehouse and product`);
      }
      const existing = serialAllocationMap.get(serial.id);
      if (existing && existing.productId !== item.productId) {
        throw new Error(`Selected serial ${serial.id} is allocated to multiple products`);
      }
      if (!existing) {
        serialAllocationMap.set(serial.id, { serialNumberId: serial.id, productId: item.productId });
        serialAllocationCountByProduct.set(
          item.productId,
          (serialAllocationCountByProduct.get(item.productId) ?? 0) + 1,
        );
      }
    }
    for (const trace of tracking) {
      const deliveryItems = delivery.items.filter((item) => item.productId === trace.productId && item.lotNumber);
      if (deliveryItems.some((item) => !trace.lots.some((lot) => lot.lotNumber === item.lotNumber))) {
        throw new Error(`Delivery lot allocation for ${trace.productId} does not match an inventory lot in the delivery warehouse`);
      }
      const required = requiredByProduct.get(trace.productId) ?? 0;
      if (trace.lots.length > 0) {
        const allocated = lotAllocationQuantityByProduct.get(trace.productId) ?? 0;
        if (Math.abs(allocated - required) > 1e-9) {
          throw new Error(`Lot-controlled delivery for ${trace.productId} requires a selected lot allocation of exactly ${required}`);
        }
      }
      if (trace.serials.length > 0) {
        const allocated = serialAllocationCountByProduct.get(trace.productId) ?? 0;
        if (allocated !== required) {
          throw new Error(`Serial-controlled delivery for ${trace.productId} requires exactly ${required} selected serial numbers`);
        }
      }
    }
    for (const productId of lotAllocationQuantityByProduct.keys()) {
      if (!tracking.some((trace) => trace.productId === productId && trace.lots.length > 0)) {
        throw new Error(`Product ${productId} is not lot-controlled in the delivery warehouse`);
      }
    }
    for (const allocation of serialAllocationMap.values()) {
      if (!tracking.some((trace) => trace.productId === allocation.productId && trace.serials.length > 0)) {
        throw new Error(`Product ${allocation.productId} is not serial-controlled in the delivery warehouse`);
      }
    }
    const lotAllocations = [...lotAllocationMap.values()];
    const serialAllocations = [...serialAllocationMap.values()];
    const completedDeliveryItems = this.attachDeliveryInventoryAllocations(delivery.items, lotAllocations, serialAllocations);
    const lotAllocationPrefetched = await Promise.all(
      lotAllocations.map(async (allocation) => ({
        allocation,
        lot: await lotService.getById(allocation.lotId),
      })),
    );
    const serialAllocationPrefetched = await Promise.all(
      serialAllocations.map(async (allocation) => ({
        allocation,
        serial: await serialNumberService.getById(allocation.serialNumberId),
      })),
    );

    await runBusinessTransaction({
      operation: async (ctx) => {
        // READ phase — every read happens before any write (the real SDK
        // enforces read-before-write inside a transaction).
        const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, id);
        const deliverySnap = await ctx.get(deliveryRef);
        const deliveryData = deliverySnap.data() as Delivery | undefined;
        if (!deliveryData) throw new Error('Delivery not found');
        if (deliveryData.status !== 'pending' && deliveryData.status !== 'shipped') {
          throw new Error('Only pending or shipped deliveries can be completed');
        }

        // Period race: re-validate inside the transaction before any write.
        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);
        this.assertPreparedReservationLines(prepared, deliveryData.items, deliveryData.warehouseId);

        const reservationStates = await this.readReservationStates(
          ctx,
          deliveryData.salesOrderId,
          prepared,
        );
        const ownedConsumption = new Map<string, number>();
        for (const state of reservationStates) {
          if (!(state.line.quantity > 0)) {
            throw new Error(`Invalid delivery quantity for product ${state.line.productName}`);
          }
          const stockData = state.stockSnap.data() as StockLevel | undefined;
          if (!stockData) throw new Error(`Stock level not found for product ${state.line.productId}`);
          const quantityNow = InventoryTransactionService.num(stockData.quantity);
          if (quantityNow + 1e-9 < state.line.quantity) {
            throw new Error(
              `Insufficient stock for ${state.line.productName} in warehouse ${deliveryData.warehouseId}: ` +
              `have ${quantityNow}, need ${state.line.quantity}. ` +
              `Receive stock, reduce the delivery, or enable negative-stock for this warehouse in Settings → Warehouses.`,
            );
          }
          const reservationData = state.reservationSnap?.data() as InventoryReservation | undefined;
          if (reservationData && (!state.reservationRef || !state.reservationSnap)) {
            throw new Error(`Reservation ownership read is incomplete for product ${state.line.productId}`);
          }
          ownedConsumption.set(
            state.line.stockLevelId,
            this.deliveryReservationQuantity(deliveryData, state.line, stockData, reservationData),
          );
        }

        const soRef = deliveryData.salesOrderId
          ? ctx.docRef(COLLECTIONS.SALES_ORDERS, deliveryData.salesOrderId)
          : null;
        const soSnap = soRef ? await ctx.get(soRef) : null;
        const soData = soSnap?.data();

        // Re-read pick lists in-transaction (they gate completion).
        const pickReads = await Promise.all(
          pickLists.map(async (p) => ({
            ref: ctx.docRef(COLLECTIONS.PICK_LISTS, p.id),
            snap: await ctx.get(ctx.docRef(COLLECTIONS.PICK_LISTS, p.id)),
          })),
        );
        for (const { snap } of pickReads) {
          const status = snap.data()?.status;
          if (status === 'draft' || status === 'picking') {
            throw new Error('A pick list for this delivery is still open; pack it before completing');
          }
        }
        const lotAllocationReads = await Promise.all(
          lotAllocationPrefetched.map(async ({ allocation, lot }) => ({
            allocation,
            ref: ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.lotId),
            data: lot ? await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LOTS, allocation.lotId)) : null,
          })),
        );
        const serialAllocationReads = await Promise.all(
          serialAllocationPrefetched.map(async ({ allocation, serial }) => ({
            allocation,
            ref: ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, allocation.serialNumberId),
            data: serial ? await ctx.get(ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, allocation.serialNumberId)) : null,
          })),
        );
        for (const { allocation, data } of lotAllocationReads) {
          const lot = data?.data() as StockLot | undefined;
          if (!lot) throw new Error(`Selected lot ${allocation.lotId} was not found`);
          if (lot.productId !== allocation.productId || lot.warehouseId !== deliveryData.warehouseId) {
            throw new Error(`Selected lot ${lot.lotNumber} does not match the delivery warehouse and product`);
          }
          LotService.assertLotPickable(lot);
          if (lot.availableQuantity < allocation.quantity) {
            throw new Error(`Selected lot ${lot.lotNumber} has insufficient available quantity`);
          }
        }
        for (const { allocation, data } of serialAllocationReads) {
          const serial = data?.data() as {
            productId?: string;
            warehouseId?: string;
            status?: string;
            qualityStatus?: string;
            serialNumber?: string;
          } | undefined;
          if (!serial || serial.status !== 'in_stock' || serial.qualityStatus !== 'passed') {
            throw new Error(`Selected serial ${serial?.serialNumber ?? allocation.serialNumberId} is not available for delivery`);
          }
          if (serial.productId !== allocation.productId || serial.warehouseId !== deliveryData.warehouseId) {
            throw new Error(`Selected serial ${serial.serialNumber ?? allocation.serialNumberId} does not match the delivery warehouse and product`);
          }
        }

        // Upsert the journal's account balances within the same transaction —
        // it runs its own read-then-write phase, so it must come AFTER all
        // other reads and BEFORE the first write.
        await accountBalanceService.upsertBalances(period.id, salesLines, accounts, ctx);

        // Post the sales-delivery journal (Dr AR / Cr Rev, Dr COGS / Cr Inv) inline.
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'sales',
          sourceDocumentId: id,
          sourceDocumentType: 'sales_delivery',
          description: `تسليم ${delivery.deliveryNumber} - ${customer.name}`,
          currency: resolved.currency,
          lines: salesLines,
          totalDebit: salesLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: salesLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        for (const state of reservationStates) {
          const stockData = state.stockSnap.data() as StockLevel;
          const reservationData = state.reservationSnap?.data() as InventoryReservation | undefined;
          const ownedRelease = ownedConsumption.get(state.line.stockLevelId) ?? 0;
          if (reservationData && ownedRelease > 0) {
            if (!state.reservationRef) {
              throw new Error(`Reservation ownership reference is missing for product ${state.line.productId}`);
            }
            const reservedQuantity = InventoryTransactionService.num(reservationData.reservedQuantity) - ownedRelease;
            const consumedQuantity = InventoryTransactionService.num(reservationData.consumedQuantity) + ownedRelease;
            const fullyConsumed = Math.abs(reservedQuantity) < 1e-9;
            ctx.update(state.reservationRef, {
              reservedQuantity: Math.max(0, reservedQuantity),
              consumedQuantity,
              status: fullyConsumed ? 'consumed' : 'active',
              lastDeliveryId: id,
              ...(fullyConsumed ? { consumedAt: serverTimestamp(), releaseReason: 'delivered' } : {}),
              updatedAt: serverTimestamp(),
            });
          }
          const quantityNow = InventoryTransactionService.num(stockData.quantity);
          const reservedNow = InventoryTransactionService.num(stockData.reservedQuantity);
          const reservedQuantity = reservedNow - ownedRelease;
          ctx.update(state.stockRef, {
            quantity: quantityNow - state.line.quantity,
            reservedQuantity,
            availableQuantity: InventoryTransactionService.availableOf({
              ...stockData,
              quantity: quantityNow - state.line.quantity,
              reservedQuantity,
            }),
          });
        }

        for (const { allocation, ref, data } of lotAllocationReads) {
          const lot = data!.data() as StockLot;
          const quantity = lot.quantity - allocation.quantity;
          const reservedQuantity = Math.max(0, lot.reservedQuantity - allocation.quantity);
          // The LOT availability invariant is 3-term: quantity - reserved -
          // quarantined. `QualityService:276`/`QualityService:362` and
          // `LotService:444` all compute it this way, and each writes
          // `quarantinedQuantity` and `availableQuantity` together so the pair
          // cannot drift. This write used the 2-term form and dropped the
          // quarantine component, making it the only lot-level writer that did.
          //
          // DEFENCE IN DEPTH, not a live-behaviour fix. `LotService.assertLotPickable`
          // already refuses any lot whose `quarantinedQuantity > 0`, and every
          // SalesService call site passes no `overrideReason`, so a held lot
          // cannot reach this line today. The correction matters because
          // `availableQuantity` is DENORMALIZED and later trusted — `:1867` reads
          // it back for the insufficiency check — so a wrong write would persist
          // in the document and be believed by later validations. Correctness
          // should not rest on a call-site assertion staying exactly where it is;
          // adding override support here, or moving the assertion, would otherwise
          // turn this latent defect into live corruption with no test failing.
          //
          // `stock_lots` carries no `blockedQuantity`, which is why the lot formula
          // is legitimately 3-term while the stock-level one is 4-term.
          const quarantinedQuantity = InventoryTransactionService.num(lot.quarantinedQuantity);
          ctx.update(ref, {
            quantity,
            reservedQuantity,
            availableQuantity: quantity - reservedQuantity - quarantinedQuantity,
          });
        }
        for (const { ref } of serialAllocationReads) {
          ctx.update(ref, {
            status: 'shipped',
            currentShipmentId: delivery.deliveryNumber,
          });
        }

        for (const item of delivery.items) {
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: delivery.warehouseId,
            movementType: 'out',
            quantity: item.quantity,
            referenceType: 'delivery',
            referenceId: id,
            notes: `تسليم ${delivery.deliveryNumber} لأمر بيع ${delivery.salesOrderId}`,
          });
        }

        ctx.update(deliveryRef, {
          items: completedDeliveryItems,
          // t: snapshot the lot and serial identities of this delivery with
          // the completion itself. The aggregate stock and the pick
          // allocations were consumed, so without this the only record of
          // which units left the warehouse would be the movements and the
          // ledger.
          lotAllocationsByItem: this.snapshotDeliveryLotAllocations(delivery.items, completedDeliveryItems),
          serialNumberIdsByItem: this.snapshotDeliverySerialNumberIds(delivery.items, completedDeliveryItems),
          status: 'completed',
          completedBy: ctx.userId,
          completedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // Close out packed pick lists with the delivery (single atomic unit —
        // a packed pick can never complete two deliveries).
        for (const { ref, snap } of pickReads) {
          if (snap.data()?.status === 'packed') {
            ctx.update(ref, { status: 'completed', completedAt: Timestamp.now(), updatedAt: serverTimestamp() });
          }
        }

        // Partial-delivery accounting: the order is completed only when every
        // line is fully delivered (including this delivery), else partially
        // delivered. Orders that don't exist (legacy) or were short-closed
        // are left alone / rejected respectively.
        if (soRef && soData && (soData.status === 'approved' || soData.status === 'partially_delivered')) {
          if ((soData as SalesOrder).shortClosed) {
            throw new Error('Sales order was short-closed; this delivery can no longer be completed');
          }
          const orderedByProduct = new Map<string, number>();
          for (const line of (soData as SalesOrder).items ?? []) {
            orderedByProduct.set(line.productId, (orderedByProduct.get(line.productId) ?? 0) + line.quantity);
          }
          // Cumulative delivered per product is PERSISTED on the order and
          // updated inside this transaction, so two deliveries completing at
          // the same time serialize on the order document instead of each
          // missing the other (which left a fully delivered order stuck at
          // `partially_delivered`). Legacy orders without the map are seeded
          // from completed deliveries; the first write creates it, and any
          // concurrent completion then merges with the persisted value on retry.
          const cumulative = new Map<string, number>();
          const persisted = (soData as SalesOrder).deliveredByProduct;
          if (persisted) {
            for (const [productId, quantity] of Object.entries(persisted)) {
              cumulative.set(productId, Number(quantity) || 0);
            }
          } else {
            for (const [productId, quantity] of priorDelivered) cumulative.set(productId, quantity);
          }
          for (const item of delivery.items) {
            cumulative.set(item.productId, (cumulative.get(item.productId) ?? 0) + item.quantity);
          }
          const allDelivered = [...orderedByProduct.entries()].every(
            ([productId, orderedQty]) => (cumulative.get(productId) ?? 0) + 1e-9 >= orderedQty,
          );
          ctx.update(soRef, {
            status: allDelivered ? 'completed' : 'partially_delivered',
            deliveredByProduct: Object.fromEntries(cumulative),
            ...(allDelivered ? {
              completedBy: ctx.userId,
              completedAt: serverTimestamp(),
            } : {}),
            updatedAt: serverTimestamp(),
          });
        }

        ctx.addAuditEntry('COMPLETED', COLLECTIONS.DELIVERIES, id, {
          deliveryNumber: delivery.deliveryNumber,
          salesOrderId: delivery.salesOrderId,
          items: delivery.items,
          warehouseId: delivery.warehouseId,
        });
      },
      audit: {
        action: 'COMPLETED',
        resource: COLLECTIONS.DELIVERIES,
        resourceId: id,
        metadata: {
          deliveryNumber: delivery.deliveryNumber,
          salesOrderId: delivery.salesOrderId,
          items: delivery.items,
          warehouseId: delivery.warehouseId,
        },
      },
    });
  }

  // ── Sales returns (goods back from customer) ────────────────────

  /** Posted-return totals per product for one delivery. */
  async getReturnedByDelivery(deliveryId: string): Promise<Map<string, number>> {
    const snap = await getDocs(
      query(
        collection(db, COLLECTIONS.SALES_RETURNS),
        where('deliveryId', '==', deliveryId),
        where('status', '==', 'posted'),
      ),
    );
    const returned = new Map<string, number>();
    for (const d of snap.docs) {
      for (const item of (d.data() as SalesReturn).items ?? []) {
        returned.set(item.productId, (returned.get(item.productId) ?? 0) + item.quantity);
      }
    }
    return returned;
  }

  private async prepareDeliveryReturnLedger(delivery: Delivery): Promise<DeliveryReturnLedgerState> {
    const deliveredQuantities = new Map<string, number>();
    for (const item of delivery.items) {
      deliveredQuantities.set(
        item.productId,
        (deliveredQuantities.get(item.productId) ?? 0) + InventoryTransactionService.num(item.quantity),
      );
    }
    const productBalances = [...deliveredQuantities].map(([productId, originalQuantity]) => ({
      productId,
      originalQuantity,
      returnableQuantity: originalQuantity,
      reservedQuantity: 0,
      returnedQuantity: 0,
    }));
    const productIds = productBalances.map((item) => item.productId);
    const tracking = await Promise.all(
      productIds.map(async (productId) => ({
        productId,
        lots: await lotService.getLotsByProduct(productId, delivery.warehouseId),
        serials: await serialNumberService.getSerialNumbersByProduct(productId, delivery.warehouseId),
      })),
    );
    const trackingByProduct = new Map(tracking.map((item) => [item.productId, item]));
    const hasPersistedAllocations = delivery.items.some(
      (item) => (item.lotAllocations?.length ?? 0) > 0 || (item.serialNumberIds?.length ?? 0) > 0 || !!item.lotNumber || !!item.serialNumber,
    );
    const pickLists = hasPersistedAllocations ? [] : await this.getPickListsByDelivery(delivery.id);
    const lotAllocations = new Map<string, { lotId: string; lotNumber: string; productId: string; quantity: number }>();
    const serialAllocations = new Map<string, { serialNumberId: string; serialNumber: string; productId: string }>();

    for (const item of delivery.items) {
      const productTracking = trackingByProduct.get(item.productId);
      for (const allocation of item.lotAllocations ?? []) {
        const lot = productTracking?.lots.find((candidate) => candidate.id === allocation.lotId);
        if (!lot) throw new Error(`Delivery lot ${allocation.lotId} is not available in warehouse ${delivery.warehouseId}`);
        const existing = lotAllocations.get(allocation.lotId);
        if (existing && existing.productId !== item.productId) {
          throw new Error(`Delivery lot ${allocation.lotId} is allocated to multiple products`);
        }
        lotAllocations.set(allocation.lotId, {
          lotId: allocation.lotId,
          lotNumber: lot.lotNumber,
          productId: item.productId,
          quantity: (existing?.quantity ?? 0) + InventoryTransactionService.num(allocation.quantity),
        });
      }
      if (item.lotNumber) {
        const lot = productTracking?.lots.find((candidate) => candidate.lotNumber === item.lotNumber);
        if (!lot) throw new Error(`Delivery lot ${item.lotNumber} is not available in warehouse ${delivery.warehouseId}`);
        const existing = lotAllocations.get(lot.id);
        lotAllocations.set(lot.id, {
          lotId: lot.id,
          lotNumber: lot.lotNumber,
          productId: item.productId,
          quantity: (existing?.quantity ?? 0) + InventoryTransactionService.num(item.quantity),
        });
      }
      for (const serialNumberId of item.serialNumberIds ?? []) {
        const serial = productTracking?.serials.find((candidate) => candidate.id === serialNumberId);
        if (!serial) throw new Error(`Delivery serial ${serialNumberId} is not available in warehouse ${delivery.warehouseId}`);
        const existing = serialAllocations.get(serialNumberId);
        if (existing && existing.productId !== item.productId) throw new Error(`Delivery serial ${serialNumberId} is allocated to multiple products`);
        serialAllocations.set(serialNumberId, { serialNumberId, serialNumber: serial.serialNumber, productId: item.productId });
      }
      if (item.serialNumber) {
        const serial = productTracking?.serials.find((candidate) => candidate.serialNumber === item.serialNumber);
        if (!serial) throw new Error(`Delivery serial ${item.serialNumber} is not available in warehouse ${delivery.warehouseId}`);
        serialAllocations.set(serial.id, { serialNumberId: serial.id, serialNumber: serial.serialNumber, productId: item.productId });
      }
    }

    for (const pick of pickLists) {
      for (const line of pick.lines) {
        const productTracking = trackingByProduct.get(line.productId);
        for (const allocation of getLineLotAllocations(line)) {
          const lot = productTracking?.lots.find((candidate) => candidate.id === allocation.lotId);
          if (!lot) throw new Error(`Delivery lot ${allocation.lotId} is not available in warehouse ${delivery.warehouseId}`);
          const existing = lotAllocations.get(allocation.lotId);
          lotAllocations.set(allocation.lotId, {
            lotId: allocation.lotId,
            lotNumber: lot.lotNumber,
            productId: line.productId,
            quantity: (existing?.quantity ?? 0) + allocation.quantity,
          });
        }
        for (const serialNumberId of line.serialNumberIds ?? []) {
          const serial = productTracking?.serials.find((candidate) => candidate.id === serialNumberId);
          if (!serial) throw new Error(`Delivery serial ${serialNumberId} is not available in warehouse ${delivery.warehouseId}`);
          serialAllocations.set(serial.id, { serialNumberId: serial.id, serialNumber: serial.serialNumber, productId: line.productId });
        }
      }
    }

    const productBalanceById = new Map(productBalances.map((item) => [item.productId, item]));
    const lotBalances = [...lotAllocations.values()]
      .map((allocation) => ({ ...allocation, originalQuantity: allocation.quantity, returnableQuantity: allocation.quantity, reservedQuantity: 0, returnedQuantity: 0 }))
      .sort((a, b) => a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0);
    const serialBalances = [...serialAllocations.values()]
      .map((allocation) => ({ ...allocation, originalQuantity: 1, returnableQuantity: 1, reservedQuantity: 0, returnedQuantity: 0 }))
      .sort((a, b) => a.serialNumberId < b.serialNumberId ? -1 : a.serialNumberId > b.serialNumberId ? 1 : 0);

    for (const product of productBalances) {
      const productTracking = trackingByProduct.get(product.productId);
      const lots = lotBalances.filter((allocation) => allocation.productId === product.productId);
      const serials = serialBalances.filter((allocation) => allocation.productId === product.productId);
      const lotQuantity = lots.reduce((sum, allocation) => sum + allocation.originalQuantity, 0);
      const serialQuantity = serials.length;
      if ((productTracking?.lots.length ?? 0) > 0 && Math.abs(lotQuantity - product.originalQuantity) > 1e-9) {
        throw new Error(`Delivery ${delivery.deliveryNumber} has incomplete lot allocation history for ${product.productId}`);
      }
      if ((productTracking?.serials.length ?? 0) > 0 && Math.abs(serialQuantity - product.originalQuantity) > 1e-9) {
        throw new Error(`Delivery ${delivery.deliveryNumber} has incomplete serial allocation history for ${product.productId}`);
      }
      if (!productBalanceById.has(product.productId)) throw new Error(`Invalid delivery return balance for ${product.productId}`);
    }

    return { deliveryId: delivery.id, warehouseId: delivery.warehouseId, productBalances, lotBalances, serialBalances, entries: [] };
  }

  private assertDeliveryReturnLedger(ledger: DeliveryReturnLedger, delivery: Delivery): void {
    if (ledger.id !== delivery.id || ledger.deliveryId !== delivery.id || ledger.warehouseId !== delivery.warehouseId) {
      throw new Error(`Delivery return ownership does not match delivery ${delivery.deliveryNumber}`);
    }
    const quantitiesMatch = (left: number, right: number) => Math.abs(left - right) <= 1e-9;
    const validateBalance = (balance: { originalQuantity: number; returnableQuantity: number; reservedQuantity: number; returnedQuantity: number }, label: string) => {
      if (![balance.originalQuantity, balance.returnableQuantity, balance.reservedQuantity, balance.returnedQuantity].every((quantity) => Number.isFinite(quantity) && quantity >= -1e-9)) {
        throw new Error(`Delivery return ownership has invalid quantities for ${label}`);
      }
      if (!quantitiesMatch(balance.originalQuantity, balance.returnableQuantity + balance.reservedQuantity + balance.returnedQuantity)) {
        throw new Error(`Delivery return ownership is unbalanced for ${label}`);
      }
    };
    const deliveredByProduct = new Map<string, number>();
    for (const item of delivery.items) {
      deliveredByProduct.set(item.productId, (deliveredByProduct.get(item.productId) ?? 0) + InventoryTransactionService.num(item.quantity));
    }
    if (ledger.productBalances.length !== deliveredByProduct.size) throw new Error('Delivery return ownership product set is inconsistent');
    for (const balance of ledger.productBalances) {
      validateBalance(balance, `product ${balance.productId}`);
      if (!quantitiesMatch(balance.originalQuantity, deliveredByProduct.get(balance.productId) ?? 0)) {
        throw new Error(`Delivery return ownership delivered quantity mismatch for ${balance.productId}`);
      }
    }
    for (const balance of ledger.lotBalances) validateBalance(balance, `lot ${balance.lotId}`);
    for (const balance of ledger.serialBalances) validateBalance(balance, `serial ${balance.serialNumberId}`);
    const entryIds = new Set<string>();
    for (const entry of ledger.entries) {
      if (entryIds.has(entry.returnId)) throw new Error(`Delivery return ownership contains duplicate entry ${entry.returnId}`);
      entryIds.add(entry.returnId);
      if (!['reserved', 'returned', 'released'].includes(entry.status)) throw new Error(`Delivery return ownership has invalid entry status for ${entry.returnId}`);
      const lineIndexes = new Set<number>();
      const itemTotals = new Map<string, { quantity: number; lots: number; serials: number }>();
      for (const item of entry.items) {
        if (lineIndexes.has(item.lineIndex)) throw new Error(`Delivery return ownership has duplicate lines for ${entry.returnId}`);
        lineIndexes.add(item.lineIndex);
        const current = itemTotals.get(item.productId) ?? { quantity: 0, lots: 0, serials: 0 };
        current.quantity += item.quantity;
        current.lots += item.lotAllocations.reduce((sum, allocation) => sum + allocation.quantity, 0);
        current.serials += item.serialNumberIds.length;
        itemTotals.set(item.productId, current);
      }
      for (const [productId, total] of itemTotals) {
        if (Math.abs(total.lots - total.quantity) > 1e-9 && ledger.lotBalances.some((balance) => balance.productId === productId)) {
          throw new Error(`Delivery return ownership has incomplete lot reservation for ${entry.returnId}`);
        }
        if (Math.abs(total.serials - total.quantity) > 1e-9 && ledger.serialBalances.some((balance) => balance.productId === productId)) {
          throw new Error(`Delivery return ownership has incomplete serial reservation for ${entry.returnId}`);
        }
      }
    }
    for (const product of ledger.productBalances) {
      let reserved = 0;
      let returned = 0;
      for (const entry of ledger.entries) {
        if (entry.status === 'released') continue;
        for (const item of entry.items) if (item.productId === product.productId) {
          if (entry.status === 'reserved') reserved += item.quantity;
          if (entry.status === 'returned') returned += item.quantity;
        }
      }
      if (!quantitiesMatch(product.reservedQuantity, reserved) || !quantitiesMatch(product.returnedQuantity, returned)) {
        throw new Error(`Delivery return ownership product balance mismatch for ${product.productId}`);
      }
    }
    for (const lot of ledger.lotBalances) {
      let reserved = 0;
      let returned = 0;
      for (const entry of ledger.entries) {
        if (entry.status === 'released') continue;
        for (const item of entry.items) {
          if (entry.status !== 'reserved' && entry.status !== 'returned') continue;
          for (const allocation of item.lotAllocations) if (allocation.lotId === lot.lotId) {
            if (entry.status === 'reserved') reserved += allocation.quantity;
            if (entry.status === 'returned') returned += allocation.quantity;
          }
        }
      }
      if (!quantitiesMatch(lot.reservedQuantity, reserved) || !quantitiesMatch(lot.returnedQuantity, returned)) {
        throw new Error(`Delivery return ownership lot balance mismatch for ${lot.lotNumber}`);
      }
    }
    for (const serial of ledger.serialBalances) {
      let reserved = 0;
      let returned = 0;
      for (const entry of ledger.entries) {
        if (entry.status !== 'reserved' && entry.status !== 'returned') continue;
        for (const item of entry.items) if (item.serialNumberIds.includes(serial.serialNumberId)) {
          if (entry.status === 'reserved') reserved += 1;
          if (entry.status === 'returned') returned += 1;
        }
      }
      if (!quantitiesMatch(serial.reservedQuantity, reserved) || !quantitiesMatch(serial.returnedQuantity, returned)) {
        throw new Error(`Delivery return ownership serial balance mismatch for ${serial.serialNumber}`);
      }
    }
  }

  private reserveDeliveryReturn(
    ledger: DeliveryReturnLedger,
    delivery: Delivery,
    returnId: string,
    returnNumber: string,
    items: SalesReturn['items'],
  ): DeliveryReturnLedgerState {
    const next: DeliveryReturnLedgerState = {
      deliveryId: ledger.deliveryId,
      warehouseId: ledger.warehouseId,
      productBalances: ledger.productBalances.map((item) => ({ ...item })),
      lotBalances: ledger.lotBalances.map((item) => ({ ...item })),
      serialBalances: ledger.serialBalances.map((item) => ({ ...item })),
      entries: ledger.entries.map((entry) => ({ ...entry, items: entry.items.map((item) => ({ ...item, lotAllocations: item.lotAllocations.map((allocation) => ({ ...allocation })), serialNumberIds: [...item.serialNumberIds] })) })),
    };
    const incomingByProduct = new Map<string, number>();
    for (const item of items) {
      const quantity = InventoryTransactionService.num(item.quantity);
      incomingByProduct.set(item.productId, (incomingByProduct.get(item.productId) ?? 0) + quantity);
    }
    for (const [productId, incoming] of incomingByProduct) {
      const product = next.productBalances.find((balance) => balance.productId === productId);
      if (!product) throw new Error(`Product ${productId} was not delivered`);
      if (product.returnableQuantity + 1e-9 < incoming) {
        throw new Error(
          `Return exceeds delivered quantity for ${productId}: delivered ${product.originalQuantity}, already returned ${product.returnedQuantity}, reserved ${product.reservedQuantity}, incoming ${incoming}`,
        );
      }
    }
    const entryItems: DeliveryReturnLedgerEntry['items'] = [];
    for (const [lineIndex, item] of items.entries()) {
      const quantity = InventoryTransactionService.num(item.quantity);
      if (!item.productId || !Number.isFinite(item.quantity) || quantity <= 0) {
        throw new Error(`Invalid return line for product ${item.productName ?? item.productId}: quantity must be positive`);
      }
      const product = next.productBalances.find((balance) => balance.productId === item.productId);
      if (!product) throw new Error(`Product ${item.productName ?? item.productId} was not delivered`);
      if (product.returnableQuantity + 1e-9 < quantity) {
        throw new Error(
          `Return exceeds delivered quantity for ${item.productName ?? item.productId}: delivered ${product.originalQuantity}, already returned ${product.returnedQuantity}, reserved ${product.reservedQuantity}, incoming ${quantity}`,
        );
      }
      const lotAllocations: Array<{ lotId: string; quantity: number }> = [];
      const productLots = next.lotBalances.filter((balance) => balance.productId === item.productId);
      if (item.lotNumber && productLots.length === 0) throw new Error(`Returned lot ${item.lotNumber} is not available for ${item.productName ?? item.productId}`);
      let lotRemaining = quantity;
      for (const lot of productLots) {
        if (lotRemaining <= 1e-9) break;
        if (item.lotNumber && lot.lotNumber !== item.lotNumber) continue;
        const take = Math.min(lot.returnableQuantity, lotRemaining);
        if (take <= 1e-9) continue;
        lot.returnableQuantity -= take;
        lot.reservedQuantity += take;
        lotAllocations.push({ lotId: lot.lotId, quantity: take });
        lotRemaining -= take;
      }
      if (productLots.length > 0 && lotRemaining > 1e-9) {
        throw new Error(`Returned lot allocation is not available for ${item.productName ?? item.productId}`);
      }
      const serialNumberIds: string[] = [];
      const productSerials = next.serialBalances.filter((balance) => balance.productId === item.productId);
      if (item.serialNumber && productSerials.length === 0) throw new Error(`Returned serial ${item.serialNumber} is not available for ${item.productName ?? item.productId}`);
      if (item.serialNumber && Math.abs(quantity - 1) > 1e-9) throw new Error('A serial-controlled sales return line must have quantity 1');
      if (item.serialNumber) {
        const serial = productSerials.find((balance) => balance.serialNumber === item.serialNumber);
        if (!serial || serial.returnableQuantity <= 1e-9) throw new Error(`Serial ${item.serialNumber} was already reserved or returned`);
        serial.returnableQuantity = 0;
        serial.reservedQuantity = 1;
        serialNumberIds.push(serial.serialNumberId);
      } else {
        let serialRemaining = quantity;
        for (const serial of productSerials) {
          if (serialRemaining <= 1e-9) break;
          if (serial.returnableQuantity <= 1e-9) continue;
          serial.returnableQuantity = 0;
          serial.reservedQuantity = 1;
          serialNumberIds.push(serial.serialNumberId);
          serialRemaining -= 1;
        }
        if (productSerials.length > 0 && serialRemaining > 1e-9) {
          throw new Error(`Returned serial allocation is not available for ${item.productName ?? item.productId}`);
        }
      }
      product.returnableQuantity -= quantity;
      product.reservedQuantity += quantity;
      entryItems.push({ lineIndex, productId: item.productId, quantity, lotAllocations, serialNumberIds });
    }
    next.entries.push({ returnId, returnNumber, status: 'reserved', items: entryItems });
    const fullLedger: DeliveryReturnLedger = {
      id: ledger.id,
      ...next,
      createdAt: ledger.createdAt,
      updatedAt: ledger.updatedAt,
      createdBy: ledger.createdBy,
    };
    this.assertDeliveryReturnLedger(fullLedger, delivery);
    return next;
  }

  private transitionDeliveryReturnOwnership(
    ledger: DeliveryReturnLedger,
    delivery: Delivery,
    returnId: string,
    targetStatus: Extract<DeliveryReturnEntryStatus, 'returned' | 'released'>,
  ): DeliveryReturnLedgerState {
    this.assertDeliveryReturnLedger(ledger, delivery);
    const entry = ledger.entries.find((candidate) => candidate.returnId === returnId);
    if (!entry) throw new Error(`Sales return ${returnId} has no delivery return ownership and cannot be posted`);
    if (entry.status !== 'reserved') throw new Error(`Sales return ${returnId} ownership is already ${entry.status}`);
    const productBalances = ledger.productBalances.map((item) => ({ ...item }));
    const lotBalances = ledger.lotBalances.map((item) => ({ ...item }));
    const serialBalances = ledger.serialBalances.map((item) => ({ ...item }));
    for (const item of entry.items) {
      const product = productBalances.find((candidate) => candidate.productId === item.productId);
      if (!product || product.reservedQuantity + 1e-9 < item.quantity) throw new Error(`Sales return ${returnId} product ownership is inconsistent`);
      product.reservedQuantity -= item.quantity;
      if (targetStatus === 'returned') product.returnedQuantity += item.quantity;
      else product.returnableQuantity += item.quantity;
      for (const allocation of item.lotAllocations) {
        const lot = lotBalances.find((candidate) => candidate.lotId === allocation.lotId);
        if (!lot || lot.reservedQuantity + 1e-9 < allocation.quantity) throw new Error(`Sales return ${returnId} lot ownership is inconsistent`);
        lot.reservedQuantity -= allocation.quantity;
        if (targetStatus === 'returned') lot.returnedQuantity += allocation.quantity;
        else lot.returnableQuantity += allocation.quantity;
      }
      for (const serialNumberId of item.serialNumberIds) {
        const serial = serialBalances.find((candidate) => candidate.serialNumberId === serialNumberId);
        if (!serial || serial.reservedQuantity < 1) throw new Error(`Sales return ${returnId} serial ownership is inconsistent`);
        serial.reservedQuantity = 0;
        if (targetStatus === 'returned') serial.returnedQuantity = 1;
        else serial.returnableQuantity = 1;
      }
    }
    const next: DeliveryReturnLedgerState = {
      deliveryId: ledger.deliveryId,
      warehouseId: ledger.warehouseId,
      productBalances,
      lotBalances,
      serialBalances,
      entries: ledger.entries.map((candidate) => candidate.returnId === returnId ? { ...candidate, status: targetStatus } : candidate),
    };
    this.assertDeliveryReturnLedger({ id: ledger.id, ...next, createdAt: ledger.createdAt, updatedAt: ledger.updatedAt, createdBy: ledger.createdBy }, delivery);
    return next;
  }

  private assertDeliveryReturnOwnership(ledger: DeliveryReturnLedger, delivery: Delivery, ret: SalesReturn): DeliveryReturnLedgerEntry {
    if (ret.warehouseId !== delivery.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
    this.assertDeliveryReturnLedger(ledger, delivery);
    const entry = ledger.entries.find((candidate) => candidate.returnId === ret.id);
    if (!entry) throw new Error(`Sales return ${ret.returnNumber} has no delivery return ownership and cannot be posted`);
    if (entry.returnNumber !== ret.returnNumber || entry.items.length !== ret.items.length) {
      throw new Error(`Sales return ${ret.returnNumber} ownership data is inconsistent`);
    }
    const entryQuantities = new Map<string, number>();
    for (const item of entry.items) entryQuantities.set(item.productId, (entryQuantities.get(item.productId) ?? 0) + item.quantity);
    const returnQuantities = new Map<string, number>();
    for (const item of ret.items) returnQuantities.set(item.productId, (returnQuantities.get(item.productId) ?? 0) + item.quantity);
    if ([...returnQuantities].some(([productId, quantity]) => Math.abs((entryQuantities.get(productId) ?? 0) - quantity) > 1e-9) || entryQuantities.size !== returnQuantities.size) {
      throw new Error(`Sales return ${ret.returnNumber} ownership quantities are inconsistent`);
    }
    return entry;
  }

  // ── Pick / packing workflow ────────────────────────────────────

  async getPickListsByDelivery(deliveryId: string): Promise<PickList[]> {
    return this.pickLists.query({
      constraints: [where('deliveryId', '==', deliveryId)],
      orderByField: 'createdAt',
      orderDirection: 'asc',
    });
  }

  /**
   * Pick detail: each line enriched with live bin balances and FEFO lot
   * candidates so the picker sees warehouse/bin/lot quantities in one read.
   *
   * Each of the four enrichment reads carries an `<x>Available` flag. They used
   * to be `.catch(() => …)`-swallowed into a real value, which turned a
   * transient Firestore failure into `onHand: 0`, `bins: []`, `fefoLots: []`
   * and `serials: []` — the page then told the operator the product has NO
   * stock and NO lots, and hid the lot/bin/serial pickers, on the strength of a
   * read that never returned. A picker who believes that stops picking.
   *
   * `onHand` is therefore `number | null`: null means "unknown", not "zero".
   * The same flag pattern `InventoryService.getStockSummary` uses for
   * `negativeStockCount` / `cycleCountsAvailable`.
   */
  async getPickListDetail(pickId: string): Promise<{
    pick: PickList;
    lines: Array<{
      line: PickListLine;
      /** null when the stock read FAILED — not the same as zero. */
      onHand: number | null;
      stockAvailable: boolean;
      bins: Array<{ binId: string; quantity: number }>;
      binsAvailable: boolean;
      fefoLots: Array<{ lotId: string; lotNumber: string; available: number; expiry: Date | null }>;
      lotsAvailable: boolean;
      selectedLots: Array<{ lotId: string; lotNumber: string; quantity: number }>;
      serials: Array<{ serialNumberId: string; serialNumber: string; available: boolean }>;
      serialsAvailable: boolean;
    }>;
  }> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    const lines = await Promise.all(pick.lines.map(async (line) => {
      // `allSettled`, not `catch`: a rejection must stay a rejection so it can be
      // reported as "unavailable", instead of dissolving into a plausible value.
      const [stock, binBalances, lots, serials] = await Promise.allSettled([
        InventoryTransactionService.resolveStockLevelId(line.productId, pick.warehouseId)
          .then(({ id }) => this.stockLevels.getById(id)),
        this.binBalances.query({
          constraints: [where('productId', '==', line.productId), where('warehouseId', '==', pick.warehouseId)],
        }),
        lotService.getLotsByProduct(line.productId, pick.warehouseId),
        serialNumberService.getSerialNumbersByProduct(line.productId, pick.warehouseId),
      ]);

      const stockAvailable = stock.status === 'fulfilled';
      const binsAvailable = binBalances.status === 'fulfilled';
      const lotsAvailable = lots.status === 'fulfilled';
      const serialsAvailable = serials.status === 'fulfilled';

      const lotRows = lots.status === 'fulfilled' ? lots.value : [];
      const selectedLots = getLineLotAllocations(line).map((allocation) => ({
        lotId: allocation.lotId,
        lotNumber: lotRows.find((lot) => lot.id === allocation.lotId)?.lotNumber ?? allocation.lotId,
        quantity: allocation.quantity,
      }));
      const fefo = lotRows
        .filter((l) => {
          try {
            LotService.assertLotPickable(l);
            return true;
          } catch {
            return false;
          }
        })
        .map((l) => {
          const exp = LotService.lotExpiryTime(l);
          return { lotId: l.id, lotNumber: l.lotNumber, available: l.availableQuantity ?? 0, expiry: exp == null ? null : new Date(exp) };
        })
        .sort((a, b) => (a.expiry?.getTime() ?? Number.POSITIVE_INFINITY) - (b.expiry?.getTime() ?? Number.POSITIVE_INFINITY));
      return {
        line,
        // A stock level that genuinely does not exist (fulfilled with `null`) IS a
        // known zero — only a REJECTED read is "unknown".
        onHand: stock.status === 'fulfilled'
          ? (stock.value as { quantity?: number } | null)?.quantity ?? 0
          : null,
        stockAvailable,
        bins: binBalances.status === 'fulfilled'
          ? binBalances.value.map((b) => ({ binId: b.binId, quantity: b.quantity }))
          : [],
        binsAvailable,
        fefoLots: fefo,
        lotsAvailable,
        selectedLots,
        serials: serials.status === 'fulfilled'
          ? serials.value.map((serial) => ({
              serialNumberId: serial.id,
              serialNumber: serial.serialNumber,
              available: serial.status === 'in_stock' && serial.qualityStatus === 'passed',
            }))
          : [],
        serialsAvailable,
      };
    }));
    return { pick, lines };
  }

  /**
   * Record a pick against one line. Cumulative picks cannot exceed the
   * required quantity nor the physical on-hand stock. No stock movement is
   * written here — decrement happens once at delivery completion, so a
   * pick can never double-decrement.
   */
  /**
   * Which pick line a pick applies to.
   *
   * A pick list can carry the SAME product on several lines (a sales order or
   * delivery may repeat a product line). Updating every line with that product
   * would record one physical pick against all of them, so line identity is
   * explicit: callers pass `lineIndex`, and without one a product that appears
   * more than once is refused rather than guessed.
   */
  private resolvePickLineIndex(lines: PickListLine[], productId: string, lineIndex?: number): number {
    const matches = lines
      .map((line, index) => ({ line, index }))
      .filter(({ line }) => line.productId === productId);
    if (matches.length === 0) throw new Error(`Product ${productId} is not on pick list`);
    if (lineIndex != null) {
      if (!matches.some(({ index }) => index === lineIndex)) {
        throw new Error(`Pick line ${lineIndex + 1} does not contain product ${productId}`);
      }
      return lineIndex;
    }
    if (matches.length > 1) {
      throw new Error(
        `Product ${productId} appears on ${matches.length} pick lines; a line index is required to pick it`,
      );
    }
    return matches[0]!.index;
  }

  async pickLine(
    pickId: string,
    productId: string,
    quantity: number,
    opts: { lineIndex?: number; binId?: string; lotId?: string; serialNumberId?: string } = {},
  ): Promise<void> {
    if (!(quantity > 0)) throw new Error('Pick quantity must be positive');
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status !== 'draft' && pick.status !== 'picking') {
      throw new Error('Only draft or picking lists can be picked');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    const targetIndex = this.resolvePickLineIndex(pick.lines, productId, opts.lineIndex);
    const currentLine = pick.lines[targetIndex]!;
    const lotId = opts.lotId ?? currentLine.lotId;
    const serialNumberId = opts.serialNumberId
      ?? (currentLine.serialNumberIds?.length === 1 ? currentLine.serialNumberIds[0] : undefined);
    const [lots, serials] = await Promise.all([
      lotService.getLotsByProduct(productId, pick.warehouseId),
      serialNumberService.getSerialNumbersByProduct(productId, pick.warehouseId),
    ]);
    if (lots.length > 0 && !lotId) {
      throw new Error(`A lot must be selected for lot-controlled product ${productId}`);
    }
    if (serials.length > 0 && !serialNumberId) {
      throw new Error(`A serial number must be selected for serial-controlled product ${productId}`);
    }
    const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(productId, pick.warehouseId);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        const data = snap.data() as PickList | undefined;
        if (!data) throw new Error('Pick list not found');
        if (data.status !== 'draft' && data.status !== 'picking') {
          throw new Error('Only draft or picking lists can be picked');
        }
        const freshIndex = this.resolvePickLineIndex(data.lines, productId, opts.lineIndex);
        const levelSnap = await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LEVELS, stockLevelId));
        const lotSnap = lotId ? await ctx.get(ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId)) : null;
        const serialSnap = serialNumberId ? await ctx.get(ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, serialNumberId)) : null;
        const onHand = InventoryTransactionService.num((levelSnap.data() as { quantity?: unknown } | undefined)?.quantity);
        const lot = lotSnap?.data() as StockLot | undefined;
        const serial = serialSnap?.data() as {
          productId?: string;
          warehouseId?: string;
          status?: string;
          qualityStatus?: string;
        } | undefined;
        if (lotId && (!lot || lot.productId !== productId || lot.warehouseId !== pick.warehouseId)) {
          throw new Error(`Selected lot ${lotId} is not available for ${productId}`);
        }
        if (lot) LotService.assertLotPickable(lot);
        if (serialNumberId && (!serial || serial.productId !== productId || serial.warehouseId !== pick.warehouseId || serial.status !== 'in_stock' || serial.qualityStatus !== 'passed')) {
          throw new Error(`Selected serial ${serialNumberId} is not available for ${productId}`);
        }

        const lines = data.lines.map((line, index) => {
          if (index !== freshIndex) return line;
          const picked = (line.pickedQty ?? 0) + quantity;
          if (picked - line.requiredQty > 1e-9) {
            throw new Error(`Pick exceeds required quantity for ${line.productName ?? productId}: required ${line.requiredQty}, already picked ${line.pickedQty ?? 0}`);
          }
          const lotAllocationMap = new Map(
            getLineLotAllocations(line).map((allocation) => [allocation.lotId, allocation.quantity]),
          );
          if (lotId) {
            const nextLotQuantity = (lotAllocationMap.get(lotId) ?? 0) + quantity;
            if (lot && InventoryTransactionService.num(lot.availableQuantity) + 1e-9 < nextLotQuantity) {
              throw new Error(`Pick exceeds available quantity for lot ${lot.lotNumber}`);
            }
            lotAllocationMap.set(lotId, nextLotQuantity);
          }
          if (serial && quantity !== 1) {
            throw new Error('A serial-controlled pick must select exactly one unit');
          }
          if (serial && serialNumberId && (line.serialNumberIds ?? []).includes(serialNumberId)) {
            throw new Error(`Serial ${serialNumberId} has already been selected for this pick line`);
          }
          const serialNumberIds = serialNumberId
            ? [...new Set([...(line.serialNumberIds ?? []), serialNumberId])]
            : line.serialNumberIds;
          const lotAllocations = [...lotAllocationMap.entries()]
            .filter(([, lotQuantity]) => lotQuantity > 0)
            .map(([selectedLotId, lotQuantity]) => ({ lotId: selectedLotId, quantity: lotQuantity }));
          return {
            ...line,
            pickedQty: picked,
            binId: opts.binId ?? line.binId,
            lotId: lotId ?? line.lotId,
            ...(lotId ? { lotAllocations } : {}),
            ...(serialNumberIds ? { serialNumberIds } : {}),
          };
        });
        // Aggregate across every line of this product: two lines of the same
        // product can each be within on-hand while together exceeding it.
        const pickedTotal = lines
          .filter((line) => line.productId === productId)
          .reduce((sum, line) => sum + (line.pickedQty ?? 0), 0);
        if (pickedTotal - onHand > 1e-9) {
          throw new Error(`Pick exceeds on-hand stock for ${productId}: on hand ${onHand}, picked total ${pickedTotal}`);
        }
        ctx.update(ref, { lines, status: 'picking', updatedAt: serverTimestamp() });
        ctx.addAuditEntry('PICK_LINE', COLLECTIONS.PICK_LISTS, pickId, {
          productId, quantity, binId: opts.binId, lotId, serialNumberId,
        });
      },
      audit: {
        action: 'PICK_LINE',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { productId, quantity, lotId, serialNumberId },
      },
    });
  }

  /**
   * Pack confirmation: at least one picked line required; short packs are
   * allowed and recorded (partial picking stays auditable).
   */
  async packPickList(pickId: string): Promise<void> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status !== 'draft' && pick.status !== 'picking') {
      throw new Error('Only draft or picking lists can be packed');
    }
    if (!pick.lines.some((l) => (l.pickedQty ?? 0) > 0)) {
      throw new Error('Cannot pack an empty pick list: pick at least one line');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        const data = snap.data() as PickList | undefined;
        if (!data) throw new Error('Pick list not found');
        if (data.status !== 'draft' && data.status !== 'picking') {
          throw new Error('Only draft or picking lists can be packed');
        }
        const shortfall = data.lines
          .filter((l) => (l.pickedQty ?? 0) < l.requiredQty)
          .map((l) => ({ productId: l.productId, required: l.requiredQty, picked: l.pickedQty ?? 0 }));
        ctx.update(ref, { status: 'packed', packedBy: ctx.userId, packedAt: Timestamp.now(), updatedAt: serverTimestamp() });
        ctx.addAuditEntry('PICK_PACKED', COLLECTIONS.PICK_LISTS, pickId, {
          shortfall,
          fullyPicked: shortfall.length === 0,
        });
      },
      audit: {
        action: 'PICK_PACKED',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { pickNumber: pick.pickNumber, deliveryId: pick.deliveryId },
      },
    });
  }

  async cancelPickList(pickId: string): Promise<void> {
    const pick = await this.pickLists.getById(pickId);
    if (!pick) throw new Error('Pick list not found');
    if (pick.status === 'completed' || pick.status === 'cancelled') {
      throw new Error('Cannot cancel a completed or already-cancelled pick list');
    }
    await AuthorizationService.requirePermission(Permissions.INVENTORY_WRITE);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.PICK_LISTS, pickId);
        const snap = await ctx.get(ref);
        if (!snap.data()) throw new Error('Pick list not found');
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'PICK_CANCELLED',
        resource: COLLECTIONS.PICK_LISTS,
        resourceId: pickId,
        metadata: { pickNumber: pick.pickNumber },
      },
    });
  }

  async createSalesReturn(data: SalesReturnCreate): Promise<SalesReturn> {
    const delivery = await this.deliveries.getById(data.deliveryId);
    if (!delivery) throw new Error('Delivery not found');
    if (delivery.status !== 'completed') throw new Error('Sales returns can only be created against a completed delivery');
    if (data.warehouseId !== delivery.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
    if (!data.reason?.trim()) throw new Error('A return reason is required');
    if (!data.items || data.items.length === 0) throw new Error('Sales return must contain at least one line');
    await AuthorizationService.requireAllPermissions([Permissions.SALES_WRITE, Permissions.INVENTORY_WRITE]);

    const returnItems = data.items.map((item) => {
      const sourceLine = findDeliverySourceLine(delivery.items, item);
      if (!sourceLine) throw new Error(`Product ${item.productName ?? item.productId} was not delivered on ${delivery.deliveryNumber}`);
      const returnItem = canonicalizeSalesLine(sourceLine, item);
      delete returnItem.lotAllocations;
      delete returnItem.serialNumberIds;
      return returnItem;
    });
    const preparedLedger = await this.prepareDeliveryReturnLedger(delivery);
    const deliveryFingerprint = JSON.stringify({
      customerId: delivery.customerId,
      warehouseId: delivery.warehouseId,
      quantities: preparedLedger.productBalances.map((item) => [item.productId, item.originalQuantity]),
    });

    let ncrNumber: string | undefined;
    if (data.ncrId) {
      const ncr = await qualityService.getNcrById(data.ncrId);
      if (!ncr) throw new Error('Linked NCR not found');
      if (ncr.status === 'closed' || ncr.status === 'cancelled') throw new Error(`Linked NCR ${ncr.ncrNumber} is not open`);
      if (ncr.productId && !data.items.some((i) => i.productId === ncr.productId)) {
        throw new Error(`Linked NCR ${ncr.ncrNumber} is for a product not on this return`);
      }
      ncrNumber = ncr.ncrNumber;
    }

    const deliveryValue = delivery.items.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
    const returnValue = returnItems.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
    const returnTax = deliveryValue > 0
      ? Math.round(((delivery.taxTotal ?? 0) * returnValue) / deliveryValue * 100) / 100
      : 0;

    const returnNumber = await documentNumberService.next('SRT');
    const createdReturn = await runBusinessTransaction({
      operation: async (ctx) => {
        const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, data.deliveryId);
        const ledgerRef = ctx.docRef(COLLECTIONS.DELIVERY_RETURN_LEDGERS, data.deliveryId);
        const [deliverySnap, ledgerSnap] = await Promise.all([ctx.get(deliveryRef), ctx.get(ledgerRef)]);
        const deliveryData = deliverySnap.data() as Delivery | undefined;
        const freshDelivery = deliveryData ? { ...deliveryData, id: data.deliveryId } : undefined;
        if (!freshDelivery || freshDelivery.status !== 'completed') throw new Error('Sales returns can only be created against a completed delivery');
        if (data.warehouseId !== freshDelivery.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
        const freshFingerprint = JSON.stringify({
          customerId: freshDelivery.customerId,
          warehouseId: freshDelivery.warehouseId,
          quantities: preparedLedger.productBalances.map((item) => {
            const delivered = freshDelivery.items
              .filter((line) => line.productId === item.productId)
              .reduce((sum, line) => sum + InventoryTransactionService.num(line.quantity), 0);
            return [item.productId, delivered];
          }),
        });
        if (freshFingerprint !== deliveryFingerprint) throw new Error('Delivery changed before sales return reservation; retry the operation');
        const ledgerId = data.deliveryId;
        const storedLedger = ledgerSnap.data() as DeliveryReturnLedger | undefined;
        const baseLedger: DeliveryReturnLedger = storedLedger
          ? { ...storedLedger, id: ledgerId }
          : {
              id: ledgerId,
              ...preparedLedger,
              createdAt: Timestamp.now(),
              updatedAt: Timestamp.now(),
              createdBy: ctx.userId,
            };
        if (!storedLedger) this.assertDeliveryReturnLedger(baseLedger, freshDelivery);
        const ref = doc(ctx.collectionRef(COLLECTIONS.SALES_RETURNS));
        const finalLedgerState = this.reserveDeliveryReturn(baseLedger, freshDelivery, ref.id, returnNumber, returnItems);
        const docData = {
          ...data,
          items: returnItems,
          reason: data.reason.trim(),
          returnNumber,
          customerId: freshDelivery.customerId,
          taxTotal: returnTax,
          ncrNumber,
          status: 'draft' as const,
          returnedBy: ctx.userId,
        };
        if (storedLedger) {
          ctx.update(ledgerRef, { ...finalLedgerState, updatedAt: serverTimestamp(), updatedBy: ctx.userId });
        } else {
          ctx.set(ledgerRef, { id: ledgerId, ...finalLedgerState });
        }
        ctx.set(ref, docData);
        return { id: ref.id, ...docData } as SalesReturn;
      },
      audit: {
        action: 'SALES_RETURN_CREATED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: (r) => r.id,
        metadata: { returnNumber, deliveryId: data.deliveryId, ncrId: data.ncrId },
      },
    });

    const auth = await AuthorizationService.resolveAuthContext();
    const byProduct = new Map<string, LineItem>();
    for (const item of returnItems) {
      const current = byProduct.get(item.productId);
      byProduct.set(item.productId, current ? { ...current, quantity: current.quantity + item.quantity } : item);
    }
    for (const item of byProduct.values()) {
      await qualityService.createInspection({
        inspectionType: 'customer_return',
        referenceType: 'sales_return',
        referenceId: createdReturn.id,
        productId: item.productId,
        productCode: item.productCode,
        productName: item.productName,
        warehouseId: createdReturn.warehouseId,
        inspectorId: auth.userId,
        inspectorName: auth.userEmail,
        scheduledDate: new Date(),
        checks: [],
        inspectedQuantity: item.quantity,
        qualityHoldQuantity: item.quantity,
        notes: `مرتجع عميل ${createdReturn.returnNumber} بانتظار القبول من الجودة`,
      });
    }
    return createdReturn;
  }

  /** Posted sales returns linked to one NCR (traceability from quality). */
  async getSalesReturnsForNcr(ncrId: string): Promise<SalesReturn[]> {
    return this.salesReturns.query({
      constraints: [where('ncrId', '==', ncrId)],
      orderByField: 'createdAt',
      orderDirection: 'desc',
    });
  }

  async postSalesReturn(id: string): Promise<{ unappliedCredit: number }> {
    const ret = await this.salesReturns.getById(id);
    if (!ret) throw new Error('Sales return not found');
    if (ret.status !== 'draft') throw new Error('Only draft sales returns can be posted');

    const delivery = await this.deliveries.getById(ret.deliveryId);
    if (!delivery) throw new Error('Associated delivery not found');
    if (delivery.status !== 'completed') throw new Error('Sales returns can only be posted against a completed delivery');
    if (ret.warehouseId !== delivery.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
    const customer = await this.customers.getById(delivery.customerId);
    if (!customer) throw new Error('Customer not found');

    await AuthorizationService.requireAllPermissions([
      Permissions.SALES_WRITE,
      Permissions.INVENTORY_WRITE,
      Permissions.ACCOUNTING_WRITE,
      Permissions.ACCOUNTING_POST,
    ]);

    const initialLedger = await this.deliveryReturnLedgers.getById(ret.deliveryId);
    if (!initialLedger) throw new Error(`Sales return ${ret.returnNumber} has no delivery return ownership and cannot be posted`);
    const initialOwnership = this.assertDeliveryReturnOwnership(initialLedger, delivery, ret);
    if (initialOwnership.status !== 'reserved') throw new Error(`Sales return ${ret.returnNumber} ownership is already ${initialOwnership.status}`);

    const returnItemsByProduct = InventoryTransactionService.aggregateByProduct(
      ret.items,
      (item) => item.quantity,
      (item, quantity) => ({ ...item, quantity }),
    );
    const preFetched = await Promise.all(
      returnItemsByProduct.map(async (item) => {
        const { id: stockLevelId } = await InventoryTransactionService.resolveStockLevelId(item.productId, ret.warehouseId);
        return { ...item, stockLevelId };
      }),
    );
    const productCosts = new Map<string, number>();
    for (const item of ret.items) {
      const product = await this.productsService.getById(item.productId);
      // Same rule as the delivery path: an unknown cost is refused rather than
      // booked as 0. On a RETURN a zero cost is worse than on a delivery — it
      // would credit inventory that was never relieved in the first place,
      // manufacturing stock out of nothing.
      if (!product) {
        throw new Error(
          `Product ${item.productId} (${item.productName || 'unknown'}) was not found — cost of goods sold cannot be reversed for sales return ${ret.returnNumber}`,
        );
      }
      productCosts.set(item.productId, requireUsableUnitCost(product.costPrice, item, 'sales return'));
    }

    const settings = await accountingSettingsService.getSettings();
    if (!settings?.autoPostEnabled) {
      throw new Error('Auto-posting is disabled. Enable in Accounting Settings or post journal entry manually.');
    }
    const entryDate = new Date();
    const entryNumber = await documentNumberService.next('JE');
    const period = await fiscalPeriodService.requireOpenPeriod(entryDate);
    const linkedOrderForReturn = delivery.salesOrderId ? await this.salesOrders.getById(delivery.salesOrderId) : null;
    const returnAccountingItems = ret.items.map((item) => {
      const sourceLine = findDeliverySourceLine(delivery.items, item) ?? item;
      return {
        ...canonicalizeSalesLine(sourceLine, item),
        unitCost: deliveryUnitCost(sourceLine, productCosts.get(item.productId)),
      };
    });
    const returnNet = returnAccountingItems.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
    const deliveryNet = delivery.items.reduce((sum, line) => sum + getSalesLineAmounts(line).netAmount, 0);
    const returnTax = ret.taxTotal ?? (deliveryNet > 0
      ? Math.round(((delivery.taxTotal ?? 0) * returnNet) / deliveryNet * 100) / 100
      : 0);
    const returnCreditAmount = round2(returnNet + returnTax);
    const linkedInvoices = await customerInvoiceService.getInvoicesByDelivery(ret.deliveryId);
    const resolved = await accountingEventHandler.resolveEntry({
      eventType: 'SALES_RETURN',
      sourceDocumentId: id,
      sourceModule: 'sales',
      description: `إرجاع مبيعات ${ret.returnNumber} - ${customer.name}`,
      entryDate,
      data: {
        returnNumber: ret.returnNumber,
        returnId: id,
        deliveryNumber: delivery.deliveryNumber,
        customerId: delivery.customerId,
        customerName: customer.name,
        taxTotal: returnTax,
        costCenterId: (linkedOrderForReturn as unknown as { costCenterId?: string })?.costCenterId,
        items: returnAccountingItems.map((item) => {
          const amounts = getSalesLineAmounts(item);
          const unitCost = deliveryUnitCost(item, productCosts.get(item.productId));
          return {
            productId: item.productId,
            productCode: item.productCode,
            productName: item.productName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: amounts.grossAmount,
            grossAmount: amounts.grossAmount,
            discountAmount: amounts.discountAmount,
            netAmount: amounts.netAmount,
            taxAmount: amounts.taxAmount,
            unitCost,
            totalCost: unitCost * item.quantity,
          };
        }),
      },
    });
    if (!resolved) {
      throw new AccountingPostingError(
        'Failed to post the accounting journal entry for this sales return.',
        'autoPostDisabledOrAccountMissing',
      );
    }
    const returnLines: JournalLine[] = resolved.lines.map((l, idx) => ({ ...l, id: `line-${idx + 1}` }));
    const accountIds = [...new Set(returnLines.map((l) => l.accountId))];
    const accounts = await resolvePostingAccounts(accountIds, (id) => accountingService.getById(id), 'sales return posting');
    const lotIds = [...new Set(initialOwnership.items.flatMap((item) => item.lotAllocations.map((allocation) => allocation.lotId)))];
    const serialNumberIds = [...new Set(initialOwnership.items.flatMap((item) => item.serialNumberIds))];

    return runBusinessTransaction({
      operation: async (ctx) => {
        const retRef = ctx.docRef(COLLECTIONS.SALES_RETURNS, id);
        const delRef = ctx.docRef(COLLECTIONS.DELIVERIES, ret.deliveryId);
        const ledgerRef = ctx.docRef(COLLECTIONS.DELIVERY_RETURN_LEDGERS, ret.deliveryId);
        const [retSnap, delSnap, ledgerSnap] = await Promise.all([ctx.get(retRef), ctx.get(delRef), ctx.get(ledgerRef)]);
        const returnData = retSnap.data() as SalesReturn | undefined;
        const freshReturn = returnData ? { ...returnData, id } : undefined;
        const deliveryRecord = delSnap.data() as Delivery | undefined;
        const deliveryData = deliveryRecord ? { ...deliveryRecord, id: ret.deliveryId } : undefined;
        const storedLedger = ledgerSnap.data() as DeliveryReturnLedger | undefined;
        const freshLedger = storedLedger ? { ...storedLedger, id: ret.deliveryId } : undefined;
        if (!freshReturn) throw new Error('Sales return not found');
        if (freshReturn.status !== 'draft') throw new Error('Only draft sales returns can be posted');
        if (!deliveryData) throw new Error('Associated delivery not found');
        if (deliveryData.status !== 'completed') throw new Error('Sales returns can only be posted against a completed delivery');
        if (freshReturn.warehouseId !== deliveryData.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
        if (!freshLedger) throw new Error(`Sales return ${freshReturn.returnNumber} has no delivery return ownership and cannot be posted`);
        const freshOwnership = this.assertDeliveryReturnOwnership(freshLedger, deliveryData, freshReturn);
        if (freshOwnership.status !== 'reserved') throw new Error(`Sales return ${freshReturn.returnNumber} ownership is already ${freshOwnership.status}`);
        if (JSON.stringify(freshOwnership.items) !== JSON.stringify(initialOwnership.items)) {
          throw new Error('Sales return ownership allocations changed before posting; retry the operation');
        }

        await fiscalPeriodService.requireOpenPeriodInTxn(ctx, period, entryDate);

        const invoiceReads = await Promise.all(
          linkedInvoices.map(async (invoice) => {
            const ref = ctx.docRef(COLLECTIONS.CUSTOMER_INVOICES, invoice.id);
            return { ref, snap: await ctx.get(ref) };
          }),
        );
        const invoiceUpdates: Array<{
          ref: ReturnType<typeof ctx.docRef>;
          paidAmount: number;
          balance: number;
          status: 'posted' | 'partially_paid' | 'paid';
        }> = [];
        // The journal credits AR by the whole return credit, so the subledger
        // relief is allocated across the delivery's invoices until it is used
        // up. Whatever the invoices cannot absorb (an invoice already paid, or
        // no invoice at all) is NOT dropped: it is persisted on the return as
        // `unappliedCredit` so the GL credit has a visible subledger counterpart
        // to settle by refund or credit note.
        let remainingCredit = returnCreditAmount;
        for (const { ref, snap } of invoiceReads) {
          const freshInvoice = snap.data() as CustomerInvoice | undefined;
          if (!freshInvoice) throw new Error('Linked customer invoice not found');
          if (freshInvoice.customerId !== deliveryData.customerId) {
            throw new Error('Linked customer invoice customer does not match delivery customer');
          }
          if (freshInvoice.status !== 'posted' && freshInvoice.status !== 'partially_paid') continue;
          const outstanding = Math.max(0, freshInvoice.balance);
          if (outstanding <= 0.005) continue;
          const reduction = round2(Math.min(outstanding, remainingCredit));
          if (reduction <= 0) continue;
          remainingCredit = round2(remainingCredit - reduction);
          // A return credit is relief AGAINST the receivable, so it is recorded
          // as credit-note-style `paidAmount` rather than as a bare `balance`
          // decrement. `balance` alone is not durable: every other AR writer
          // (`PaymentService.postPayment` / `applyAdvanceToInvoice` /
          // `markPaymentBounced` / `reversePayment`) re-derives
          // `balance = total - paidAmount`, so a credit written only to
          // `balance` is silently resurrected — by the very next payment.
          // This is the same convention as `CreditNoteService.postCreditNote`,
          // which is what lets both paths share one AR-relief identity.
          const paidAmount = round2(freshInvoice.paidAmount + reduction);
          const balance = round2(Math.max(0, freshInvoice.total - paidAmount));
          const status = balance <= 0.005
            ? 'paid'
            : paidAmount > 0.005
              ? 'partially_paid'
              : 'posted';
          invoiceUpdates.push({ ref, paidAmount, balance, status });
        }
        const unappliedCredit = round2(Math.max(0, remainingCredit));

        const stockReads = await Promise.all(
          preFetched.map(async (item) => {
            const ref = ctx.docRef(COLLECTIONS.STOCK_LEVELS, item.stockLevelId);
            const snap = await ctx.get(ref);
            return { item, ref, data: snap.data() as StockLevel | undefined };
          }),
        );
        const lotReads = await Promise.all(
          lotIds.map(async (lotId) => {
            const ref = ctx.docRef(COLLECTIONS.STOCK_LOTS, lotId);
            const snap = await ctx.get(ref);
            return { ref, data: snap.data() as StockLot | undefined };
          }),
        );
        const serialReads = await Promise.all(
          serialNumberIds.map(async (serialNumberId) => {
            const ref = ctx.docRef(COLLECTIONS.SERIAL_NUMBERS, serialNumberId);
            const snap = await ctx.get(ref);
            return { ref, data: snap.data() as { id?: string; serialNumber?: string; productId?: string; warehouseId?: string; status?: string; currentShipmentId?: string } | undefined };
          }),
        );
        const returnedLedger = this.transitionDeliveryReturnOwnership(freshLedger, deliveryData, id, 'returned');

        await accountBalanceService.upsertBalances(period.id, returnLines, accounts, ctx);

        ctx.update(ledgerRef, { ...returnedLedger, updatedAt: serverTimestamp(), updatedBy: ctx.userId });
        const jeRef = doc(ctx.collectionRef(COLLECTIONS.JOURNAL_ENTRIES));
        ctx.set(jeRef, {
          entryNumber,
          entryDate: Timestamp.fromDate(entryDate),
          periodId: period.id,
          status: 'posted' as JournalEntryStatus,
          postedBy: ctx.userId,
          postedAt: Timestamp.now(),
          sourceModule: 'sales',
          sourceDocumentId: id,
          sourceDocumentType: 'sales_return',
          description: `إرجاع مبيعات ${freshReturn.returnNumber} - ${customer.name}`,
          currency: resolved.currency,
          lines: returnLines,
          totalDebit: returnLines.reduce((s, l) => s + l.debit, 0),
          totalCredit: returnLines.reduce((s, l) => s + l.credit, 0),
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          deletedAt: undefined,
        });

        for (const { ref, data: lot } of lotReads) {
          if (!lot) throw new Error('Returned lot not found');
          const owners = new Set(
            freshOwnership.items
              .filter((item) => item.lotAllocations.some((allocation) => allocation.lotId === ref.id))
              .map((item) => item.productId),
          );
          const quantityToRestore = freshOwnership.items
            .flatMap((item) => item.lotAllocations)
            .filter((allocation) => allocation.lotId === ref.id)
            .reduce((sum, allocation) => sum + allocation.quantity, 0);
          if (owners.size !== 1 || !owners.has(lot.productId) || lot.warehouseId !== deliveryData.warehouseId) {
            throw new Error(`Returned lot ${lot.lotNumber} does not match the delivery warehouse and product`);
          }
          const quantity = InventoryTransactionService.num(lot.quantity);
          const reservedQuantity = InventoryTransactionService.num(lot.reservedQuantity);
          const quarantinedQuantity = InventoryTransactionService.num(lot.quarantinedQuantity);
          if (!Number.isFinite(quantity) || quantity < 0 || reservedQuantity < 0) throw new Error(`Returned lot ${lot.lotNumber} has invalid quantities`);
          const newQuantity = quantity + quantityToRestore;
          const nextQuarantined = quarantinedQuantity + quantityToRestore;
          const availableQuantity = InventoryTransactionService.availableOf({
            ...lot,
            quantity: newQuantity,
            reservedQuantity,
            quarantinedQuantity: nextQuarantined,
          });
          if (availableQuantity < -1e-9) throw new Error(`Returned lot ${lot.lotNumber} has insufficient quantity`);
          ctx.update(ref, {
            quantity: newQuantity,
            reservedQuantity,
            quarantinedQuantity: nextQuarantined,
            availableQuantity: Math.max(0, availableQuantity),
            status: 'quarantine',
            qualityStatus: 'pending',
          });
        }
        for (const { ref, data: serial } of serialReads) {
          const owner = freshOwnership.items.find((item) => item.serialNumberIds.includes(ref.id));
          if (!serial || serial.productId !== owner?.productId || serial.warehouseId !== deliveryData.warehouseId) {
            throw new Error(`Returned serial ${serial?.serialNumber ?? ref.id} does not match the delivery warehouse and product`);
          }
          if (serial.status !== 'shipped' || serial.currentShipmentId !== deliveryData.deliveryNumber) {
            throw new Error(`Serial ${serial.serialNumber} was already returned or is not available from delivery ${deliveryData.deliveryNumber}`);
          }
          ctx.update(ref, {
            status: 'in_stock',
            qualityStatus: 'pending',
            currentShipmentId: '',
            currentOrderId: '',
            lastLocationChange: Timestamp.now(),
          });
        }

        for (const { item, ref, data } of stockReads) {
          const returnQuantity = item.quantity;
          if (!data) {
            ctx.set(ref, {
              productId: item.productId,
              warehouseId: freshReturn.warehouseId,
              productName: item.productName,
              productCode: item.productCode,
              quantity: returnQuantity,
              reservedQuantity: 0,
              availableQuantity: 0,
              quarantinedQuantity: returnQuantity,
              blockedQuantity: 0,
              minimumStockLevel: 0,
              holdReason: 'Customer return quality inspection pending',
            });
          } else {
            const newQuantity = (data.quantity ?? 0) + returnQuantity;
            const reservedNow = InventoryTransactionService.num(data.reservedQuantity);
            const nextQuarantined = InventoryTransactionService.num(data.quarantinedQuantity) + returnQuantity;
            const blockedNow = InventoryTransactionService.num(data.blockedQuantity);
            ctx.update(ref, {
              quantity: newQuantity,
              availableQuantity: newQuantity - reservedNow - nextQuarantined - blockedNow,
              quarantinedQuantity: nextQuarantined,
              holdReason: 'Customer return quality inspection pending',
            });
          }
        }

        for (const item of freshReturn.items) {
          InventoryTransactionService.createMovement(ctx, {
            productId: item.productId,
            warehouseId: freshReturn.warehouseId,
            movementType: 'in',
            quantity: item.quantity,
            referenceType: 'sales_return',
            referenceId: id,
            notes: `إرجاع مبيعات ${freshReturn.returnNumber} على التسليم ${deliveryData.deliveryNumber}`,
          });
        }

        for (const invoiceUpdate of invoiceUpdates) {
          ctx.update(invoiceUpdate.ref, {
            paidAmount: invoiceUpdate.paidAmount,
            balance: invoiceUpdate.balance,
            status: invoiceUpdate.status,
            updatedAt: serverTimestamp(),
          });
        }

        ctx.update(retRef, {
          status: 'posted',
          postedAt: Timestamp.now(),
          postedEntryId: jeRef.id,
          updatedAt: serverTimestamp(),
          // Kept only when non-zero: the customer is owed this amount and no
          // open invoice could absorb it, so it must stay visible for a refund
          // or a credit note instead of disappearing with the posted return.
          ...(unappliedCredit > 0.005 ? { unappliedCredit } : {}),
        });
        ctx.addAuditEntry('SALES_RETURN_POSTED', COLLECTIONS.SALES_RETURNS, id, {
          returnNumber: freshReturn.returnNumber,
          deliveryId: freshReturn.deliveryId,
          items: freshReturn.items,
          returnCreditAmount,
          unappliedCredit,
        });
        return { unappliedCredit, returnCreditAmount };
      },
      audit: {
        action: 'SALES_RETURN_POSTED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: id,
        metadata: (postedReturn) => ({
          returnNumber: ret.returnNumber,
          deliveryId: ret.deliveryId,
          items: ret.items,
          returnCreditAmount: postedReturn.returnCreditAmount,
          unappliedCredit: postedReturn.unappliedCredit,
        }),
      },
    });
  }

  async cancelSalesReturn(id: string): Promise<void> {
    const ret = await this.salesReturns.getById(id);
    if (!ret) throw new Error('Sales return not found');
    if (ret.status === 'posted') throw new Error('Cannot cancel a posted sales return');
    if (ret.status === 'cancelled') throw new Error('Sales return is already cancelled');
    await AuthorizationService.requireAllPermissions([Permissions.SALES_WRITE, Permissions.INVENTORY_WRITE]);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const ref = ctx.docRef(COLLECTIONS.SALES_RETURNS, id);
        const deliveryRef = ctx.docRef(COLLECTIONS.DELIVERIES, ret.deliveryId);
        const ledgerRef = ctx.docRef(COLLECTIONS.DELIVERY_RETURN_LEDGERS, ret.deliveryId);
        const [snap, deliverySnap, ledgerSnap] = await Promise.all([ctx.get(ref), ctx.get(deliveryRef), ctx.get(ledgerRef)]);
        const returnData = snap.data() as SalesReturn | undefined;
        const freshReturn = returnData ? { ...returnData, id } : undefined;
        if (!freshReturn) throw new Error('Sales return not found');
        if (freshReturn.status === 'posted') throw new Error('Cannot cancel a posted sales return');
        if (freshReturn.status === 'cancelled') throw new Error('Sales return is already cancelled');
        const deliveryRecord = deliverySnap.data() as Delivery | undefined;
        const delivery = deliveryRecord ? { ...deliveryRecord, id: ret.deliveryId } : undefined;
        if (!delivery) throw new Error('Associated delivery not found');
        if (freshReturn.warehouseId !== delivery.warehouseId) throw new Error('Sales return warehouse must match the original delivery warehouse');
        const storedLedger = ledgerSnap.data() as DeliveryReturnLedger | undefined;
        const ledger = storedLedger ? { ...storedLedger, id: freshReturn.deliveryId } : undefined;
        if (ledger) {
          const entry = ledger.entries.find((candidate) => candidate.returnId === id);
          if (entry) {
            const released = this.transitionDeliveryReturnOwnership(ledger, delivery, id, 'released');
            ctx.update(ledgerRef, { ...released, updatedAt: serverTimestamp(), updatedBy: ctx.userId });
          }
        }
        ctx.update(ref, { status: 'cancelled', updatedAt: serverTimestamp() });
      },
      audit: {
        action: 'SALES_RETURN_CANCELLED',
        resource: COLLECTIONS.SALES_RETURNS,
        resourceId: id,
        metadata: { returnNumber: ret.returnNumber },
      },
    });
  }
}

export const salesService = new SalesService();
