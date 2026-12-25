# User Guide — ELHAMD ERP
### For everyone — no technical knowledge needed

> For anyone who uses the system at work.
> No jargon. Every button name matches what you see on screen (the app is Arabic-first — Arabic labels are quoted exactly, with an English gloss).

---

## 1. Start Here

```diagram-login
```

**1. Open the link** your manager sent you.
**2. Enter your email and password**, then click **Sign in** (تسجيل الدخول).
**3. You'll arrive at the Home page.**

- Forgot password? Click **Forgot password?** and follow the link sent to your email.
- First time? You'll be asked to change your password — at least 8 characters.

> To sign out: click your name at the bottom of the menu → **Sign out** (تسجيل الخروج).

```diagram-layout
```

| Area | What's there? |
| --- | --- |
| **Menu** | All sections: Dashboard, Master Data, Inventory, Purchasing, Production, Sales, Quality, Assets, Accounting, Reports, Documents, Users, Settings |
| **Top bar** | Notification bell and light/dark button |
| **Main area** | Content of the page you selected |

- **Bell:** Red dot = new. Click to see latest.
- On phone: tap **☰** at the top to open the menu.

> The main layout stays consistent on every page, but **the sections and buttons you see depend on your permissions** — don't see a section? That's normal, ask your manager for access.

---

## 2. How Do I Get Things Done?

```diagram-task
```

> **The golden rule: What do I want to do? → Where do I go? → What do I pick? → What's the next step?**
> That's all you need. The system handles the rest by itself: accounting, stock reservations, approvals, batch tracking, tax, and costing — don't memorize them, just follow the step in front of you on screen.

### Add something new
1. Click the blue button at the top of the page (e.g. **طلب شراء جديد** "new purchase request", **استلام جديد** "new receipt", **أمر عمل جديد** "new work order") *or* the floating **+**.
2. A window appears — fill fields with **red \***.
3. Click **Save** / **Create** (حفظ / إنشاء).

### Edit, cancel, or view

| I want to... | What to click? |
| --- | --- |
| **Edit** | **Pencil** icon in the row (only before approval/posting) |
| **Cancel / delete** | **إلغاء** button in the row, then confirm |
| **View details** | **تفاصيل** or **Eye** button, or click the row itself |

### Statuses — where is my transaction?

| Status | Meaning | What next? |
| --- | --- | --- |
| Draft (مسودة) | New — you can still edit | Send it to the next step |
| Submitted / Pending (مُرسل / قيد الانتظار) | Waiting for approval | An authorized colleague reviews it |
| Approved (موافق عليه) | Approved | Execute it (receive, start production...) |
| Posted (تم الترحيل / مرحّل) | In the books and stock | No edits — reversal or return only |
| Completed (مكتمل) | Finished | Record only |
| Reserved (محجوز) | Qty held for an order — not available to others | Released on delivery or cancellation |
| Available (متاح) | Actually free quantity | What you can use |

### Two rules govern everything

1. **Never approve what you created yourself.** Purchase requests, purchase orders, production orders, stock transfers — the **موافقة** (Approve) button appears for an authorized colleague, not for you.
2. **Posted history can't be edited or deleted.** After **ترحيل** (Post), the only way is a reverse operation: **عكس** (Reverse), **إرجاع** (Return), or **مرتجع** (Bounce).

---

## 3. How Do I Pick from Dropdowns? (Search by name — don't memorize codes)

Every dropdown works the same way: **the first line is the name you know**, the second line helps you confirm, and the code is just a small reference. Type any word you know — name, code, or phone — and the result appears instantly.

| You're picking... | Search by this (first line) | Confirm with this (second line) |
| --- | --- | --- |
| Supplier / Customer | **Name** | Phone + credit limit (customer) |
| Product (item) | **Name** | Unit + available quantity |
| Warehouse | **Name** | City |
| Storage bin | **Name** | Zone + aisle + rack |
| Purchase / Sales order | **Order number** | Supplier/customer name + item count + value + date |
| Goods receipt | **Receipt number** | Linked purchase-order number |
| Invoice (supplier/customer) | **Invoice number** | Supplier/customer name + total + remaining balance |
| Lot (batch) | **Lot number** | Product name + available qty + expiry date |
| Account / Cost center | **Name** | Type / description |
| Asset (equipment) | **Name** | Location + status |

