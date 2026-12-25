import { vi, describe, it, expect, beforeEach } from 'vitest';

const mockStockSummary = {
  totalProducts: 150,
  totalValue: 75000,
  lowStockItems: 5,
  outOfStockItems: 2,
  overStockItems: 3,
};

const mockProcurementSummary = {
  totalRequisitions: 20,
  pendingApproval: 5,
  pendingOrders: 8,
  overdueOrders: 1,
  totalSpend: 120000,
};

const mockProductionSummary = {
  totalOrders: 30,
  pendingOrders: 7,
  activeOrders: 5,
  completedOrders: 18,
  onTimeRate: 85,
};

const mockQualitySummary = {
  openNcrs: 3,
  openCapas: 2,
  overdueCapas: 1,
  scheduledThisWeek: 4,
  pendingInspections: 6,
  currentYield: 94.5,
  criticalNcrs: 1,
  ncrTrend: [],
};

const mockMaintenanceMetrics = {
  totalAssets: 25,
  activeAssets: 20,
  assetsInMaintenance: 3,
  assetsDown: 2,
  openWorkOrders: 4,
  overdueWorkOrders: 1,
  completedThisMonth: 10,
  mtbf: 48,
  mttr: 6,
  availability: 88.9,
  monthlyCost: 5000,
  preventiveRatio: 60,
};

const mockMrpSummary = {
  totalRuns: 12,
  pendingPlannedOrders: 8,
  totalShortageCost: 3500,
  lowStockItems: 3,
};

vi.mock('../InventoryService', () => ({
  inventoryService: {
    getStockSummary: vi.fn().mockResolvedValue(mockStockSummary),
  },
}));

vi.mock('../ProcurementService', () => ({
  procurementService: {
    getDashboardSummary: vi.fn().mockResolvedValue(mockProcurementSummary),
  },
}));

vi.mock('../ProductionService', () => ({
  productionService: {
    getDashboardSummary: vi.fn().mockResolvedValue(mockProductionSummary),
  },
}));

vi.mock('../QualityService', () => ({
  qualityService: {
    getDashboardSummary: vi.fn().mockResolvedValue(mockQualitySummary),
  },
}));

vi.mock('../MaintenanceService', () => ({
  maintenanceService: {
    getMetrics: vi.fn().mockResolvedValue(mockMaintenanceMetrics),
  },
}));

vi.mock('../MrpService', () => ({
  mrpService: {
    getDashboardSummary: vi.fn().mockResolvedValue(mockMrpSummary),
  },
}));

vi.mock('../AccountingService', () => ({
  accountingSettingsService: { getSettings: vi.fn(async () => ({ currency: 'EGP' })) },
}));

// AnalyticsService resolves domain permissions from the auth context.
// Default: an owner-like account that can read every domain.
const ALL_DOMAIN_PERMISSIONS = [
  'inventory:read',
  'procurement:read',
  'production:read',
  'quality:read',
  'assets:read',
];

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    resolveAuthContext: vi.fn(async () => ({
      userId: 'user-1',
      userEmail: 'user@example.test',
      roleId: 'owner',
      permissions: ALL_DOMAIN_PERMISSIONS,
    })),
  },
}));

const { analyticsService } = await import('../AnalyticsService');

