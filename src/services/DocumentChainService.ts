import { where, type QueryConstraint } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import type { Permission } from '../constants/permissions';

export type DocumentChainType =
  | 'purchase_requisition'
  | 'purchase_order'
  | 'goods_receipt'
  | 'supplier_invoice'
  | 'payment'
  | 'quotation'
  | 'sales_order'
  | 'delivery'
  | 'customer_invoice'
  | 'production_order'
  | 'bom'
  | 'production_routing'
  | 'journal_entry'
  | 'quality_inspection'
  | 'ncr'
  | 'capa'
  | 'stock_movement'
  | 'stock_transfer'
  | 'stocktake'
  | 'asset';

export type DocumentChainRelationKind = 'source' | 'related' | 'inventory' | 'accounting' | 'quality';
export type DocumentChainRelationDirection = 'upstream' | 'downstream';
export type DocumentChainQueryOperator = '==' | 'array-contains';

export interface DocumentChainRecord {
  id: string;
  deletedAt?: unknown;
  [key: string]: unknown;
}

export interface DocumentChainNodeRef {
  id: string;
  type: DocumentChainType;
  collection: string;
}

export interface DocumentChainNode extends DocumentChainNodeRef {
  documentNumber?: string;
  status?: string;
  route?: string;
  data: DocumentChainRecord;
}

export interface DocumentChainRelation {
  kind: DocumentChainRelationKind;
  field: string;
  direction: DocumentChainRelationDirection;
  from: DocumentChainNodeRef;
  to: DocumentChainNodeRef;
}

export interface DocumentChain {
  root: DocumentChainNode | null;
  nodes: DocumentChainNode[];
  relations: DocumentChainRelation[];
  restrictedTypes: DocumentChainType[];
  unresolvedRelations: DocumentChainUnresolvedRelation[];
}

export interface DocumentChainUnresolvedRelation {
  type: DocumentChainType;
  field: string;
  reason: string;
}

export interface DocumentChainRelationCandidate {
  targetType: DocumentChainType;
  targetId: string;
  kind: DocumentChainRelationKind;
  field: string;
  direction: DocumentChainRelationDirection;
}

export interface DocumentChainOptions {
  maxDepth?: number;
  maxNodes?: number;
}

export interface DocumentChainAccess {
  canRead(type: DocumentChainType): boolean;
}

export class DocumentChainReadError extends Error {
  readonly documentType: DocumentChainType;
  readonly documentId: string;

