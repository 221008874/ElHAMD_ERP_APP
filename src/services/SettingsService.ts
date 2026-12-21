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
        const next: Record<string, unknown> = before
          ? { ...(before as unknown as Record<string, unknown>), ...update }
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
