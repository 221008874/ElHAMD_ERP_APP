import { describe, expect, it, vi } from 'vitest';
import type {
  DocumentChainAccess,
  DocumentChainDataSource,
  DocumentChainQueryOperator,
  DocumentChainRecord,
  DocumentChainType,
} from '../DocumentChainService';
import {
  createDocumentNode,
  createPermissionScopedChainAccess,
  DocumentChainReadError,
  DocumentChainService,
  getDocumentNumber,
  getDocumentRelationCandidates,
  getDocumentRoute,
  normalizeDocumentType,
} from '../DocumentChainService';

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const READ_EVERYTHING: DocumentChainAccess = { canRead: () => true };

class FakeDataSource implements DocumentChainDataSource {
  private readonly records: Partial<Record<DocumentChainType, DocumentChainRecord[]>> = {};
  readonly findCalls: Array<{ type: DocumentChainType; field: string; operator: string }> = [];
  failOn: { type: DocumentChainType; field: string } | null = null;

  add(type: DocumentChainType, record: DocumentChainRecord): void {
    this.records[type] = [...(this.records[type] ?? []), record];
  }

  async getById(type: DocumentChainType, id: string): Promise<DocumentChainRecord | null> {
    if (this.failOn?.type === type && this.failOn.field === 'id') {
      throw new Error('PERMISSION_DENIED: missing or insufficient permissions');
    }
    return (this.records[type] ?? []).find((record) => record.id === id) ?? null;
  }

  async find(
    type: DocumentChainType,
    field: string,
    value: string,
    operator: DocumentChainQueryOperator = '==',
  ): Promise<DocumentChainRecord[]> {
    if (this.failOn?.type === type && this.failOn.field === field) {
      throw new Error('PERMISSION_DENIED: missing or insufficient permissions');
    }
    this.findCalls.push({ type, field, operator });
    return (this.records[type] ?? []).filter((record) => {
      const fieldValue = record[field];
      if (operator === 'array-contains') {
        return Array.isArray(fieldValue) && fieldValue.includes(value);
      }
      return fieldValue === value;
    });
  }
}

