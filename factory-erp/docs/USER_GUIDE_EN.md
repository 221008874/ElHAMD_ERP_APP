# User Guide — ELHAMD ERP
### For everyone — no technical knowledge needed

> For anyone who uses the system at work.  
> No jargon. Every button name matches what you see on screen.

---

## How do I sign in?

```
[ Open link ] → [ Enter email & password ] → [ Sign in ] → [ Home page ]
```

**1. Open the link** your manager sent you.  
**2. Enter your email and password**, then click **Sign in**.  
**3. You’ll arrive at the Home page.**

- Forgot password? Click **Forgot password?** and follow the link sent to your email.
- First time? You’ll be asked to change your password — at least 8 characters.

> To sign out: click your name at the bottom of the left menu → **Sign out**.

---

## What do I see after signing in?

```
┌──────────────┐  ┌──────────────┐  ┌──────────────┐
│  Left menu   │  │   Top bar    │  │  Main area   │
│  All sections│  │ Bell + Theme │  │  Page content│
└──────────────┘  └──────────────┘  └──────────────┘
```

| Area | What’s there? |
| --- | --- |
| **Left menu** | All sections: Inventory, Purchasing, Production, Sales, Quality, Maintenance |
| **Top bar** | Notification bell and light/dark button |
| **Main area** | Content of the page you selected |

- **Bell:** Red dot = new. Click to see latest.
- On phone: tap **☰** at the top to open the menu.

> Don’t see a section? You don’t have permission — ask your manager.

---

## How do I get things done? (Same everywhere)

**Same steps everywhere:**

```
[ Click Add... ] → [ Fill fields * ] → [ Save ] → [ Appears in table ]
       ↑
       └─ or floating + at bottom-right
```

### Add something new
1. Click the blue **Add...** button *or* the floating **+**.
2. A window appears — fill fields with **red * **.
3. Click **Save**.

### Edit, delete, or view

| I want to... | What to click? |
| --- | --- |
| **Edit** | **Pencil** icon in the row |
| **Delete** | **Trash** icon → **Confirm** |
| **View details** | **Eye** icon or click the row itself |

> Deleting cannot be undone.

### Search and navigate

```
[ Type in Search... ] → [ Results appear instantly ] → [ Clear to see all ]
[ Click column title ] → [ Table sorts ]
[ Previous / Next ] → [ Move between pages ]
```

---

## Sections — where to go for what?

### 📦 Inventory — to track stock

| You want to... | Go to... |
| --- | --- |
| See available quantities | Inventory → Stock Levels |
| See history of all movements | Inventory → Movements |
| Move stock between warehouses | Inventory → Transfers |
| Correct a quantity after count | Inventory → Adjustments |
| Track batches with expiry | Inventory → Lots |

**Transfer path:**

```
[1] Create (Draft)
        ↓
[2] Colleague approves (Approved)
        ↓
[3] Execute (Completed)  ← deducts source, adds destination
        ↘
         [Cancelled] ← only before completion
```

> You cannot approve your own transfer.

### 🛒 Purchasing — to request and buy

| You want to... | Go to... |
| --- | --- |
| Request something internally | Purchasing → Requisitions |
| Order from a supplier | Purchasing → Purchase Orders |
| Record that goods arrived | Purchasing → Goods Receipts |

**Requisition:**

```
[Draft] → [Sent] → [Approved] ──→ becomes Order
                ↘ [Rejected]
                ↘ [Cancelled]
```

**Order:**

```
[Draft] → [Approved] → [Sent] → [Fully / Partially Received]
```

**Receipt:**

```
[Draft] → [Posted]  (writes IN movement)
       ↘ [Cancelled]
```

> You cannot approve your own request.

### 🏭 Production — to make products

| You want to... | Go to... |
| --- | --- |
| See what a product needs | Production → BOMs |
| Create a manufacturing order | Production → Orders |
| See machines and steps | Production → Work Centers / Routings |

**BOM:**

```
[Draft] → [Active] → [Archived]
```

**Order:**

```
[1] Create (Pending)
        ↓
[2] Colleague approves (Approved)
        ↓
[3] Start (In Progress)
        ↓
[4] Complete (Completed) → consumes materials, makes product
        ↘ [Cancelled]
```

### ✅ Quality — to ensure correctness

| You want to... | Go to... |
| --- | --- |
| Record a quality check | Quality → Inspections |
| Report a problem | Quality → NCRs |
| Follow a fix plan | Quality → CAPAs |

**Inspection:**

```
[Scheduled] → [In Progress] → [Completed] (pass/fail)
                        ↘ [Cancelled]
```

**NCR:**

```
[Open] → [Investigating] → [Action: scrap/rework/as-is] → [Closed]
```

**CAPA:**

```
[Open] → [Items complete] → [Verify] → [Effective]
                                ↘ [Back to Open]
```

### 🔧 Maintenance — for equipment

| You want to... | Go to... |
| --- | --- |
| See equipment | Assets → Assets |
| Create a maintenance job | Assets → Work Orders |
| Track spare parts | Assets → Spare Parts |

**Work order:**

```
[Scheduled] → [In Progress] → [Completed] + pick parts → auto-deducted
                        ↘ [Cancelled]
```

### 💰 Sales — for selling and delivery

| You want to... | Go to... |
| --- | --- |
| Give a price to customer | Sales → Quotations |
| Record a customer order | Sales → Orders |
| Record a delivery | Sales → Deliveries |

**Sales path:**

```
[Quote: Draft] ──→ [Convert] ──→ [Order: Pending] → [Approved] → [Completed]
                                      ↓                ↓
                                   [Cancelled]      [Reserves stock]
```

**Delivery:**

```
[Draft] → [Completed] → reduces stock
```

### 📊 Reports

```
[Pick tab: Inventory/Production...] → [Set filter/date] → [View] → [Export Excel]
```

Go to **Reports** → use filters → **Export**.

### 📄 Documents

```
[Click Upload] → [Pick PDF/Word/image ≤10 MB] → [Upload] → [Shows in list]
[Click filename] → [Download]   [Trash] → [Delete]
```

### ⚙️ Settings

| Page | What it does? |
| --- | --- |
| **Profile** | See your info, change phone |
| **Change password** | Enter current and new, then save |
| **Notifications** | See all, mark as read |

> General settings (company, currency...) for admins only.

---

## Quick fixes

| Problem | What to do? |
| --- | --- |
| **I don’t see a section or button** | Ask your manager for permission |
| **Approve button doesn’t work** | Record not in right stage (e.g., must be “Draft”) |
| **“You cannot approve your own”** | A colleague must approve |
| **Upload failed** | File too large (>10 MB) or wrong type — convert to PDF |
| **Search shows nothing** | Clear search or filters |
| **Page won’t load** | Refresh (F5) or sign out/in |

---

## Tips

```
[Open Dashboard] → [Check alerts] → [Do approvals] → [Record movements] → [Sign out]
```

1. Start your day on the Home page.
2. Use the floating **+** for quick adding.
3. Don’t leave records in **Draft**.
4. Write a reason for any correction.

---

## Words you’ll see

| Word | Simple meaning |
| --- | --- |
| Draft | New — you can still edit |
| Completed | Finished |
| Reserved | Qty saved for an order — not available |
| Available | What’s actually left |

---

## Daily checklist — print it

```
☐ Opened system & checked alerts
☐ Completed my approvals
☐ Recorded today’s movements
☐ Checked production / maintenance orders
☐ Verified deliveries
☐ Signed out (if shared device)
```

**Need help?** Login / permission → Manager · Numbers → Accountant · Bug → Support with screenshot.
