import type { Timestamps, Status } from './common';

export interface BomItem {
  productId: string;
  productCode: string;
  productName: string;
  quantity: number;
  unit: string;
  unitCost: number;
  wastePercentage?: number;
}

export interface Bom extends Timestamps {
  id: string;
  productId: string;
  name: string;
  version: string;
  status: Status;
  items: BomItem[];
  totalCost: number;
  notes?: string;
  /** Plant / warehouse scope — when set, this BOM is specific to that plant. */
  plantId?: string;
  /** Effective window; null means open-ended. Only one active BOM per product+plant+window may be effective at a given time. */
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface BomCreate {
  productId: string;
  name: string;
  version: string;
  items: BomItem[];
  /**
   * Ignored on create: the service derives the stored total from `items`
   * (quantity × unitCost × (1 + waste%), waste-inclusive — the quantity the
   * shop floor actually issues). A client-supplied figure is never persisted.
   */
  totalCost?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
}

export interface BomUpdate {
  name?: string;
  version?: string;
  status?: Status;
  items?: BomItem[];
  totalCost?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

/**
 * One active-BOM claim held inside a `BomActivationClaim` document.
 * The window is stored as epoch milliseconds (not a Timestamp) so the claim
 * is plain comparable data the activation transaction can overlap-test.
 */
export interface BomActivationClaimEntry {
  bomId: string;
  name: string;
  version: string;
  fromMs: number;
  toMs: number;
}

/**
 * Contention document that serialises BOM activation per product+plant.
 *
 * The client SDK cannot read a collection query inside a transaction, so the
 * "one active BOM per product+plant+window" invariant cannot be enforced by
 * querying the boms collection from inside `activateBom`'s transaction. Instead
 * every activation for the same product+plant reads and rewrites THIS single
 * document, so Firestore's optimistic concurrency makes two concurrent
 * activations of overlapping windows impossible: the loser is retried, re-reads
 * the committed claim, and fails the overlap check.
 *
 * The document id is `${productId}__${plantId ?? 'global'}`.
 */
export interface BomActivationClaim extends Timestamps {
  id: string;
  productId: string;
  plantId: string | null;
  claims: BomActivationClaimEntry[];
}
