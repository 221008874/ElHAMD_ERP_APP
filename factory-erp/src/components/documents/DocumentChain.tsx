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
      <span className="font-medium">{label}</span>
      <span className="text-muted-foreground"> · {typeLabel}</span>
      {node.status ? <StatusBadge status={node.status} className="ms-1 inline-flex" /> : null}
    </>
  );

  return (
    <li className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground" aria-hidden="true">{root ? '●' : '↳'}</span>
      {node.route ? (
        <Link to={node.route} className="text-primary hover:underline">
          {content}
        </Link>
      ) : (
        <span>{content}</span>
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
  if (query.isLoading) return <p className="text-sm text-muted-foreground">جارٍ تحميل سلسلة المستندات…</p>;
  if (query.error) {
    return (
      <p className="text-sm text-destructive">
        تعذر تحميل سلسلة المستندات: {(query.error as Error)?.message ?? 'خطأ غير معروف'}
      </p>
    );
  }
  if (related.length === 0 && restrictedTypes.length === 0 && unresolvedRelations.length === 0) {
    return <p className="text-sm text-muted-foreground">لا توجد مستندات مرتبطة.</p>;
  }

  return (
    <div className="space-y-2" dir="rtl">
      {related.length > 0 && (
        // `border-s`, not `border-l`. The list is inside dir="rtl" and the
        // content is indented with logical `ps-3` (from the right), so the rail
        // has to be on the same edge — a physical `border-l` drew it on the far
        // left, detached from the root node it is supposed to connect to.
        <ul className="space-y-1 border-s border-border ps-3">
          {related.map(({ node, relation }) => (
            <li key={nodeKey(node)}>
              <ChainNode node={node} root={false} />
              {relation ? <span className="ms-2 text-xs text-muted-foreground">({RELATION_LABELS[relation]})</span> : null}
            </li>
          ))}
        </ul>
      )}
      {restrictedTypes.length > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          توجد مستندات مرتبطة لا تملك صلاحية عرضها: {restrictedTypes.map((type) => TYPE_LABELS[type]).join('، ')}
        </p>
      )}
      {unresolvedRelations.length > 0 && (
        <p role="status" className="text-xs text-muted-foreground">
          relations غير قابلة للاشتقاق: {unresolvedRelations.map((item) => item.field).join('، ')}
        </p>
      )}
    </div>
  );
}
