# ElHAMD ERP — Operations Guide for Business Users

**For:** factory management, accountants, storekeepers, HR staff, supervisors.
**No technical knowledge needed.** Every screen name is written in Arabic exactly
as it appears in the app, so you can find it in the sidebar.

---

## Contents

1. [The big picture](#1-the-big-picture)
2. [Who can do what](#2-who-can-do-what)
3. [The 11 modules and what each one does](#3-the-11-modules-and-what-each-one-does)
4. [How the modules connect — the money flow](#4-how-the-modules-connect--the-money-flow)
5. [Module-by-module: what you can do and what it causes](#5-module-by-module-what-you-can-do-and-what-it-causes)
6. [Major flows, step by step (with diagrams)](#6-major-flows-step-by-step)
7. [Dependencies — what must happen first](#7-dependencies--what-must-happen-first)
8. [Things that block each other](#8-things-that-block-each-other)
9. [Your first week: a suggested order of work](#9-your-first-week-a-suggested-order-of-work)
10. [Glossary](#10-glossary)

---

## 1. The big picture

The system is built around one idea: **nothing is a free-floating number.**

When goods arrive, you don't just type "we got 50 pieces" — the system increases
stock, writes a movement record, links it to the purchase order it came from, and
updates the accounts. When you sell something, stock falls and a customer becomes
a debtor. When you pay a worker, the money leaves and the accounts show it.

```
                    ┌──────────────────────┐
                    │   SUPPLIERS          │
                    │   CUSTOMERS          │   ← who we buy from / sell to
                    └──────────┬───────────┘
                               │
        ┌──────────────────────┼──────────────────────┐
        │                      │                      │
   ┌────▼─────┐          ┌─────▼──────┐         ┌─────▼──────┐
   │ BUYING   │          │  MAKING    │         │  SELLING   │
   │          │          │            │         │            │
   │Request   │          │Recipes(BOM)│         │Quote       │
   │Purchase  │          │Production  │         │Sales order │
   │Order     │          │order       │         │Delivery    │
   │Goods     │          │            │         │            │
   │received  │          │            │         │            │
   └────┬─────┘          └─────┬──────┘         └─────┬──────┘
        │                      │                      │
        └──────────────────────┼──────────────────────┘
                               │
                    ┌──────────▼───────────┐
                    │      INVENTORY       │  ← what we actually hold
                    │  (one source of truth)│
                    └──────────┬───────────┘
                               │
                    ┌──────────▼───────────┐
                    │     ACCOUNTING       │  ← what it all cost & earned
                    │ invoices, payments,  │
                    │ journals, reports    │
                    └──────────────────────┘
```

**The most important idea:** inventory is the hub. Almost every other module
either puts things into stock or takes them out. And accounting is the record of
every movement, automatically created for you.

### Three independent chains that all meet in Accounting

| Chain | The journey |
|---|---|
| **Buying** | Request → Purchase Order → Goods Received → Supplier Invoice → Payment |
| **Making** | Recipe (BOM) → Production Order → consume components → produce finished goods |
| **Selling** | Quotation → Sales Order → Delivery → Customer Invoice → Payment |

---

## 2. Who can do what

Permissions are grouped into three kinds per area:

| Word | Meaning in plain language |
|---|---|
| **قراءة / Read** | You can look at it |
| **كتابة / Write** | You can create and edit it |
| **اعتماد / Approve** | You can give final sign-off — the step that moves real money or goods |

**The approve step is deliberately a separate job.** Whoever *prepares* a document
can never be the person who *approves* it. This is not a technicality — it's how
you stop one person from quietly buying and paying for something on their own
authority.

### The standard roles

| Role | What it's for |
|---|---|
| **Owner** | The boss. Sees everything, can do everything, including defining new roles. |
| **Admin** | Full access to all modules including HR and role management. |
| **Manager** | Runs the factory day to day. Approves purchases, production, sales, and payroll. Cannot delete. |
| **Viewer** | Read-only. Good for a consultant or a family member checking figures. |
| **Inventory Clerk** | Stock only. No purchasing, no selling, no HR. |
| **Procurement Officer** | The full buying chain including approvals. |
| **Production Supervisor** | Recipes, routings, production orders, work centres. |
| **Sales Rep** | Quotes, sales orders, deliveries, customers. |

### Who can see salaries

This matters more than it sounds:

| Role | Can read salaries? |
|---|---|
| Owner, Admin, Manager | **Yes** |
| Viewer | **Yes** (read-only) |
| Inventory Clerk, Procurement Officer, Production Supervisor, Sales Rep | **No — nothing at all** |

### Who can approve payroll

Two separate permissions, and they are deliberately not the same:

- **hr:write** — prepares the payroll run and adjusts individual payslips
- **hr:approve** — the final sign-off that releases the money and posts the accounting entry

The same split exists for purchases (procurement:write / procurement:approve),
production (production:write / production:approve) and sales (sales:write /
sales:approve).

---

## 3. The 11 modules and what each one does

| Module | Screen | In one sentence |
|---|---|---|
| **البيانات الأساسية** | `/master-data/*` | The reference lists everything else depends on: products, suppliers, customers, warehouses, locations, categories. |
| **المشتريات** | `/procurement/*` | Buying: request → order → receive. |
| **المخزون** | `/inventory/*` | What you hold, where, and every movement in and out. |
| **الإنتاج** | `/production/*` | Recipes (BOMs), routings, production orders, and the MRP planner. |
| **الجودة** | `/quality/*` | Inspections, non-conformance reports (NCR), corrective actions (CAPA). |
| **الأصول والصيانة** | `/assets/*` | Equipment, spare parts, maintenance plans, work orders, depreciation. |
| **المبيعات** | `/sales/*` | Quotes, sales orders, deliveries. |
| **المحاسبة** | `/accounting/*` | Chart of accounts, journals, invoices, payments, aging, financial reports, fiscal periods. |
| **الموارد البشرية** | `/hr/*` | **New.** Employees, daily attendance, payroll runs. |
| **المستندات** | `/documents` | Attach files (invoices, contracts, photos) to any record. |
| **التقارير** | `/reports` | Read-only views across the factory with CSV export. |
| **الإعدادات** | `/settings/*` | Company details, currency, users, roles, audit log. |

---

## 4. How the modules connect — the money flow

### Diagram: one euro from a supplier to the bank

```
 SUPPLIER INVOICE arrives
            │
            ▼
 ┌────────────────────────────────┐
 │  Invoices become "posted"       │  Accounting checks: did we really
 │  (posted)                      │  receive this much? 3-way match:
 │                                │   PO + Goods Receipt + Invoice
 └───────────────┬────────────────┘
                 │  automatically
                 ▼
 ┌────────────────────────────────┐
 │  JOURNAL ENTRY (posted)        │  Dr Purchases  10,000
 │  A permanent double-entry      │      Cr Suppliers   10,000
 │  record. Cannot be edited.     │  ← the accounting module created
 └───────────────┬────────────────┘    this for you
                 │
                 ▼
 ┌────────────────────────────────┐
 │  PAYMENT                      │  Dr Suppliers   10,000
 │  You record paying them        │      Cr Bank        10,000
 └────────────────────────────────┘
```

**Key point for non-technical users:** you never "post to the ledger" yourself.
You record the *business event* (invoice received, payment made) and the system
writes the accounting entries. The accounting screen exists so you can **check**
that it did the right thing — not to do bookkeeping by hand.

### Diagram: the same stock item's journey

```
      Purchase                    Production                      Sale
         │                            │                             │
         ▼                            ▼                             ▼
  ┌─────────────┐              ┌──────────────┐             ┌─────────────┐
  │ Goods       │              │ consume 2    │             │ Delivery    │
  │ Received    │─────────────▶│ steel sheet  │────────────▶│ completed   │
  │ +50 sheets  │              │ +1 labour    │             │ −1 cabinet  │
  └─────────────┘              │ = 1 cabinet  │             └─────────────┘
         │                       └──────────────┘                    │
         │  Dr Inventory                │  Dr WIP                    │
         │      Cr Payables             │      Cr Inventory          │
         ▼                             ▼                            ▼
   (accounting)                  (accounting)              Dr Receivables
                                                            Cr Revenue
                                                          Dr COGS
                                                               Cr Inventory
```

Notice the middle step: a **finished cabinet never existed in stock**. It was
*created* by consuming raw material and labour. That is why a **Recipe (BOM)**
must exist before any production order can be started.

---

## 5. Module-by-module: what you can do and what it causes

### 5.1 Basic Data (البيانات الأساسية)

**What you do:** maintain the lists everything else points at.

| List | Why it matters |
|---|---|
| **Products** | What you make or buy. Needed by production, sales, MRP. |
| **Suppliers** | Who you buy from. Needed by purchasing and invoices. |
| **Customers** | Who you sell to. Needed by quotations, orders, deliveries. |
| **Warehouses** | Where stock lives. Every stock figure belongs to one. |
| **Locations** | Bins/shelves inside a warehouse. Optional detail. |
| **Categories** | Grouping for products. |

**What it causes:** nothing moves on its own. This module is pure setup. But
**you cannot create a purchase order without a supplier**, and you cannot sell
without a product. Empty master data blocks the whole factory.

> **Watch out:** a supplier with open purchase orders or unpaid invoices cannot
> be deleted. You must close those first — the system refuses to delete a record
> that other documents still point at.

---

### 5.2 Procurement (المشتريات) — the buying chain

**Three stages, and you cannot skip one.**

```
 ① REQUEST                 ② ORDER                  ③ RECEIVE
 ┌──────────────┐        ┌──────────────┐         ┌──────────────────┐
 │  draft       │        │  draft       │         │  draft           │
 │    ↓ submit  │        │    ↓ approve │         │    ↓ post        │
 │  submitted   │        │  approved    │         │  posted ✓ FINAL  │
 │    ↓         │        │    ↓ send    │         └──────────────────┘
 │  approved    │        │  sent        │                  │
 │  or rejected │        │    ↓         │                  │ auto
 └──────────────┘        │  completed   │◀─────────────────┘ closes PO
                          │  or cancelled│                  when fully
                          └──────────────┘                  received
```

| You do | What the system does elsewhere |
|---|---|
| **Submit a request** | Nothing yet. It's a wish. |
| **Approve a request** | Now an order can be made from it. |
| **Send a PO to the supplier** | The PO is now "out" — it can receive goods. |
| **Post a goods receipt** | **① Stock goes UP.** ② Movements recorded. ③ PO auto-closes to *completed* or *partially_received*. ④ Accounting entry created. ⑤ If the product is quality-controlled, stock is marked for inspection. |
| **Cancel an order** | Only before it's completed. |

**The most important automatic behaviour:** posting a goods receipt **advances
the PO for you**. You never manually close a purchase order. If every ordered
item is fully received, it becomes `completed`. If some items remain, it becomes
`partially_received` and you can receive more later.

**Guard rails:**
- You cannot approve your own request or your own order.
- You cannot receive goods against a PO that isn't `sent`.
- A posted goods receipt is **final**. To fix a mistake you record a
  *purchase return*, not an edit.

---

### 5.3 المخزون (Inventory)

**What it does:** keeps the single running count of everything, per product per
warehouse. **Nothing else in the system is allowed to change stock** — purchases,
production and deliveries all go through here.

| Movement | Increases or decreases | Triggered by |
|---|---|---|
| `in` (وارد) | + | Goods received, production output |
| `out` (صادر) | − | Delivery to customer, material issued to production |
| `adjustment` (تعديل) | set to a number | Stocktake — corrects the count to reality |
| `transfer_in` / `transfer_out` | − then + | Moving between warehouses (both sides move together) |

**Transfers need both steps.** You approve a transfer, then complete it. Until
completion, the stock is *reserved* — visible as promised but not yet moved.

---

### 5.4 الإنتاج (Production) — making things

```
 ① RECIPE (BOM)              ② PRODUCTION ORDER            ③ FINISH
 ┌──────────────┐          ┌──────────────────────┐      ┌────────────────┐
 │  draft       │          │  pending             │      │                │
 │    ↓ activate│          │    ↓ approve         │      │  consumes      │
 │  active  ◀───┼── ONLY   │  approved            │      │  components     │
 │              │  ONE per │    ↓ start            │      │  produces      │
 │  (archive to │  product │  processing          │      │  finished      │
 │   replace)   │          │    ↓ complete        │      │  goods         │
 └──────────────┘          │  completed ✓         │      └────────────────┘
                           └──────────────────────┘
```

**The critical dependency:** you cannot start a production order without an
**active recipe** for that product. The recipe is what tells the system what to
consume.

**When you complete production, in one single all-or-nothing step:**
1. Checks every component is actually in stock (fails the whole thing if not)
2. **Reduces** each component's stock, including the waste percentage
3. **Increases** the finished product's stock
4. Writes movement records linking back to this production order
5. Calculates the actual production cost and records any variance
6. Posts the accounting entries (material in → work in progress → finished goods)

Because it is one step, **production either completes fully or not at all**. You
will never end up with finished goods made from parts that were never issued.

**The MRP planner** answers "what should I buy?". Run it, and it:
- Reads all open production orders and explodes their recipes
- Subtracts what's already in stock and what's already promised
- Suggests order quantities **plus a 10% safety buffer**
- Gives you a suggested order date based on a 14-day lead time
- Lets you convert a suggestion straight into a purchase requisition

---

### 5.5 الجودة (Quality) — inspections and problems

| Document | What it's for | Effect on other modules |
|---|---|---|
| **Inspection** (فحص) | Checking a batch | If a product is quality-controlled, incoming stock is held until it passes. **Only `passed` stock is sellable.** |
| **NCR** (تقرير عدم مطابقة) | Something is wrong | Records the problem, the cause, the affected quantity, and the decision. |
| **CAPA** (إجراء تصحيحي) | The fix | A to-do list of corrective actions with verification. Links back to the NCR. |

**The loop that matters:** a failed inspection → NCR → CAPA → verify the fix
worked. If verification fails, the CAPA returns to `open` rather than being
quietly closed.

---

### 5.6 الأصول والصيانة (Assets & Maintenance)

| What | Effect |
|---|---|
| **Asset** (أصل) | A piece of equipment with a book value and a useful life. |
| **Maintenance plan** (خطة صيانة وقائية) | Schedules preventive work and **auto-creates the work order** when due. |
| **Work order** (أمر عمل) | The actual job. Repair or preventive. |
| **Spare parts** (قطع الغيار) | Stock items consumed by repairs. Using one reduces its stock. |
| **Depreciation** (الإهلاك) | Each month posts the monthly loss of asset value to the accounts. |

**Dependency:** a depreciation run **claims the accounting period**. Once a
period has been depreciated, it cannot be depreciated again until that run is
reversed. This prevents silently depreciating the same month twice.

---

### 5.7 المبيعات (Sales) — the selling chain

```
 ① QUOTATION         ② SALES ORDER          ③ DELIVERY
 ┌──────────────┐   ┌──────────────────┐    ┌──────────────────┐
 │  draft       │   │  pending         │    │  pending         │
 │    ↓         │   │    ↓ confirm     │    │    ↓ complete    │
 │  approved    │   │  approved        │    │  completed       │
 └──────────────┘   │  ★ STOCK RESERVED│    │  ★ STOCK LEAVES  │
        │           │    ↓ cancel      │    └──────────────────┘
        │ convert   │  cancelled       │            │
        └──────────▶│  (releases       │            │ auto-completes
      (one click)   │   reservation)   │            │ the sales order
                    └──────────────────┘            │
```

**Two automatic effects to understand:**

1. **Confirming a sales order reserves stock.** The goods are promised to that
   customer — you can't sell them twice, and they won't appear as freely
   available to MRP.
2. **Cancelling an approved order releases the reservation** automatically. You
   don't manually free up stock.

**You cannot confirm your own sales order** — same separation as everywhere else.

---

### 5.8 المحاسبة (Accounting)

**What you do here:** mostly *check* and *record money*. The system creates
journal entries for you from business events.

| Screen | What it's for |
|---|---|
| **دليل الحسابات** (Chart of accounts) | The list of every account and what it's for. Custom accounts can be added. |
| **القيود** (Journal entries) | The permanent record. Posted entries **cannot be edited or deleted** — only reversed. |
| **فواتير الموردين** (Supplier invoices) | Bills you received. Posting one posts the accounting entry. |
| **فواتير العملاء** (Customer invoices) | Bills you issued. |
| **المدفوعات** (Payments) | Money in and out. Can be applied part-by-part to invoices. |
| ** aging (أعمار الديون)** | Who owes you, and for how long. Bucketed: current, 1-30, 31-60, 61-90, 90+ days. |
| **الفترات المحاسبية** (Fiscal periods) | Months you can post into. |
| **التقارير المالية** | Trial balance, balance sheet, income statement, cash flow, inventory valuation. |

**Reversal, not deletion.** A posted journal entry that turns out wrong is
*reversed* by a new opposite entry. Both stay in the record forever. This is why
your accountant can trust the history.

**Fiscal periods lock.** A month must be **open** before anything can be posted
into it. Once you **close** a period, nothing more can be posted into that month
— which is exactly what you want when the books are signed off. You can reopen,
but a period with a closing entry cannot be reopened at all.

**FX.** If you buy or sell in a currency other than your base currency, the
invoice records both the transaction rate and any unrealized difference, so the
books stay accurate even if the rate moves before you settle.

---

### 5.9 الموارد البشرية (HR) — employees, attendance, payroll *(new)*

#### Employees — `/hr/employees`

| Field | Notes |
|---|---|
| **حساب الدخول** (Login account) | **Every employee must have one.** It cannot be changed later. |
| **الراتب الأساسي** (Basic salary) | The base. |
| **بدل السكن / النقل / بدلات أخرى** | Housing, transport, other allowances. |
| **الحالة** (Status) | On the payroll (`على رأس العمل`, `في إجازة`) or not (`غير نشط`, `منتهي الخدمة`). |
| **مركز التكلفة** (Cost centre) | Optional — lets you see payroll cost per department. |

**Why a login is mandatory:** a payslip has to be traceable to a real, signed-in
person. An employee record with no identity behind it could never be reconciled.

**Why you terminate rather than delete:** an employee's payslip history must stay
resolvable. Deleting them would break past payroll reports. So you set the status
to `منتهي الخدمة` with an end date, and the record stays.

#### Attendance — `/hr/attendance`

Pick a date, set each employee's state, save.

| Status | Meaning |
|---|---|
| `حاضر` | Present |
| `غائب` | Absent |
| `إجازة` | On leave (paid) |
| `عطلة` | Holiday (paid) |

**Two behaviours worth knowing:**

- **Re-saving a day corrects it, it doesn't duplicate it.** Each employee-day is
  one record. Enter Friday, then fix it to Thursday by mistake? Re-saving
  overwrites; you never get two conflicting entries for the same person on the
  same day.
- **No attendance record means paid in full.** The system does not assume
  absence. If you want someone unpaid for a day, you record it.

**A missing attendance day is never a deduction by default.** Whether absence
costs the employee pay is your decision, made once in Accounting Settings
(‏`خصم أيام الغياب من الراتب`). When enabled, the deduction is calculated from
the **basic** salary, not the total — because a housing allowance isn't earned
per day worked.

#### Payroll runs — `/hr/payroll`

```
 ① CHOOSE PERIOD + DATE      ② REVIEW              ③ APPROVE
 ┌────────────────┐        ┌──────────────┐      ┌──────────────────┐
 │  Which month?  │───────▶│  Every       │      │  Money moves.    │
 │  Pay date?     │        │  payslip     │─────▶│  Accounting entry│
 └────────────────┘        │  listed      │      │  posted.         │
                           │              │      │  FROZEN.         │
                           │ - edit any   │      └──────────────────┘
                           │   deduction  │
                           │ - recalculate│
                           └──────────────┘
```

| Stage | Who | What happens |
|---|---|---|
| **Create draft** | hr:write | One payslip per eligible employee, absences pulled from attendance. |
| **Adjust** | hr:write | Extra deduction or bonus per person. **Resets when you recalculate.** |
| **Recalculate** | hr:write | Re-reads current salaries and attendance. **Discards your manual adjustments**, drops anyone who has left, ADDS anyone hired since the draft, and keeps each payslip's salary-expense account. |
| **Approve** | hr:approve | **Irreversible.** Posts the accounting entry. |

**Why approval is final:** the moment you approve, money has been promised and an
accounting entry exists. Editing the payslips afterwards would make the payslips
disagree with the accounts. So the system freezes them. If something was wrong,
the posted entry must be reversed in accounting first; the app refuses a second
approved run for the same period, so a re-run is a deliberate accounting
correction, not an edit.

#### The payroll accounting entry

```
   الرواتب والأجور      (5300 Salary expense)   10,000
   مصروفات التشغيل       (5200 Benefits, optional) 500   ← only if a rate is set
        الاستحقاقات      (2120 Payroll payable)   10,500
```

A note non-accountants often ask about: **the employee's own contribution is
credited to the liability, not expensed.** Withheld money was never the
company's cost — the company is just holding it for the employee. Only the
*employer's* share is a real additional cost, so only that is charged as an
expense.

**Paying the staff is a separate, explicit step.** HR records the liability
(رواتب مستحقة), then an approved run can be settled from the same page:
صرف الرواتب posts (مدين رواتب مستحقة / دائن النقدية أو البنك) and stamps the run
as paid. It cannot be paid twice, and a run whose payroll entry was reversed is
refused.

**Before the first payroll works**, someone with Admin access must fill in
Accounting Settings → الرواتب والموارد البشرية:

**Note on the payable account.** The standard chart has no dedicated
"salaries payable" account. The closest correct home is `2120` الاستحقاقات
(accruals) — it is a current liability and is what the money is: an amount the
company owes and has not yet paid. `2130` is **VAT payable**, so do not use it
for salaries. If your accountant prefers a separate account, add one under
`2100` الخصوم المتداولة in the Chart of Accounts screen first, then select it
here.

| Setting | Suggested |
|---|---|
| حساب مصروف الرواتب (Salary expense) | `5300` الرواتب والأجور |
| حساب رواتب مستحقة (Payroll payable) | `2120` الاستحقاقات ← **ask your accountant first** |
| حساب مزايا الموظفين (Benefits) — optional | `5200` مصروفات التشغيل |
| Employee / employer contribution % | **Your company's actual rates** |

**The system refuses to guess a statutory percentage.** If the rates are left
blank, the payslip shows a zero contribution line — which is honest and
visible — rather than a plausible-looking invented number.

**On screen names.** The three sidebar entries under الموارد البشرية are
الموظفون (employees), الحضور والانصراف (attendance) and كشوف الرواتب (payroll).

---

### 5.10 المستندات (Documents)

Attach a file to almost any record: an invoice scan, a contract, a photo of
damaged goods, an employee document.

**Dependency:** a file attached to a record can only be downloaded by someone who
has permission to read **both** the file *and* the record it's attached to. So a
`quality` attachment isn't visible to someone who only has document access.

---

## 6. Major flows, step by step

### Flow A — Buying something and paying for it

```
  1. REQUEST          Someone needs material
        │             طلب شراء → submitted
        ▼
  2. APPROVE          Manager signs off            ← cannot approve own
        │             Purchase requisition → approved
        ▼
  3. ORDER            Create PO from the request
        │             Purchase order: draft → approved → sent
        ▼
  4. RECEIVE          Goods arrive; count them
        │             Goods receipt → post
        │                    │
        │                    ├─▶ stock INCREASES
        │                    ├─▶ PO auto-closes (or → partially received)
        │                    ├─▶ accounting entry: Dr Inventory / Cr Payables
        │                    └─▶ if quality-controlled: stock held for inspection
        ▼
  5. INVOICE          Supplier sends the bill
        │             Supplier invoice → post
        │                    └─▶ accounting entry (matched to the receipt)
        ▼
  6. PAY              Pay the supplier
                      Payment → post
                             ├─▶ accounting entry: Dr Payables / Cr Bank
                             └─▶ invoice balance falls, may become fully paid
```

**The 3-way match.** Before an invoice posts, the system compares three things:
the **PO** (what you ordered), the **goods receipt** (what actually arrived), and
the **invoice** (what you're being billed). A mismatch is a warning sign worth
investigating.

---

### Flow B — Making a product

```
  SETUP (once)
     Recipe (BOM): 1 cabinet needs 2 steel sheets + 1 unit of labour
        │ activate   ← only ONE active recipe per product
        ▼
  ORDER    Production order → pending
        │ approve    ← cannot approve own
        ▼
  START    → processing
        │
        ▼
  COMPLETE (one atomic step)
        │
        ├─▶ CHECK: is there really 2 steel sheets in stock?
        │     NO → the whole thing fails. Nothing changes.
        │     YES ↓
        │
        ├─▶ steel sheets        −2   (plus waste %)
        ├─▶ labour              −1
        ├─▶ finished cabinets   +1
        ├─▶ movement records written, linked to this order
        ├─▶ production cost calculated; variance recorded
        └─▶ accounting entries posted
```

---

### Flow C — Selling something and getting paid

```
  1. QUOTE          Customer asks for a price
                    Quotation → convert to order (one click)
        ▼
  2. CONFIRM        Sales order → confirm
        │           ← ★ STOCK NOW RESERVED for this customer
        │           ← cannot confirm own order
        ▼
  3. DELIVER        Goods leave
        │           Delivery → complete
        │                  ├─▶ stock DECREASES
        │                  ├─▶ sales order auto-completes
        │                  └─▶ accounting: revenue + cost of sales + debtor
        ▼
  4. INVOICE        Bill the customer
                    Customer invoice → post
        ▼
  5. COLLECT        Customer pays
                    Payment → post
                           ├─▶ debtor balance falls
                           └─▶ bank increases
```

**If you cancel an approved order**, the reserved stock is released
automatically. You never free stock by hand.

---

### Flow D — The monthly payroll (new)

```
  SETUP (once, by Admin)
     Accounts + contribution rates in Accounting Settings
        │
        ▼
  1. RECORD ATTENDANCE   Every working day, /hr/attendance
        │                 (or leave it — a missing day means paid in full)
        ▼
  2. CREATE RUN          /hr/payroll, pick month + pay date
        │                ← absences pulled in automatically
        ▼
  3. REVIEW              Read each payslip
        │                adjust a deduction or bonus if needed
        │                recalculate if salaries changed
        ▼
  4. APPROVE             ← ★ MONEY MOVES + ACCOUNTING ENTRY POSTED
                             Everything is frozen from here
```

---

### Flow E — Correcting a mistake

There are **two** different situations, and they are handled differently on purpose.

| Situation | What you do | Why |
|---|---|---|
| A document is still in draft | Edit it freely | Nothing has happened yet. |
| A document is already posted | **Reverse** it, then create a corrected one | The accounts must keep a truthful history. |

Concretely:

- Wrong supplier invoice → **reverse the payment**, then fix and re-post
- Wrong journal entry → **reverse the entry** (an opposite entry is created)
- Wrong production order output → a **production variance** or scrap record
- Wrong payroll → a **new payroll run**, because an approved run is frozen
- Wrong employee attendance day → re-save the day; it overwrites

**Nothing that has been posted is ever silently edited or deleted.**

---

## 7. Dependencies — what must happen first

```
  DAY 0 (one-time setup, in this order)
  ─────────────────────────────────────────────────────────────────
   1. Users and roles            ← everyone needs an account
   2. Company + currency         ← accounting depends on the currency
   3. Warehouses                 ← stock lives in a warehouse
   4. Products + categories      ← nothing can be made or sold
   5. Suppliers + customers      ← nothing can be bought or sold
   6. Chart of accounts          ← seeded automatically; verify it
   7. Open a fiscal period       ← ★ NOTHING CAN POST WITHOUT ONE
   8. Payroll accounts (new)     ← needed before the first payroll
   9. Inspection plans (optional)← if you quality-control incoming goods
```

**The three hard blockers people hit most often:**

| Blocker | Symptom | Fix |
|---|---|---|
| **No open fiscal period** | "لا توجد فترة محاسبية مفتوحة" on any posting | Create/open a period in Accounting → Fiscal Periods |
| **No product or supplier** | "المنتج غير موجود" | Add it in Master Data first |
| **No active recipe (BOM)** | Production order won't start | Create and **activate** a recipe for that product |

---

## 8. Things that block each other

### Records that refuse deletion

The system will not let you delete something other documents depend on, because
the deletion would silently break those documents.

| Record | Blocked while… |
|---|---|
| **Supplier** | It has open purchase orders, or unpaid invoices |
| **Customer** | It has open sales orders or unpaid invoices |
| **Product** | It appears in a BOM, order, or has stock |
| **Location** | It is referenced by stock in that location |
| **Employee** | They are still employed — terminate them instead |
| **Any posted accounting document** | Always — reverse it instead |

### Approvals that block themselves

Nobody can approve their own work:

| Document | Rule |
|---|---|
| Purchase requisition | You cannot approve a request you raised |
| Purchase order | You cannot approve an order you created |
| Production order | You cannot approve an order you created |
| Sales order | You cannot confirm an order you created |
| Stock transfer | You cannot approve a transfer you raised |
| Payroll run | Whoever prepares it should not be the sole approver |

### Documents that lock themselves once posted

| Document | Once posted |
|---|---|
| Goods receipt | Final. Use a purchase return. |
| Journal entry | Cannot be edited or deleted. Reverse it. |
| Supplier / customer invoice | Amounts and totals locked. |
| Payroll run | Entirely frozen, including the status. |
| Fiscal period (closed) | Nothing can post into it. |
| Depreciation run | Claims its period until reversed. |

### Actions with side effects you can't undo by editing

These are the ones to be careful with. Each one changes other modules:

| Action | Side effect |
|---|---|
| Post a goods receipt | Stock ↑, PO advances, accounting entry, maybe quality hold |
| Confirm a sales order | Stock **reserved** — no longer freely available |
| Complete a delivery | Stock ↓, sales order auto-completes, revenue + debtor recorded |
| Complete production | Components ↓, finished goods ↑, cost calculated, entries posted |
| Approve a payroll run | Money committed, liability created, records frozen |
| Cancel an approved sales order | Reservation released — stock becomes free again |
| Convert MRP suggestion to requisition | Creates a requisition in Procurement |

---

## 9. Your first week: a suggested order of work

**Day 1 — Setup**
1. Create user accounts for everyone who needs access.
2. Give each person a role. Check that clerks and sales staff **cannot** see HR.
3. Settings → Company details. Confirm the **currency**.
4. Accounting → Chart of accounts: confirm it exists and looks right.
5. Accounting → Fiscal Periods: **open the current month.** ← everything depends on this
6. Accounting → Payroll settings: add the three payroll accounts and your rates.

**Day 2 — Master data**
7. Warehouses, then locations if you use them.
8. Categories, then products.
9. Suppliers and customers.

**Day 3 — Test the cycle with something small**
10. Make a purchase request, approve it, create a PO, send it.
11. Receive a small quantity. Check the stock went up.
12. Post a supplier invoice and pay it.
13. Check Accounting → the journal entries exist and the trial balance is balanced.

**Day 4 — Selling**
14. Create a quotation for a real customer, convert it to an order.
15. Confirm the order — check the stock shows as reserved.
16. Deliver, then invoice, then collect payment.

**Day 5 — Production**
17. Create a recipe for a product you actually make, and **activate** it.
18. Raise a small production order, approve, start, complete.
19. Check components fell and finished goods rose.

**Day 6 — HR**
20. Add your employees (each needs a login).
21. Record attendance for today.
22. Create a draft payroll run and **review it carefully** — this is the one place
    where reading before approving matters most.
23. Approve it. Check the accounting entry in the journal.

**Day 7 — Close the loop**
24. Reports → run the trial balance and the income statement.
25. Confirm the numbers match what you expect before the month gets busy.

---

## 10. Glossary

| Term | Meaning |
|---|---|
| **BOM / Recipe** (تركيبة المنتج) | What a finished product is made from, and how much. |
| **Routings** (مسارات) | The steps in making a product. |
| **MRP** | The planner: suggests what to buy and when. |
| **NCR** | A report that something is not acceptable. |
| **CAPA** | The corrective action that fixes it. |
| **First-pass yield** | Percentage of items that passed inspection first time. |
| **Depreciation** (إهلاك) | The monthly loss of an asset's value. |
| **Fiscal period** | A month that can be posted into. |
| **Journal entry** (قيد) | A permanent double-entry accounting record. |
| **Reversal** | An opposite entry that cancels a previous one. |
| **Trial balance** | Proof that total debits equal total credits. |
| **Aging** | Who owes you, and how overdue. |
| **Cost center** | A department or area, so you can see its cost. |
| **Batch / Serial / Lot** | Tracking a specific group or individual item. |
| **Payload-denied** | The system refused the action — read the message. |

---

*This guide describes the behaviour of the system as built. Where the system
refuses an action, the refusal is deliberate: it protects the accuracy of your
books and the history of your stock.*
