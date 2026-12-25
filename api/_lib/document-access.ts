import type { Firestore } from 'firebase-admin/firestore';

export interface DocumentReferenceTarget {
  collection: string;
  permission: string;
}

export const UNLINKED_REFERENCE_ID = 'general';

export const DOCUMENT_REFERENCE_TARGETS: Record<string, DocumentReferenceTarget[]> = {
  product: [{ collection: 'products', permission: 'products:read' }],
  customer: [{ collection: 'customers', permission: 'customers:read' }],
  supplier: [{ collection: 'suppliers', permission: 'suppliers:read' }],
  inspection: [{ collection: 'quality_inspections', permission: 'quality:read' }],
  order: [
    { collection: 'production_orders', permission: 'production:read' },
    { collection: 'sales_orders', permission: 'sales:read' },
  ],
};

export const DOCUMENT_MODULE_PERMISSIONS: Record<string, string> = {
  general: '',
  inventory: 'inventory:read',
  production: 'production:read',
  procurement: 'procurement:read',
  sales: 'sales:read',
  quality: 'quality:read',
  'master-data': '',
};

export interface DocumentAccess {
  permissions: string[];
  linkedRecord: boolean;
  recordExists: boolean;
  collections: string[];
}

export function documentReferenceTargets(
  referenceType: string,
  referenceId: string,
): DocumentReferenceTarget[] {
  if (referenceId === UNLINKED_REFERENCE_ID) return [];
  return DOCUMENT_REFERENCE_TARGETS[referenceType] ?? [];
}

export function modulePermission(module: string): string {
  return DOCUMENT_MODULE_PERMISSIONS[module] ?? '';
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export async function resolveDocumentAccess(
  db: Firestore,
  module: string,
  referenceType: string,
  referenceId: string,
): Promise<DocumentAccess> {
  const targets = documentReferenceTargets(referenceType, referenceId);

  if (targets.length === 0) {
    const permission = modulePermission(module);
    return {
      permissions: permission ? [permission] : [],
      linkedRecord: false,
      recordExists: true,
      collections: [],
    };
  }

  const matched: DocumentReferenceTarget[] = [];
  for (const target of targets) {
    const snapshot = await db.collection(target.collection).doc(referenceId).get();
    if (snapshot.exists) matched.push(target);
  }

  const resolved = matched.length > 0 ? matched : targets;

  return {
    permissions: unique(resolved.map((target) => target.permission)),
    linkedRecord: true,
    recordExists: matched.length > 0,
    collections: unique(resolved.map((target) => target.collection)),
  };
}
