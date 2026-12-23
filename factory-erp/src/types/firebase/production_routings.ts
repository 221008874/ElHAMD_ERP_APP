import type { Timestamps, Status } from './common';

export interface RoutingStep {
  stepNumber: number;
  name: string;
  description?: string;
  workCenterId: string;
  workCenterName?: string;
  setupTimeMinutes: number;
  runTimeMinutes: number;
  quantityPerStep: number;
  queueTimeMinutes?: number;
  moveTimeMinutes?: number;
  inspectionTimeMinutes?: number;
  notes?: string;
  requiredSkills?: string[];
}

export interface ProductionRouting extends Timestamps {
  id: string;
  productId: string;
  productName?: string;
  name: string;
  version: string;
  status: Status;
  steps: RoutingStep[];
  totalSetupTime: number;
  totalRunTime: number;
  totalLeadTime: number;
  estimatedCostPerUnit: number;
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface ProductionRoutingCreate {
  productId: string;
  name: string;
  version: string;
  steps: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  /** Defaults to the sum of the standard costs above when omitted. */
  estimatedCostPerUnit?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: Date;
  effectiveTo?: Date;
}

export interface ProductionRoutingUpdate {
  name?: string;
  version?: string;
  status?: Status;
  steps?: RoutingStep[];
  standardMaterialCostPerUnit?: number;
  standardLaborCostPerUnit?: number;
  standardOverheadCostPerUnit?: number;
  estimatedCostPerUnit?: number;
  notes?: string;
  plantId?: string;
  effectiveFrom?: import('firebase/firestore').Timestamp;
  effectiveTo?: import('firebase/firestore').Timestamp;
}

export interface ProductionRoutingListParams {
  productId?: string;
  status?: Status;
  limit?: number;
  search?: string;
  /**
   * Opaque Firestore cursor for the page to start at. Without it the list can
   * only ever return the FIRST `limit` rows, so a paginator built on these
   * params would show "page 1 of 2" and hand back the identical rows forever.
   */
  cursor?: unknown;
}

/**
 * One active-routing claim held inside a `RoutingActivationClaim` document.
 * The window is epoch milliseconds so the activation transaction can
 * overlap-test it as plain data.
 */
export interface RoutingActivationClaimEntry {
  routingId: string;
  name: string;
  version: string;
  fromMs: number;
  toMs: number;
}

/**
 * Contention document that serialises routing activation per product+plant.
 *
 * The client SDK cannot run a collection query inside a transaction, so the
 * "one active routing per product+plant+window" invariant cannot be enforced by
 * querying `production_routings` from inside `activateRouting`'s transaction.
 * Every activation for the same product+plant reads and rewrites THIS single
 * document instead, so Firestore's optimistic concurrency makes two concurrent
 * activations of overlapping windows impossible: the loser retries, re-reads the
 * committed claim and fails the overlap test.
 *
 * The document id is `${productId}__${plantId ?? 'global'}`.
 */
export interface RoutingActivationClaim extends Timestamps {
  id: string;
  productId: string;
  plantId: string | null;
  claims: RoutingActivationClaimEntry[];
}
