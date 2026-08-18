import { BaseService } from './BaseService';
import { COLLECTIONS } from '../constants/collections';
import { AuthorizationService } from './AuthorizationService';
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
   */
  async saveGeneralSettings(data: GeneralSettingsUpdate): Promise<GeneralSettings> {
    const ctx = await AuthorizationService.resolveAuthContext().catch(() => null);
    const raw: Record<string, unknown> = {
      ...data,
      updatedBy: data.updatedBy ?? ctx?.userId ?? 'system',
    };

    // Firestore rejects undefined values — strip them
    const update = Object.fromEntries(
      Object.entries(raw).filter(([, v]) => v !== undefined),
    ) as GeneralSettingsUpdate & Record<string, unknown>;

    const existing = await this.getById(GENERAL_DOC_ID);
    if (!existing) {
      return this.createWithId(GENERAL_DOC_ID, {
        ...update,
        companyName: update.companyName ?? 'ELHAMD ERP',
      } as Partial<GeneralSettings> & Record<string, unknown>);
    }
    await this.update(GENERAL_DOC_ID, update);
    const refreshed = await this.getById(GENERAL_DOC_ID);
    if (!refreshed) throw new Error('Settings update failed');
    return refreshed;
  }
}

export const settingsService = SettingsService.getInstance();
