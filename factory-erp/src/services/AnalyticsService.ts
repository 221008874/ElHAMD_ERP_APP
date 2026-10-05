import { inventoryService, type InventorySummary } from './InventoryService';
import { procurementService, type ProcurementDashboardSummary } from './ProcurementService';
import { productionService, type ProductionDashboardSummary } from './ProductionService';
import { qualityService } from './QualityService';
import type { QualityDashboardSummary } from '../types/firebase/quality_metrics';
import { maintenanceService } from './MaintenanceService';
import type { MaintenanceMetrics } from '../types/firebase/maintenance';
import { mrpService } from './MrpService';
import { AuthorizationService } from './AuthorizationService';
import { accountingSettingsService } from './AccountingService';
import { resolveConfiguredBaseCurrency } from '../lib/currency';
import type { Permission } from '../types/firebase/roles';

export interface MrpDashboardSummary {
  totalRuns: number;
  pendingPlannedOrders: number;
  totalShortageCost: number;
  lowStockItems: number;
}

/**
 * Firestore rule required to read each domain (see firestore.rules). The
 * dashboard previously fired all six domains unconditionally under one
 * Promise.all, so a single permission-denied rejected the whole aggregate and
 * blanked every KPI card for restricted accounts.
 */
const KPI_DOMAIN_PERMISSIONS = {
  inventory: 'inventory:read',
  procurement: 'procurement:read',
  production: 'production:read',
  quality: 'quality:read',
  maintenance: 'assets:read',
  mrp: 'production:read',
} as const satisfies Record<keyof Omit<FactoryKpis, 'generatedAt' | 'skippedDomains' | 'authUnavailable'>, Permission>;

function zeroInventory(): InventorySummary {
  // `null` / `false` for the two figures that depend on a separate read, so a
  // domain that was skipped or that failed cannot render a confident 0. The
  // dashboard shows an em dash for these, which is the honest answer.
  return {
    totalProducts: 0,
    totalItems: 0,
    lowStockCount: 0,
    negativeStockCount: null,
    cycleDueCount: 0,
    cycleOverdueCount: 0,
    cycleCountsAvailable: false,
    // No scan ran, so nothing was read and nothing was cut short: the figures
    // above are unknown, not partial.
    levelsScanned: 0,
    levelsTruncated: false,
  };
}

function zeroProcurement(): ProcurementDashboardSummary {
  return { openRequisitions: 0, pendingApprovals: 0, openPurchaseOrders: 0, pendingReceipts: 0 };
}

/**
 * Base currency for the zero maintenance snapshot.
 *
 * Deliberately swallowable: it labels a figure on a dashboard, so a failed
 * settings read must not take the whole KPI payload down. `''` renders as
 * unknown, which is the honest outcome — the alternative was a hardcoded code
 * that reported a currency nobody configured.
 */
async function readBaseCurrencyForDisplay(): Promise<string> {
  try {
    return resolveConfiguredBaseCurrency(await accountingSettingsService.getSettings()) ?? '';
  } catch {
    return '';
  }
}

function zeroProduction(): ProductionDashboardSummary {
  return { activeBoms: 0, pendingOrders: 0, processingOrders: 0, completedToday: 0 };
}

function zeroQuality(): QualityDashboardSummary {
  return {
    openNcrs: 0,
    openCapas: 0,
    overdueCapas: 0,
    scheduledThisWeek: 0,
    pendingInspections: 0,
    currentYield: 0,
    yieldNumerator: 0,
    yieldDenominator: 0,
    criticalNcrs: 0,
    ncrTrend: [],
  };
}

/**
 * Zero snapshot for a dashboard domain the caller may not read.
 *
 * `costCurrency` is passed in rather than hardcoded. It used to be the literal
 * `'SAR'`, so a caller WITHOUT maintenance permission was shown maintenance
 * costs denominated in Saudi Riyals regardless of what the company currency
 * actually was — the one place in the app that reported a currency nobody
 * configured, and it did so on the path where the real figures were hidden.
 *
 * An empty string means "not configured", which the UI renders as unknown. It is
 * deliberately not a guess.
 */
function zeroMaintenance(costCurrency: string): MaintenanceMetrics {
  return {
    totalAssets: 0,
    activeAssets: 0,
    assetsInMaintenance: 0,
    assetsDown: 0,
    openWorkOrders: 0,
    overdueWorkOrders: 0,
    completedThisMonth: 0,
    mtbf: 0,
    mtbfSampleSize: 0,
    mttr: 0,
    availability: 0,
    downtimeHours: 0,
    monthlyCost: 0,
    preventiveRatio: 0,
    downAssets: [],
    openWorkOrderItems: [],
    openWorkOrdersTruncated: false,
    overdueWorkOrderItems: [],
    overdueWorkOrdersTruncated: false,
    costCurrency,
    costPeriod: '',
  };
}

