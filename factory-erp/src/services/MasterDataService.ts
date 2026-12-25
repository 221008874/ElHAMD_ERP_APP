import { doc, serverTimestamp, where, type QueryConstraint } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import { BaseService } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import type { Permission } from '../constants/permissions';
import { runBusinessTransaction } from './TransactionContext';
import type { TransactionContext } from './TransactionContext';
import { codeTakenMessage } from '../lib/codeGenerator';
import {
  REFERENCE_PICKER_MAX_LIMIT,
  isSelectableReference,
  referencePickerLimit,
  type ReferencePickerPage,
} from './referencePicker';

export function normalizeMasterCode(value: unknown, label = 'Code'): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} is required`);
  }
  return value.trim().toUpperCase();
}

/**
 * Re-exported from `parentDocument` so there is ONE implementation of the
 * master-reference check. It moved there because that module is the home of the
 * parent-document guards, and a second copy is exactly how the open-order status
 * vocabulary came to disagree three times over. Re-exported rather than removed
 * so every existing importer keeps working unchanged.
 */
export { requireActiveReference } from './parentDocument';

function editableMasterData<T>(before: T, data: Record<string, unknown>): Record<string, unknown> {
  const editableData = { ...data };
  if ((before as { isActive?: boolean }).isActive === false && editableData.isActive === true) {
    delete editableData.isActive;
  }
  return editableData;
}

/**
 * Defaults for the keys `firestore.rules` REQUIRES on a master-data document but
 * which are not part of the business payload.
 *
 * `isActive` is required by the schema validators of six of the seven master-data
 * collections - customers, employees, locations, products, suppliers and
 * warehouses (`validCustomerSchema`, `validEmployeeSchema`, ... each list it in
 * `hasAll([...])` and assert `data.isActive is bool`). Nothing in the service used
 * to supply it: each of the six pages injected `isActive: true` into its own
 * payload instead.
 *
 * That is the same defect that stopped payroll runs being created at all, in the
 * same shape: a required key that no service guarantees. Because
 * `validCreateMetadata`/`validUpdateMetadata` and the schema validators are
 * evaluated independently of the owner bypass inside `hasPerm`, a missing key
 * surfaces to the user as `permission-denied`, which points at authorisation and
 * sends you hunting in the wrong place.
 *
 * It works today only because six pages each remembered. Any writer that is not
 * one of those pages - a seed script, an import, a bulk action, a test - produces
 * a document the database silently refuses.
 *
 * So the invariant lives here, once, in the layer that owns the write. Applied
 * only when the caller omitted the key, so a page that still sends `isActive`
 * explicitly is unaffected, and collections whose rules do not require it
 * (categories) simply gain a harmless field.
 *
 * Deliberately NOT done: relaxing the rules. The requirement is correct - a
 * master-data record must say whether it is live - and weakening the database to
 * accommodate a missing app field would trade a loud failure for a silent one.
 */
function withRequiredDefaults(data: Record<string, unknown>): Record<string, unknown> {
  if (typeof data.isActive === 'boolean') return data;
  return { ...data, isActive: true };
}

export abstract class MasterDataService<T extends { id: string }> extends BaseEntityService<T> {
  protected abstract readonly entityLabel: string;

  /**
   * PHASE 5 - the permission that governs a write to this collection.
   *
   * Each subclass declares the permission its Firestore rules already enforce,
   * so the service check and the rule check can never name different things:
   * CategoriesService -> categories:write, ProductsService -> products:write, and
   * so on. Declared per subclass rather than derived from the collection name,
   * because a name-derived mapping would be a second source of truth to drift.
   */
  protected abstract readonly writePermission: Permission;

  /** Before any mutation or externally visible side effect. */
  protected async assertCanWrite(): Promise<void> {
    await AuthorizationService.requirePermission(this.writePermission);
  }

  /**
   * Refuse a delete while `collection` still has a document with
   * `field == value`.
   *
   * Shared so every master-data usage guard is ONE read shape (a single
   * equality, capped at one row) instead of each service inventing its own
   * query and its own limit. Throws with the caller's message.
   */
  protected async assertNotReferencedBy(
    collection: string,
    field: string,
    value: string,
    message: string,
  ): Promise<void> {
    const rows = await new BaseService<{ id: string }>(collection).query({
      constraints: [where(field, '==', value)],
      limitCount: 1,
    });
    if (rows.length > 0) throw new Error(message);
  }

  protected async validateCreateData(_data: Record<string, unknown>, _ctx: TransactionContext): Promise<void> {
    return;
  }

  protected async validateUpdateData(
    _id: string,
    _before: T,
    _after: T,
    _incoming: Record<string, unknown>,
    _ctx: TransactionContext,
  ): Promise<void> {
    return;
  }

  /**
   * The read behind every reference dropdown for this collection:
   * `where(deletedAt == null) [+ name range] + orderBy(name)`, capped, and
   * `isActive`-filtered in the browser.
   *
   * The constraints are written out literally rather than delegated to
   * `referencePickerConstraints` so `scripts/check-indexes.mjs` can read the
   * real shape out of this method; the shared helper owns the cap and the
   * selectable-row filter, and a unit test pins the two to each other.
   *
   * Every name-led master collection (categories, suppliers, customers,
   * warehouses, locations, products) has the deployed `(deletedAt, name)`
   * composite. A collection with NO deployed composite must not inherit this
   * shape: override `listForPicker` — see `CostCenterService`, which reads a
   * single-field `name` query that needs no composite at all.
   */
  async listForPicker(options: { search?: string; limit?: number } = {}): Promise<ReferencePickerPage<T>> {
    const term = (options.search ?? '').trim();
    const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];
    if (term) {
      constraints.push(where('name', '>=', term), where('name', '<=', `${term}\uf8ff`));
    }
    return this.readPickerPage(constraints, options.limit);
  }

  /** Shared tail of every picker read: the hard cap plus the browser-side active filter. */
  protected async readPickerPage(
    constraints: QueryConstraint[],
    limit?: number,
  ): Promise<ReferencePickerPage<T>> {
    const page = await this.queryPaginated({
      constraints,
      orderByField: 'name',
      limitCount: referencePickerLimit(limit),
    });
    return { data: page.data.filter(isSelectableReference) as T[], hasMore: page.hasMore };
  }

  /**
   * One bounded, ordered page of selectable rows.
   *
   * The `isActive` test is a BROWSER-side drop, not a `where()` clause. A
   * search term adds a name range on top of `deletedAt`, and the deployed
   * composites differ per collection (see
   * `scripts/deployed-indexes.snapshot.json`): `(isActive, deletedAt, name)`
   * exists for products/warehouses/categories, but the range combinations are
   * not uniform, so the equality could still fail the whole read and leave
   * every dropdown empty. It would also change the read shape for every caller
   * at once. See `./referencePicker` and `docs/FIRESTORE-INDEXES.md`.
   */
  override async listActive(options?: {
    pageSize?: number;
    cursor?: unknown;
    search?: string;
    searchField?: string;
    orderByField?: string;
    includeInactive?: boolean;
  }) {
    // Literal on purpose: the index guard reads the shape from here.
    const constraints: QueryConstraint[] = [where('deletedAt', '==', null)];
    if (options?.search && options?.searchField) {
      constraints.push(
        where(options.searchField, '>=', options.search),
        where(options.searchField, '<=', options.search + '\uf8ff'),
      );
    }
    const page = await this.queryPaginated({
      constraints,
      orderByField: options?.orderByField ?? 'name',
      limitCount: options?.pageSize ?? 20,
      cursor: options?.cursor,
    });
    if (options?.includeInactive) return page;
    return { ...page, data: page.data.filter(isSelectableReference) as T[] };
  }

  /**
   * Every selectable row, in one capped read.
   *
   * Previously `where('deletedAt','==',null) + where('isActive','==',true)`
   * with no orderBy — two equality fields, i.e. a `(deletedAt, isActive)`
   * composite that is not deployed, so this returned nothing at all. It now
   * rides the deployed picker shape. It is still a bounded read: callers that
   * must label a row outside the page resolve it by id (see
   * `useSelectedReference`).
   */
  override async getAllActive() {
    const page = await this.listForPicker({ limit: REFERENCE_PICKER_MAX_LIMIT });
    return page.data;
  }

  override async createWithAudit(
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<T> {
    await this.assertCanWrite();
    const ref = doc(this.getCollectionRef());
    await runBusinessTransaction({
      operation: async (ctx) => {
        await this.validateCreateData(data, ctx);
        ctx.set(ref, {
          ...withRequiredDefaults(data),
          deletedAt: null,
        });
        return ref.id;
      },
      audit: {
        action: 'create',
        resource: this.collectionName,
        resourceId: (result) => result,
        metadata: { data },
        userId,
        userEmail,
      },
    });

    const result = await this.getById(ref.id);
    return result ?? ({ id: ref.id, ...data, deletedAt: null } as unknown as T);
  }

  override async softDeleteWithAudit(
    id: string,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    await super.softDeleteWithAudit(id, userId, userEmail);
  }

  override async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) {
          throw new Error(`${this.entityLabel} not found: ${id}`);
        }
        const before = { id: snapshot.id, ...snapshot.data() } as T;
        const mutableData = editableMasterData(before, data);
        const after = { ...before, ...mutableData } as T;
        await this.validateUpdateData(id, before, after, mutableData, ctx);
        const afterData = { ...mutableData, updatedBy: userId, updatedAt: serverTimestamp() };
        ctx.update(ref, afterData);
        return { before, after: afterData };
      },
      audit: {
        action: 'update',
        resource: this.collectionName,
        resourceId: id,
        metadata: ({ before, after }) => ({ before, after }),
        userId,
        userEmail,
      },
    });
  }

  /**
   * Activate or deactivate a master-data record.
   *
   * Why this exists next to `updateWithAudit`: that one deliberately STRIPS a
   * reactivation from a routine edit (`editableMasterData` drops
   * `isActive: true` when the record was inactive), so an inactive record could
   * never come back through the normal form. That guard is right — a stale edit
   * must not silently revive a record — but it left no way at all to reverse a
   * deactivation. This is the explicit, audited path for the status change, and
   * it is the only one that writes `isActive`.
   *
   * Subclasses can veto a direction through `validateActiveChange` (a product
   * cannot be reactivated while its category is inactive).
   */
  async setActive(
    id: string,
    isActive: boolean,
    _userId: string,
    _userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) {
          throw new Error(`${this.entityLabel} not found: ${id}`);
        }
        const before = { id: snapshot.id, ...snapshot.data() } as T;
        const previous = (before as { isActive?: boolean }).isActive === true;
        // Idempotent: a second click (or a retry) is a no-op, not a second
        // audit. The audit is written from inside the operation for exactly
        // that reason — the `audit` option of the transaction is unconditional.
        if (previous === isActive) return;
        const after = { ...before, isActive } as T;
        await this.validateActiveChange(id, before, after, ctx);
        ctx.update(ref, { isActive, updatedBy: ctx.userId, updatedAt: serverTimestamp() });
        ctx.addAuditEntry(
          isActive ? 'activate' : 'deactivate',
          this.collectionName,
          id,
          { before: { isActive: previous }, after: { isActive } },
        );
      },
    });
  }

  /** Hook for subclasses: refuse an activation whose references are not usable. */
  protected async validateActiveChange(
    _id: string,
    _before: T,
    _after: T,
    _ctx: TransactionContext,
  ): Promise<void> {
    return;
  }
}

export abstract class CodedMasterDataService<T extends { id: string; code: string }> extends MasterDataService<T> {
  protected abstract readonly codeLabel: string;

  async getByCode(code: string): Promise<T | null> {
    const normalizedCode = normalizeMasterCode(code, this.codeLabel);
    const deterministic = await this.getById(normalizedCode);
    if (deterministic) return deterministic;

    const exact = await this.query({
      constraints: [where('code', '==', normalizedCode)],
      limitCount: 1,
    });
    if (exact.length > 0) return exact[0] ?? null;

    const records = await this.getAll();
    return records.find((record) => this.normalizedStoredCode(record.code) === normalizedCode) ?? null;
  }

  private normalizedStoredCode(value: unknown): string | null {
    if (typeof value !== 'string' || value.trim().length === 0) return null;
    return value.trim().toUpperCase();
  }

  private async assertCodeAvailable(code: string): Promise<void> {
    const existing = await this.getByCode(code);
    if (existing) {
      throw new Error(codeTakenMessage(this.codeLabel, code));
    }
  }

  /**
   * Create a coded master-data record.
   *
   * `ctx` joins the write to a CALLER'S transaction (used by CRM conversion so
   * the customer and the lead link commit together). When it is given, the
   * caller owns the audit entry and the write commits or rolls back with its
   * operation; the default path is unchanged.
   */
  override async createWithAudit(
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
    ctx?: TransactionContext,
  ): Promise<T> {
    await this.assertCanWrite();
    const code = normalizeMasterCode(data.code, this.codeLabel);
    await this.assertCodeAvailable(code);

    const write = async (tx: TransactionContext): Promise<T> => {
      const ref = tx.docRef(this.collectionName, code);
      const existing = await tx.get(ref);
      if (existing.exists()) {
        throw new Error(codeTakenMessage(this.codeLabel, code));
      }
      await this.validateCreateData(data, tx);
      const payload = {
        ...withRequiredDefaults(data),
        code,
        deletedAt: null,
      };
      tx.set(ref, payload);
      return { id: code, ...payload } as unknown as T;
    };

    if (ctx) return write(ctx);

    await runBusinessTransaction({
      operation: write,
      audit: {
        action: 'create',
        resource: this.collectionName,
        resourceId: () => code,
        metadata: { data: { ...data, code } },
        userId,
        userEmail,
      },
    });

    const result = await this.getById(code);
    return result ?? ({ id: code, ...data, code, deletedAt: null } as unknown as T);
  }

  override async updateWithAudit(
    id: string,
    data: Record<string, unknown>,
    userId: string,
    userEmail: string,
  ): Promise<void> {
    await this.assertCanWrite();
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snapshot = await ctx.get(ref);
        if (!snapshot.exists()) {
          throw new Error(`${this.entityLabel} not found: ${id}`);
        }
        const before = { id: snapshot.id, ...snapshot.data() } as T;
        if (Object.prototype.hasOwnProperty.call(data, 'code')) {
          const requestedCode = normalizeMasterCode(data.code, this.codeLabel);
          const currentCode = this.normalizedStoredCode(before.code);
          if (requestedCode !== currentCode) {
            throw new Error(`${this.codeLabel} code cannot be changed`);
          }
        }
        const mutableData = editableMasterData(before, data);
        delete mutableData.code;
        const after = { ...before, ...mutableData } as T;
        await this.validateUpdateData(id, before, after, mutableData, ctx);
        const afterData = { ...mutableData, updatedBy: userId, updatedAt: serverTimestamp() };
        ctx.update(ref, afterData);
        return { before, after: afterData };
      },
      audit: {
        action: 'update',
        resource: this.collectionName,
        resourceId: id,
        metadata: ({ before, after }) => ({ before, after }),
        userId,
        userEmail,
      },
    });
  }
}