> The practical rule: **pick by the name and the fact you know, confirm with the second line** — never rely on memorizing a number alone. Example at goods receipt: search the purchase order by its number, confirm the supplier name, value, and date match what's in front of you, then pick the warehouse by its name.

---

## 4. Purchasing — From Internal Request to Goods Arrival

### Internal request (Purchasing ← Purchase Requests — طلبات الشراء)

```diagram-requisition
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Request a purchase | **طلب شراء جديد** "new purchase request" ← fill department, requester, items (product name + qty) ← save | A draft request with a request number | Click **إرسال** "send" in the row |
| Send it for approval | **إرسال** ← confirm (**إرسال طلب الشراء**) | Becomes **submitted** (مُرسل) | An authorized colleague clicks **موافقة** |
| Approve / reject (authorized) | **موافقة** or **رفض** (+ optional reason) | Becomes **approved** / **rejected** | From approved: **إنشاء أمر شراء** "create purchase order" (pick the supplier by name first — lines copy automatically) |
| Back out before approval | **إلغاء** | Request cancelled | Done |

> You cannot click **موافقة** on a request you created yourself.

### Purchase order (Purchasing ← Purchase Orders — أوامر الشراء)

```diagram-order
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Order from a supplier | **أمر شراء جديد** "new purchase order" ← supplier by name + items | Draft | **موافقة** (a colleague — you'll see **تمت الموافقة**) |
| Notify the supplier | **إرسال** | Sent to the supplier (**تم الإرسال**) | **إنشاء استلام** when goods arrive |
| Back out | **إلغاء** ← confirm | Order cancelled | Done |

### Goods receipt (Purchasing ← Goods Receipts — استلام البضائع)

```diagram-receipt
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Record arrived goods | **استلام جديد** "new receipt" ← pick the purchase order (by number, confirm by supplier name) + warehouse by name ← save | Draft receipt | **ترحيل** |
| Move it into stock and books | **ترحيل** "post" ← you'll see: it will update stock levels and mark goods as received ← confirm | **All at once:** stock increases + goods marked received + automatic entry — or nothing happens if it fails | Put items away on bins (تسكين) |
| Place it on a shelf | Put-away window ← pick the bin (by name, you'll see free capacity) + qty ← confirm | Stored on the bin (**تم التخزين** "stored") | Supplier invoice (section 10) |
| Return received goods | **إرجاع** ← quantities + **reason** + link an open quality report if needed ← **إنشاء وترحيل الإرجاع** | Stock decreases and the effect reverses automatically (**تم ترحيل الإرجاع**) | Done |

> A posted receipt can never be cancelled — only returned. Receiving far more than ordered will be rejected.

---

## 5. Warehouse / Inventory — Where Is the Stock and How Much Is Left?

```diagram-transfer
```

| You want to... | Go to... | What to pick / enter? | What happens? | Next step |
| --- | --- | --- | --- | --- |
| See quantities | Inventory ← Stock Levels | Search by product name | View only + minimum-level alert (**حفظ** to save) | — |
| See movement history | Inventory ← Stock Movements | Filter by type (receipt / issue / transfer / adjustment) | View only | — |
| Move between warehouses | Inventory ← Stock Transfers ← **إنشاء تحويل** | Both warehouses by name + product + qty | Draft transfer | **موافقة** (colleague) ← **إكمال** (stock actually moves) |
| Fix a quantity after physical count | Inventory ← Stock Adjustments ← **تعديل جديد** | Product + warehouse + correct qty + **notes** | Saved immediately with an adjustment movement | Done |
| Track a batch / unit | Inventory ← Lots / Serial Numbers | Lot number ← confirm by product name, available qty, expiry | Tracking + automatic protection (below) | — |
| Prepare storage addresses | Inventory ← Warehouse Layout ← **إنشاء منطقة** / **إنشاء رف** | Name + location | Used in put-away | Put receipts away on them |

**Automatic protection you don't need to memorize:** the system issues batches **earliest-expiry first**, and blocks expired or quality-held batches. The inventory dashboard warns you (**cycle count due** / **overdue** / below-minimum) — start your day there.

---

## 6. Production — From Components to Finished Product

### Bill of materials (Production ← BOMs — قوائم المواد)

```diagram-bom
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Define a product's components | **قائمة مواد جديدة** "new BOM" ← product by name + components and quantities | Draft | **تفعيل** |
| Approve it for orders | **تفعيل** "activate" ← confirms it becomes available to production orders ← confirm | Becomes active (replaces the old one for the same product) | Create a production order |
| Retire it | **أرشفة** ← confirm | Kept for history, no longer used | Done |

### Production order (Production ← Production Orders — أوامر الإنتاج)

```diagram-production
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Start making a quantity | **إنشاء أمر إنتاج** ← product and BOM by name + qty | **Pending** order with its stages (**موافقة على أمر الإنتاج** by a colleague) | **بدء** |
| Begin execution | **بدء** ← **بدء الإنتاج** ← confirm | Becomes **in progress** | **إكمال** when finished |
| Receive the output | **إكمال** ← enter actual **الكمية المنتجة** (produced qty) + **المستودع** by name ← confirm | Components decrease, finished goods increase + costs calculated (**إكمال الإنتاج**) | Review **تفاصيل** (stages, costs, variance) |
| Back out | **إلغاء** ← **إلغاء أمر الإنتاج** ← confirm | Cancelled (before completion) | Done |

> If you produced less than planned, enter the actual quantity — the system records it as a partial completion. Scrap/rework is handled inside the actual produced quantity.

### Demand planning (Production ← MRP — تخطيط المتطلبات)

Click **تشغيل MRP** ← planned orders appear ← per order: **موافقة**, or **تحويل إلى طلب شراء** (continues the purchasing cycle in section 4), or **إلغاء**.

---

## 7. Sales — From Quotation to Cash Collection

### Quotation (Sales ← Quotations — عروض الأسعار)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Price for a customer | **+ عرض سعر جديد** ← customer by name + items ← **إنشاء العرض** | Draft quotation (**تم إنشاء عرض السعر**) | **تحويل لأمر** |
| Convert it to an order | **تحويل لأمر** ← **تحويل العرض إلى أمر بيع** ← **تحويل** | A pending sales order is created (**تم تحويل العرض لأمر**) | **تأكيد** in sales orders |

### Sales order (Sales ← Sales Orders — أوامر البيع)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Confirm the order and reserve its goods | **تأكيد** | Stock is reserved for the order (**تم حجز المخزون**) — available drops without leaving the warehouse | **إنشاء توصيل** (or **توصيل متبقي** for the remainder) |
| Prepare the shipment | **إنشاء توصيل** ← warehouse + quantities ← **إنشاء** | New delivery request (**تم إنشاء التوصيل**) | Ship from Deliveries |
| Back out | **إلغاء** ← **إلغاء أمر البيع** ← **تأكيد الإلغاء** | Cancelled + **reserved stock is released** | Done |
| Close the remainder | **إغلاق مختصر** ← reason ← **تأكيد الإغلاق** | Closed without waiting for the rest | Done |

> Exceeding the customer's credit limit **blocks confirmation** — collect a payment first, or document the override reason in the same window (recorded under your name).

### Delivery (Sales ← Deliveries — التسليمات)

```diagram-sales
```

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Ship to the customer | **شحن** ← enter carrier details ← **تأكيد الشحن** | Shipment recorded (**تم الشحن**) | **إتمام** after physical dispatch |
| Finish the delivery | **إتمام** ← **إتمام التوصيل** ← **إتمام** | Stock deducted from the warehouse (**تم إتمام التوصيل**) | Customer invoice (section 10) |
| Accept a return | **إرجاع** ← quantities + **return reason** ← **إنشاء وترحيل الإرجاع** | Stock comes back and the effect reverses automatically (**تم ترحيل الإرجاع**) | Done |

> Completion requires items to be prepared first — if a "preparation incomplete" message appears, finish picking/packing then retry **إتمام**.

### Customer prices (Sales ← Customer Prices — أسعار العملاء)

**إضافة سعر** ← customer + product + price ← **تمت الإضافة**. **إيقاف** ← **إيقاف السعر** ← **إيقاف** (won't be used in new pricing), **تفعيل** to restore.

---

## 8. Quality — Inspections, Reports, Improvement

```diagram-quality
```

### Inspection (Quality ← Inspections — الفحوصات)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Inspect a shipment / product | **فحص جديد** ← link the receipt or product by name ← **فحص جودة جديد** ← save | Scheduled inspection | **بدء** |
| Finish the inspection | **ناجح** (pass) or **راسب** (fail) | Result recorded — **a fail automatically holds the batch and opens a non-conformance report** | Handle the report below |
| Back out | **إلغاء** | Inspection cancelled | Done |

### Non-conformance report (Quality ← NCRs — تقارير عدم المطابقة)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Report a problem | **تقرير جديد** ← product + description ← **إنشاء التقرير** | Open report | **تحقيق** |
| Investigate the cause | **تحقيق** ← write the **root cause** + **category** (process / material / equipment / human / design / supplier / other) ← **إرسال التحقيق** | Moves to disposition | **إجراء** |
| Decide the quantity's fate | **إجراء** ← choose (use as-is / rework / ...) | Disposition recorded | **إغلاق** — or **إنشاء CAPA** for recurring issues |
| Close the report | **إغلاق** | Closed permanently | Done |

### Corrective action (Quality ← CAPAs — الإجراءات التصحيحية)

**إجراء جديد** ← root cause + **verification criteria** (how will success be measured?) ← **إنشاء الإجراء** ← execute items (**إكمال** per item) ← **التحقق** ← result (**فعال** / **فعال جزئيًا** / **غير فعال**) ← **إرسال التحقق** ← **إغلاق**.

> An open report can **block receipt posting or delivery completion** — close your reports first to keep work flowing.

---

## 9. Maintenance & Assets — Equipment and Spare Parts

```diagram-maintenance
```

| You want to... | Go to... | What to pick / enter? | What happens? | Next step |
| --- | --- | --- | --- | --- |
| Register equipment | Assets ← Assets ← **أصل جديد** | Name + details ← **إنشاء أصل** | Registered with a tag number | Create work orders for it as needed |
| Request maintenance | Assets ← Work Orders ← **أمر عمل جديد** | Equipment by name + fault description ← **إنشاء** | Scheduled order | **بدء** |
| Finish maintenance | Same row ← **إكمال** | Fill **completion notes** + **actual cost** + **downtime hours**, add the **part** (by name — available qty shown) + **quantity** ← **إكمال** | Parts deducted from stock; cost and downtime recorded | **إلغاء** only before completion |
| Register a spare part | Assets ← Spare Parts ← **قطعة غيار جديدة** | Name + details ← **إنشاء** | Enters stock | Used from the work order |
| Depreciate assets | Assets ← Depreciation ← **إنشاء جرد إهلاك جديد** | Period and assets | Draft run | **ترحيل** (updates book values) or later **عكس** (restores previous values) |

---

## 10. Finance — Invoices, Payments, Periods

### Before any posting: two conditions (accountant/manager)

1. An **open fiscal period** covering the transaction date (Accounting ← Fiscal Periods ← new period). **إغلاق الفترة المحاسبية** ← **إغلاق** creates a closing entry to retained earnings and can't be undone; **قفل الفترة المحاسبية** ← **قفل** is final.
2. **Auto-posting** is ON (Accounting ← Settings ← **ترحيل تلقائي للمعاملات المكتملة** "auto-post completed transactions") with cash, bank, customer, and supplier accounts set.

> Without both, any **ترحيل** fails with a clear message and **nothing is saved** — complete the missing condition and retry.

### Supplier invoice (Accounting ← Supplier Invoices — فواتير الموردين)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Record an invoice | **إضافة فاتورة** ← supplier by name + lines (link the purchase order/receipt) | Draft | **مطابقة** |
| Verify before paying | **مطابقة** | Shows the **3-way match result** (order × receipt × invoice) and the matched-lines count — big differences are rejected | **ترحيل** on match |
| Book it | **ترحيل** | Recorded permanently | Pay from Payments |
| Back out | **إلغاء الفاتورة** ← **تأكيد الإلغاء** | Cancelled — **forbidden for posted or paid invoices** | Done |

### Customer invoice (Accounting ← Customer Invoices — فواتير العملاء)

**إضافة فاتورة عملاء** ← customer by name + lines (link the delivery when possible) ← **ترحيل** ← a posting failure means: check the two conditions above. Cancellation follows the same supplier rule.

### Payments — pay suppliers and collect from customers (Accounting ← Payments — الدفعات)

| You want to... | What to click? | What happens? | Next step |
| --- | --- | --- | --- |
| Record a payment | **إضافة دفعة** ← direction (payable / receivable) + method + allocate to invoices (by number — each shows its **remaining**). **Leave allocation empty = advance payment** | Draft | **ترحيل** |
| Post it | **ترحيل** | Entry + invoice balances updated (**تم الترحيل**) | **تسوية** after bank confirmation |
| Fix a posted one | **عكس** ← **عكس الدفعة** ← enter **reversal date** ← **عكس** | Reversing entry + allocations cancelled | Done |
| Confirm it at the bank | **تسوية** | Bank-reconciled (**تمت التسوية**) | Done |
| Record a bounced cheque | **مرتجع** ← reason ← **تأكيد مرتجع** | Allocations reversed, balance restored (**تم تسجيل الارتجاع**) | Done |
| Use an advance | **تطبيق مقدم** ← invoice + amount | Deducted from the invoice | Done |
| Back out of a draft | **إلغاء الدفعة** ← **تأكيد الإلغاء** | Cancelled — **a posted payment can't be cancelled** | Done |

### Credit notes / entries / reports

- **إضافة إشعار دائن** (reduces a balance with no stock movement — for financial returns and price corrections) ← **ترحيل** (**تم ترحيل الإشعار وإنشاء القيد**) ← **إلغاء الإشعار** / **تأكيد الإلغاء** for drafts.
- Entries and reports are **read-only**: follow the **reversal chain** (reverses / reversed-by / **عرض قيد العكس** "view reversing entry"), and reports only reflect posted data — no change buttons there.

---

## 11. Common Errors and What to Do

| Problem | Meaning | What to do? |
| --- | --- | --- |
| **I don't see a section or button** | No permission | Ask your manager |
| **Approve button doesn't appear** | Record isn't at the approval stage, or you're its creator | Check the status — approval is a colleague's job |
| **"You cannot approve your own"** | Self-approval is blocked | An authorized colleague approves |
| **Posting fails + auto-post message** | Auto-posting off or account missing | Enable it in accounting settings, complete the accounts, retry |
| **No open period for this date** | Date outside any open period | Create/open a period covering the date, retry |
| **Insufficient / less available than needed** | Reserved stock doesn't count | Receive or transfer stock first, or cancel extra reservations |
| **Credit limit exceeded** | Customer owes too much | Collect a payment first or document the override reason |
| **Can't cancel posted / posted-or-paid** | Record is final | Use **عكس** / **إرجاع** / **مرتجع** instead of editing |
| **Quality report blocks posting** | Linked open NCR | Close the report first (section 8) |
| **Preparation incomplete at delivery completion** | Items not prepared | Finish picking/packing then retry **إتمام** |
| **Upload failed** | Too large (>10 MB) or unsupported type | Convert to PDF |
| **Search shows nothing** | Filters or spelling | Clear search and filters |
| **Page won't load** | Session or network | Refresh (F5) or sign out/in |

---

## 12. Two Quick Daily Examples

```diagram-flow
Buy: request -> approve -> order -> send -> receive -> post -> put away -> invoice -> match -> post -> pay -> post
```

**Buy material and pay for it:**
1. Purchase Requests ← **طلب شراء جديد** ← **إرسال** ← your colleague: **موافقة** ← **إنشاء أمر شراء** (pick the supplier by name).
2. Purchase Orders ← **موافقة** ← **إرسال** ← on arrival: **إنشاء استلام**.
3. Goods Receipts ← **ترحيل** ← put away on the shelf.
4. Supplier Invoices ← **إضافة فاتورة** ← **مطابقة** ← **ترحيل**.
5. Payments ← **إضافة دفعة** (allocate to the invoice by its number) ← **ترحيل** ← **تسوية** after the bank.

```diagram-flow
Sell: quote -> convert -> confirm (reserve) -> deliver -> ship -> complete (deduct) -> invoice -> post -> pay -> post
```

**Sell and collect:**
1. Quotations ← **+ عرض سعر جديد** ← **تحويل لأمر** ← **تحويل**.
2. Sales Orders ← **تأكيد** (stock is reserved) ← **إنشاء توصيل**.
3. Deliveries ← **شحن** ← **تأكيد الشحن** ← **إتمام**.
4. Customer Invoices ← **إضافة فاتورة عملاء** ← **ترحيل**.
5. Payments ← **إضافة دفعة** (receivable) ← **ترحيل**.

**Need help?** Login / permission → Manager · Numbers and accounts → Accountant · Bug → Support with a screenshot.
