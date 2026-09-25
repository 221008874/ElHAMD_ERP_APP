import { describe, expect, it, vi } from 'vitest';
import type {
  DocumentChainDataSource,
  DocumentChainQueryOperator,
  DocumentChainRecord,
  DocumentChainType,
} from '../DocumentChainService';
import {
  createDocumentNode,
  DocumentChainService,
  getDocumentNumber,
  getDocumentRelationCandidates,
  getDocumentRoute,
  normalizeDocumentType,
} from '../DocumentChainService';

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

class FakeDataSource implements DocumentChainDataSource {
  private readonly records: Partial<Record<DocumentChainType, DocumentChainRecord[]>> = {};

  add(type: DocumentChainType, record: DocumentChainRecord): void {
    this.records[type] = [...(this.records[type] ?? []), record];
  }

  async getById(type: DocumentChainType, id: string): Promise<DocumentChainRecord | null> {
    return (this.records[type] ?? []).find((record) => record.id === id) ?? null;
  }

  async find(
    type: DocumentChainType,
    field: string,
    value: string,
    operator: DocumentChainQueryOperator = '==',
  ): Promise<DocumentChainRecord[]> {
    return (this.records[type] ?? []).filter((record) => {
      const fieldValue = record[field];
      if (operator === 'array-contains') {
        return Array.isArray(fieldValue) && fieldValue.includes(value);
      }
      return fieldValue === value;
    });
  }

  async getAll(type: DocumentChainType): Promise<DocumentChainRecord[]> {
    return [...(this.records[type] ?? [])];
  }
}