function zeroMrp(): MrpDashboardSummary {
  return { totalRuns: 0, pendingPlannedOrders: 0, totalShortageCost: 0, lowStockItems: 0 };
}

export interface FactoryKpis {
  /** null when the account lacks the domain's read permission (see skippedDomains). */
  inventory: InventorySummary | null;
  procurement: ProcurementDashboardSummary | null;
  production: ProductionDashboardSummary | null;
  quality: QualityDashboardSummary | null;
  maintenance: MaintenanceMetrics | null;
  mrp: MrpDashboardSummary | null;
  generatedAt: Date;
  /**
   * Domains omitted because the account lacks their read permission.
   *
   * NOT a complete account of why a domain is missing: when
   * `authUnavailable` is true, every domain lands here regardless of the
   * account's real permissions. Read `authUnavailable` before treating a
   * non-empty list as a permissions verdict.
   */
  skippedDomains: string[];
  /**
   * true when the auth context could NOT be resolved (expired session,
   * network failure, unreadable role document) — as opposed to being resolved
   * and found to lack a permission.
   *
   * The permission check used to be `.catch(() => null)` and a null context
   * became `false`, so a transient token/network failure looked exactly like a
   * permissions problem: every domain was skipped and the dashboard told the
   * user their account has no valid role and to go fix their permissions. They
   * had no permissions problem, and that message sends them to the wrong
   * remedy. This flag lets the caller say "could not check" instead.
   */
  authUnavailable: boolean;
}

export class AnalyticsService {
  /**
   * Tri-state on purpose: "resolved and permitted" / "resolved and denied" /
   * "could not resolve". Collapsing the third case into the second is the bug
   * this flag exists to prevent.
   */
  private static async domainPermission(permission: Permission): Promise<'granted' | 'denied' | 'unknown'> {
    const ctx = await AuthorizationService.resolveAuthContext().catch(() => null);
    if (!ctx) return 'unknown';
    return ctx.permissions.includes(permission) ? 'granted' : 'denied';
  }

  async getFactoryKpis(): Promise<FactoryKpis> {
    // Resolve permissions once, up front: six resolveAuthContext calls would
    // each hit getIdTokenResult.
    const permitted = async (domain: keyof typeof KPI_DOMAIN_PERMISSIONS) =>
      AnalyticsService.domainPermission(KPI_DOMAIN_PERMISSIONS[domain]);

    const [inv, prc, prod, qual, mnt, mrpPerm] = await Promise.all([
      permitted('inventory'),
      permitted('procurement'),
      permitted('production'),
      permitted('quality'),
      permitted('maintenance'),
      permitted('mrp'),
    ]);

    // A single unresolvable context fails every domain at once, so `unknown` on
    // ANY domain means the auth check itself is unreliable, not that one module
    // is unreadable.
    const authUnavailable = [inv, prc, prod, qual, mnt, mrpPerm].some((r) => r === 'unknown');

    const allowed = {
      inventory: inv === 'granted',
      procurement: prc === 'granted',
      production: prod === 'granted',
      quality: qual === 'granted',
      maintenance: mnt === 'granted',
      mrp: mrpPerm === 'granted',
    };

    const skippedDomains = (Object.keys(allowed) as Array<keyof typeof allowed>).filter((d) => !allowed[d]);

    // Only needed for the zero snapshot below; `maintenanceService.getMetrics()`
    // resolves its own.
    const baseCurrency = await readBaseCurrencyForDisplay();

    const [inventory, procurement, production, quality, maintenance, mrpRaw] = await Promise.all([
      allowed.inventory ? inventoryService.getStockSummary() : Promise.resolve(zeroInventory()),
      allowed.procurement ? procurementService.getDashboardSummary() : Promise.resolve(zeroProcurement()),
      allowed.production ? productionService.getDashboardSummary() : Promise.resolve(zeroProduction()),
      allowed.quality ? qualityService.getDashboardSummary() : Promise.resolve(zeroQuality()),
      allowed.maintenance ? maintenanceService.getMetrics() : Promise.resolve(zeroMaintenance(baseCurrency)),
      allowed.mrp ? mrpService.getDashboardSummary() : Promise.resolve(zeroMrp()),
    ]);

    const mrp: MrpDashboardSummary = allowed.mrp
      ? {
          totalRuns: mrpRaw.totalRuns,
          pendingPlannedOrders: mrpRaw.pendingPlannedOrders,
          totalShortageCost: mrpRaw.totalShortageCost,
          lowStockItems: mrpRaw.lowStockItems,
        }
      : zeroMrp();

    return {
      inventory: allowed.inventory ? inventory : null,
      procurement: allowed.procurement ? procurement : null,
      production: allowed.production ? production : null,
      quality: allowed.quality ? quality : null,
      maintenance: allowed.maintenance ? maintenance : null,
      mrp,
      generatedAt: new Date(),
      skippedDomains,
      authUnavailable,
    };
  }
}

export const analyticsService = new AnalyticsService();
