/**
 * CRM leads.
 *
 * The funnel's first stage, kept deliberately separate from `customers`:
 * a lead is a prospect that may never buy, while `customers` is master data
 * that invoices, orders and credit limits point at. The only bridge is
 * `convertToCustomer`, which creates the customer through its own service and
 * links it back on the lead, so the two can never drift and a second conversion
 * is refused.
 */
import { where, serverTimestamp, Timestamp } from 'firebase/firestore';
import { BaseEntityService } from './BaseEntityService';
import type { PaginatedResult } from './BaseService';
import { AuthorizationService } from './AuthorizationService';
import { runBusinessTransaction } from './TransactionContext';
import { customersService } from './CustomersService';
import { COLLECTIONS } from '../constants/collections';
import { Permissions } from '../constants/permissions';
import { LEAD_TRANSITIONS, LEAD_STATUSES, type CrmLead, type CrmLeadCreate, type CrmLeadListParams, type CrmLeadUpdate, type LeadStatus } from '../types/firebase/crm_leads';

/** Statuses from which a lead may be turned into a customer. */
const CONVERTIBLE: readonly LeadStatus[] = ['qualified', 'proposal'];

export interface LeadActor {
  userId: string;
  userEmail: string;
}

export interface CustomerAddress {
  line1: string;
  city: string;
  country: string;
}

export class CrmLeadService extends BaseEntityService<CrmLead> {
  constructor() {
    super(COLLECTIONS.CRM_LEADS);
  }

