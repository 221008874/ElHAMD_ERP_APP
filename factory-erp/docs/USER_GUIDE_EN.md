# User Guide — ELHAMD ERP
### For everyone — no technical knowledge needed

> For anyone who uses the system at work.  
> No jargon. Every button name matches what you see on screen.

---

## How do I sign in?

```mermaid
flowchart LR
    A[Open link] --> B[Enter email<br/>and password]
    B --> C[Sign in]
    C --> D[Home page]
    style D fill:#d4edda,stroke:#155724,stroke-width:2px
```

**1. Open the link** your manager sent you.  
**2. Enter your email and password**, then click **Sign in**.  
**3. You’ll arrive at the Home page.**

- Forgot password? Click **Forgot password?** and follow the link sent to your email.
- First time? You’ll be asked to change your password — at least 8 characters.

> To sign out: click your name at the bottom of the left menu → **Sign out**.

---

## What do I see after signing in?

```mermaid
flowchart LR
    A[Left menu<br/>All sections] --- B[Top bar<br/>Bell + Theme]
    B --- C[Main area<br/>Page content]
    style A fill:#f0f0ff,stroke:#863bff,stroke-width:2px
    style B fill:#fff7e6,stroke:#d97706,stroke-width:2px
    style C fill:#f0fdf4,stroke:#16a34a,stroke-width:2px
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

```mermaid
flowchart LR
    A[Click Add...<br/>or +] --> B[Fill fields *]
    B --> C[Save]
    C --> D[Appears in table]
    style C fill:#863bff,stroke:#6d28d9,color:#fff
    style D fill:#d4edda,stroke:#155724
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

```mermaid
flowchart LR
    A[Type in Search...] --> B[Results appear instantly]
    B --> C[Clear to see all]
    D[Click column title] --> E[Table sorts]
    F[Previous / Next] --> G[Move between pages]
    style B fill:#f0fdf4,stroke:#16a34a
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

```mermaid
flowchart TD
    A[1. Create<br/>Draft] --> B[2. Colleague approves<br/>Approved]
    B --> C[3. Execute<br/>Completed]
    A --> D[Cancelled]
    B --> D
    C -.-> E[Deducts source<br/>adds destination]
    style A fill:#fff,stroke:#64748b
    style B fill:#fef3c7,stroke:#d97706
    style C fill:#d4edda,stroke:#155724,stroke-width:2px
    style D fill:#f8d7da,stroke:#721c24
```

> You cannot approve your own transfer.

### 🛒 Purchasing — to request and buy

| You want to... | Go to... |
| --- | --- |
| Request something internally | Purchasing → Requisitions |
| Order from a supplier | Purchasing → Purchase Orders |
| Record that goods arrived | Purchasing → Goods Receipts |

**Requisition:**

```mermaid
flowchart LR
    A[Draft] --> B[Sent]
    B --> C[Approved]
    B --> D[Rejected]
    A --> E[Cancelled]
    B --> E
    C --> F[Becomes Order]
    style C fill:#d4edda,stroke:#155724
    style D fill:#f8d7da,stroke:#721c24
```

**Order:**

```mermaid
flowchart LR
    A[Draft] --> B[Approved]
    B --> C[Sent]
    C --> D[Fully / Partially Received]
    style D fill:#d4edda,stroke:#155724
```

**Receipt:**

```mermaid
flowchart LR
    A[Draft] --> B[Posted<br/>writes IN]
    A --> C[Cancelled]
    style B fill:#d4edda,stroke:#155724
```

> You cannot approve your own request.

### 🏭 Production — to make products

| You want to... | Go to... |
| --- | --- |
| See what a product needs | Production → BOMs |
| Create a manufacturing order | Production → Orders |
| See machines and steps | Production → Work Centers / Routings |

**BOM:**

```mermaid
flowchart LR
    A[Draft] --> B[Active]
    B --> C[Archived]
    style B fill:#d4edda,stroke:#155724
```

**Order:**

```mermaid
flowchart TD
    A[1. Create<br/>Pending] --> B[2. Colleague approves<br/>Approved]
    B --> C[3. Start<br/>In Progress]
    C --> D[4. Complete<br/>Completed]
    A --> E[Cancelled]
    B --> E
    C --> E
    D --> F[Consumes materials<br/>makes product]
    style D fill:#d4edda,stroke:#155724,stroke-width:2px
    style E fill:#f8d7da,stroke:#721c24
```

### ✅ Quality — to ensure correctness

| You want to... | Go to... |
| --- | --- |
| Record a quality check | Quality → Inspections |
| Report a problem | Quality → NCRs |
| Follow a fix plan | Quality → CAPAs |

**Inspection:**

```mermaid
flowchart LR
    A[Scheduled] --> B[In Progress]
    B --> C[Completed<br/>pass/fail]
    B --> D[Cancelled]
    style C fill:#d4edda,stroke:#155724
```

**NCR:**

```mermaid
flowchart LR
    A[Open] --> B[Investigating]
    B --> C[Action<br/>scrap/rework/as-is]
    C --> D[Closed]
    style D fill:#d4edda,stroke:#155724
```

**CAPA:**

```mermaid
flowchart LR
    A[Open] --> B[Items complete]
    B --> C[Verify]
    C --> D[Effective]
    C --> A
    style D fill:#d4edda,stroke:#155724,stroke-width:2px
```

### 🔧 Maintenance — for equipment

| You want to... | Go to... |
| --- | --- |
| See equipment | Assets → Assets |
| Create a maintenance job | Assets → Work Orders |
| Track spare parts | Assets → Spare Parts |

**Work order:**

```mermaid
flowchart LR
    A[Scheduled] --> B[In Progress]
    B --> C[Completed<br/>+ pick parts]
    B --> D[Cancelled]
    C --> E[Auto-deducted]
    style C fill:#d4edda,stroke:#155724
    style D fill:#f8d7da,stroke:#721c24
```

### 💰 Sales — for selling and delivery

| You want to... | Go to... |
| --- | --- |
| Give a price to customer | Sales → Quotations |
| Record a customer order | Sales → Orders |
| Record a delivery | Sales → Deliveries |

**Sales path:**

```mermaid
flowchart LR
    A[Quote: Draft] --> B[Convert]
    B --> C[Order: Pending]
    C --> D[Approved<br/>Reserves stock]
    D --> E[Completed]
    C --> F[Cancelled]
    style D fill:#fef3c7,stroke:#d97706
    style E fill:#d4edda,stroke:#155724
```

**Delivery:**

```mermaid
flowchart LR
    A[Draft] --> B[Completed<br/>reduces stock]
    style B fill:#d4edda,stroke:#155724
```

### 📊 Reports

```mermaid
flowchart LR
    A[Pick tab<br/>Inventory/Production] --> B[Set filter/date]
    B --> C[View]
    C --> D[Export Excel]
    style D fill:#863bff,stroke:#6d28d9,color:#fff
```

Go to **Reports** → use filters → **Export**.

### 📄 Documents

```mermaid
flowchart LR
    A[Click Upload<br/>or drag] --> B[Pick PDF/Word<br/>≤10 MB]
    B --> C[Upload]
    C --> D[Shows in list]
    D --> E[Download]
    D --> F[Delete]
    style C fill:#863bff,stroke:#6d28d9,color:#fff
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

```mermaid
flowchart LR
    A[Open Dashboard] --> B[Check alerts]
    B --> C[Do approvals]
    C --> D[Record movements]
    D --> E[Sign out]
    style A fill:#f0f0ff,stroke:#863bff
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