describe('DocumentChainService', () => {
  it('constructs a typed node with number, status, route, and record data', () => {
    const node = createDocumentNode('purchase_order', {
      id: 'po-1',
      poNumber: 'PO-001',
      status: 'approved',
      supplierId: 'supplier-1',
    });

    expect(node).toMatchObject({
      id: 'po-1',
      type: 'purchase_order',
      collection: 'purchase_orders',
      documentNumber: 'PO-001',
      status: 'approved',
      route: '/procurement/purchase-orders?search=PO-001',
    });
    expect(node?.data.supplierId).toBe('supplier-1');
  });

  it('does not construct nodes for missing or deleted records', () => {
    expect(createDocumentNode('purchase_order', null)).toBeNull();
    expect(createDocumentNode('purchase_order', { id: 'po-1', deletedAt: new Date() })).toBeNull();
    expect(createDocumentNode('purchase_order', { id: '', poNumber: 'PO-001' })).toBeNull();
  });

  it('maps document numbers and list/detail routes', () => {
    expect(getDocumentNumber('goods_receipt', { grNumber: 'GR-001' })).toBe('GR-001');
    expect(getDocumentRoute('production_order', 'prod-1')).toBe('/production/orders/prod-1');
    expect(getDocumentRoute('journal_entry', 'je-1')).toBe('/accounting/journal-entries/je-1');
    expect(getDocumentRoute('stock_movement', 'sm-1', { referenceId: 'PO-001' })).toBe('/inventory/movements?referenceId=PO-001');
    expect(getDocumentRoute('asset', 'asset-1', { assetTag: 'AST-001' })).toBe('/assets/list?search=AST-001');
  });

  it('maps existing document fields to typed relation candidates', () => {
    const invoiceCandidates = getDocumentRelationCandidates('supplier_invoice', {
      purchaseOrderId: 'po-1',
      goodsReceiptIds: ['gr-1', 'gr-2'],
      postedEntryId: 'je-1',
    });
    const productionCandidates = getDocumentRelationCandidates('production_order', {
      bomId: 'bom-1',
      routingId: 'routing-1',
      materialIssueEntryId: 'je-material',
      completionEntryId: 'je-completion',
    });
    const salesCandidates = getDocumentRelationCandidates('sales_order', { quotationId: 'quote-1' });
    const deliveryCandidates = getDocumentRelationCandidates('delivery', { salesOrderId: 'so-1' });
    const customerInvoiceCandidates = getDocumentRelationCandidates('customer_invoice', { deliveryId: 'delivery-1' });

    expect(invoiceCandidates).toEqual([
      { targetType: 'purchase_order', targetId: 'po-1', kind: 'source', field: 'purchaseOrderId', direction: 'upstream' },
      { targetType: 'goods_receipt', targetId: 'gr-1', kind: 'source', field: 'goodsReceiptIds', direction: 'upstream' },
      { targetType: 'goods_receipt', targetId: 'gr-2', kind: 'source', field: 'goodsReceiptIds', direction: 'upstream' },
      { targetType: 'journal_entry', targetId: 'je-1', kind: 'accounting', field: 'postedEntryId', direction: 'downstream' },
    ]);
    expect(productionCandidates).toEqual([
      { targetType: 'bom', targetId: 'bom-1', kind: 'source', field: 'bomId', direction: 'upstream' },
      { targetType: 'production_routing', targetId: 'routing-1', kind: 'source', field: 'routingId', direction: 'upstream' },
      { targetType: 'journal_entry', targetId: 'je-material', kind: 'accounting', field: 'materialIssueEntryId', direction: 'downstream' },
      { targetType: 'journal_entry', targetId: 'je-completion', kind: 'accounting', field: 'completionEntryId', direction: 'downstream' },
    ]);
    expect(salesCandidates[0]).toMatchObject({ targetType: 'quotation', kind: 'source' });
    expect(deliveryCandidates[0]).toMatchObject({ targetType: 'sales_order', kind: 'source' });
    expect(customerInvoiceCandidates[0]).toMatchObject({ targetType: 'delivery', kind: 'source' });
  });

  it('maps payment allocations to the correct invoice family', () => {
    expect(getDocumentRelationCandidates('payment', {
      direction: 'payable',
      allocations: [{ invoiceId: 'si-1' }],
    })[0]).toMatchObject({ targetType: 'supplier_invoice', targetId: 'si-1' });
    expect(getDocumentRelationCandidates('payment', {
      direction: 'receivable',
      allocations: [{ invoiceId: 'ci-1' }],
    })[0]).toMatchObject({ targetType: 'customer_invoice', targetId: 'ci-1' });
  });

  it('normalizes existing collection, source, and reference type names', () => {
    expect(normalizeDocumentType('purchase_orders')).toBe('purchase_order');
    expect(normalizeDocumentType('purchase_receipt')).toBe('goods_receipt');
    expect(normalizeDocumentType('sales_delivery')).toBe('delivery');
    expect(normalizeDocumentType('payment_payable')).toBe('payment');
    expect(normalizeDocumentType('unknown')).toBeNull();
  });

  it('resolves procurement, payment, accounting, and inventory relations from a mock data source', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_requisition', { id: 'pr-1', prNumber: 'PR-001', status: 'approved' });
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001', status: 'sent', requisitionId: 'pr-1' });
    dataSource.add('goods_receipt', { id: 'gr-1', grNumber: 'GR-001', status: 'posted', purchaseOrderId: 'po-1' });
    dataSource.add('supplier_invoice', {
      id: 'si-1',
      invoiceNumber: 'SI-001',
      status: 'posted',
      purchaseOrderId: 'po-1',
      goodsReceiptIds: ['gr-1'],
      postedEntryId: 'je-1',
    });
    dataSource.add('payment', {
      id: 'pay-1',
      paymentNumber: 'PAY-001',
      direction: 'payable',
      status: 'posted',
      allocations: [{ invoiceId: 'si-1' }],
    });
    dataSource.add('journal_entry', {
      id: 'je-1',
      entryNumber: 'JE-001',
      status: 'posted',
      sourceDocumentId: 'si-1',
      sourceDocumentType: 'supplier_invoice',
    });
    dataSource.add('stock_movement', {
      id: 'sm-1',
      referenceType: 'purchase_order',
      referenceId: 'PO-001',
      movementType: 'in',
    });

    const chain = await new DocumentChainService(dataSource).getDocumentChain('pr-1', 'purchase_requisition', { maxDepth: 6 });

    expect(chain.root).toMatchObject({ id: 'pr-1', documentNumber: 'PR-001' });
    expect(chain.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(['pr-1', 'po-1', 'gr-1', 'si-1', 'pay-1', 'je-1', 'sm-1']));
    expect(chain.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: expect.objectContaining({ id: 'pr-1' }), to: expect.objectContaining({ id: 'po-1' }), kind: 'related' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'gr-1' }), to: expect.objectContaining({ id: 'si-1' }), kind: 'related' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'si-1' }), to: expect.objectContaining({ id: 'pay-1' }), kind: 'related' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'si-1' }), to: expect.objectContaining({ id: 'je-1' }), kind: 'accounting' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'po-1' }), to: expect.objectContaining({ id: 'sm-1' }), kind: 'inventory' }),
    ]));
  });

  it('resolves quality relations through existing inspection, NCR, and CAPA fields', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('quality_inspection', {
      id: 'inspection-1',
      inspectionNumber: 'QI-001',
      status: 'completed',
      referenceType: 'production_order',
      referenceId: 'prod-1',
    });
    dataSource.add('ncr', {
      id: 'ncr-1',
      ncrNumber: 'NCR-001',
      status: 'open',
      source: 'inspection',
      productionOrderId: 'prod-1',
    });
    dataSource.add('capa', {
      id: 'capa-1',
      capaNumber: 'CAPA-001',
      status: 'open',
      ncrId: 'ncr-1',
    });

    const chain = await new DocumentChainService(dataSource).getDocumentChain('inspection-1', 'quality_inspection', { maxDepth: 3 });

    expect(chain.nodes.map((node) => node.id)).toEqual(['inspection-1', 'ncr-1', 'capa-1']);
    expect(chain.relations.every((relation) => relation.kind === 'quality')).toBe(true);
  });

  it('returns an empty result for a missing or deleted root', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-deleted', poNumber: 'PO-DELETED', deletedAt: new Date() });
    const service = new DocumentChainService(dataSource);

    await expect(service.getDocumentChain('missing', 'purchase_order')).resolves.toEqual({ root: null, nodes: [], relations: [] });
    await expect(service.getDocumentChain('po-deleted', 'purchase_order')).resolves.toEqual({ root: null, nodes: [], relations: [] });
  });
});