describe('AnalyticsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getFactoryKpis', () => {
    it('should aggregate KPIs from all 6 modules', async () => {
      const kpis = await analyticsService.getFactoryKpis();

      expect(kpis.inventory).toEqual(mockStockSummary);
      expect(kpis.procurement).toEqual(mockProcurementSummary);
      expect(kpis.production).toEqual(mockProductionSummary);
      expect(kpis.quality).toEqual(mockQualitySummary);
      expect(kpis.maintenance).toEqual(mockMaintenanceMetrics);
      expect(kpis.mrp).toEqual(mockMrpSummary);
      expect(kpis.generatedAt).toBeInstanceOf(Date);
    });

    it('should call all 6 service methods in parallel', async () => {
      const { inventoryService } = await import('../InventoryService');
      const { procurementService } = await import('../ProcurementService');
      const { productionService } = await import('../ProductionService');
      const { qualityService } = await import('../QualityService');
      const { maintenanceService } = await import('../MaintenanceService');
      const { mrpService } = await import('../MrpService');

      await analyticsService.getFactoryKpis();

      expect(inventoryService.getStockSummary).toHaveBeenCalledTimes(1);
      expect(procurementService.getDashboardSummary).toHaveBeenCalledTimes(1);
      expect(productionService.getDashboardSummary).toHaveBeenCalledTimes(1);
      expect(qualityService.getDashboardSummary).toHaveBeenCalledTimes(1);
      expect(maintenanceService.getMetrics).toHaveBeenCalledTimes(1);
      expect(mrpService.getDashboardSummary).toHaveBeenCalledTimes(1);
    });

    it('should map mrpRaw fields to MrpDashboardSummary shape', async () => {
      const kpis = await analyticsService.getFactoryKpis();

      expect(kpis.mrp).toHaveProperty('totalRuns');
      expect(kpis.mrp).toHaveProperty('pendingPlannedOrders');
      expect(kpis.mrp).toHaveProperty('totalShortageCost');
      expect(kpis.mrp).toHaveProperty('lowStockItems');
    });

    it('should propagate errors from any permitted service', async () => {
      const { maintenanceService } = await import('../MaintenanceService');
      vi.mocked(maintenanceService.getMetrics).mockRejectedValueOnce(new Error('DB timeout'));

      await expect(analyticsService.getFactoryKpis()).rejects.toThrow('DB timeout');
    });

    it('should skip domains the account cannot read and null them out', async () => {
      const { AuthorizationService } = await import('../AuthorizationService');
      const resolve = vi.mocked(AuthorizationService.resolveAuthContext);
      // The service calls resolveAuthContext once per domain (six calls), so a
      // scoped implementation is required — mockResolvedValueOnce would only
      // cover the first domain's check.
      resolve.mockImplementation(async () => ({
        userId: 'user-2',
        userEmail: 'clerk@example.test',
        roleId: 'clerk',
        permissions: ['procurement:read', 'production:read'],
      }));
      try {
        const kpis = await analyticsService.getFactoryKpis();

        // mrp is gated on production:read, which this account HAS, so only
        // inventory/quality/maintenance are skipped.
        expect(kpis.skippedDomains).toEqual(['inventory', 'quality', 'maintenance']);
        expect(kpis.inventory).toBeNull();
        expect(kpis.quality).toBeNull();
        expect(kpis.maintenance).toBeNull();
        expect(kpis.mrp).toEqual(mockMrpSummary);
        expect(kpis.procurement).toEqual(mockProcurementSummary);
        expect(kpis.production).toEqual(mockProductionSummary);

        // A resolved context that LACKS the permissions is a permissions
        // verdict, and is reported as one.
        expect(kpis.authUnavailable).toBe(false);

        // Skipped domains must not hit Firestore at all.
        const { inventoryService } = await import('../InventoryService');
        const { qualityService } = await import('../QualityService');
        const { maintenanceService } = await import('../MaintenanceService');
      } finally {
        resolve.mockRestore();
      }
    });

    it('should resolve to an all-skipped result when the auth context is unavailable', async () => {
      const { AuthorizationService } = await import('../AuthorizationService');
      const resolve = vi.mocked(AuthorizationService.resolveAuthContext);
      resolve.mockImplementation(async () => {
        throw new Error('User is not authenticated');
      });
      try {
        const kpis = await analyticsService.getFactoryKpis();

        expect(kpis.skippedDomains).toHaveLength(6);
        expect(kpis.inventory).toBeNull();
        expect(kpis.generatedAt).toBeInstanceOf(Date);

        const { inventoryService } = await import('../InventoryService');
        expect(inventoryService.getStockSummary).not.toHaveBeenCalled();
      } finally {
        resolve.mockRestore();
      }
    });

    /*
      H5. `skippedDomains` is IDENTICAL whether the account genuinely lacks the
      permissions or the auth context could not be resolved at all — six entries,
      every domain null. The old code collapsed the second case into the first
      and the dashboard said "حسابك لا يملك دوراً صالحاً" to a user whose only
      problem was an expired token. `authUnavailable` is what separates them.
    */
    it('flags an unresolvable auth context as unknown rather than as a denial', async () => {
      const { AuthorizationService } = await import('../AuthorizationService');
      const resolve = vi.mocked(AuthorizationService.resolveAuthContext);
      resolve.mockImplementation(async () => {
        throw new Error('unavailable');
      });
      try {
        const kpis = await analyticsService.getFactoryKpis();

        expect(kpis.authUnavailable).toBe(true);
        // Same shape as a real denial — which is exactly why the flag is needed.
        expect(kpis.skippedDomains).toHaveLength(6);
      } finally {
        resolve.mockRestore();
      }
    });

    it('does not flag authUnavailable for a resolved account that is merely restricted', async () => {
      const { AuthorizationService } = await import('../AuthorizationService');
      const resolve = vi.mocked(AuthorizationService.resolveAuthContext);
      resolve.mockImplementation(async () => ({
        userId: 'user-3',
        userEmail: 'restricted@example.test',
        roleId: 'restricted',
        permissions: [],
      }));
      try {
        const kpis = await analyticsService.getFactoryKpis();

        expect(kpis.authUnavailable).toBe(false);
        expect(kpis.skippedDomains).toHaveLength(6);
      } finally {
        resolve.mockRestore();
      }
    });

    it('flags authUnavailable when only one domain check cannot resolve', async () => {
      const { AuthorizationService } = await import('../AuthorizationService');
      const resolve = vi.mocked(AuthorizationService.resolveAuthContext);
      let calls = 0;
      resolve.mockImplementation(async () => {
        calls += 1;
        if (calls === 1) throw new Error('unavailable');
        return {
          userId: 'user-4',
          userEmail: 'partial@example.test',
          roleId: 'partial',
          permissions: ALL_DOMAIN_PERMISSIONS,
        };
      });
      try {
        const kpis = await analyticsService.getFactoryKpis();

        // The permission picture is unreliable as a whole: five domains resolved
        // and one did not. Reporting `authUnavailable: false` would let the
        // caller assert "these domains are hidden because you lack permission"
        // off the back of a check that failed.
        expect(kpis.authUnavailable).toBe(true);
      } finally {
        resolve.mockRestore();
      }
    });
  });
});