function serviceFor(dataSource: FakeDataSource, access: DocumentChainAccess = READ_EVERYTHING) {
  return new DocumentChainService(dataSource, access);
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

    const chain = await serviceFor(dataSource).getDocumentChain('pr-1', 'purchase_requisition', { maxDepth: 6 });

    expect(chain.root).toMatchObject({ id: 'pr-1', documentNumber: 'PR-001' });
    expect(chain.nodes.map((node) => node.id)).toEqual(expect.arrayContaining(['pr-1', 'po-1', 'gr-1', 'si-1', 'je-1', 'sm-1']));
    expect(chain.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: expect.objectContaining({ id: 'pr-1' }), to: expect.objectContaining({ id: 'po-1' }), kind: 'related' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'gr-1' }), to: expect.objectContaining({ id: 'si-1' }), kind: 'related' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'si-1' }), to: expect.objectContaining({ id: 'je-1' }), kind: 'accounting' }),
      expect.objectContaining({ from: expect.objectContaining({ id: 'po-1' }), to: expect.objectContaining({ id: 'sm-1' }), kind: 'inventory' }),
    ]));
  });

  it('never scans a whole collection: every reverse link is a targeted query', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('supplier_invoice', { id: 'si-1', invoiceNumber: 'SI-001', status: 'posted' });
    dataSource.add('customer_invoice', { id: 'ci-1', invoiceNumber: 'CI-001', status: 'posted' });
    dataSource.add('quality_inspection', {
      id: 'qi-1',
      inspectionNumber: 'QI-001',
      status: 'completed',
      referenceType: 'goods_receipt',
      referenceId: 'gr-1',
    });
    dataSource.add('ncr', { id: 'ncr-1', ncrNumber: 'NCR-001', status: 'open', inspectionId: 'qi-1' });
    dataSource.add('payment', { id: 'pay-1', paymentNumber: 'PAY-001', allocations: [{ invoiceId: 'si-1' }] });

    await serviceFor(dataSource).getDocumentChain('si-1', 'supplier_invoice');
    await serviceFor(dataSource).getDocumentChain('ci-1', 'customer_invoice');
    await serviceFor(dataSource).getDocumentChain('qi-1', 'quality_inspection');

    expect(dataSource.findCalls).toEqual([
      { type: 'ncr', field: 'inspectionId', operator: '==' },
      { type: 'ncr', field: 'goodsReceiptId', operator: '==' },
      { type: 'capa', field: 'ncrId', operator: '==' },
    ]);
    expect(dataSource.findCalls.some((call) => call.type === 'payment')).toBe(false);
  });

  it('reports the payment reverse link as unresolved instead of downloading every payment', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('supplier_invoice', { id: 'si-1', invoiceNumber: 'SI-001', status: 'posted' });
    dataSource.add('payment', { id: 'pay-1', paymentNumber: 'PAY-001', allocations: [{ invoiceId: 'si-1' }] });

    const chain = await serviceFor(dataSource).getDocumentChain('si-1', 'supplier_invoice');

    expect(chain.nodes.map((node) => node.id)).toEqual(['si-1']);
    expect(chain.unresolvedRelations).toEqual([
      expect.objectContaining({ type: 'payment', field: 'allocations[].invoiceId' }),
    ]);
  });

  it('resolves quality relations through targeted inspection, NCR, and CAPA queries', async () => {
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
      inspectionId: 'inspection-1',
      productionOrderId: 'prod-1',
    });
    dataSource.add('capa', {
      id: 'capa-1',
      capaNumber: 'CAPA-001',
      status: 'open',
      ncrId: 'ncr-1',
    });

    const chain = await serviceFor(dataSource).getDocumentChain('inspection-1', 'quality_inspection', { maxDepth: 3 });

    expect(chain.nodes.map((node) => node.id)).toEqual(['inspection-1', 'ncr-1', 'capa-1']);
    expect(chain.relations.every((relation) => relation.kind === 'quality')).toBe(true);
    expect(dataSource.findCalls.map((call) => call.field)).toEqual([
      'inspectionId',
      'productionOrderId',
      'ncrId',
    ]);
  });

  it('returns an empty result for a missing or deleted root', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-deleted', poNumber: 'PO-DELETED', deletedAt: new Date() });
    const service = serviceFor(dataSource);
    const empty = { root: null, nodes: [], relations: [], restrictedTypes: [], unresolvedRelations: [] };

    await expect(service.getDocumentChain('missing', 'purchase_order')).resolves.toEqual(empty);
    await expect(service.getDocumentChain('po-deleted', 'purchase_order')).resolves.toEqual(empty);
  });

  it('denies everything when no access policy is supplied', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001' });

    const chain = await new DocumentChainService(dataSource).getDocumentChain('po-1', 'purchase_order');

    expect(chain.root).toBeNull();
    expect(chain.restrictedTypes).toEqual(['purchase_order']);
    expect(dataSource.findCalls).toEqual([]);
  });

  it('scopes the chain to the caller permissions and reports what it hid', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001', requisitionId: 'pr-1' });
    dataSource.add('purchase_requisition', { id: 'pr-1', prNumber: 'PR-001' });

    const procurementOnly = createPermissionScopedChainAccess(
      (permission) => permission === 'procurement:read',
    );

    const chain = await serviceFor(dataSource, procurementOnly).getDocumentChain('po-1', 'purchase_order');

    expect(chain.nodes.map((node) => node.id)).toEqual(['po-1', 'pr-1']);
    expect(chain.restrictedTypes).toEqual([]);

    const accountingOnly = createPermissionScopedChainAccess(
      (permission) => permission === 'accounting:read',
    );

    const denied = await serviceFor(dataSource, accountingOnly).getDocumentChain('po-1', 'purchase_order');

    expect(denied.root).toBeNull();
    expect(denied.nodes).toEqual([]);
    expect(denied.restrictedTypes).toEqual(['purchase_order']);
  });

  it('reports a restricted linked type instead of presenting it as unlinked', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001', requisitionId: 'pr-1' });
    dataSource.add('purchase_requisition', { id: 'pr-1', prNumber: 'PR-001' });

    const requisitionsHidden = createPermissionScopedChainAccess(
      (permission) => permission === 'procurement:read' && permission !== 'procurement:read',
    );
    const service = serviceFor(dataSource, {
      canRead: (type) => type !== 'purchase_requisition',
    });

    const chain = await service.getDocumentChain('po-1', 'purchase_order');

    expect(chain.nodes.map((node) => node.id)).toEqual(['po-1']);
    expect(chain.restrictedTypes).toEqual(['purchase_requisition']);
    expect(requisitionsHidden.canRead('purchase_requisition')).toBe(false);
  });

  it('surfaces a read failure instead of reporting an empty chain', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001', requisitionId: 'pr-1' });
    dataSource.add('purchase_requisition', { id: 'pr-1', prNumber: 'PR-001' });
    dataSource.failOn = { type: 'purchase_requisition', field: 'id' };

    await expect(serviceFor(dataSource).getDocumentChain('po-1', 'purchase_order'))
      .rejects.toBeInstanceOf(DocumentChainReadError);
  });

  it('surfaces a failed reverse query instead of dropping the edge', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', { id: 'po-1', poNumber: 'PO-001' });
    dataSource.failOn = { type: 'goods_receipt', field: 'purchaseOrderId' };

    const failure = await serviceFor(dataSource)
      .getDocumentChain('po-1', 'purchase_order')
      .catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(DocumentChainReadError);
    expect((failure as DocumentChainReadError).documentType).toBe('goods_receipt');
    expect((failure as DocumentChainReadError).message).toMatch(/PERMISSION_DENIED/);
  });

  it('reads the candidate nodes of one hop in parallel instead of one at a time', async () => {
    const dataSource = new FakeDataSource();
    dataSource.add('purchase_order', {
      id: 'po-1',
      poNumber: 'PO-001',
      requisitionId: 'pr-1',
      sourceDocumentId: 'gr-1',
      sourceDocumentType: 'goods_receipt',
    });
    dataSource.add('purchase_requisition', { id: 'pr-1', prNumber: 'PR-001' });
    dataSource.add('goods_receipt', { id: 'gr-1', grNumber: 'GR-001' });

    let inFlight = 0;
    let maxInFlight = 0;
    const originalGetById = dataSource.getById.bind(dataSource);
    dataSource.getById = async (type, id) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      const result = await originalGetById(type, id);
      inFlight -= 1;
      return result;
    };

    await serviceFor(dataSource).getDocumentChain('po-1', 'purchase_order', { maxDepth: 1 });

    expect(maxInFlight).toBe(2);
  });
});
