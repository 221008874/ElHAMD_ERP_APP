import { serverTimestamp } from 'firebase/firestore';
import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { Permissions } from '../constants/permissions';
import { redactAuditMetadata } from './auditRedaction';
import type { GeneralSettings, GeneralSettingsUpdate } from '../types/firebase/general_settings';

const GENERAL_DOC_ID = 'general';

export class SettingsService extends BaseService<GeneralSettings> {
  private static instance: SettingsService;

  private constructor() {
    super(COLLECTIONS.SETTINGS);
  }

  static getInstance(): SettingsService {
    if (!SettingsService.instance) {
      SettingsService.instance = new SettingsService();
    }
    return SettingsService.instance;
  }

  /** Returns the singleton general-settings doc, or null if never saved. */
  async getGeneralSettings(): Promise<GeneralSettings | null> {
    return this.getById(GENERAL_DOC_ID);
  }

  /**
   * Creates the singleton doc on first save, otherwise merges the update.
   *
   * The write requires `settings:write` and commits with its audit entry in one
   * transaction, so the company identity that every printed document and
   * report letterhead reads can never change without a matching audit row.
   */
  async saveGeneralSettings(data: GeneralSettingsUpdate): Promise<GeneralSettings> {
    await AuthorizationService.requirePermission(Permissions.SETTINGS_WRITE);
    const authCtx = await AuthorizationService.resolveAuthContext();

    // Service-boundary validation. The page's zod schema covers the UI, but
    // this method is the boundary every caller crosses, and these values steer
    // the whole app: `allowNegativeStock` decides whether stock guards refuse a
    // movement, the cycle-count intervals drive the due-count engine, and
    // `defaultWarehouseId` prefills every transaction form.
    const problems: string[] = [];
    const checkString = (value: unknown, label: string) => {
      if (value !== undefined && typeof value !== 'string') problems.push(`${label} غير صالح`);
    };
    if (data.currency !== undefined) {
      // Single source of truth: the ledger currency lives on
      // accounting_settings/default. Writing it here as well is exactly the
      // split-brain the deprecation exists to end.
      problems.push('العملة تُضبط من إعدادات المحاسبة فقط، ولا تُحفظ في الإعدادات العامة');
    }
    if (data.companyName !== undefined
      && (typeof data.companyName !== 'string' || data.companyName.trim().length < 2)) {
      problems.push('اسم الشركة مطلوب (حرفان على الأقل)');
    }
    checkString(data.companyNameEn, 'اسم الشركة بالإنجليزية');
    checkString(data.taxId, 'الرقم الضريبي');
    checkString(data.contactEmail, 'البريد الإلكتروني');
    checkString(data.contactPhone, 'الهاتف');
    checkString(data.address, 'العنوان');
    if (data.allowNegativeStock !== undefined && typeof data.allowNegativeStock !== 'boolean') {
      problems.push('خيار الكميات السالبة غير صالح');
    }
    if (data.expiryAlertDays !== undefined
      && (!Number.isInteger(data.expiryAlertDays) || data.expiryAlertDays < 0 || data.expiryAlertDays > 365)) {
      problems.push('أيام التنبيه على انتهاء الصلاحية يجب أن تكون 0-365');
    }
    if (data.productionCostTolerancePct !== undefined
      && (typeof data.productionCostTolerancePct !== 'number'
        || !Number.isFinite(data.productionCostTolerancePct)
        || data.productionCostTolerancePct < 0
        || data.productionCostTolerancePct > 100)) {
      problems.push('سماحية فرق تكلفة الإنتاج يجب أن تكون نسبة 0-100');
    }
    for (const [key, label] of [['A', 'الفئة A'], ['B', 'الفئة B'], ['C', 'الفئة C']] as const) {
      const days = data.cycleCountDays?.[key];
      if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > 3650)) {
        problems.push(`فترة الجرد الدوري ${label} يجب أن تكون 1-3650 يوماً`);
      }
    }
    if (data.defaultWarehouseId) {
      const warehouse = await new BaseService<{ id: string; deletedAt?: unknown; isActive?: boolean }>(
        COLLECTIONS.WAREHOUSES,
      ).getById(data.defaultWarehouseId);
      if (!warehouse || warehouse.deletedAt != null || warehouse.isActive === false) {
        problems.push('المخزن الافتراضي المحدد غير موجود أو غير نشط');
      }
    }
    if (problems.length > 0) throw new Error(problems.join('\n'));

    // Firestore rejects undefined values — strip them
    const update = Object.fromEntries(
      Object.entries({
        ...data,
        updatedBy: data.updatedBy ?? authCtx.userId,
      }).filter(([, v]) => v !== undefined),
    ) as GeneralSettingsUpdate & Record<string, unknown>;

    const ref = this.getDocRef(GENERAL_DOC_ID);

    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        const before = snapshot.exists()
          ? ({ id: snapshot.id, ...snapshot.data() } as GeneralSettings)
          : null;
        // `id` is the document KEY, not a body field: writing it back stores a
        // copy that can drift from the path. It is dropped here (getById still
        // supplies it on read).
        const beforeData = before
          ? (Object.fromEntries(
              Object.entries(before as unknown as Record<string, unknown>).filter(([k]) => k !== 'id'),
            ) as Record<string, unknown>)
          : null;
        const next: Record<string, unknown> = beforeData
          ? { ...beforeData, ...update }
          : { ...update, companyName: update.companyName ?? 'ELHAMD ERP' };
        ctx.set(ref, { ...next, updatedAt: serverTimestamp() });
        return { before, after: next };
      },
      audit: {
        action: 'GENERAL_SETTINGS_SAVED',
        resource: COLLECTIONS.SETTINGS,
        resourceId: GENERAL_DOC_ID,
        metadata: ({ before, after }) => ({
          created: before === null,
          before: redactAuditMetadata(before, COLLECTIONS.SETTINGS),
          after: redactAuditMetadata(after, COLLECTIONS.SETTINGS),
        }),
        userId: authCtx.userId,
        userEmail: authCtx.userEmail,
      },
    });

    const refreshed = await this.getById(GENERAL_DOC_ID);
    if (!refreshed) throw new Error('Settings update failed');
    return refreshed;
  }
}

export const settingsService = SettingsService.getInstance();