  constructor(documentType: DocumentChainType, documentId: string, cause: unknown) {
    super(
      `Reading ${documentType} "${documentId}" failed; the chain cannot distinguish this from an empty result: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
    this.name = 'DocumentChainReadError';
    this.documentType = documentType;
    this.documentId = documentId;
  }
}

export interface DocumentChainDataSource {
  getById(type: DocumentChainType, id: string): Promise<DocumentChainRecord | null>;
  find(
    type: DocumentChainType,
    field: string,
    value: string,
    operator?: DocumentChainQueryOperator,
  ): Promise<DocumentChainRecord[]>;
}

type CollectionName =
  | typeof COLLECTIONS.PURCHASE_REQUISITIONS
  | typeof COLLECTIONS.PURCHASE_ORDERS
  | typeof COLLECTIONS.GOODS_RECEIPTS
  | typeof COLLECTIONS.SUPPLIER_INVOICES
  | typeof COLLECTIONS.PAYMENTS
  | typeof COLLECTIONS.QUOTATIONS
  | typeof COLLECTIONS.SALES_ORDERS
  | typeof COLLECTIONS.DELIVERIES
  | typeof COLLECTIONS.CUSTOMER_INVOICES
  | typeof COLLECTIONS.PRODUCTION_ORDERS
  | typeof COLLECTIONS.BOMS
  | typeof COLLECTIONS.PRODUCTION_ROUTINGS
  | typeof COLLECTIONS.JOURNAL_ENTRIES
  | typeof COLLECTIONS.QUALITY_INSPECTIONS
  | typeof COLLECTIONS.NCRS
  | typeof COLLECTIONS.CAPAS
  | typeof COLLECTIONS.STOCK_MOVEMENTS
  | typeof COLLECTIONS.STOCK_TRANSFERS
  | typeof COLLECTIONS.STOCKTAKES
  | typeof COLLECTIONS.ASSETS;

type RouteDefinition = {
  base: string;
  searchField?: string;
  detail?: boolean;
};

type ResolvedRelationCandidate = DocumentChainRelationCandidate & {
  record?: DocumentChainRecord;
};

const PAYMENT_REVERSE_UNRESOLVED = {
  unresolved: {
    type: 'payment' as DocumentChainType,
    field: 'allocations[].invoiceId',
    reason:
      'payments link to invoices only through allocations[].invoiceId, which has no indexable query; the reverse edge is reported as unresolved rather than resolved by a full-collection read',
  },
};

const CHAIN_COLLECTIONS: Record<DocumentChainType, CollectionName> = {
  purchase_requisition: COLLECTIONS.PURCHASE_REQUISITIONS,
  purchase_order: COLLECTIONS.PURCHASE_ORDERS,
  goods_receipt: COLLECTIONS.GOODS_RECEIPTS,
  supplier_invoice: COLLECTIONS.SUPPLIER_INVOICES,
  payment: COLLECTIONS.PAYMENTS,
  quotation: COLLECTIONS.QUOTATIONS,
  sales_order: COLLECTIONS.SALES_ORDERS,
  delivery: COLLECTIONS.DELIVERIES,
  customer_invoice: COLLECTIONS.CUSTOMER_INVOICES,
  production_order: COLLECTIONS.PRODUCTION_ORDERS,
  bom: COLLECTIONS.BOMS,
  production_routing: COLLECTIONS.PRODUCTION_ROUTINGS,
  journal_entry: COLLECTIONS.JOURNAL_ENTRIES,
  quality_inspection: COLLECTIONS.QUALITY_INSPECTIONS,
  ncr: COLLECTIONS.NCRS,
  capa: COLLECTIONS.CAPAS,
  stock_movement: COLLECTIONS.STOCK_MOVEMENTS,
  stock_transfer: COLLECTIONS.STOCK_TRANSFERS,
  stocktake: COLLECTIONS.STOCKTAKES,
  asset: COLLECTIONS.ASSETS,
};

const ROUTES: Record<DocumentChainType, RouteDefinition> = {
  purchase_requisition: { base: '/procurement/requisitions', searchField: 'prNumber' },
  purchase_order: { base: '/procurement/purchase-orders', searchField: 'poNumber' },
  goods_receipt: { base: '/procurement/goods-receipts', searchField: 'grNumber' },
  supplier_invoice: { base: '/accounting/supplier-invoices', searchField: 'invoiceNumber' },
  payment: { base: '/accounting/payments', searchField: 'paymentNumber' },
  quotation: { base: '/sales/quotations', searchField: 'quoteNumber' },
  sales_order: { base: '/sales/orders', searchField: 'soNumber' },
  delivery: { base: '/sales/deliveries', searchField: 'deliveryNumber' },
  customer_invoice: { base: '/accounting/customer-invoices', searchField: 'invoiceNumber' },
  production_order: { base: '/production/orders', detail: true },
  bom: { base: '/production/boms', searchField: 'name' },
  production_routing: { base: '/production/routings', searchField: 'name' },
  journal_entry: { base: '/accounting/journal-entries', detail: true },
  quality_inspection: { base: '/quality/inspections', searchField: 'inspectionNumber' },
  ncr: { base: '/quality/ncrs', searchField: 'ncrNumber' },
  capa: { base: '/quality/capas', searchField: 'capaNumber' },
  stock_movement: { base: '/inventory/movements' },
  stock_transfer: { base: '/inventory/transfers', searchField: 'transferNumber' },
  stocktake: { base: '/inventory/stocktakes', searchField: 'takeNumber' },
  asset: { base: '/assets/list', searchField: 'assetTag' },
};

const TYPE_ALIASES: Record<string, DocumentChainType> = {
  purchase_requisition: 'purchase_requisition',
  purchase_requisitions: 'purchase_requisition',
  pr: 'purchase_requisition',
  purchaseorder: 'purchase_order',
  purchase_order: 'purchase_order',
  purchase_orders: 'purchase_order',
  po: 'purchase_order',
  goods_receipt: 'goods_receipt',
  goods_receipts: 'goods_receipt',
  goodsreceipt: 'goods_receipt',
  purchase_receipt: 'goods_receipt',
  supplier_invoice: 'supplier_invoice',
  supplier_invoices: 'supplier_invoice',
  supplierinvoice: 'supplier_invoice',
  customer_invoice: 'customer_invoice',
  customer_invoices: 'customer_invoice',
  customerinvoice: 'customer_invoice',
  payment: 'payment',
  payments: 'payment',
  payment_payable: 'payment',
  payment_receivable: 'payment',
  quotation: 'quotation',
  quotations: 'quotation',
  quote: 'quotation',
  sales_order: 'sales_order',
  sales_orders: 'sales_order',
  salesorder: 'sales_order',
  so: 'sales_order',
  delivery: 'delivery',
  deliveries: 'delivery',
  sales_delivery: 'delivery',
  production_order: 'production_order',
  production_orders: 'production_order',
  productionorder: 'production_order',
  bom: 'bom',
  boms: 'bom',
  production_routing: 'production_routing',
  production_routings: 'production_routing',
  routing: 'production_routing',
  journal_entry: 'journal_entry',
  journal_entries: 'journal_entry',
  journalentry: 'journal_entry',
  quality_inspection: 'quality_inspection',
  quality_inspections: 'quality_inspection',
  inspection: 'quality_inspection',
  ncr: 'ncr',
  ncrs: 'ncr',
  capa: 'capa',
  capas: 'capa',
  stock_movement: 'stock_movement',
  stock_movements: 'stock_movement',
  inventory_movement: 'stock_movement',
  stock_transfer: 'stock_transfer',
  stock_transfers: 'stock_transfer',
  transfer: 'stock_transfer',
  stocktake: 'stocktake',
  stock_take: 'stocktake',
  asset: 'asset',
  assets: 'asset',
};

const NUMBER_FIELDS: Record<DocumentChainType, readonly string[]> = {
  purchase_requisition: ['prNumber'],
  purchase_order: ['poNumber'],
  goods_receipt: ['grNumber'],
  supplier_invoice: ['invoiceNumber', 'supplierInvoiceNumber'],
  payment: ['paymentNumber'],
  quotation: ['quoteNumber'],
  sales_order: ['soNumber'],
  delivery: ['deliveryNumber'],
  customer_invoice: ['invoiceNumber'],
  production_order: ['orderNumber'],
  bom: ['version'],
  production_routing: ['version'],
  journal_entry: ['entryNumber'],
  quality_inspection: ['inspectionNumber'],
  ncr: ['ncrNumber'],
  capa: ['capaNumber'],
  stock_movement: [],
  stock_transfer: ['transferNumber'],
  stocktake: ['takeNumber'],
  asset: ['assetTag'],
};

function stringValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function stringValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(stringValue).filter((item): item is string => item !== undefined);
}

export function normalizeDocumentType(value: string): DocumentChainType | null {
  const normalized = value.trim().toLowerCase().replace(/[-\s]/g, '_');
  if (TYPE_ALIASES[normalized]) return TYPE_ALIASES[normalized];
  const compact = normalized.replace(/_/g, '');
  return TYPE_ALIASES[compact] ?? null;
}

export function isDeletedDocument(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const deletedAt = (value as { deletedAt?: unknown }).deletedAt;
  return deletedAt !== undefined && deletedAt !== null;
}

export function getDocumentNumber(
  type: DocumentChainType,
  data: Partial<Record<string, unknown>>,
): string | undefined {
  for (const field of NUMBER_FIELDS[type]) {
    const value = stringValue(data[field]);
    if (value) return value;
  }
  return undefined;
}

export function getDocumentStatus(data: Partial<Record<string, unknown>>): string | undefined {
  return stringValue(data.status);
}

export function getDocumentRoute(
  type: DocumentChainType,
  id: string,
  data: Partial<Record<string, unknown>> = {},
): string | undefined {
  const definition = ROUTES[type];
  if (!definition) return undefined;
  if (definition.detail) return `${definition.base}/${encodeURIComponent(id)}`;
  if (type === 'stock_movement') {
    const referenceId = stringValue(data.referenceId) ?? id;
    return `${definition.base}?referenceId=${encodeURIComponent(referenceId)}`;
  }
  const searchValue = stringValue(data[definition.searchField ?? '']) ?? stringValue(id);
  return searchValue
    ? `${definition.base}?search=${encodeURIComponent(searchValue)}`
    : undefined;
}

export function createDocumentNode(
  type: DocumentChainType,
  record: DocumentChainRecord | null,
): DocumentChainNode | null {
  if (!record || isDeletedDocument(record)) return null;
  const id = stringValue(record.id);
  if (!id) return null;
  const data: DocumentChainRecord = { ...record, id };
  return {
    id,
    type,
    collection: CHAIN_COLLECTIONS[type],
    documentNumber: getDocumentNumber(type, data),
    status: getDocumentStatus(data),
    route: getDocumentRoute(type, id, data),
    data,
  };
}

function candidate(
  targetType: DocumentChainType,
  targetId: string,
  kind: DocumentChainRelationKind,
  field: string,
  direction: DocumentChainRelationDirection,
): DocumentChainRelationCandidate {
  return { targetType, targetId, kind, field, direction };
}

function referenceType(value: unknown): DocumentChainType | null {
  const normalized = stringValue(value);
  return normalized ? normalizeDocumentType(normalized) : null;
}

export function getDocumentRelationCandidates(
  type: DocumentChainType,
  data: Partial<Record<string, unknown>>,
): DocumentChainRelationCandidate[] {
  const candidates: DocumentChainRelationCandidate[] = [];
  const add = (targetType: DocumentChainType, value: unknown, kind: DocumentChainRelationKind, field: string, direction: DocumentChainRelationDirection) => {
    const targetId = stringValue(value);
    if (targetId) candidates.push(candidate(targetType, targetId, kind, field, direction));
  };
  const addArray = (targetType: DocumentChainType, value: unknown, kind: DocumentChainRelationKind, field: string, direction: DocumentChainRelationDirection) => {
    for (const targetId of stringValues(value)) {
      candidates.push(candidate(targetType, targetId, kind, field, direction));
    }
  };

  switch (type) {
    case 'purchase_order':
      add('purchase_requisition', data.requisitionId, 'source', 'requisitionId', 'upstream');
      add('journal_entry', data.postedEntryId, 'accounting', 'postedEntryId', 'downstream');
      break;
    case 'goods_receipt':
      add('purchase_order', data.purchaseOrderId, 'source', 'purchaseOrderId', 'upstream');
      add('journal_entry', data.postedEntryId, 'accounting', 'postedEntryId', 'downstream');
      break;
    case 'supplier_invoice':
      add('purchase_order', data.purchaseOrderId, 'source', 'purchaseOrderId', 'upstream');
      addArray('goods_receipt', data.goodsReceiptIds, 'source', 'goodsReceiptIds', 'upstream');
      add('journal_entry', data.postedEntryId, 'accounting', 'postedEntryId', 'downstream');
      break;
    case 'payment': {
      const allocationArray = Array.isArray(data.allocations) ? data.allocations : [];
      const targetType: DocumentChainType = data.direction === 'receivable' ? 'customer_invoice' : 'supplier_invoice';
      for (const allocation of allocationArray) {
        if (!allocation || typeof allocation !== 'object') continue;
        add(targetType, (allocation as { invoiceId?: unknown }).invoiceId, 'related', 'allocations', 'upstream');
      }
      add('journal_entry', data.postedEntryId, 'accounting', 'postedEntryId', 'downstream');
      break;
    }
    case 'sales_order':
      add('quotation', data.quotationId, 'source', 'quotationId', 'upstream');
      break;
    case 'delivery':
      add('sales_order', data.salesOrderId, 'source', 'salesOrderId', 'upstream');
      break;
    case 'customer_invoice':
      add('delivery', data.deliveryId, 'source', 'deliveryId', 'upstream');
      add('sales_order', data.salesOrderId, 'source', 'salesOrderId', 'upstream');
      add('journal_entry', data.postedEntryId, 'accounting', 'postedEntryId', 'downstream');
      break;
    case 'production_order':
      add('bom', data.bomId, 'source', 'bomId', 'upstream');
      add('production_routing', data.routingId, 'source', 'routingId', 'upstream');
      add('journal_entry', data.materialIssueEntryId, 'accounting', 'materialIssueEntryId', 'downstream');
      add('journal_entry', data.laborEntryId, 'accounting', 'laborEntryId', 'downstream');
      add('journal_entry', data.overheadEntryId, 'accounting', 'overheadEntryId', 'downstream');
      add('journal_entry', data.completionEntryId, 'accounting', 'completionEntryId', 'downstream');
      add('journal_entry', data.varianceEntryId, 'accounting', 'varianceEntryId', 'downstream');
      break;
    case 'journal_entry': {
      const sourceType = referenceType(data.sourceDocumentType);
      const sourceId = stringValue(data.sourceDocumentId);
      if (sourceType && sourceId) candidates.push(candidate(sourceType, sourceId, 'accounting', 'sourceDocumentId', 'upstream'));
      break;
    }
    case 'quality_inspection': {
      const targetType = referenceType(data.referenceType);
      const targetId = stringValue(data.referenceId);
      if (targetType && targetId) candidates.push(candidate(targetType, targetId, 'source', 'referenceId', 'upstream'));
      break;
    }
    case 'ncr':
      add('production_order', data.productionOrderId, 'source', 'productionOrderId', 'upstream');
      add('goods_receipt', data.goodsReceiptId, 'source', 'goodsReceiptId', 'upstream');
      add('quality_inspection', data.inspectionId, 'quality', 'inspectionId', 'upstream');
      break;
    case 'capa':
      add('ncr', data.ncrId, 'quality', 'ncrId', 'upstream');
      break;
    case 'stock_movement': {
      const targetType = referenceType(data.referenceType);
      const targetId = stringValue(data.referenceId);
      if (targetType && targetId) candidates.push(candidate(targetType, targetId, 'inventory', 'referenceId', 'upstream'));
      break;
    }
    case 'stock_transfer':
    case 'stocktake':
      break;
    case 'asset':
      add('journal_entry', data.acquisitionEntryId, 'accounting', 'acquisitionEntryId', 'upstream');
      add('journal_entry', data.disposalEntryId, 'accounting', 'disposalEntryId', 'upstream');
      break;
    case 'purchase_requisition':
    case 'quotation':
    case 'bom':
    case 'production_routing':
      break;
  }

  if (type !== 'journal_entry') {
    const sourceType = referenceType(data.sourceDocumentType);
    const sourceId = stringValue(data.sourceDocumentId);
    if (sourceType && sourceId) candidates.push(candidate(sourceType, sourceId, 'source', 'sourceDocumentId', 'upstream'));
  }

  return candidates;
}

class FirestoreDocumentChainDataSource implements DocumentChainDataSource {
  private readonly services: Record<DocumentChainType, BaseService<DocumentChainRecord>>;

  constructor() {
    this.services = {
      purchase_requisition: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.purchase_requisition),
      purchase_order: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.purchase_order),
      goods_receipt: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.goods_receipt),
      supplier_invoice: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.supplier_invoice),
      payment: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.payment),
      quotation: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.quotation),
      sales_order: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.sales_order),
      delivery: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.delivery),
      customer_invoice: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.customer_invoice),
      production_order: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.production_order),
      bom: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.bom),
      production_routing: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.production_routing),
      journal_entry: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.journal_entry),
      quality_inspection: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.quality_inspection),
      ncr: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.ncr),
      capa: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.capa),
      stock_movement: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.stock_movement),
      stock_transfer: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.stock_transfer),
      stocktake: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.stocktake),
      asset: new BaseService<DocumentChainRecord>(CHAIN_COLLECTIONS.asset),
    };
  }

  async getById(type: DocumentChainType, id: string): Promise<DocumentChainRecord | null> {
    return this.services[type].getById(id);
  }

  async find(
    type: DocumentChainType,
    field: string,
    value: string,
    operator: DocumentChainQueryOperator = '==',
  ): Promise<DocumentChainRecord[]> {
    const constraints: QueryConstraint[] = [where(field, operator, value)];
    return this.services[type].query({ constraints });
  }
}

export const CHAIN_TYPE_PERMISSIONS: Record<DocumentChainType, Permission> = {
  purchase_requisition: 'procurement:read',
  purchase_order: 'procurement:read',
  goods_receipt: 'procurement:read',
  supplier_invoice: 'accounting:read',
  payment: 'accounting:read',
  quotation: 'sales:read',
  sales_order: 'sales:read',
  delivery: 'sales:read',
  customer_invoice: 'accounting:read',
  production_order: 'production:read',
  bom: 'production:read',
  production_routing: 'production:read',
  journal_entry: 'accounting:read',
  quality_inspection: 'quality:read',
  ncr: 'quality:read',
  capa: 'quality:read',
  stock_movement: 'inventory:read',
  stock_transfer: 'inventory:read',
  stocktake: 'inventory:read',
  asset: 'assets:read',
};

export function createPermissionScopedChainAccess(
  hasPermission: (permission: Permission) => boolean,
): DocumentChainAccess {
  return {
    canRead: (type) => hasPermission(CHAIN_TYPE_PERMISSIONS[type]),
  };
}

export const DENY_ALL_CHAIN_ACCESS: DocumentChainAccess = {
  canRead: () => false,
};

export function createDocumentChainService(
  access: DocumentChainAccess,
  dataSource: DocumentChainDataSource = new FirestoreDocumentChainDataSource(),
): DocumentChainService {
  return new DocumentChainService(dataSource, access);
}

export class DocumentChainService {
  constructor(
    private readonly dataSource: DocumentChainDataSource,
    private readonly access: DocumentChainAccess = DENY_ALL_CHAIN_ACCESS,
  ) {}

  async getDocumentChain(
    documentId: string,
    documentType: string,
    options: DocumentChainOptions = {},
  ): Promise<DocumentChain> {
    const empty: DocumentChain = {
      root: null,
      nodes: [],
      relations: [],
      restrictedTypes: [],
      unresolvedRelations: [],
    };

    const type = normalizeDocumentType(documentType);
    if (!type || !documentId.trim()) return empty;

    if (!this.access.canRead(type)) {
      return { ...empty, restrictedTypes: [type] };
    }

    const root = await this.readNode(type, documentId);
    if (!root) return empty;

    const maxDepth = Math.max(0, options.maxDepth ?? 8);
    const maxNodes = Math.max(1, options.maxNodes ?? 250);
    const nodes = new Map<string, DocumentChainNode>([[this.nodeKey(root), root]]);
    const relations: DocumentChainRelation[] = [];
    const relationKeys = new Set<string>();
    const restricted = new Set<DocumentChainType>();
    const unresolved = new Map<string, DocumentChainUnresolvedRelation>();
    const queue: Array<{ node: DocumentChainNode; depth: number }> = [{ node: root, depth: 0 }];

    while (queue.length > 0 && nodes.size < maxNodes) {
      const current = queue.shift();
      if (!current) break;
      const reverse = await this.getReverseCandidates(current.node);
      for (const item of reverse) {
        if ('unresolved' in item) {
          unresolved.set(`${current.node.type}:${item.unresolved.field}`, item.unresolved);
        }
      }
      const candidates = [
        ...getDocumentRelationCandidates(current.node.type, current.node.data),
        ...reverse.filter((item): item is ResolvedRelationCandidate => !('unresolved' in item)),
      ];

      const readable: ResolvedRelationCandidate[] = [];
      for (const candidateValue of candidates) {
        if (this.access.canRead(candidateValue.targetType)) {
          readable.push(candidateValue);
        } else {
          restricted.add(candidateValue.targetType);
        }
      }

      const targets = await Promise.all(
        readable.map((candidateValue) => this.readCandidate(candidateValue)),
      );

      for (const [index, candidateValue] of readable.entries()) {
        const target = targets[index];
        if (!target) continue;
        const fromKey = this.nodeKey(current.node);
        const toKey = this.nodeKey(target);
        if (fromKey === toKey) continue;
        const targetIsNew = !nodes.has(toKey);
        if (targetIsNew && nodes.size >= maxNodes) continue;
        const relationKey = `${fromKey}|${toKey}`;
        if (!relationKeys.has(relationKey)) {
          relationKeys.add(relationKey);
          relations.push({
            kind: candidateValue.kind,
            field: candidateValue.field,
            direction: candidateValue.direction,
            from: this.nodeRef(current.node),
            to: this.nodeRef(target),
          });
        }
        if (targetIsNew && current.depth < maxDepth) {
          nodes.set(toKey, target);
          queue.push({ node: target, depth: current.depth + 1 });
        }
      }
    }

    return {
      root,
      nodes: [...nodes.values()],
      relations,
      restrictedTypes: [...restricted].filter((entry) => entry !== type),
      unresolvedRelations: [...unresolved.values()],
    };
  }

  async getChain(
    documentId: string,
    documentType: string,
    options: DocumentChainOptions = {},
  ): Promise<DocumentChain> {
    return this.getDocumentChain(documentId, documentType, options);
  }

  async getRelationsForDocument(documentId: string, documentType: string): Promise<DocumentChainRelation[]> {
    const chain = await this.getDocumentChain(documentId, documentType, { maxDepth: 0 });
    return chain.relations;
  }

  private async readNode(type: DocumentChainType, id: string): Promise<DocumentChainNode | null> {
    let record: DocumentChainRecord | null;
    try {
      record = await this.dataSource.getById(type, id);
    } catch (err) {
      throw new DocumentChainReadError(type, id, err);
    }
    return createDocumentNode(type, record);
  }

  private async readCandidate(candidateValue: ResolvedRelationCandidate): Promise<DocumentChainNode | null> {
    if (candidateValue.record) return createDocumentNode(candidateValue.targetType, candidateValue.record);
    return this.readNode(candidateValue.targetType, candidateValue.targetId);
  }

  private nodeKey(node: DocumentChainNode): string {
    return `${node.type}:${node.id}`;
  }

  private nodeRef(node: DocumentChainNode): DocumentChainNodeRef {
    return { id: node.id, type: node.type, collection: node.collection };
  }

  private async find(
    type: DocumentChainType,
    field: string,
    value: string,
    operator: DocumentChainQueryOperator = '==',
  ): Promise<DocumentChainRecord[]> {
    let records: DocumentChainRecord[];
    try {
      records = await this.dataSource.find(type, field, value, operator);
    } catch (err) {
      throw new DocumentChainReadError(type, field, err);
    }
    return records.filter((record) => !isDeletedDocument(record) && stringValue(record.id));
  }

  private mapCandidates(
    records: DocumentChainRecord[],
    targetType: DocumentChainType,
    kind: DocumentChainRelationKind,
    field: string,
    direction: DocumentChainRelationDirection,
  ): ResolvedRelationCandidate[] {
    return records.map((record) => ({ targetType, targetId: record.id, kind, field, direction, record }));
  }

  private async getReverseCandidates(
    node: DocumentChainNode,
  ): Promise<Array<ResolvedRelationCandidate | { unresolved: DocumentChainUnresolvedRelation }>> {
    const { type, id, data } = node;
    const documentNumber = getDocumentNumber(type, data);
    const stockMovementCandidates = async (): Promise<ResolvedRelationCandidate[]> => {
      const byId = await this.find('stock_movement', 'referenceId', id);
      const byNumber = documentNumber && documentNumber !== id
        ? await this.find('stock_movement', 'referenceId', documentNumber)
        : [];
      const seen = new Set<string>();
      return [...byId, ...byNumber]
        .filter((record) => {
          const recordId = stringValue(record.id);
          if (!recordId || seen.has(recordId)) return false;
          seen.add(recordId);
          return referenceType(record.referenceType) === type;
        })
        .map((record) => ({
          targetType: 'stock_movement' as const,
          targetId: record.id,
          kind: 'inventory' as const,
          field: 'referenceId',
          direction: 'downstream' as const,
          record,
        }));
    };
    const journalCandidates = async (): Promise<ResolvedRelationCandidate[]> => {
      const records = await this.find('journal_entry', 'sourceDocumentId', id);
      return this.mapCandidates(records, 'journal_entry', 'accounting', 'sourceDocumentId', 'downstream');
    };
    const assetCandidates = async (entryId: string): Promise<ResolvedRelationCandidate[]> => {
      const acquired = await this.find('asset', 'acquisitionEntryId', entryId);
      const disposed = await this.find('asset', 'disposalEntryId', entryId);
      const records = [...acquired, ...disposed];
      const seen = new Set<string>();
      return records
        .filter((record) => {
          if (seen.has(record.id)) return false;
          seen.add(record.id);
          return true;
        })
        .map((record) => ({
          targetType: 'asset' as const,
          targetId: record.id,
          kind: 'inventory' as const,
          field: 'acquisitionEntryId',
          direction: 'downstream' as const,
          record,
        }));
    };

    switch (type) {
      case 'purchase_requisition':
        return this.mapCandidates(
          await this.find('purchase_order', 'requisitionId', id),
          'purchase_order',
          'related',
          'requisitionId',
          'downstream',
        );
      case 'purchase_order': {
        const [receipts, invoices, journals, stock, entryAssets] = await Promise.all([
          this.find('goods_receipt', 'purchaseOrderId', id),
          this.find('supplier_invoice', 'purchaseOrderId', id),
          journalCandidates(),
          stockMovementCandidates(),
          data.postedEntryId ? assetCandidates(String(data.postedEntryId)) : Promise.resolve([]),
        ]);
        return [
          ...this.mapCandidates(receipts, 'goods_receipt', 'related', 'purchaseOrderId', 'downstream'),
          ...this.mapCandidates(invoices, 'supplier_invoice', 'related', 'purchaseOrderId', 'downstream'),
          ...journals,
          ...stock,
          ...entryAssets,
        ];
      }
      case 'goods_receipt': {
        const [invoices, inspections, journals, stock] = await Promise.all([
          this.find('supplier_invoice', 'goodsReceiptIds', id, 'array-contains'),
          this.find('quality_inspection', 'referenceId', id),
          journalCandidates(),
          stockMovementCandidates(),
        ]);
        return [
          ...this.mapCandidates(invoices, 'supplier_invoice', 'related', 'goodsReceiptIds', 'downstream'),
          ...this.mapCandidates(
            inspections.filter((record) => referenceType(record.referenceType) === 'goods_receipt'),
            'quality_inspection',
            'quality',
            'referenceId',
            'downstream',
          ),
          ...journals,
          ...stock,
        ];
      }
      case 'supplier_invoice':
      case 'customer_invoice':
        return [PAYMENT_REVERSE_UNRESOLVED];
      case 'payment':
        return [];
      case 'quotation':
        return this.mapCandidates(
          await this.find('sales_order', 'quotationId', id),
          'sales_order',
          'related',
          'quotationId',
          'downstream',
        );
      case 'sales_order': {
        const [deliveries, invoices, stock] = await Promise.all([
          this.find('delivery', 'salesOrderId', id),
          this.find('customer_invoice', 'salesOrderId', id),
          stockMovementCandidates(),
        ]);
        return [
          ...this.mapCandidates(deliveries, 'delivery', 'related', 'salesOrderId', 'downstream'),
          ...this.mapCandidates(invoices, 'customer_invoice', 'related', 'salesOrderId', 'downstream'),
          ...stock,
        ];
      }
      case 'delivery': {
        const [invoices, stock] = await Promise.all([
          this.find('customer_invoice', 'deliveryId', id),
          stockMovementCandidates(),
        ]);
        return [
          ...this.mapCandidates(invoices, 'customer_invoice', 'related', 'deliveryId', 'downstream'),
          ...stock,
        ];
      }
      case 'production_order': {
        const [inspections, ncrs, journals, stock] = await Promise.all([
          this.find('quality_inspection', 'referenceId', id),
          this.find('ncr', 'productionOrderId', id),
          journalCandidates(),
          stockMovementCandidates(),
        ]);
        return [
          ...this.mapCandidates(
            inspections.filter((record) => referenceType(record.referenceType) === 'production_order'),
            'quality_inspection',
            'quality',
            'referenceId',
            'downstream',
          ),
          ...this.mapCandidates(ncrs, 'ncr', 'quality', 'productionOrderId', 'downstream'),
          ...journals,
          ...stock,
        ];
      }
      case 'bom':
        return this.mapCandidates(
          await this.find('production_order', 'bomId', id),
          'production_order',
          'related',
          'bomId',
          'downstream',
        );
      case 'production_routing':
        return this.mapCandidates(
          await this.find('production_order', 'routingId', id),
          'production_order',
          'related',
          'routingId',
          'downstream',
        );
      case 'journal_entry':
        return assetCandidates(id);
      case 'quality_inspection': {
        const reference = referenceType(data.referenceType);
        const referenceId = stringValue(data.referenceId);
        const byInspection = await this.find('ncr', 'inspectionId', id);
        const byGoodsReceipt = reference === 'goods_receipt' && referenceId
          ? await this.find('ncr', 'goodsReceiptId', referenceId)
          : [];
        const byProductionOrder = reference === 'production_order' && referenceId
          ? await this.find('ncr', 'productionOrderId', referenceId)
          : [];
        const seen = new Set<string>();
        const related = [...byInspection, ...byGoodsReceipt, ...byProductionOrder].filter((record) => {
          const recordId = stringValue(record.id);
          if (!recordId || seen.has(recordId)) return false;
          seen.add(recordId);
          return true;
        });
        return this.mapCandidates(related, 'ncr', 'quality', 'inspectionId', 'downstream');
      }
      case 'ncr':
        return this.mapCandidates(
          await this.find('capa', 'ncrId', id),
          'capa',
          'quality',
          'ncrId',
          'downstream',
        );
      case 'stock_transfer':
      case 'stocktake': {
        const movements = await this.find('stock_movement', 'referenceId', id);
        const expectedReferenceType = type === 'stock_transfer' ? 'stock_transfers' : 'stocktake';
        const matching = movements.filter((record) => record.referenceType === expectedReferenceType);
        return this.mapCandidates(matching, 'stock_movement', 'inventory', 'referenceId', 'downstream');
      }
      case 'capa':
      case 'stock_movement':
      case 'asset':
        return [];
    }
  }
}