  /**
   * One page of leads, newest first.
   *
   * The filter is applied in the browser on purpose: a `status` equality plus
   * `orderBy(createdAt)` needs a composite index that is not deployed, and an
   * undeployed index fails the WHOLE read (see `docs/FIRESTORE-INDEXES.md`).
   * Only `deletedAt == null` is a server constraint, which every collection
   * indexes automatically. The lead count is small by nature.
   */
  async listLeads(params: CrmLeadListParams = {}): Promise<PaginatedResult<CrmLead>> {
    await AuthorizationService.requirePermission(Permissions.SALES_READ);
    const page = await this.queryPaginated({
      constraints: [where('deletedAt', '==', null)],
      limitCount: params.limit ?? 50,
      cursor: params.cursor,
    });
    const term = params.search?.trim().toLowerCase();
    const data = page.data
      .filter((lead) => !params.status || lead.status === params.status)
      .filter((lead) => !term
        || lead.name.toLowerCase().includes(term)
        || lead.company.toLowerCase().includes(term)
        || lead.phone.includes(term))
      .sort((a, b) => {
        const time = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : v instanceof Date ? v.getTime() : 0);
        return time(b.createdAt) - time(a.createdAt);
      });
    return { ...page, data };
  }

  async createLead(data: CrmLeadCreate, actor: LeadActor): Promise<CrmLead> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    if (!data.name?.trim()) throw new Error('اسم العميل المحتمل مطلوب');
    if (!data.company?.trim()) throw new Error('اسم الشركة مطلوب');
    if (!data.phone?.trim()) throw new Error('رقم الهاتف مطلوب');

    const ref = this.getDocRef(crypto.randomUUID());
    await runBusinessTransaction({
      operation: async (ctx) => {
        ctx.set(ref, {
          id: ref.id,
          name: data.name.trim(),
          company: data.company.trim(),
          phone: data.phone.trim(),
          email: data.email?.trim(),
          source: data.source ?? 'manual',
          status: 'new' as LeadStatus,
          estimatedValue: data.estimatedValue,
          ownerId: data.ownerId ?? actor.userId,
          ownerName: data.ownerName,
          notes: data.notes,
          deletedAt: null,
        } as unknown as CrmLead);
        return ref.id;
      },
      audit: {
        action: 'create',
        resource: COLLECTIONS.CRM_LEADS,
        resourceId: ref.id,
        metadata: { company: data.company, phone: data.phone },
        userId: actor.userId,
        userEmail: actor.userEmail,
      },
    });

    const created = await this.getById(ref.id);
    if (!created) throw new Error('تعذّر قراءة العميل المحتمل بعد إنشائه');
    return created;
  }

  async updateLead(id: string, data: CrmLeadUpdate, actor: LeadActor): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snap = await ctx.get(ref);
        const current = snap.data() as CrmLead | undefined;
        if (!current) throw new Error('العميل المحتمل غير موجود');
        // Status has its own transition-checked path; accepting it here would
        // let an edit bypass the funnel rules.
        const fields: Record<string, unknown> = { ...data };
        delete fields.status;
        ctx.update(ref, { ...fields, updatedAt: serverTimestamp(), updatedBy: ctx.userId });
        return current;
      },
      audit: {
        action: 'update',
        resource: COLLECTIONS.CRM_LEADS,
        resourceId: id,
        metadata: { fields: Object.keys(data) },
        userId: actor.userId,
        userEmail: actor.userEmail,
      },
    });
  }

  /** Move a lead along the funnel, refusing an illegal jump. */
  async changeStatus(id: string, status: LeadStatus, actor: LeadActor): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    if (!LEAD_STATUSES.includes(status)) throw new Error(`حالة غير معروفة: ${status}`);
    if (status === 'won') {
      throw new Error('لا يمكن تعيين «فاز» مباشرة — استخدم تحويل إلى عميل');
    }

    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snap = await ctx.get(ref);
        const current = snap.data() as CrmLead | undefined;
        if (!current) throw new Error('العميل المحتمل غير موجود');
        const allowed = LEAD_TRANSITIONS[current.status] ?? [];
        if (!allowed.includes(status)) {
          throw new Error(`انتقال غير مسموح: من ${current.status} إلى ${status}`);
        }
        ctx.update(ref, { status, updatedAt: serverTimestamp(), updatedBy: ctx.userId });
        return { from: current.status };
      },
      audit: {
        action: 'change_status',
        resource: COLLECTIONS.CRM_LEADS,
        resourceId: id,
        metadata: ({ from }) => ({ from, to: status }),
        userId: actor.userId,
        userEmail: actor.userEmail,
      },
    });
  }

  /**
   * Turn a lead into a customer.
   *
   * Two services are involved, so the address is an explicit parameter rather
   * than something invented here: `customers` requires a real address, and a
   * placeholder would quietly become master data that invoices print.
   *
   * The customer is created first; if linking the lead back then fails, the
   * customer exists and the lead is untouched, and a retry is refused by the
   * customer's code uniqueness rather than silently creating a duplicate.
   * `customerId` on the lead is what makes the whole thing idempotent.
   */
  async convertToCustomer(
    id: string,
    actor: LeadActor,
    address: CustomerAddress,
  ): Promise<{ customerId: string; customerName: string }> {
    await AuthorizationService.requireAllPermissions([Permissions.SALES_WRITE, Permissions.CUSTOMERS_WRITE]);

    const lead = await this.getById(id);
    if (!lead) throw new Error('العميل المحتمل غير موجود');
    if (lead.customerId) throw new Error('تم تحويل هذا العميل المحتمل مسبقاً');
    if (!CONVERTIBLE.includes(lead.status)) {
      throw new Error(`لا يمكن التحويل من الحالة ${lead.status} — يجب أن يكون مؤهلاً أو في مرحلة العرض`);
    }
    if (!address.line1?.trim() || !address.city?.trim() || !address.country?.trim()) {
      throw new Error('عنوان العميل (السطر، المدينة، الدولة) مطلوب لإتمام التحويل');
    }

    const code = `CUST-${lead.phone.replace(/\D/g, '').slice(-8) || id.slice(0, 8).toUpperCase()}`;
    const customer = await customersService.createWithAudit({
      code,
      name: lead.company || lead.name,
      contactPerson: lead.name,
      email: lead.email ?? '',
      phone: lead.phone,
      address: {
        line1: address.line1.trim(),
        city: address.city.trim(),
        country: address.country.trim(),
      },
      ...(lead.notes ? { notes: lead.notes } : {}),
    }, actor.userId, actor.userEmail);

    const customerId = (customer as { id: string }).id;
    const customerName = (customer as { name: string }).name;

    const ref = this.getDocRef(id);
    await runBusinessTransaction({
      operation: async (ctx) => {
        const snap = await ctx.get(ref);
        if (!snap.exists()) throw new Error('العميل المحتمل غير موجود');
        ctx.update(ref, {
          status: 'won' as LeadStatus,
          customerId,
          customerName,
          convertedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: ctx.userId,
        });
      },
      audit: {
        action: 'convert_to_customer',
        resource: COLLECTIONS.CRM_LEADS,
        resourceId: id,
        metadata: { customerId, customerName },
        userId: actor.userId,
        userEmail: actor.userEmail,
      },
    });

    return { customerId, customerName };
  }

  /** Soft delete, guarded by the same write permission as every other change. */
  override async softDeleteWithAudit(id: string, userId: string, userEmail: string): Promise<void> {
    await AuthorizationService.requirePermission(Permissions.SALES_WRITE);
    await super.softDeleteWithAudit(id, userId, userEmail);
  }
}

/** The plain service handle used by the page for reference reads. */
export const crmLeadService = new CrmLeadService();

/** Arabic labels, in funnel order, for the status filter and badges. */
export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'جديد',
  contacted: 'تم التواصل',
  qualified: 'مؤهل',
  proposal: 'عرض سعر',
  won: 'فاز (عميل)',
  lost: 'خسران',
};

export const leadStatusOptions = LEAD_STATUSES.map((status) => ({
  value: status,
  label: LEAD_STATUS_LABELS[status],
}));
