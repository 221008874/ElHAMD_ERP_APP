import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  createDocumentChainService,
  createPermissionScopedChainAccess,
  type DocumentChainNode,
  type DocumentChainRelationKind,
  type DocumentChainType,
} from '../../services/DocumentChainService';
import { useAuthStore } from '../../stores/authStore';
import { StatusBadge } from '../data-display/StatusBadge';
import { toUserMessage } from '../../lib/errorMessages';

const TYPE_LABELS: Record<DocumentChainType, string> = {
  purchase_requisition: 'طلب شراء',
  purchase_order: 'أمر شراء',
  goods_receipt: 'استلام بضائع',
  supplier_invoice: 'فاتورة مورد',
  payment: 'دفعة',
  quotation: 'عرض سعر',
  sales_order: 'أمر بيع',
  delivery: 'توصيلة',
  customer_invoice: 'فاتورة عميل',
  production_order: 'أمر إنتاج',
  bom: 'قائمة مواد',
  production_routing: 'خطة تشغيل',
  journal_entry: 'قيد محاسبي',
  quality_inspection: 'تقرير فحص',
  ncr: 'تقرير عدم مطابقة',
  capa: 'إجراء تصحيحي',
  stock_movement: 'حركة مخزون',
  stock_transfer: 'تحويل مخزون',
  stocktake: 'جرد مخزون',
  asset: 'أصل',
};

const RELATION_LABELS = {
  source: 'مصدر',
  related: 'مرتبط',
  inventory: 'مخزون',
  accounting: 'محاسبة',
  quality: 'جودة',
} as const;

interface DocumentChainProps {
  documentId: string | null;
  documentType: DocumentChainType;
  maxDepth?: number;
}

function nodeKey(node: Pick<DocumentChainNode, 'id' | 'type'>): string {
  return `${node.type}:${node.id}`;
}

function ChainNode({ node, root }: { node: DocumentChainNode; root: boolean }) {
  const label = node.documentNumber ?? node.id;
  const typeLabel = TYPE_LABELS[node.type];
  const content = (
    <>
      {/* `<bdi dir="ltr">`: `documentNumber` is a Latin token (`PO-2026-0001`)
          sitting in an explicit `dir="rtl"` block, and the neutral `·` after it
          let the bidi algorithm reorder the run so the number detached from its
          type label. A `<bdi>` is a Unicode isolate — the ordering is fixed
          without changing any copy. */}
      <bdi dir="ltr" className="font-medium">{label}</bdi>
      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant"> · {typeLabel}</span>
      {node.status ? <StatusBadge status={node.status} className="ms-1 inline-flex" /> : null}
    </>
  );

  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" aria-hidden="true">{root ? '●' : '↳'}</span>
      {node.route ? (
        // `min-w-0` lets this column shrink inside the wrapped row, and `title`
        // surfaces the full document number on hover. Deliberately NOT
        // `truncate`: the row also carries a `StatusBadge`, and an
        // `overflow-hidden` container would slice the pill in half.
        <Link to={node.route} className="min-w-0 text-light-primary dark:text-dark-primary hover:underline" title={label}>
          {content}
        </Link>
      ) : (
        <span className="min-w-0">{content}</span>
      )}
    </li>
  );
}

export function DocumentChain({ documentId, documentType, maxDepth = 6 }: DocumentChainProps) {
  const service = useMemo(
    () =>
      createDocumentChainService(
        createPermissionScopedChainAccess((permission) =>
          useAuthStore.getState().hasPermission(permission),
        ),
      ),
    [],
  );

  const query = useQuery({
    queryKey: ['document-chain', documentType, documentId, maxDepth],
    queryFn: () => service.getChain(documentId ?? '', documentType, { maxDepth }),
    enabled: Boolean(documentId),
  });

  const related = useMemo(() => {
    const chain = query.data;
    if (!chain?.root) return [];
    const rootKey = nodeKey(chain.root);
    const incoming = new Map<string, string>();
    for (const relation of chain.relations) {
      const key = nodeKey(relation.to);
      if (key === rootKey) continue;
      if (!incoming.has(key)) incoming.set(key, relation.kind);
    }
    return chain.nodes
      .filter((node) => nodeKey(node) !== rootKey)
      .map((node) => ({ node, relation: incoming.get(nodeKey(node)) as DocumentChainRelationKind | undefined }));
  }, [query.data]);

  const restrictedTypes = query.data?.restrictedTypes ?? [];
  const unresolvedRelations = query.data?.unresolvedRelations ?? [];

  if (!documentId) return null;
  if (query.isLoading) return <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جارٍ تحميل سلسلة المستندات…</p>;
  if (query.error) {
    return (
      <p className="text-sm text-light-error dark:text-dark-error">
        تعذر تحميل سلسلة المستندات: {toUserMessage(query.error, { fallback: 'خطأ غير معروف' })}
      </p>
    );
  }
  if (related.length === 0 && restrictedTypes.length === 0 && unresolvedRelations.length === 0) {
    return <p className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">لا توجد مستندات مرتبطة.</p>;
  }

  return (
    <div className="space-y-2" dir="rtl">
      {related.length > 0 && (
        // `border-s`, not `border-l`. The list is inside dir="rtl" and the
        // content is indented with logical `ps-3` (from the right), so the rail
        // has to be on the same edge — a physical `border-l` drew it on the far
        // left, detached from the root node it is supposed to connect to.
        <ul className="space-y-1 border-s border-light-outline-variant dark:border-dark-outline-variant ps-3">
          {related.map(({ node, relation }) => (
            <li key={nodeKey(node)}>
              <ChainNode node={node} root={false} />
              {relation ? <span className="ms-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">({RELATION_LABELS[relation]})</span> : null}
            </li>
          ))}
        </ul>
      )}
      {restrictedTypes.length > 0 && (
        <p role="status" className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          توجد مستندات مرتبطة لا تملك صلاحية عرضها: {restrictedTypes.map((type) => TYPE_LABELS[type]).join('، ')}
        </p>
      )}
      {unresolvedRelations.length > 0 && (
        <p role="status" className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
          العلاقات غير قابلة للاشتقاق:{' '}
          {unresolvedRelations.map((item, idx) => (
            <span key={idx}>
              {/* `item.field` is a camelCase data field name — a Latin token in
                  an RTL sentence. Without an isolate the neutral `، ` joiner
                  after it can be pulled across the number, so two fields read
                  as one. `<bdi>` fixes the ordering only. */}
              <bdi dir="ltr">{item.field}</bdi>
              {idx < unresolvedRelations.length - 1 ? '، ' : ''}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
