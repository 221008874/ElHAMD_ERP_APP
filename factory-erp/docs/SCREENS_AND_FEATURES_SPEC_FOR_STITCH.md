# ELHAMD ERP — Screen, Feature & Dialog Specification

> A complete UI handoff inventory of the ELHAMD ERP web application, written for
> Google Stitch (or any UI design tool). Every screen, table, filter, action and
> dialog is described in plain language. Arabic UI labels are quoted exactly as
> they appear in the product, with an English gloss.

---

## 0. How to use this document with Stitch

- The app has **80+ screens**. Feed Stitch **one module at a time** (each `##`
  section below is a self-contained flow), not the whole document at once.
- Each screen section is structured for a design prompt:
  `Route → Purpose → Permissions → Layout & content → Table columns → Filters →
  Actions → Dialogs → States → UX patterns`.
- The design language is a **dense, Arabic-first, right-to-left enterprise ERP**:
  sidebar + top bar shell, data tables with inline row actions, KPI card
  dashboards, right-side detail drawers, and focused modal dialogs.
- Keep the **Arabic labels** in the generated designs. Latin identifiers
  (document numbers such as `PO-000123`, `JE-000045`, SKUs) are rendered as
  isolated LTR fragments (`bdi`) inside the RTL layout.

---

## 1. Product overview

**ELHAMD ERP** is an Arabic-first (RTL) factory ERP for a manufacturing business.
It covers the full operational chain: purchasing, receiving, warehousing,
production, quality, maintenance, sales, delivery, and double-entry accounting
with financial reporting.

**Primary user groups**

| Group | What they do |
| --- | --- |
| Owner / Admin | Everything, including users, roles, audit log, settings |
| Accountant | Accounting, invoices, payments, fiscal periods, reports |
| Warehouse / Inventory | Stock levels, movements, transfers, adjustments, lots, stocktakes |
| Purchasing | Requisitions, purchase orders, goods receipts |
| Production | BOMs, production orders, work centers, routings, MRP |
| Quality | Inspections, non-conformance reports, CAPA |
| Maintenance | Assets, work orders, maintenance plans, spare parts |
| Sales | Quotations, sales orders, deliveries, price lists |
| HR | Employees, attendance, payroll |
| Any employee | Dashboard, documents, notifications, profile |

**Access model:** authentication is email/password; each user has a role that
grants granular permissions (`module:read`, `module:write`, `module:post`, …).
Navigation and action buttons are hidden or disabled when the permission is
missing. Module pages additionally guard at route level.

---

## 2. Global application shell

- **Direction:** RTL, `<html lang="ar" dir="rtl">`, Arabic typeface (self-hosted).
- **Theme:** light and dark mode, persisted, with a theme toggle in the top bar.
- **Layout:** fixed sidebar on desktop (collapsible), top bar with breadcrumbs,
  notification bell and theme toggle; content area with page transitions.
  On mobile the sidebar becomes a slide-over drawer opened from a menu button.
- **Global error handling:** unexpected errors and failed promises appear as a
  toast / error surface (Arabic titles such as «حدث خطأ غير متوقع» and
  «تعذّر إتمام العملية»).
- **Navigation tree (routed pages):**

```
/auth/login
/dashboard
/master-data/{categories, products, suppliers, customers, warehouses, locations}
/hr/{employees, attendance, payroll}
/inventory/{dashboard, stock-levels, movements, transfers, adjustments, lots,
            serial-numbers, warehouse-layout, stocktakes}
/procurement/{dashboard, requisitions, purchase-orders, goods-receipts}
/production/{dashboard, boms, orders, orders/:id, lots, work-centers, routings, mrp}
/sales/{dashboard, quotations, orders, deliveries, deliveries/:id/pick-list, price-lists}
/quality/{dashboard, inspections, ncrs, capas}
/assets/{dashboard, list, work-orders, maintenance-plans, spare-parts, depreciation}
/reports
/accounting/{chart-of-accounts, fiscal-periods, opening-entries, settings,
             supplier-invoices, customer-invoices, credit-notes, masters, payments,
             journal-entries, journal-entries/:id, reports}
/user-manual
/documents
/users
/audit-logs
/roles
/settings/{profile, password, notifications, general}
```

Each module index redirects to its dashboard (or first allowed page).
Unknown paths render an in-shell "not found" page.

## 3. Application shell, authentication, dashboard, settings & administration

### التطبيق — الهيكل العام (Application Shell) (`src/app/layouts/AppLayout.tsx`)
- **Route:** wraps every route under `/` (all authenticated pages)
- **Purpose:** Persistent authenticated frame: off-canvas/static sidebar, sticky header (breadcrumbs, notification bell, theme toggle, user chip), status banners, page outlet, quick-create FAB, toast host.
- **Permissions/roles:** whole shell is behind the auth guard (unauthenticated → `/auth/login`). Sidebar items, FAB actions and module cards are independently permission-filtered.
- **Layout & content:**
  - Skip link: «تخطي إلى المحتوى الرئيسي» (visible only on focus, top-start).
  - Sidebar column: fixed drawer below `md`, static 256px (`w-64`) column from `md` up, at the inline-start edge; backdrop `bg-black/40` while the drawer is open.
  - Header (sticky, 64px, bottom border): hamburger (mobile only, aria «فتح القائمة»), breadcrumb area (full trail on `md+`, current-page label only below `md`), then trailing cluster: notification bell, theme toggle, user block (circular initial avatar, display name + role name shown only at `xl+`, separated by a start border).
  - «StatusBanners» strip directly under the header.
  - Scrollable content region (`p-4`, `sm:p-6`) with the routed page; route-level spinner while a lazy page loads.
  - Floating «إنشاء سريع» FAB at bottom-end.
  - Toast stack host (bottom-end, newest nearest the anchor).
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** hamburger open; backdrop / Escape / any sidebar link closes the drawer (focus returns to the hamburger); theme toggle; bell; logout lives in the sidebar footer.
- **Dialogs/drawers/modals:** the sidebar itself behaves as a drawer below `md`; everything else is page-level.
- **States:** drawer open/closed with `inert` + `aria-hidden` on the hidden regions; page-level loading spinner; the shell is full-height using the dynamic viewport height.
- **Notable UX patterns:** RTL-first with logical (`start`/`end`) spacing throughout; single notification bell (one poll) shared by mobile and desktop header; focus is moved into the drawer on open and restored on close; wide tables scroll horizontally inside the content area only.

### تخطيط المصادقة (Auth Layout) (`src/app/layouts/AuthLayout.tsx`)
- **Route:** wraps `/auth/*` (`/auth` redirects to `/auth/login`)
- **Purpose:** Gate for unauthenticated screens; shows a spinner while the session initializes and redirects signed-in users to `/dashboard`.
- **Permissions/roles:** public (unauthenticated only).
- **Layout & content:** full-page spinner (centered 32px ring) during initialization; otherwise renders the child page.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** none.
- **Dialogs/drawers/modals:** none.
- **States:** loading (spinner), authenticated (redirect), unauthenticated (children).
- **Notable UX patterns:** no header/sidebar chrome; each auth page supplies its own branding.

### الشريط الجانبي (Sidebar) (`src/app/components/Sidebar.tsx`)
- **Route:** n/a (part of the shell)
- **Purpose:** Primary navigation, brand identity, theme toggle and the signed-in user card with logout.
- **Permissions/roles:** every row/child is hidden unless the user holds its permission (children may require any-of or all-of a permission list).
- **Layout & content:**
  - Brand block (64px): square primary tile with «E», two-line identity «نظام الحمد» + monospace «ELHAMD ERP», theme toggle at the end.
  - Nav (aria «التنقل الرئيسي», scrollable):
    - «لوحة التحكم» (dashboard icon)
    - Group caption «البيانات الأساسية» then «المنتجات»، «الفئات»، «الموردون»، «العملاء»، «المستودعات»، «الأماكن»
    - Group caption «العمليات والتصنيع» then the expandable sections:
      - «المخزون» → «ملخص المخزون»، «الأرصدة»، «الحركة»، «المناقلات»، «التسويات»، «الدفعات»، «الأرقام التسلسلية»، «خريطة المستودع»، «الجرد الفعلي»
      - «المشتريات» → «ملخص المشتريات»، «طلبات الشراء»، «أوامر الشراء»، «الاستلام»
      - «الإنتاج» → «ملخص الإنتاج»، «قوائم المواد»، «أوامر التشغيل»، «التشغيلات»، «مراكز العمل»، «المسارات»، «تخطيط الاحتياجات»
      - «المبيعات» → «ملخص المبيعات»، «عروض الأسعار»، «أوامر البيع»، «التسليمات»، «أسعار العملاء»
      - «الجودة» → «ملخص الجودة»، «الفحوصات»، «حالات عدم المطابقة»، «الإجراءات التصحيحية»
      - «الأصول والصيانة» → «ملخص الأصول»، «سجل الأصول»، «أوامر الصيانة»، «خطط الصيانة الوقائية»، «قطع الغيار»، «الإهلاك» (needs accounting read)
      - Group caption «المالية والموارد» then «الموارد البشرية» → «الموظفون»، «الحضور والانصراف»، «كشوف الرواتب»
      - «المحاسبة» → «دليل الحسابات»، «الفترات المالية»، «قيود افتتاحية»، «إعدادات المحاسبة»، «فواتير الموردين» (procurement read)، «المدفوعات» (procurement write **or** sales write)، «القيود اليومية»، «فواتير العملاء» (sales read)، «الإشعارات الدائنة»، «البيانات المالية الأساسية»، «التقارير المالية»
    - Group caption «المعرفة والإدارة» then «التقارير»، «المستندات»، «المستخدمون»، «الأدوار»، «سجل التدقيق»، «دليل الاستخدام»، «الإعدادات» → «الملف الشخصي»، «تغيير كلمة المرور»، «الإشعارات»، «الإعدادات العامة» (settings read)
  - Footer user card: initial avatar, display name (truncated + tooltip), email (truncated + tooltip), logout icon button (aria/tooltip «تسجيل الخروج»).
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** no search; expandable sections have chevrons (rotating when open) and auto-expand for the section matching the current path.
- **Actions:** toggle section; navigate (closes the mobile drawer); theme toggle; logout (returns to `/auth/login`).
- **Dialogs/drawers/modals:** none.
- **States:** no state for hidden items (they are simply absent); active row = primary tint + bold; expanded section header tinted.
- **Notable UX patterns:** nested children shown in an indented rail with a start border; every row is at least a 44px touch target; active link highlighted with `bg-primary/10`.

### جرس الإشعارات (Notification Bell) (`src/app/components/NotificationBell.tsx`)
- **Route:** n/a (header of the shell)
- **Purpose:** Unread-count badge and a quick notification popover, refreshed automatically every 30 seconds.
- **Permissions/roles:** any signed-in user (shows only that user's notifications).
- **Layout & content:** 40px bell button with a red count bubble (caps at «99+»); popover panel (max 320px wide, clamped to the viewport) with header «الإشعارات» + «تحديد الكل كمقروء» link (only when unread > 0), a scrollable list (max ~20rem / 60% viewport height), and a footer «عرض الكل» link.
  - List row: status dot (primary = unread, muted = read), title, 2-line-clamped message, unread rows tinted.
- **Table/list columns:** n/a (card list)
- **Filters/search/sort/pagination:** none in the popover (newest first, capped to the bell limit).
- **Actions:** open/close panel; click row → marks it read, closes the panel, navigates to the notification link if present; «تحديد الكل كمقروء»; «عرض الكل» → `/settings/notifications`; «إعادة المحاولة» in the failure state.
- **Dialogs/drawers/modals:** the panel is a `role="dialog"` popover (not a modal).
- **States:** loading = no visible spinner (badge simply absent); empty «لا توجد إشعارات»; failure «تعذّر تحميل الإشعارات» + «إعادة المحاولة» (deliberately distinct from “no notifications”); per-action errors as toasts: «تعذّر تعليم الإشعار كمقروء» / «تعذّر تعليم كل الإشعارات كمقروءة» with «لم يتم حفظ التغيير. حاول مرة أخرى.».
- **Notable UX patterns:** Escape closes and returns focus to the bell; outside pointer-down closes; failure toast is raised once per failure episode, not on every poll.

### مسار التنقل (Breadcrumbs) (`src/app/components/Breadcrumbs.tsx`)
- **Route:** n/a (header)
- **Purpose:** Path trail derived from the current URL, with a compact “current page only” variant for phones.
- **Permissions/roles:** none (pure display).
- **Layout & content:** «الرئيسية» (links to `/dashboard`) followed by one crumb per known path segment; the last crumb is non-linked bold text; unknown terminal segments (record ids) render as «التفاصيل». Separators are chevrons mirrored in RTL.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** click any non-current crumb to navigate.
- **Dialogs/drawers/modals:** none.
- **States:** on `/dashboard` only the single «لوحة التحكم» crumb is shown (no home crumb); each label is truncated at ~12rem with a tooltip.
- **Notable UX patterns:** on `<md` the full trail is hidden and only the current label is displayed; crumbs wrap so a deep path cannot push the bell off screen.

### شرائط الحالة (Status Banners) (`src/app/components/StatusBanners.tsx`)
- **Route:** n/a (under the header of the shell)
- **Purpose:** Always-visible strip for two silent failure conditions: offline and no usable role.
- **Permissions/roles:** every signed-in user.
- **Layout & content:**
  - Missing role banner (destructive tint): «الدور المرتبط بحسابك غير موجود. راجع مدير النظام لإعادة تعيين صلاحياتك.»
  - Offline banner (amber tint): «لا يوجد اتصال بالإنترنت. قد تكون البيانات المعروضة قديمة — لن يتم تحديثها حتى يعود الاتصال.»
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** none (informational only).
- **Dialogs/drawers/modals:** none.
- **States:** both banners can appear stacked; the strip disappears entirely when online and the role is usable; owner accounts are exempt from the role banner.
- **Notable UX patterns:** `role="status"` + polite live region; each banner prefixed with a bold «!».

### خطأ في المسار (Route Error Screen) (`src/app/components/RouteError.tsx`)
- **Route:** `errorElement` of the `/auth` and `/` route trees
- **Purpose:** Full-page fallback when a route fails to render (including failed lazy chunk loads).
- **Permissions/roles:** any user in the affected route tree.
- **Layout & content:** centered column (max ~28rem) with a circular destructive-tinted alert icon, heading «تعذّر عرض هذه الشاشة», the Arabic explanation, a muted note card «إذا تكرر هذا الخطأ، تواصل مع مدير النظام واذكر اسم الشاشة التي ظهرت فيها المشكلة.» and a primary button.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «حاول مرة أخرى» (re-runs the route render).
- **Dialogs/drawers/modals:** none.
- **States:** generic message «تعذّر عرض هذه الشاشة بسبب خطأ في النظام. لم يتم حفظ أي بيانات.»; chunk-load variant «تعذّر تحميل الشاشة المطلوبة. تم تحديث الصفحة تلقائياً، وإن لم تظهر الشاشة أعد المحاولة.» (a chunk failure triggers one automatic reload per session).
- **Notable UX patterns:** error copy is always Arabic; the raw error only goes to the console.

### حارس المسار (Protected Route Guard) (`src/app/components/ProtectedRoute.tsx`)
- **Route:** n/a (wraps protected routes)
- **Purpose:** Blocks unauthenticated access and route-level permission failures.
- **Permissions/roles:** accepts a list of required permissions with “all” (default) or “any” semantics.
- **Layout & content:** renders a centered page spinner while the session initializes; otherwise the child page.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** none visible.
- **Dialogs/drawers/modals:** none.
- **States:** loading → spinner; not signed in → redirect to `/auth/login` (returning to the requested page after login); lacking permission → redirect to `/dashboard` where a warning toast explains «لا تملك صلاحية الوصول إلى هذه الصفحة» / «تم تحويلك إلى لوحة التحكم. تواصل مع مدير النظام إذا كنت تحتاج هذه الصلاحية.»
- **Notable UX patterns:** silent redirects are deliberately made explicit by the dashboard toast.

### حدود الخطأ (Error Boundary) (`src/app/components/ErrorBoundary.tsx`)
- **Route:** n/a (top-level wrapper)
- **Purpose:** Catches render crashes and shows an Arabic recovery screen instead of a blank app.
- **Permissions/roles:** all users.
- **Layout & content:** centered column with alert icon, «تعذّر عرض هذه الشاشة», explanation, note card, and two buttons.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «حاول مرة أخرى» (resets the boundary), «العودة للوحة التحكم» (link to `/`).
- **Dialogs/drawers/modals:** none.
- **States:** fallback message «تعذّر عرض هذه الشاشة بسبب خطأ في النظام. لم يتم حفظ أي بيانات.» or a mapped Arabic message; otherwise renders children.
- **Notable UX patterns:** full-viewport screen (no shell), so it always offers a way back to the dashboard.

### إنشاء سريع (Quick Create FAB) (`src/components/layout/QuickCreateFab.tsx`)
- **Route:** n/a (floating action in the shell)
- **Purpose:** Global shortcut to the create dialogs of many modules.
- **Permissions/roles:** the FAB is not rendered at all when the user has no permitted action; each menu entry is permission-filtered.
- **Layout & content:** circular 48px primary `+` button at bottom-end (rotates to an “x” when open); menu panel anchored above it with a small header «إنشاء سريع» and a scrollable action list (max 70% viewport height, max viewport width).
  - Entries (when permitted): «منتج جديد»، «فئة جديدة»، «مورد جديد»، «عميل جديد»، «مخزن جديد»، «موقع جديد»، «تحويل مخزون جديد»، «طلب شراء جديد»، «أمر شراء جديد»، «استلام بضائع جديد»، «قائمة مواد جديدة»، «أمر إنتاج جديد»، «أمر بيع جديد»، «تسليم جديد»، «عرض سعر جديد»، «فحص جودة جديد»، «عدم مطابقة جديد»، «إجراء تصحيحي جديد»، «أصل جديد»، «أمر صيانة جديد»، «قطعة غيار جديدة»، «مستند جديد»، «مستخدم جديد»، «دور جديد».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** none.
- **Actions:** toggle menu; each entry closes the menu and navigates (most to `?create=1`, which auto-opens that page's create dialog).
- **Dialogs/drawers/modals:** none of its own.
- **States:** hidden entirely with zero permitted actions.
- **Notable UX practices:** dimmed backdrop over the page; keyboard focus enters the menu on open and returns to the FAB on close; Escape closes.

### لوحة التحكم (Dashboard) (`src/app/pages/DashboardPage.tsx`)
- **Route:** `/dashboard` (also `/` redirect)
- **Purpose:** Factory overview: KPI cards, action alerts, and quick module access.
- **Permissions/roles:** any signed-in user; KPI groups and module cards appear only for domains the user may read.
- **Layout & content:**
  - Header band: «مرحباً، {displayName} — ملخص عمليات المصنع» + subtitle «متابعة فورية لمؤشرات الإنتاج والمخزون والمشتريات والجودة والصيانة.»
  - KPI grid (1 / 2 / 4 columns): «إجمالي المنتجات» (hint «مخزون منخفض: N»), «عناصر المخزون» (hint «مخزون سالب: N»), «مخزون منخفض» (hint «أصناف تحت حد إعادة الطلب», alert styling), «مخزون سالب» (hint «يتطلب جرداً فورياً», alert), «أوامر الإنتاج قيد التنفيذ» (hint «معلقة: N»), «أوامر إنتاج معلقة» (hint «بانتظار البدء»), «طلبات شراء مفتوحة» (hint «بانتظار التحويل إلى أوامر شراء»), «NCRs مفتوحة» (hint «تقارير عدم مطابقة»), «إجراءات تصحيحية متأخرة» (hint «CAPA تجاوزت موعدها»), «أوامر صيانة متأخرة» (hint «تجاوزت الخطة الزمنية»), «معدل التوفر» (hint «توفر المعدات»), «عناصر مخططة (MRP)» (hint «أوامر مخططة معلقة»).
  - Alerts panel (5/12 width on xl): «تنبيهات تتطلب إجراءً» + count pill («N تنبيه» / «لا تنبيهات»), rows with a title, a detail line and one CTA: «مراجعة» (low stock), «جرد» (negative stock), «عرض» (open requisitions / NCRs / overdue work orders), «متابعة» (overdue CAPAs), «بدء» (pending production orders).
  - Module shortcuts panel (7/12): «الوصول السريع للوحدات» and a 1–2 column card grid: «المخزون»، «المشتريات»، «الإنتاج»، «الجودة»، «الأصول والصيانة»، «المبيعات»، «المحاسبة»، «المستندات»، «التقارير»، «إدارة المستخدمين»، «دليل الاستخدام» — each with a 2-letter Arabic mark in a colored tile, title, 2-line description and a chevron.
  - Footer line «آخر تحديث: HH:MM:SS» (ar-EG) once data is loaded.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** none.
- **Actions:** alert CTA buttons navigate to the related module; module cards navigate; «إعادة المحاولة» re-runs the KPI load.
- **Dialogs/drawers/modals:** none; a warning toast is raised when arriving from a denied deep link.
- **States:** loading skeleton (header lines + 8 card skeletons + 6 list skeletons); no KPI cards → dashed card with the reason and a retry button («جارٍ إعادة المحاولة…» while fetching); messages distinguish permission denied («لا تملك صلاحية الوصول إلى بيانات بعض مؤشرات الأداء…»), missing index («تعذر تنفيذ أحد استعلامات مؤشرات الأداء — قد يكون فهرس Firestore مطلوباً مفقوداً…»), connectivity («تعذر الاتصال بخدمة البيانات…»), generic failure, and auth-unavailable («تعذّر التحقق من صلاحياتك مؤقتاً…»); a dashed note lists hidden domains: «بعض المؤشرات مخفية لأن حسابك لا يملك صلاحية قراءة الوحدات: …» or, when all are hidden, «تعذّر عرض أي مؤشر لأن حسابك لا يملك دوراً صالحاً…»; no modules → empty state «لا توجد وحدات متاحة لحسابك» with «فتح دليل الاستخدام».
- **Notable UX patterns:** alert-tinted KPI borders, tone-colored alert titles, `<mark>`-style count pill that changes color by worst severity.

### الصفحة غير موجودة (404) (`src/app/pages/NotFoundPage.tsx`)
- **Route:** `*` inside the app shell
- **Purpose:** Shown for unknown app paths while keeping the shell.
- **Permissions/roles:** signed-in users (top-level `*` outside the shell redirects to `/dashboard`).
- **Layout & content:** centered block with a large «404», «الصفحة غير موجودة», and two buttons.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «رجوع» (history back), «الذهاب إلى لوحة التحكم» (link).
- **Dialogs/drawers/modals:** none.
- **States:** only the static page.
- **Notable UX patterns:** buttons wrap on very narrow screens.

### تسجيل الدخول (Login) (`src/modules/auth/pages/LoginPage.tsx`)
- **Route:** `/auth/login`
- **Purpose:** Email/password sign-in into the ERP.
- **Permissions/roles:** public; signed-in visitors are redirected to `/dashboard`.
- **Layout & content:** 12-column split.
  - Form column (5/12 from `lg`): brand header (factory glyph tile, «نظام الحمد», «ELHAMD ERP») + theme toggle; heading «تسجيل الدخول إلى المنظومة»; subtitle «أدخل بيانات حسابك للوصول إلى وحدات المصنع حسب صلاحيات دورك الوظيفي.»; error alert box; form; RBAC info card («وصول محمي بالصلاحيات (RBAC)» + explanation); footer «© 2026 مصانع الحمد للصناعات الهندسية» and «الدعم الفني الداخلي».
  - Context column (7/12, `lg` only, aria «نبذة عن المنظومة»): green pill «منصة التصنيع الموحدة» + mono «ELHAMD ERP»; label «منصة التصنيع الموحدة»; headline «تحكم كامل في خطوط الإنتاج، المخازن، والقيود المحاسبية.»; paragraph; two feature cards «تتبع التشغيلات واللوت» (`WH-01..06`, «مراقبة فورية للأرصدة والتحويلات بين المستودعات.») and «ترحيل محاسبي مترابط» (`GL`, «ربط تلقائي بين إذون الاستلام وفواتير الموردين وقيود اليومية.»); footer «بيئة تشغيل آمنة» + «RBAC • Firestore».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** eye toggle for the password («إظهار كلمة المرور» / «إخفاء كلمة المرور»), «نسيت كلمة المرور؟» (opens the reset dialog), submit «تسجيل الدخول» (label «جاري تسجيل الدخول...» while pending), theme toggle.
- **Dialogs/drawers/modals:** «إعادة تعيين كلمة المرور» (see next entry).
- **States:** submitting disables the submit button; failure renders an inline alert with the Arabic error (e.g. «هذا الحساب غير نشط. يرجى التواصل مع مدير النظام.»، «تم إلغاء هذا الحساب. يرجى التواصل مع مدير النظام.»، credential/network messages).
- **Fields:** «البريد الإلكتروني» (email input, LTR, required, placeholder `name@elhamd-factory.com`), «كلمة المرور» (password input, LTR, required, placeholder `••••••••`, eye toggle at the end).
- **Notable UX patterns:** inputs have leading icons and stay LTR inside an RTL page; the brand/marketing column disappears entirely below `lg`; 44px minimum control heights.

### إعادة تعيين كلمة المرور (Forgot Password Dialog) (`src/modules/auth/components/ForgotPasswordModal.tsx`)
- **Route:** n/a (opened from login)
- **Purpose:** Sends a password-reset email.
- **Permissions/roles:** public.
- **Layout & content:** centered modal (max ~28rem, max 85% viewport height) over a blurred dark overlay. Header title «إعادة تعيين كلمة المرور» + close «X» (aria «إغلاق»). Scrollable body; footer actions.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «إلغاء»، «إرسال بريد إعادة التعيين» (spinner while sending; disabled when empty or sending), «تم» (after success), close X, backdrop click.
- **Fields:** «عنوان البريد الإلكتروني» (email input, required, placeholder `name@example.com`).
- **States:** idle form; sending (all dismiss controls disabled); success replaces the form with «تم إرسال بريد إعادة تعيين كلمة المرور.» / «يرجى التحقق من بريدك الإلكتروني واتباع التعليمات.» and a «تم» button; error alert «تعذر إرسال بريد إعادة التعيين.» or a translated message.
- **Notable UX patterns:** focus moves to the email field on open and returns to the previous element on close; Escape closes only the topmost dialog; body scroll locked behind the overlay; state resets each time it is dismissed.

### الملف الشخصي (Profile) (`src/modules/settings/pages/ProfilePage.tsx`)
- **Route:** `/settings/profile`
- **Purpose:** View account identity and edit display name/phone.
- **Permissions/roles:** any signed-in user (own profile only; role name comes from the session, no role catalogue needed).
- **Layout & content:** page title «الملف الشخصي» + «عرض وتعديل معلومات ملفك الشخصي».
  - Identity card (read-only, 2-column grid): «البريد الإلكتروني» (LTR, wrapping), «الدور» (role name, or «المالك» for owner, or «—»), «أنشئ في» (Arabic date, «غير متوفر» fallback); a red line «دورك غير مُسجَّل في النظام. راجع مدير النظام.» when the role is missing.
  - Edit card: «تعديل الملف الشخصي» / «تحديث اسمك ومعلومات الاتصال»; success banner «تم تحديث الملف الشخصي بنجاح.»; error banner «فشل تحديث الملف الشخصي.» or translated message; form fields «الاسم» (text) and «الهاتف» (text, LTR); buttons «حفظ التغييرات» («جاري الحفظ...» while saving) and «إعادة تعيين».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** save (disabled until dirty, valid and not saving); reset (disabled when not dirty).
- **Dialogs/drawers/modals:** none.
- **Validation:** «يجب أن يكون الاسم حرفين على الأقل»، «يجب أن لا يتجاوز الاسم 100 حرف»، «يجب أن لا يتجاوز الهاتف 20 حرف» (shown under each field).
- **States:** auth loading → centered spinner; missing user → red panel «المستخدم غير موجود.»; otherwise the two cards.

### الإشعارات (Notifications) (`src/modules/settings/pages/NotificationsPage.tsx`)
- **Route:** `/settings/notifications`
- **Purpose:** Full notification inbox with read actions and paging.
- **Permissions/roles:** any signed-in user (own notifications only).
- **Layout & content:** page header «الإشعارات» with description «N غير مقروء» (unread count); header action «تحديد الكل كمقروء»; a vertical list of cards: colored type dot (info blue, warning amber, success green, error red), title, «غير مقروء» pill on unread rows, message text, Arabic date-time, and row actions «تحديد كمقروء» + «عرض التفاصيل» (only when the notification carries a link); unread cards tinted; pagination bar at the bottom.
- **Table/list columns:** n/a (card list)
- **Filters/search/sort/pagination:** «صفوف لكل صفحة» select (10/20/30/50/100), range «1–N», «الصفحة X من Y», first/previous/next/last buttons.
- **Actions:** «تحديد الكل كمقروء» (disabled at zero unread; label «جاري التحميل...» while pending with success toast «تحديد الكل كمقروء» or an error toast «N/M — حدث خطأ» when some fail), per-row «تحديد كمقروء» (success toast «تحديد كمقروء», error toast «حدث خطأ»), «عرض التفاصيل» opens the linked record.
- **Dialogs/drawers/modals:** none.
- **States:** loading spinner; error line «حدث خطأ: <translated message>»; empty «لا توجد إشعارات»; while refetching the list dims to 60% opacity.

### الإعدادات العامة (General Settings) (`src/modules/settings/pages/GeneralSettingsPage.tsx`)
- **Route:** `/settings/general` (requires settings read)
- **Purpose:** Company identity, default warehouse and inventory/stocktake defaults.
- **Permissions/roles:** readable with `settings:read`; saving needs `settings:write` (all fields are disabled otherwise).
- **Layout & content:** title «الإعدادات العامة» + description «إعدادات النظام: بيانات الشركة والمخزن الافتراضي — والعمليات المالية تُضبط من إعدادات المحاسبة». Three card sections:
  - «بيانات الشركة» («تظهر في المستندات والتقارير»): «اسم الشركة» (required text), «اسم الشركة (إنجليزي)», «السجل التجاري / الرقم الضريبي», «البريد الإلكتروني» (email), «الهاتف», «العنوان» (full width); note «تُضبط العملة وبداية السنة المالية والحسابات المحاسبية من إعدادات المحاسبة — لا توجد حقول مالية مستقلة هنا.»
  - «المخزون»: «المخزن الافتراضي» (searchable picker, placeholder «بدون مخزن افتراضي»), «التنبيه على انتهاء الصلاحية (أيام)» (number 0–365), checkbox «السماح بكميات سالبة في المخزون» with an amber warning «تحذير: تفعيل هذا الخيار يبيح البيع بالزيادة وظهور أرصدة سالبة في المخزون — راجع الحركات قبل التفعيل.»
  - «الجرد الدوري (تصنيف ABC)» («عدد الأيام بين كل جرد فعلي حسب تصنيف الصنف — يُستخدم في جدول الجرد المستحق»): «الفئة A (أيام)»، «الفئة B (أيام)»، «الفئة C (أيام)" (numbers 1–3650).
  - Metadata footer «أنشئ في: … · آخر تحديث: …».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «حفظ الإعدادات» («جاري الحفظ...» while saving; disabled when read-only, not dirty or invalid), «إعادة تعيين» (disabled when not dirty).
- **Dialogs/drawers/modals:** none.
- **Validation:** «يجب إدخال اسم الشركة»، «الرجاء إدخال عدد أيام صحيح»، «يوم واحد على الأقل» (displayed under the field).
- **States:** loading spinner; load error panel «فشل تحميل الإعدادات.» (or translated); success banner «تم حفظ الإعدادات بنجاح.»; save error «فشل حفظ الإعدادات.»; read-only notice «لديك صلاحية قراءة الإعدادات فقط — الحفظ يتطلب صلاحية settings:write.»; attempted save without permission → red «لا تملك صلاحية حفظ الإعدادات.»

### تغيير كلمة المرور (Change Password) (`src/modules/settings/pages/ChangePasswordPage.tsx`)
- **Route:** `/settings/password`
- **Purpose:** Update the signed-in user's password.
- **Permissions/roles:** any signed-in user (own account).
- **Layout & content:** title «تغيير كلمة المرور» + «تحديث كلمة مرور حسابك»; card «كلمة المرور» with «أدخل كلمة المرور الحالية وكلمة المرور الجديدة»; success banner «تم تحديث كلمة المرور بنجاح.»; error banner; three password fields: «كلمة المرور الحالية»، «كلمة المرور الجديدة»، «تأكيد كلمة المرور الجديدة».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** «تحديث كلمة المرور» («جاري التحديث...» while pending; disabled when not dirty/invalid), «إعادة تعيين».
- **Dialogs/drawers/modals:** none.
- **Validation:** «كلمة المرور الحالية مطلوبة»، «يجب أن تكون كلمة المرور الجديدة 8 أحرف على الأقل»، «يرجى تأكيد كلمة المرور الجديدة»، «كلمتا المرور غير متطابقتين» (on the confirm field).
- **States:** success resets the form; error shows the translated failure («فشل تحديث كلمة المرور.» fallback).

### المستخدمون والصلاحيات (Users) (`src/modules/admin/pages/UsersPage.tsx`) + section tabs (`src/modules/admin/components/AdminSectionTabs.tsx`)
- **Route:** `/users` (requires users read)
- **Purpose:** Manage staff accounts, assign roles and handle activation/restore.
- **Permissions/roles:** route needs `users:read`; create/edit/toggle need `users:write`; delete/deactivate needs `users:delete`; changing a user's role needs `roles:write`.
- **Layout & content:** page title «المستخدمون والصلاحيات», description «إدارة حسابات موظفي المصنع، مصفوفة الصلاحيات (RBAC)، وسجلات التدقيق.»; section tabs directly under the header:
  - Tabs (nav aria «أقسام الإدارة»): «المستخدمون»، «الأدوار ومصفوفة الصلاحيات»، «سجل التدقيق» (underline tabs, active = primary).
  - Primary action «إضافة مستخدم» (only with users write).
  - Toolbar search «بحث في المستخدمين...» with clear button.
  - Data table with sticky actions column; pagination 20 rows per page (cursor-based, next page enabled while more results exist).
- **Table/list columns (in order):** «الاسم» (sortable)، «البريد الإلكتروني» (sortable, hidden below `lg`)، «الدور»، «الحالة»، *(actions column, no header label)*.
- **Filters/search/sort/pagination:** debounced search (resets to page 1), sortable name/email headers, page-size fixed at 20, previous/next paging.
- **Actions (row):** «عرض» (details drawer); «استرجاع» (deleted rows, needs users write); «تعديل» and «تعطيل»/«تفعيل» (non-deleted rows, needs users write); «تعطيل» in destructive red for the delete flow (needs users delete, hidden on your own row and on deleted rows).
- **Dialogs/drawers/modals:**
  - Create/Edit dialog «إضافة مستخدم» / «تعديل مستخدم»: «البريد الإلكتروني» (email, required, disabled when editing)، «كلمة المرور» (password, create only; 8+ chars)، «الاسم المعروض» (required)، «الدور» (searchable picker, placeholder «اختر الدور...»، options exclude owner/deactivated roles unless it is the current role، «(معطّل)» suffix on inactive)، a live permission-preview box «صلاحيات الدور "<name>":» with chips، «الهاتف». Buttons «حفظ» / «إلغاء»; error banner inside the dialog.
  - Confirm «تعطيل المستخدم» (delete flow, destructive, confirm «تعطيل»): `سيتم تعطيل حساب "NAME" (EMAIL). لن يتمكن من تسجيل الدخول مجدداً، وستُنهى جلسته الحالية عند تحديث الصفحة.`
  - Confirm «تعطيل المستخدم» / «تفعيل المستخدم» (status toggle): `هل تريد تعطيل NAME؟` / `هل تريد تفعيل NAME؟`.
  - Confirm «استرجاع حساب محذوف؟»: `سيُعاد تفعيل حساب "NAME" (EMAIL). لن ينجح الاسترجاع إذا كان دوره محذوفاً أو معطّلاً.`، confirm «استرجاع».
  - Details drawer «<display name>» / «تفاصيل المستخدم»: «الاسم»، «البريد الإلكتروني»، «الدور»، «صلاحيات الدور» (chips)، «الهاتف»، «الحالة» («نشط»/«غير نشط»)، «تاريخ الإنشاء»، «تاريخ التحديث».
- **States:** table skeleton, empty «لا توجد سجلات», error state with retry; status badge «نشط»/«غير نشط»/«محذوف»; dialog messages «يرجى تصحيح الحقول المطلوبة.»، «لا تملك صلاحية تغيير أدوار المستخدمين.»، «لا يمكن تحديث الدور»، «غير مسجل الدخول»، «فشل تحديث الدور (<code>)»، «خطأ في تحديث المستخدم»، «فشل إنشاء المستخدم (<code>)»، «خطأ في الشبكة»; toasts «خطأ» + message for toggle/delete/restore failures.
- **Notable UX patterns:** two row actions share the label «تعطيل» (one toggles, one deletes) — a known copy issue; deleted accounts are red-badged and offer restore instead of toggles; deep link `?create=1` opens the create dialog.

### الأدوار (Roles) (`src/modules/admin/pages/RolesPage.tsx`)
- **Route:** `/roles` (requires roles read)
- **Purpose:** RBAC role catalogue with per-role permission matrix and lifecycle.
- **Permissions/roles:** add/edit/delete need `roles:write`; user counts need `users:read`.
- **Layout & content:** title «الأدوار», description «مصفوفة الصلاحيات (RBAC) لكل دور وظيفي وأثرها على وصول المستخدمين.»; section tabs («المستخدمون» / «الأدوار ومصفوفة الصلاحيات» / «سجل التدقيق»); primary action «إضافة دور» (disabled without rights, tooltip «يتطلب صلاحية إدارة الأدوار (roles:write)»); read-only banner «العرض للقراءة فقط. تحتاج صلاحية roles:write لإضافة أو تعديل الأدوار.»
  - One card per role: role name, description, badges «نظامي» and «معطّل»، permission chips, meta line «المستخدمون: N/…»، «أنشئ في: …»، «آخر تحديث: …»; card actions «تفعيل» (inactive roles, including system)، «تعديل»، «تعطيل» (non-system only).
- **Table/list columns:** n/a (card list)
- **Filters/search/sort/pagination:** none.
- **Actions:** «إضافة دور»، «تعديل»، «تعطيل»، «تفعيل».
- **Dialogs/drawers/modals:**
  - «إنشاء دور» / «تعديل الدور» (large dialog): «الاسم» (text; save does nothing while blank)، «الوصف» (text)، «الصلاحيات» (2-column checkbox grid of every permission; a checkbox is disabled and 50% opacity when the actor cannot grant it, tooltip «لا يمكنك منح صلاحية لا تملكها»); buttons «حفظ» / «إلغاء».
  - Confirm «تعطيل الدور»: `هل أنت متأكد من تعطيل الدور "<name>"؟` with extra body: user count line («المستخدمون المرتبطون بهذا الدور: N» or «لا يمكن عرض عدد المستخدمين المرتبطين بهذا الدور (يتطلب صلاحية عرض المستخدمين).»), a destructive warning when holders exist («بعد التعطيل سيفقد حاملو هذا الدور صلاحياته — أعد إسنادهم إلى دور آخر.») and «لن يتم حذف الدور نهائياً؛ يمكنك إعادة تفعيله لاحقاً.»
  - Confirm «تفعيل دور معطّل؟»: `سيُعاد تفعيل الدور "<name>". سيستعيد كل حامل له صلاحيات هذا الدور.`
- **States:** loading spinner; empty «لا توجد أدوار»; toasts for create/update («تم إنشاء الدور بنجاح.» / «تم تحديث الدور بنجاح.»), deactivate («تم حذف الدور بنجاح.») and reactivate («تم تفعيل الدور») plus error toasts.
- **Notable UX patterns:** system roles cannot be edited/deactivated but can be reactivated; an inactive role is visually marked and its badge is destructive.

### سجل التدقيق (Audit Logs) (`src/modules/admin/pages/AuditLogsPage.tsx`)
- **Route:** `/audit-logs` (requires audit read)
- **Purpose:** Compliance log browser with filters, paging and a detail drawer.
- **Permissions/roles:** route requires `audit:read`; the user filter requires `users:read`; the page also re-checks audit read and shows a denial panel.
- **Layout & content:** title «سجل التدقيق», description «عرض سجل التدقيق للنظام»; filter bar (wrapping, each control full width on phones / fixed width from `sm`); table card with horizontal scroll (min 760px); paging row.
- **Table/list columns (in order):** «الإجراء» (colored badge)، «المصدر»، «معرّف السجل»، «المستخدم»، «الوقت»، «التفاصيل» (row button «عرض»).
- **Filters/search/sort/pagination:**
  - «تصفية حسب المستخدم» picker (disabled with placeholder «يتطلب صلاحية عرض المستخدمين (users:read)» when not readable)
  - «تصفية حسب المصدر» free-text input
  - «تصفية حسب الإجراء» picker (options: «إنشاء»، «تعديل»، «حذف»، «موافق»، «رفض»، «إكمال»، «بدء»، «إنشاء استلام» plus any action present on the current page)
  - «من تاريخ» and «إلى تاريخ» native date inputs
  - «تحديث» button (resets to page 1 and reports success/failure)
  - Paging: range «1–50 من N»، «السابق»، «التالي» (50 per page)
- **Actions:** every filter change resets paging; «عرض» opens the details drawer; «تحديث» refetches; retry inside the error panel.
- **Dialogs/drawers/modals:** Drawer «تفاصيل سجل التدقيق» with fields «الإجراء»، «المورد»، «معرّف السجل»، «المستخدم»، «الوقت»، «عنوان IP»، followed by field diffs rendered as «قبل → بعد» and related-invoice diff groups labelled «فاتورة <id> · <label>»؛ then any remaining stored detail entries.
- **States:** no-permission panel «لا تملك صلاحية عرض سجل التدقيق»; loading spinner; failure panel «تعذّر تحميل سجلات التدقيق» + translated reason + «لم يُعرض أي سجل. هذا يعني أن التحميل فشل، لا أنه لا توجد عمليات مسجّلة.» + «حاول مرة أخرى» («جارٍ إعادة المحاولة…»); empty «لا توجد سجلات تدقيق»; refetch toasts «تم تحديث سجلات التدقيق» / «تعذّر تحديث سجلات التدقيق».
- **Notable UX patterns:** the failure state deliberately precedes the empty state; action badges are color-coded; IDs/emails are LTR, truncated with tooltips; the raw module code is hidden in the cell (em dash) and only available in the drawer.

### مقاطع قسم الإدارة (Admin Section Tabs) (`src/modules/admin/components/AdminSectionTabs.tsx`)
- **Route:** n/a (rendered on `/users` and `/roles`)
- **Purpose:** Cross-navigation between the three administration screens.
- **Permissions/roles:** links are always rendered; the destination routes enforce their own permissions.
- **Layout & content:** horizontal, wrapping underline tab strip (aria «أقسام الإدارة») with «المستخدمون»، «الأدوار ومصفوفة الصلاحيات»، «سجل التدقيق».
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** click a tab to navigate.
- **Dialogs/drawers/modals:** none.
- **States:** active tab = primary underline and text; inactive = muted with hover.
- **Notable UX patterns:** real links styled as tabs (not ARIA tabs); 44px minimum height.

### دليل الاستخدام (User Manual) (`src/modules/help/pages/UserManualPage.tsx`)
- **Route:** `/user-manual`
- **Purpose:** Renders the shipped Markdown user guide with a table of contents and print support.
- **Permissions/roles:** open to every signed-in user (no permission).
- **Layout & content:**
  - Page header «دليل الاستخدام» + «كل ما تحتاج معرفته لاستخدام نظام إدارة المصنع بوضوح».
  - Help banner «كيف تستخدم هذا الدليل» with 5 legend tiles: «فهرس»، «المحتوى»، «الرسوم»، «البحث»، «التفاعل» (each with an icon and a one-line description).
  - Two-column layout from `lg`: TOC sidebar (sticky, own scrollbar) + content.
    - TOC card «فهرس الدليل» + pill «اضغط للانتقال»، heading buttons (levels 1–3, indented, active one tinted), empty text «لا توجد عناوين».
    - Content legend chips: «المحتوى»، «الرسوم»، «الجداول»، «اضغط للتكبير»، «قابلة للنسخ».
    - Markdown article (Arabic file for the Arabic UI, English file otherwise) with styled headings, paragraphs, lists, tables, blockquotes, inline code, code blocks, links opening in a new tab, and diagram blocks.
  - Keyboard shortcuts card «اختصارات لوحة المفاتيح»: `F` «بحث»، `← →` «تنقل بين العناوين»، `Enter` «افتح العنوان»، `P` «طباعة» (displayed as hints).
  - Centered print button «طباعة الدليل» (triggers the browser print dialog; print CSS hides the TOC, banners and legends).
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** TOC click-to-scroll; scroll-spy highlights the current section.
- **Actions:** TOC navigation، print.
- **Dialogs/drawers/modals:** none.
- **States:** loading spinner under the header; error card «تعذر تحميل دليل المستخدم» + the message + «إعادة المحاولة» (reloads the page).
- **Notable UX patterns:** full RTL for Arabic, `dir="ltr"` switch for English; diagrams are rendered inside framed cards with a caption «🔷 <title> · اسحب للتنقل · عجلة للزوم» (Arabic) / drag & zoom hints (English).

### عدة الدليل (Manual Kit) (`src/modules/help/ManualKit.tsx`)
- **Route:** n/a (reusable manual building blocks)
- **Purpose:** Presentation primitives used to author manual content.
- **Permissions/roles:** n/a
- **Layout & content:** icon set (module icons such as dashboard, user-plus, shield-check, mouse-pointer, git-branch, log-in, users, folder, archive, cart, factory, shield, wrench, receipt, file-text, bar-chart, settings, help); «Flow» row of chips joined by arrows (with an optional dashed danger chip «إلغاء»); «Callout» boxes in info/success/warning/danger tones with an optional bold title and a thick start border; «Steps» numbered circles; «Bullets» dot list; «Facts» grid of label/value tiles; «PermChip» monospace permission token; «PermTable» with columns «المجال»، «قراءة»، «كتابة»، «إضافات» (em dash when no extra); «ManualSection» collapsible card (icon tile, title, subtitle, chevron rotating when open, content revealed below a divider).
- **Table/list columns:** PermTable = «المجال»، «قراءة»، «كتابة»، «إضافات».
- **Filters/search/sort/pagination:** none.
- **Actions:** toggle a manual section open/closed.
- **Dialogs/drawers/modals:** none.
- **States:** section expanded/collapsed (`aria-expanded`).
- **Notable UX patterns:** tone chips for statuses, RTL-aware arrows and spacing.

### رسوم الدليل (Manual Diagrams) (`src/modules/help/components/ManualDiagrams.tsx`)
- **Route:** n/a (rendered inside the manual)
- **Purpose:** Static flow illustrations for each business process.
- **Permissions/roles:** n/a
- **Layout & content:** step cards (optional number circle, title, subtitle, tone variants default/primary/success/warning/danger/muted), down/branch arrows, pill notes, and these diagrams:
  - Login: «افتح الرابط» → «اكتب بريدك وكلمة المرور» → «تسجيل الدخول» → «الصفحة الرئيسية».
  - Layout: three colored panels «القائمة اليسرى» («كل الأقسام»)، «الشريط العلوي» («الجرس + المظهر»)، «المنطقة الوسطى» («محتوى الصفحة»).
  - Task: «اضغط إضافة...» («أو زر +») → «املأ الحقول *» → «حفظ» → «يظهر في الجدول».
  - Transfer: 1 «تنشئ تحويل» («مسودة») → 2 «زميل يوافق» («موافق عليه») → 3 «تنفذ النقل» («مكتمل») + note «ينقص من مصدر ويزيد في وجهة»؛ branch «ملغى» («قبل الاكتمال فقط»)؛ footnote «لا يمكنك الموافقة على تحويلك بنفسك».
  - Requisition: «مسودة» → «مرسل» → «موافق عليه» → pill «يتحول لأمر شراء»؛ legend dots «مرفوض»، «ملغى».
  - Order: «مسودة» → «موافق عليه» → «مرسل» → «مستلم كليًا / جزئيًا».
  - Receipt: «مسودة» → «مرحّل» («وارد») | «ملغى».
  - Production order: 1 «إنشاء» («معلق») → 2 «موافقة زميل» («موافق عليه») → 3 «بدء» («قيد التنفيذ») → 4 «إكمال» («مكتمل») + «يستهلك المواد وينتج المنتج» + «ملغى».
  - BOM: «مسودة» → «نشط» → «مؤرشف».
  - Quality (three stacked rows): «الفحص:» «مجدول» → «قيد التنفيذ» → «مكتمل»؛ «NCR:» «مفتوح» → «تحقيق» → «مغلق»؛ «CAPA:» «مفتوح» → «تحقق» → «فعال».
  - Maintenance: «مجدولة» → «قيد التنفيذ» → «مكتملة» («+ القطع») + note «يخصم تلقائيًا».
  - Sales: «عرض سعر» («مسودة») → «تحويل» → «أمر بيع» («معلق») → «موافق عليه» («حجز») → «مكتمل».
  - SimpleFlow: generic pills from comma/arrow-separated steps.
- **Table/list columns:** n/a
- **Filters/search/sort/pagination:** n/a
- **Actions:** none (static illustrations).
- **Dialogs/drawers/modals:** none.
- **States:** static.
- **Notable UX patterns:** diagrams shrink to the container width on phones; dark-mode-aware tones.

### مكتبة المستندات (Documents) (`src/modules/documents/pages/DocumentsPage.tsx`)
- **Route:** `/documents` (requires documents read)
- **Purpose:** Upload, browse, download and delete company documents (certificates, supplier invoices, drawings) linked to records.
- **Permissions/roles:** route needs `documents:read`; upload/delete need `documents:write`; reference pickers need the corresponding module read permissions.
- **Layout & content:** title «مكتبة المستندات», description «أرشفة الشهادات الهندسية، فواتير الموردين، ورسومات التشغيل المرتبطة بالسجلات.»; primary action «رفع مستند جديد» (only with write); toolbar search «بحث في المستندات...»; a vertical list of document rows (each: file-extension badge, filename, meta line, actions); pagination.
  - Row meta line: «<module> · <reference> · <date> · <size> · <uploader>».
- **Table/list columns:** card rows rather than a table (extension badge | name + meta | actions).
- **Filters/search/sort/pagination:** debounced text search; «صفوف لكل صفحة» select (10/20/30/50/100); prev/next/first/last pager with «الصفحة X من Y» (cursor-based).
- **Actions (row):** «عرض» (details drawer)، «تحميل» (downloads the file)، «حذف» (write only, destructive).
- **Dialogs/drawers/modals:**
  - Upload dialog «رفع مستند» (file chosen) / «إضافة بيانات المستند» (no file yet): dropzone «أسقط ملف هنا أو انقر للتصفح» + «PDF, DOCX, XLSX, PNG, JPG — حد أقصى 3 ميجابايت»; «الوحدة *» (select: «اختر الوحدة...»، «عام»، «المخزون»، «الإنتاج»، «المشتريات»، «المبيعات»، «الجودة»، «البيانات الأساسية»); «نوع المرجع» (select «عام»، «منتج»، «أمر»، «عميل»، «مورد»); «رقم المرجع» — free text «اختياري» for general, otherwise a search box «ابحث لتضييق الخيارات…» + entity picker (+ permission alert «لا تملك صلاحية قراءة: …»، load-failure alert، cap note «يتم عرض أحدث 25 عنصراً فقط — استخدم البحث للوصول إلى ما هو أقدم.»); selected-file card (name + size in MB); buttons «رفع» / «إلغاء».
  - Confirm «حذف المستند» (destructive, confirm «حذف»): `سيتم حذف المستند "<name>" نهائياً من GitHub. هل تريد المتابعة؟` (generic text when the name is unknown); inline delete error.
  - Details drawer titled with the filename (or «تفاصيل المستند»): «الاسم»، «النوع»، «الوحدة»، «نوع المرجع»، «المرجع»، «الحجم»، «رفع بواسطة»، «الحالة»، «أنشئ في».
- **States:** loading spinner; load error «فشل في تحميل المستندات: …»; empty «لم يتم رفع أي مستندات بعد»; upload error banner in the dialog (e.g. «يرجى اختيار الوحدة.»، «فشل رفع المستند.»); download error line under the list; unsupported type «نوع الملف غير مدعوم. المسموح: .pdf,.docx,.xlsx,.png,.jpg,.jpeg»; too large «الملف كبير جداً. الحد الأقصى 3 ميجابايت.»
- **Notable UX patterns:** long filenames truncate with tooltips; references resolve to human labels («منتج غير متوفر» etc. when the linked record cannot be read); touch targets are 44px on phones, compact from `sm`؛ `?create=1` opens the upload dialog.

## 4. Master data & inventory

### Shared shell primitives (used across these screens)

- **Page header** (`PageHeader`): `<h1>` page title + one supporting description line; action slot on the opposite side, wrapping (`flex-wrap`) instead of overflowing. In RTL the title sits at the right and the actions at the left.
- **Search box** (`SearchInput`): magnifier icon inside the field, placeholder is also the accessible name, 300 ms debounce, an `×` clear button (`aria-label="مسح البحث"`) appears only when the field has text; native WebKit clear button suppressed.
- **Searchable picker** (`SelectField`, used for every entity dropdown): trigger button shows the human label (plus `· CODE` when the option carries a code), a portalled panel with a search input (`بحث بالاسم أو الكود...`), option rows with primary label, mono code and optional secondary line, a `✓` on the selected row, and distinct empty states: `جاري تحميل العناصر…`, `تعذّر تحميل العناصر: <reason>`, `لا توجد نتائج مطابقة` (while searching) / `لا توجد عناصر لعرضها`, plus `يُعرض أول N عنصر فقط — استخدم البحث للوصول إلى بقية العناصر.` when the list is capped. Keyboard: ↑/↓ to move, Enter to pick, Escape closes only the picker.
- **Pagination bar** (`PaginationControls`): `صفوف لكل صفحة` + select `10 / 20 / 30 / 50 / 100`; range `from–to` (`من N` only when a total is known); pager `الصفحة N من M` with first `الصفحة الأولى` / previous `الصفحة السابقة` / next `الصفحة التالية` / last `الصفحة الأخيرة` icon buttons (first/last hidden below `sm`), arrows mirrored in RTL.
- **Table** (`DataTable`): card frame `rounded-xl border bg-card`; header row `bg-muted/50`; sortable headers are buttons with an asc `^` / desc `v` chevron; the `actions` column is sticky to the inline-end edge. Rows hover with a primary tint.
- **Table states** (`DataTable`): loading = 5-row skeleton; error = alert icon, `خطأ في تحميل البيانات`, localized reason, `حاول مرة أخرى` retry button; after 15 s of loading it flips to the error state with `تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.`; empty = dashed-box icon + `لا توجد سجلات` (or page-specific copy).
- **Create/edit dialog** (`FormDialog`): title header with close `×` (`aria-label="إغلاق"`), scrollable body, optional red error banner, footer `إلغاء` + primary `حفظ` (spinner while saving). Escape and backdrop click are ignored while saving.
- **Confirm dialog** (`ConfirmDialog`): title, description (scroll-capped), optional body, footer `إلغاء` + confirm button (`تأكيد` default, red for `destructive`), focus starts on Cancel, spinner while running.
- **Details drawer** (`DetailsDrawer`): see its own entry below.
- **Toasts**: bottom-inline corner stack, `success` (green) / `error` (red, assertive) / `info` (blue) / `warning` (amber), auto-dismiss ~4 s, repeat of the same toast collapses into one with an `N×` counter, per-toast `إغلاق التنبيه`.
- **Route guard**: unauthenticated → redirect to `/auth/login`; missing permission → redirect to `/dashboard` carrying the denied path (dashboard explains it).

---

### الفئات (Categories) (`src/modules/master-data/pages/CategoriesPage.tsx`)
- **Route:** `/master-data/categories`
- **Purpose:** Manage product categories (name + description) used by the product catalogue.
- **Permissions/roles:** route requires `categories:read`. `إضافة فئة`, row `تعديل` and row `حذف` appear only with `categories:write` (otherwise the menu holds only `عرض التفاصيل`).
- **Layout & content:** page header `الفئات` / `إدارة فئات المنتجات` + primary header button `إضافة فئة`; toolbar with search; data table; pagination; details drawer.
- **Table/list columns:** `الاسم` (sortable) · `الوصف` (single line, truncated at 220 px, `-` when empty, full text on hover) · `الحالة` (status pill) · actions column (header-less, sticky).
- **Filters/search/sort/pagination:** search `بحث في الفئات...`; column sorting on `الاسم`; paged list (page-size select 10/20/30/50/100, `الصفحة N من M`, no total count).
- **Actions:** header `إضافة فئة`; per-row menu (`aria-label="الإجراءات"`, `⋮`): `عرض التفاصيل`, `تعديل` (write only), `حذف` (write only, red).
- **Dialogs/drawers/modals:**
  - `إضافة فئة` / `تعديل فئة` (form dialog, opens from the header button, a `?create=1` deep link, or `تعديل`): `الاسم` (text, required — `الاسم مطلوب`), `الوصف` (textarea, optional). Buttons `إلغاء` / `حفظ`. On success toast `تم الحفظ` + `تمت إضافة الفئة "X" بنجاح.` or `تم تحديث الفئة "X" بنجاح.`; on failure toast `خطأ` + localized reason (fallback `فشل حفظ الفئة.`).
  - `حذف الفئة` (confirm, destructive, opens from row `حذف`): description names the category and warns it may be used by products, that the linked-product count is **not** shown here, and that it can be restored later (`يمكن استعادتها لاحقاً.`). Buttons `إلغاء` / `حذف`. Success toast `تم الحذف` + `تم حذف الفئة "X" بنجاح.`
  - Details drawer (`عرض التفاصيل`): title = category name (fallback `تفاصيل الفئة`); fields `الاسم`, `الوصف`, `الحالة`, `أنشئ في`, `آخر تحديث`.
- **States:** table skeleton while loading; error card with retry; empty message `لا توجد سجلات`; save/delete buttons show a spinner while pending; form-level field errors in red.
- **Notable UX patterns:** status pill green `نشط` / grey `غير نشط`; destructive menu item in red; `الوصف` never widens the table (truncate + tooltip); `?create=1` deep link opens the create dialog and then removes the param.

### الأصناف والمنتجات (Products) (`src/modules/master-data/pages/ProductsPage.tsx`)
- **Route:** `/master-data/products`
- **Purpose:** Manage raw materials, semi-finished and finished products with cost/price, unit, ABC class and packaging data.
- **Permissions/roles:** route requires `products:read`; create/edit/delete require `products:write`. The category picker additionally reads categories, so a user without `categories:read` sees an inline red category error instead of the list (deliberately not widened at the route).
- **Layout & content:** header `الأصناف والمنتجات` / `إدارة المواد الخام، نصف المصنعة، والمنتجات النهائية مع تتبع التكلفة وحدود الطلب.` + `إضافة صنف جديد`; toolbar search; wide table; pagination; details drawer.
- **Table/list columns:** `الكود` (sortable) · `الاسم` (sortable) · `الفئة` (name, `—` + id tooltip when unresolvable) · `الوحدة` · `سعر الوحدة` (sortable, `X ج.م`, numeric, hidden below `md`) · `التكلفة` (`X ج.م`, numeric, hidden below `lg`) · `الحالة` · actions column.
- **Filters/search/sort/pagination:** search `بحث في المنتجات...`; sorting on code/name/unit price; paged list with page-size select.
- **Actions:** header `إضافة صنف جديد`; row menu: `عرض التفاصيل`, `تعديل`, `حذف` (red; write only).
- **Dialogs/drawers/modals:**
  - `إضافة منتج` / `تعديل منتج` (wide form dialog):
    - `الكود (SKU)` (text, required `الكود مطلوب`, auto-suggested `PRD…` on create, tooltip `يُنشأ تلقائياً، ويمكنك تعديله`).
    - `الفئة` (searchable picker, required `الفئة مطلوبة`, remote-searched, capped-list notice).
    - inline red category-load error: `تعذّر تحميل الفئات: لا يملك حسابك صلاحية «categories:read». راجع الأدوار الممنوحة لك.` or `تعذّر تحميل الفئات: <reason>`.
    - `الاسم` (required `الاسم مطلوب`).
    - `الوحدة` (picker: قطعة، كجم، جرام، طن، متر، لتر، علبة، كرتونة، حزمة، أخرى; required `الوحدة مطلوبة`).
    - `الباركود` (text, optional).
    - `سعر الوحدة` (number, min 0, required `سعر الوحدة مطلوب` / `سعر الوحدة يجب أن يكون أكبر من أو يساوي صفر`).
    - `تكلفة الوحدة` (number, min 0, required `تكلفة الوحدة مطلوبة` / `تكلفة الوحدة يجب أن تكون أكبر من أو يساوي صفر`).
    - `فئة الجرد الدوري (ABC)` (select: `بدون تصنيف (تُعامل كـ C)`, `A — جرد متكرر`, `B — جرد متوسط`, `C — جرد متباعد`).
    - `الوصف` (textarea), `ملاحظات` (textarea).
    - Footer `إلغاء` / `حفظ`. Success toasts `تم الإضافة` + `تم إضافة المنتج بنجاح.` / `تم التحديث` + `تم تحديث بيانات المنتج بنجاح.`; duplicate code shows inline `الكود مستخدم بالفعل.`
  - `حذف المنتج` (confirm, destructive): description names product + code + category, warns it may be used in BOMs/stock/orders (not checked here), restorable later. Buttons `إلغاء` / `حذف`.
  - Details drawer: title = product name (fallback `تفاصيل المنتج`); fields `الكود`, `الاسم`, `الفئة`, `الوحدة`, `فئة ABC` (defaults to `C (افتراضي)`), `الوصف`, `ملاحظات`, `الباركود`, `حجم العبوة` (`N unit (package unit)`), `الحالة`.
- **States:** skeleton, error card + retry, `لا توجد سجلات`, pending spinners, red field errors, category-picker load error line.
- **Notable UX patterns:** responsive column ladder (identity/name/status/actions always, price from `md`, cost from `lg`); category ids are never printed as cell text (shows `—` with tooltip); ABC is explained in the option labels; numbers right-aligned with tabular figures.

### الموردون (Suppliers) (`src/modules/master-data/pages/SuppliersPage.tsx`)
- **Route:** `/master-data/suppliers`
- **Purpose:** Manage supplier records: contact, address, tax id, payment terms.
- **Permissions/roles:** route `suppliers:read`; write actions need `suppliers:write`.
- **Layout & content:** header `الموردون` / `إدارة الموردين` + `إضافة مورد`; search; table; pagination; details drawer.
- **Table/list columns:** `الكود` (sortable) · `الاسم` (sortable) · `جهة الاتصال` (hidden below `md`) · `البريد الإلكتروني` (LTR isolated, truncated 160 px, `—`, hidden below `xl`) · `الهاتف` (hidden below `lg`) · `شروط الدفع` (hidden below `lg`) · `الحالة` · actions column.
- **Filters/search/sort/pagination:** search `بحث في الموردين...`; sorting on code/name; paged list.
- **Actions:** header `إضافة مورد`; row menu: `عرض التفاصيل`, `تعديل`, `حذف` (red).
- **Dialogs/drawers/modals:**
  - `إضافة مورد` / `تعديل مورد` (form dialog):
    - `الكود` (required `الكود مطلوب`, auto `SUP…`, tooltip `يُنشأ تلقائياً، ويمكنك تعديله`), `الهاتف` (required `الهاتف مطلوب`).
    - `الاسم` (required `الاسم مطلوب`).
    - `جهة الاتصال` (required `جهة الاتصال مطلوبة`), `البريد الإلكتروني` (optional, `بريد إلكتروني غير صالح`).
    - Fieldset `العنوان`: `العنوان سطر 1` (required `العنوان مطلوب`), `العنوان سطر 2`, `المدينة` (required `المدينة مطلوبة`), `المنطقة`, `الرمز البريدي`, `الدولة` (required `الدولة مطلوبة`).
    - `الرقم الضريبي`, `شروط الدفع` (select: `نقدي`, `صافي`, `أخرى`), `عدد أيام السداد` (number ≥ 0, `عدد أيام السداد مطلوب` / `عدد الأيام لا يمكن أن يكون سالباً`), `نسبة الخصم المبكر %` (number 0–100, `أدخل نسبة خصم صحيحة` / `نسبة الخصم يجب أن تكون بين 0 و 100`).
    - `ملاحظات` (textarea). Footer `إلغاء` / `حفظ`. No success toast; failures toast `خطأ` + reason (`فشل حفظ المورد.`).
  - `حذف المورد` (confirm, destructive): names supplier + code, warns about open POs/invoices (not checked here), restorable later. `إلغاء` / `حذف`.
  - Details drawer: title = supplier name (fallback `تفاصيل المورد`); fields `الكود`, `الاسم`, `جهة الاتصال`, `البريد الإلكتروني`, `الهاتف`, `العنوان` (`line1, city, country`), `الرقم الضريبي`, `شروط الدفع`, `ملاحظات`, `الحالة`.
- **States:** skeleton / error card + retry / `لا توجد سجلات`.
- **Notable UX patterns:** email and phone are Latin runs isolated LTR and truncated with tooltips; payment-terms label is a shared formatter over structured or legacy text.

### العملاء (Customers) (`src/modules/master-data/pages/CustomersPage.tsx`)
- **Route:** `/master-data/customers`
- **Purpose:** Manage customer records incl. credit limit and payment terms; exposes each customer's current credit exposure.
- **Permissions/roles:** route `customers:read`; write actions `customers:write`.
- **Layout & content:** header `العملاء` / `إدارة العملاء` + `إضافة عميل`; search; table; pagination; details drawer (which also shows credit exposure).
- **Table/list columns:** `الكود` (sortable) · `الاسم` (sortable) · `جهة الاتصال` (md+) · `البريد الإلكتروني` (xl+) · `الهاتف` (LTR, lg+) · `حد الائتمان` (money, numeric, lg+) · `شروط الدفع` (lg+) · `الحالة` · actions column.
- **Filters/search/sort/pagination:** search `بحث في العملاء...`; sorting on code/name; paged list.
- **Actions:** header `إضافة عميل`; row menu: `عرض التفاصيل`, `تعديل`, `حذف`.
- **Dialogs/drawers/modals:**
  - `إضافة عميل` / `تعديل عميل`: `الكود` (required), `الهاتف` (required), `الاسم` (required), `جهة الاتصال` (required), `البريد الإلكتروني` (invalid-email message), `العنوان` fieldset (سطر 1 required, سطر 2, المدينة required, المنطقة, الرمز البريدي, الدولة required), `الرقم الضريبي`, `شروط الدفع` (picker: نقدي، آجل 15/30/60/90 يوماً، أخرى), `حد الائتمان` (number), `ملاحظات`. Footer `إلغاء` / `حفظ`.
  - `حذف العميل` (confirm, destructive): description adapts to the customer's exposure — `… عليه رصيد مفتوح <amount> (ذمم <x> + طلبات <y>) — سيبقى هذا الرصيد بلا طرف بعد الحذف.`; `… لا يوجد عليه رصيد مفتوح حالياً.`; or `جارٍ التحقق من الرصيد المفتوح…` while loading. Restorable-later note always present.
  - Details drawer: title = customer name (fallback `تفاصيل العميل`); fields `الكود`, `الاسم`, `جهة الاتصال`, `البريد الإلكتروني`, `الهاتف`, `العنوان`, `الرقم الضريبي`, `حد الائتمان`, `التعرض الائتماني` (`total (ذمم x + طلبات y)` plus `— متجاوز للحد!` when over the limit; `جارٍ تحميل التعرض الائتماني…` while loading), `شروط الدفع`, `ملاحظات`, `الحالة`.
- **States:** skeleton / error / `لا توجد سجلات`; drawer exposure has its own loading sentence.
- **Notable UX patterns:** the delete confirmation is the only one in master data that shows a live financial figure, and it turns into an explicit over-limit warning in the drawer.

### المستودعات (Warehouses) (`src/modules/master-data/pages/WarehousesPage.tsx`)
- **Route:** `/master-data/warehouses`
- **Purpose:** Manage warehouse sites, their address and their per-warehouse negative-stock policy override.
- **Permissions/roles:** route `warehouses:read`; write actions `warehouses:write`.
- **Layout & content:** header `المستودعات` / `إدارة مواقع المستودعات` + `إضافة مستودع`; search; table; pagination; details drawer.
- **Table/list columns:** `الكود` (sortable) · `الاسم` (sortable) · `المدينة` · `سياسة السالب` (pill: `السماح بالسالب` / `المنع` / `وراثة الإعداد العام`) · `الحالة` · actions column.
- **Filters/search/sort/pagination:** search `بحث في المستودعات...`; sorting; paged list.
- **Actions:** header `إضافة مستودع`; row menu: `عرض التفاصيل`, `تعديل`, `حذف`.
- **Dialogs/drawers/modals:**
  - `إضافة مستودع` / `تعديل مستودع`: `الكود` (required `كود المستودع مطلوب`, auto `WH…`), `الاسم` (required `اسم المستودع مطلوب`), `العنوان` fieldset (`العنوان سطر 1` required `العنوان التفصيلي مطلوب`, `سطر 2`, `المدينة` required, `المنطقة`, `الرمز البريدي`, `الدولة` required), `ملاحظات`, `سياسة المخزون السالب` (select: `وراثة الإعداد العام`, `السماح في هذا المستودع`, `المنع في هذا المستودع`) with helper paragraph explaining inheritance/allow/forbid. Footer `إلغاء` / `حفظ`.
  - `حذف المستودع` (confirm, destructive): names warehouse, code and policy, warns it may hold stock/locations (not checked here), restorable later.
  - Details drawer: `الكود`, `الاسم`, `العنوان`, `سياسة المخزون السالب`, `ملاحظات`, `الحالة`.
- **States:** skeleton / error / `لا توجد سجلات`.
- **Notable UX patterns:** the tri-state policy is shown as a neutral pill everywhere and explained in the form.

### الأماكن (Locations) (`src/modules/master-data/pages/LocationsPage.tsx`)
- **Route:** `/master-data/locations`
- **Purpose:** Manage storage locations (places inside a warehouse).
- **Permissions/roles:** route `locations:read`; write actions `locations:write`.
- **Layout & content:** header `الأماكن` / `إدارة أماكن التخزين داخل المستودعات` + `إضافة مكان`; search; table; pagination; details drawer.
- **Table/list columns:** `الكود` (sortable) · `الاسم` (sortable) · `المستودع` (name, truncated 180 px, `—` + id tooltip when unresolved) · `الحالة` · actions column.
- **Filters/search/sort/pagination:** search `بحث في الأماكن...`; sorting; paged list.
- **Actions:** header `إضافة مكان`; row menu: `عرض التفاصيل`, `تعديل`, `حذف`.
- **Dialogs/drawers/modals:**
  - `إضافة مكان` / `تعديل مكان`: `المستودع` (searchable picker, required `المستودع مطلوب`, placeholder `اختر المستودع...`), `الكود` (required `الكود مطلوب`, auto `LOC…`), `الاسم` (required `الاسم مطلوب`), `ملاحظات` (textarea). Footer `إلغاء` / `حفظ`.
  - `حذف المكان` (confirm, destructive): names location + code + warehouse, warns about stock/zones (not checked here), restorable later.
  - Details drawer: `الكود`, `الاسم`, `المستودع`, `ملاحظات`, `الحالة`.
- **States:** skeleton / error / `لا توجد سجلات`.
- **Notable UX patterns:** raw warehouse ids never shown as text; same column set as every other master-data list.

---

### لوحة التحكم - المخزون (Inventory dashboard) (`src/modules/inventory/pages/InventoryDashboardPage.tsx`)
- **Route:** `/inventory/dashboard`
- **Purpose:** At-a-glance health of inventory: KPI summary, low stock, negative stock, near-expiry lots, plus shortcuts into the inventory screens.
- **Permissions/roles:** whole `/inventory/*` tree requires `inventory:read`. No write actions on this page.
- **Layout & content:** header `لوحة التحكم - المخزون` / `نظرة عامة على مستويات المخزون والتحويلات`. Then, stacked with 24 px gaps: (1) the six KPI cards; (2) a 3-up responsive panel grid (`منتجات منخفضة المخزون`, `مخزون سالب`, `دفعات قاربت على الانتهاء`); (3) a wrapping row of six navigation buttons.
- **Table/list columns:** none (the three panels are lists of up to 5 rows: name link + `code • warehouse` subtitle + a right-aligned figure).
- **Filters/search/sort/pagination:** none; each panel links to a filtered list (`عرض كل N منتج` / `عرض كل N دفعة`).
- **Actions:** KPI error banner `حاول مرة أخرى`; per-panel `حاول مرة أخرى`; navigation buttons `عرض مستويات المخزون` (primary), `عرض الحركات`, `عرض التحويلات`, `تتبع الدفعات`, `الأرقام التسلسلية`, `تخطيط المستودع`.
- **Dialogs/drawers/modals:** none.
- **States:**
  - KPI summary error → red banner `تعذّر تحميل ملخص المخزون — الأرقام الرئيسية غير متاحة.` + retry (cards are replaced, never shown with fake zeros).
  - Each panel: loading `جارٍ التحميل…`; error `تعذّر تحميل المنتجات منخفضة المخزون.` / `تعذّر تحميل الأصناف سالبة المخزون.` / `تعذّر تحميل الدفعات قاربت على الانتهاء.` + retry; empty `لا توجد منتجات منخفضة المخزون` / `لا يوجد مخزون سالب` / `لا توجد دفعات قاربت على الانتهاء`.
- **Notable UX patterns:** low-stock figures are coloured red when quantity ≤ 0 else amber, rendered as one LTR isolate `quantity / minimum`; negative quantities in red; expiry dates use the Arabic date locale and amber; the expiry window is quoted from General Settings (`خلال N يوماً حسب الإعدادات العامة`); every panel independently owns its error so a failed read never claims the warehouse is healthy.

### InventorySummaryCards (`src/modules/inventory/components/InventorySummaryCards.tsx`)
- **Route:** n/a (component used by the inventory dashboard)
- **Purpose:** Six KPI cards for stock health, with honest "unknown" and "partial data" handling.
- **Permissions/roles:** inherits the dashboard's `inventory:read`; no actions.
- **Layout & content:** optional amber truncation banner above a 6-card grid (`2` columns on phones, `3` at `sm`, `6` at `lg`). Each card = muted label + large bold tabular value.
- **Table/list columns:** n/a. Cards in order: `إجمالي المنتجات` (blue) · `إجمالي العناصر` (emerald) · `مخزون منخفض` (amber) · `مخزون سالب` (red) · `جرد دوري مستحق` (sky) · `جرد متأخر` (orange).
- **Filters/search/sort/pagination:** none.
- **Actions:** none (cards are read-only).
- **Dialogs/drawers/modals:** none.
- **States:** loading → centered spinner + `جاري التحميل...`; no summary → renders nothing; a figure that could not be computed renders `—` at 50 % opacity with a tooltip (`تعذّر حساب المخزون السالب`, `تعذّر حساب الجرد الدوري`, `تعذّر حساب الجرد المتأخر`).
- **Notable UX patterns:** when the underlying scan was capped, the banner says `الأرقام أدناه محسوبة على أول N مستوى مخزون فقط، وقد تجاوزت الحد المسموح للقراءة في المرة الواحدة — راجع المستودع للتأكد من اكتمال الجرد.` and the three derived cards carry the tooltip `محسوب على أول N مستوى مخزون فقط — النتائج غير كاملة`; numbers use the Arabic numeral formatter so digits match the rest of the app.

### أرصدة المخزون (Stock levels) (`src/modules/inventory/pages/StockLevelsPage.tsx`)
- **Route:** `/inventory/stock-levels`
- **Purpose:** Browse per product/warehouse stock: on hand, reserved for production, available, reorder minimum, and maintenance consumption.
- **Permissions/roles:** `inventory:read` to view. The `إجراءات` column (set minimum) exists only with `inventory:write`.
- **Layout & content:** header `أرصدة المخزون` / `متابعة الكميات المتاحة، المحجوزة للإنتاج، والكميات تحت حد إعادة الطلب عبر المستودعات.` with header actions `تحويل مخزني` (secondary, links to transfers) and `تسوية جردية` (primary, links to adjustments). Below: search toolbar, a filter chip row, the table, pagination.
- **Table/list columns:** `المنتج` (sortable) · `الكود` (md+) · `المستودع` (lg+, `—` if unresolved) · `الكمية` (numeric) · `محجوز` (numeric, md+) · `متاح` (numeric, red when negative) · `الحالة` (sortable pill: `نفذ من المخزون` / `مخزون منخفض` / `متوفر`) · `الحد الأدنى` (numeric, `-`) · `الاستهلاك (صيانة)` (lg+; `—`, or a green link `قطعة غيار (CODE)`, or a blue link `used (N أمر)` with tooltip `N أوامر عمل — M وحدة مستهلكة`) · `إجراءات` (`تحديد الحد الأدنى` text button, write only) · `السجل` (`عرض الحركات` link to movements).
- **Filters/search/sort/pagination:** search `بحث في المنتجات...` (debounced); a removable chip `تصفية المنتج: <name|id>` with `✕ مسح` (from `?productId=`); toggle `⚠️ منخفض فقط` (pressed state = amber, mirrored into `?lowStock=true` so it survives refresh/back and is shareable); sorting on most columns; page-size select and pager.
- **Actions:** header `تحويل مخزني`, `تسوية جردية`; row `تحديد الحد الأدنى`; row `عرض الحركات`; chip `✕ مسح`; low-stock toggle.
- **Dialogs/drawers/modals:** `تحديد الحد الأدنى` (confirm-style dialog with body):
  - description `أدخل الحد الأدنى الجديد. يُستخدم الحد الأدنى في تنبيهات انخفاض المخزون.`
  - facts list: `المنتج`, `المستودع`, `الحد الحالي`.
  - `الحد الأدنى` number input (min 0).
  - Buttons `إلغاء` / `حفظ`. Validation: `أدخل قيمة الحد الأدنى.` (empty) and `الرجاء إدخال رقم صحيح لا يقل عن صفر.`; the dialog stays open on failure, closes only on success with toast `تم الحفظ` + `تم تحديث الحد الأدنى للمخزون.`
- **States:** skeleton / error card + retry / `لا توجد سجلات`.
- **Notable pitfalls:** available quantity turns red when negative; status is computed from quantity vs minimum and rendered as a proper pill; signs and figures are LTR isolates so `-5` never renders as `5-`.

### حركات المخزون (Stock movements) (`src/modules/inventory/pages/StockMovementsPage.tsx`)
- **Route:** `/inventory/movements`
- **Purpose:** The stock movement ledger (in/out/adjustment/transfer/etc.) with links back to the source documents.
- **Permissions/roles:** `inventory:read`; the header `تسجيل حركة` button only with `inventory:write`.
- **Layout & content:** header `حركات المخزون` / `تتبع سجل حركات المخزون`, optional primary action `تسجيل حركة`; search; optional reference banner; table; pagination.
- **Table/list columns:** `النوع` (sortable; Arabic label for in/out/adjustment/transfer_in/transfer_out/receipt/issue/initial, raw token LTR-isolated otherwise) · `المنتج` (sortable) · `المستودع` (sortable, lg+) · `الكمية` (sortable, signed with `+`, green positive / red negative, LTR isolate, tabular) · `نوع المرجع` (sortable, md+; linked label such as `أمر شراء`, `استلام بضائع`, `أمر إنتاج`, `أمر بيع`, `توصيل`, `تحويل`, `تعديل`) · `رقم المرجع` (sortable; link `label: id` truncated, or plain id) · `التاريخ` (sortable, md+, Arabic date-time) · `بواسطة` (sortable, truncated uid/email with tooltip).
- **Filters/search/sort/pagination:** search `بحث في الحركات...`; `?referenceId=` filter banner `مرجع: <id>` with `إزالة الفلتر`; sorting; pager (page size fixed at 20).
- **Actions:** `تسجيل حركة`; `إزالة الفلتر`; row links to the reference document (production orders go to the order detail, others to the list pre-filtered by `?search=<id>`).
- **Dialogs/drawers/modals:** `تسجيل حركة مخزون` (form dialog):
  - `المنتج` (picker, required `المنتج مطلوب`, placeholder `اختر المنتج`).
  - `المستودع` (picker, required `المستودع مطلوب`, prefilled with the default warehouse, placeholder `اختر المستودع`).
  - `نوع الحركة` (picker: `وارد`, `صادر`).
  - `الكمية` (number, min 1, `الرجاء إدخال كمية صحيحة` / `يجب أن تكون الكمية 1 على الأقل`) + helper `تُحفظ الكمية سالبة تلقائيًا لنوع الصادر.`
  - `نوع المرجع` (picker of the reference types, required `نوع المرجع مطلوب`, placeholder `اختر نوع المرجع`).
  - `رقم المرجع` (text, required `رقم المرجع مطلوب`, placeholder `مثال: PO-123`).
  - `ملاحظات` (textarea).
  - Footer `إلغاء` / `حفظ`; success toast `تم التسجيل` + `تم تسجيل حركة المخزون بنجاح.`, failure `خطأ` + reason (`فشل تسجيل الحركة.`).
- **States:** skeleton / error + retry / `لا توجد سجلات`.
- **Notable UX patterns:** signed quantities are always one LTR isolate; the reference column is a navigation affordance, not just text; the banner id is truncated with a tooltip so the remove button stays reachable.

### تحويلات المخزون (Stock transfers) (`src/modules/inventory/pages/StockTransfersPage.tsx`)
- **Route:** `/inventory/transfers`
- **Purpose:** Move stock between warehouses with a draft → approved → completed (or cancelled) lifecycle, plus printable transfer slips.
- **Permissions/roles:** `inventory:read` to view; `إنشاء تحويل` requires `inventory:transfer`; row approve/complete/cancel require `inventory:write`.
- **Layout & content:** header `تحويلات المخزون` / `تحويل المخزون بين المستودعات` + `إنشاء تحويل`; search; table; pagination; create form dialog; action confirm dialog; details drawer; print document dialog.
- **Table/list columns:** `رقم التحويل` (sortable; `TRF-000001` or the route `من X إلى Y` for legacy docs) · `الحالة` (sortable transfer pill) · `من` (sortable warehouse name) · `إلى` (sortable warehouse name) · `العناصر` (up to 3 lines `name × qty unit`, then `+N عنصر آخر` with full list in the tooltip, `—` when empty) · `التاريخ` (sortable, Arabic date) · `أنشئ بواسطة` (sortable, resolved display name, truncated) · actions column.
- **Filters/search/sort/pagination:** search `بحث في التحويلات...` (also seeds from `?search=`; a doc-id term is additionally resolved exactly and merged as the first row); sorting; pager (page size fixed 20).
- **Actions:** header `إنشاء تحويل`; row menu `عرض`, `مستند`, and conditionally `موافقة` + `إلغاء` (status draft), `إكمال` + `إلغاء` (status approved); the menu cell shows `-` when nothing applies.
- **Dialogs/drawers/modals:**
  - `إنشاء تحويل مخزون` (form dialog, also opened by `?create=1`):
    - `المستودع المصدر` (picker, prefilled with the default warehouse), `المستودع الوجهة` (picker), `المنتج` (picker).
    - `الكمية` (number ≥ 1) beside a read-only box `الرصيد المتاح في المصدر` (shows `جاري التحميل…` while loading, then the quantity + unit).
    - `ملاحظات` (textarea, placeholder `ملاحظات التحويل`).
    - Hint `تنبيه: يجب أن يختلف المستودع المصدر عن مستودع الوجهة.` and, once a product is chosen, `الوحدة: <unit>`.
    - Inline error banner above the footer with one of: `اختر المستودع المصدر.`, `اختر مستودع الوجهة.`, `يجب أن يختلف المستودع المصدر عن مستودع الوجهة.`, `اختر المنتج.`, `الكمية يجب أن تكون رقماً أكبر من صفر.`
    - Footer `إلغاء` / `حفظ`; success toast `تم إنشاء التحويل` + `تم إنشاء التحويل TRF-… (من X إلى Y) بنجاح.`
  - Action confirm (`موافقة على التحويل` / `إكمال التحويل` / `إلغاء التحويل`, title suffixed with the transfer number or route):
    - approve: `هل توافق على تحويل المخزون هذا؟ لن تتحرك الكميات الآن؛ ستُرحّل عند الإكمال.`
    - complete: `هل تريد إكمال هذا التحويل؟ سيؤدي الإكمال إلى ترحيل حركات المخزون (خصم من المصدر وإضافة إلى الوجهة).`
    - cancel: `هل تريد إلغاء تحويل المخزون هذا؟ الإلغاء نهائي ولا يمكن التراجع عنه.`
    - Body: `رقم التحويل`, `المسار`, `الأصناف`. Buttons `إلغاء` + `موافقة` / `إكمال` / `إلغاء` (red for cancel).
  - Details drawer (title `تحويل <number>`): `رقم التحويل`, `المسار`, `الحالة`, `الأصناف` (one line each), `ملاحظات`, `أنشئ بواسطة`, `التاريخ`, `اعتُمد بواسطة` (only when set), `أُكمل بواسطة` (only when set), `سلسلة المستندات` (embedded document chain).
  - Print document (`مستند`): a full-page A4 print preview titled `سند تحويل مخزون` with `رقم التحويل`, fields `من مستودع`, `إلى مستودع`, `الحالة`, a line table (`م`, `الصنف`, `الكمية`, `الوحدة`, `سعر الوحدة`, `الإجمالي`), optional `ملاحظات:`, a `التوقيع / الختم` + `التاريخ` dotted footer, and a governance footer (creator, `رقم التصدير`, creation date, `SHA-256`, verification QR, `امسح الرمز للتحقق`). Toolbar `طباعة` + `إغلاق`; Escape closes.
- **States:** skeleton / error + retry / `لا توجد سجلات`; mutations show spinners; if the print audit cannot be recorded the footer is replaced by `لم يتم توثيق هذه الطباعة في سجل التدقيق — رمز التحقق معطّل.` plus the reason.
- **Notable UX patterns:** transfer status pill uses its own palette (`مسودة` grey, `موافق عليه` blue, `مكتمل` green, `ملغي` red); routes are written `من … إلى …` with no arrow glyph (bidi-safe); item lines put `× qty` in an LTR isolate; the list clamps item lines to 3 with an explicit `+N` marker; deep links from movements pre-filter and isolate the record.

### تعديلات المخزون (Stock adjustments) (`src/modules/inventory/pages/StockAdjustmentsPage.tsx`)
- **Route:** `/inventory/adjustments`
- **Purpose:** Record stock count corrections (damage, loss, count correction, production usage, other) as signed movements.
- **Permissions/roles:** `inventory:read`; `تعديل جديد` only with `inventory:write`.
- **Layout & content:** header `تعديلات المخزون` / `تصحيح كميات المخزون` + `تعديل جديد`; search; table of adjustment movements; pagination; create dialog.
- **Table/list columns:** `النوع` (always `تعديل`) · `المنتج` (sortable) · `المستودع` (sortable, lg+) · `التغيير` (sortable, signed, green positive / red negative, LTR isolate + unit) · `قبل → بعد` (sortable header `قبل <chevron> بعد`, `old unit → new unit`, `—` when unavailable) · `نوع المرجع` (sortable, md+; `تسوية مخزون` for stock adjustments, raw token otherwise) · `رقم المرجع` (sortable; linked to movements filtered by that id when the reference is a stock adjustment) · `ملاحظات` (sortable, truncated 220 px + tooltip) · `بواسطة` (sortable, lg+, resolved display name) · `التاريخ` (sortable, md+, Arabic date).
- **Filters/search/sort/pagination:** search `بحث في التعديلات...` (also seeded from `?search=`); sorting; pager (page size fixed 20).
- **Actions:** header `تعديل جديد`; `رقم المرجع` link → `/inventory/movements?referenceId=…`.
- **Dialogs/drawers/modals:** `إنشاء تعديل مخزون` (form dialog):
  - `المنتج` (picker, required `المنتج مطلوب`), `المستودع` (picker, required `المستودع مطلوب`, prefilled with the default warehouse).
  - `الكمية الجديدة` (number, min 0, `الرجاء إدخال كمية صحيحة` / `لا يمكن أن تكون الكمية سالبة`), auto-prefilled with the current on-hand quantity once product + warehouse are chosen.
  - Context box (shown only when both are selected): `الكمية الحالية: <qty unit>` (or `جارٍ التحميل...`; appends ` (لا يوجد رصيد بعد — سيُنشأ مستوى جديد)`), `الفرق: +/−N (new − current)` colour-coded, and `سيؤدي الحفظ إلى ترحيل حركة مخزون موقعة بقيمة الفرق.`
  - `السبب` (picker: `تلف`, `خسارة`, `تصحيح العد` (default), `استخدام إنتاجي`, `أخرى`).
  - `ملاحظات` (textarea, placeholder `ملاحظات التعديل`).
  - Footer `إلغاء` / `حفظ`; success toast `تم التسجيل` + `تم إنشاء تسوية المخزون بنجاح.`, failure `خطأ` + reason (`فشل إنشاء التسوية.`).
- **States:** skeleton / error + retry / `لا توجد سجلات`.
- **Notable UX patterns:** the before/after header and cell use an SVG arrow mirrored in RTL rather than a `←` glyph; the delta preview is the "are you sure?" affordance before saving.

### إدارة الدفعات (Lots) (`src/modules/inventory/pages/LotsPage.tsx`)
- **Route:** `/inventory/lots`
- **Purpose:** Track stock lots (batch numbers) with quantity, location, expiry, quality status; quarantine a lot.
- **Permissions/roles:** `inventory:read`; `دفعة جديدة` and the row `حجر صحي` action only with `inventory:write`.
- **Layout & content:** header `إدارة الدفعات` / `تتبع أرقام الدفعات لتعقب المخزون` + `دفعة جديدة` (disabled while the list is loading); search; table; pagination; create dialog; quarantine confirm.
- **Table/list columns:** `رقم الدفعة` (sortable) · `المنتج` (sortable) · `المستودع` (sortable, md+) · `الكمية` (sortable, numeric, `qty unit`) · `متاح / محجوز` (sortable; two LTR figures separated by `/`) · `الموقع` (sortable, md+; `zone / bin` or `-`) · `تاريخ الانتهاء` (sortable, md+, `dd/MM/yyyy` or `غير متوفر`) · `الحالة` (sortable pill) · `الجودة` (sortable pill, md+) · `الإجراءات` (`حجر صحي` red text button, only for active lots and only with write permission).
- **Filters/search/sort/pagination:** search `بحث في الدفعات...`; sorting; page-size select (10/20/30/50/100) + pager.
- **Actions:** `دفعة جديدة`; row `حجر صحي`.
- **Dialogs/drawers/modals:**
  - `إنشاء دفعة` (form dialog): `رقم الدفعة` (text, auto `LOT…`, disabled, tooltip `يُنشأ تلقائياً`, placeholder `مثال: LOT-2026-001`), `المنتج` (picker), `المستودع` (picker, prefilled default), `الكمية` (number), `تاريخ الانتهاء` (date input). Inline error `رقم الدفعة والمنتج والمستودع مطلوبون` or `فشل في إنشاء الدفعة`.
  - `حجز الدفعة في الحجر الصحي` (confirm, destructive, confirm label `تأكيد الحجر`): description `سيتم نقل الدفعة إلى الحجر الصحي ولن تكون متاحة للاستخدام حتى فحصها وإخلاؤها. راجع التفاصيل أدناه.`; body facts `الدفعة`, `المنتج`, `الكمية`, `المستودع`. Success toast `تم` + `تم حجز الدفعة LOT-…`; failure `خطأ` + reason.
- **States:** skeleton / error + retry / `لا توجد سجلات`; the create button is disabled while loading so the auto number can never be derived from an empty list.
- **Notable UX patterns:** status and quality are separate pills; the quarantine action disappears once a lot is not `active`; numeric pairs are LTR isolated so `available / reserved` cannot swap.

### إدارة الأرقام التسلسلية (Serial numbers) (`src/modules/inventory/pages/SerialNumbersPage.tsx`)
- **Route:** `/inventory/serial-numbers`
- **Purpose:** Register and browse individual serialized items linked to a product, warehouse and (optionally) a lot.
- **Permissions/roles:** `inventory:read`; `إضافة رقم تسلسلي` only with `inventory:write`.
- **Layout & content:** header `إدارة الأرقام التسلسلية` / `تتبع العناصر الفردية بالأرقام التسلسلية` + `إضافة رقم تسلسلي` (disabled while loading); search; table; pagination; create dialog.
- **Table/list columns:** `الرقم التسلسلي` (sortable) · `المنتج` (sortable) · `المستودع` (sortable, lg+) · `الموقع` (sortable, lg+; `zone / bin` or `-`) · `الدفعة` (sortable, md+, `-`) · `الحالة` (sortable pill) · `الجودة` (sortable pill, md+) · `آخر مسح` (sortable, `dd/MM/yyyy HH:mm` LTR isolate or `لم يتم`).
- **Filters/search/sort/pagination:** search `بحث في الأرقام التسلسلية...`; sorting; pager (page size fixed 20).
- **Actions:** header `إضافة رقم تسلسلي` only.
- **Dialogs/drawers/modals:** `إضافة رقم تسلسلي` (form dialog): `الرقم التسلسلي` (text, auto `SN…`, disabled, tooltip `يُنشأ تلقائياً`, placeholder `مثال: SN-001234`), `المنتج` (picker), `المستودع` (picker, prefilled default), `رقم الدفعة` (picker, optional, placeholder `رقم الدفعة (اختياري)`; options show lot number with available quantity and unit). Inline error `الرقم التسلسلي والمنتج والمستودع مطلوبون` or `فشل في إنشاء الرقم التسلسلي`.
- **States:** skeleton / error + retry / `لا توجد سجلات`.
- **Notable UX patterns:** no row actions at all (read + create only); the last-scan timestamp is one nowrap LTR figure so rows stay single-height.

### تخطيط المستودع (Warehouse layout) (`src/modules/inventory/pages/WarehouseLayoutPage.tsx`)
- **Route:** `/inventory/warehouse-layout`
- **Purpose:** Browse warehouse zones and bins and create new ones.
- **Permissions/roles:** `inventory:read` for viewing; `إضافة منطقة` / `إضافة رف` require `warehouses:write`.
- **Layout & content:** header `تخطيط المستودع` / `عرض المناطق والأرفف داخل المستودعات` + two header actions (`إضافة منطقة` primary, `إضافة رف` secondary); a wrapping tab pair `المناطق (N)` / `الأرفف (N)`; per-tab search + table; one shared pagination bar.
- **Table/list columns:** Zones tab: `الكود` · `الاسم` · `المستودع` · `النوع` (pill from the zone type) · `السعة` (or `غير محدود`) · `الحالة`. Bins tab: `الكود` · `الاسم` · `المستودع` · `المنطقة` · `الموقع` (`aisle / rack / shelf`, or `غير متوفر`) · `الحالة`.
- **Filters/search/sort/pagination:** one shared search term; placeholder `بحث في المناطق...` on the zones tab and `بحث في الأرفف...` on the bins tab; page-size select + pager (no sorting).
- **Actions:** `إضافة منطقة`, `إضافة رف`, tab switching.
- **Dialogs/drawers/modals:**
  - `إنشاء منطقة` (form dialog): `اسم المنطقة` (placeholder `مثال: التخزين الرئيسي`), `كود المنطقة` (auto `Z…`, disabled, tooltip `يُنشأ تلقائياً`), `المستودع` (picker), `نوع المنطقة` (picker: `تخزين`, `استلام`, `شحن`, `حجر صحي`, `التقاط`, `تحضير`), `الوصف` (text, placeholder `الوصف (اختياري)`). Inline error `الاسم والكود والمستودع والنوع مطلوبون` / `فشل في إنشاء المنطقة`.
  - `إنشاء رف` (form dialog): `اسم الرف` (`مثال: A-01-03`), `كود الرف` (auto `BIN…`, disabled), `المنطقة` (picker), `المستودع` (picker), then a 3-field row `الممر` / `الرف` / `السلة` (stacks to one column below `sm`). Inline error `الاسم والكود والمنطقة والمستودع مطلوبون` / `فشل في إنشاء الرف`.
- **States:** per-tab skeleton / error + retry; `لا توجد سجلات`; the counts in the tab labels come from the loaded page.
- **Notable UX patterns:** two parallel tables over one shared search + pagination; the tab labels carry live counts and wrap on narrow screens.

### الجرد الفعلي (Stocktakes) (`src/modules/inventory/pages/StocktakesPage.tsx`)
- **Route:** `/inventory/stocktakes`
- **Purpose:** Physical-count sessions: freeze quantities, record counts per line, approve variances (which posts adjustments), or cancel.
- **Permissions/roles:** `inventory:read`; `جرد جديد` and every row action require `inventory:write`. Approval is additionally blocked for the user who created the session (separation of duties), shown as a disabled button with the reason.
- **Layout & content:** header `الجرد الفعلي` / `جلسات الجرد: تجميد الكميات، تسجيل العدّ، واعتماد الفروقات كتسويات مخزون` + `جرد جديد`; a status filter row; the sessions table; create dialog; count dialog; cancel confirm.
- **Table/list columns:** `رقم الجرد` · `المستودع` · `الأصناف` (line count, numeric) · `فروقات` (count of lines with a non-zero variance, amber when > 0) · `الحالة` (pill: مسودة / مجمّد / تم الجرد / موافق عليه / ملغي) · `أُنشئ` (Arabic date) · `إجراءات`.
- **Filters/search/sort/pagination:** a native status select `تصفية بالحالة` with `جميع الحالات`, `مسودة`, `مجمّد`, `تم الجرد`, `موافق عليه`, `ملغي`; column sorting; no pagination (client-side table over the returned sessions).
- **Actions:** header `جرد جديد`; row actions by status: draft → `تجميد`, `إلغاء`; frozen → `تسجيل عدّ`; counted → `اعتماد` (disabled when it is your own session, tooltip `لا يمكنك اعتماد جرد أنشأته بنفسك — اطلب من مستخدم آخر اعتماده`) and a disabled `تعديل العد` (tooltip `لا يمكن تعديل العدّ بعد اكتماله — لإعادة العدّ ألغِ الجلسة وأنشئ جرداً جديداً.`); approved → the muted label `مقفل`.
- **Dialogs/drawers/modals:**
  - `جرد جديد` (form dialog, description `يُنشأ الجرد بكل الأصناف ذات الرصيد في المستودع المحدد. تُثبَّت الكميات عند التجميد.`, save label `إنشاء`): `المستودع` (picker, prefilled default, placeholder `اختر مستودعاً…`), `ملاحظات` (textarea, 3 rows, placeholder `سبب الجرد / نطاق خاص…`). Validation `اختر المستودع أولاً — يُنشأ الجرد من أرصدة مستودع واحد.`
  - `تسجيل العدّ — <takeNumber>` (large form dialog, description `أدخل الكمية الفعلية لكل الأصناف. لا يمكن حفظ العدّ قبل اكتمال كل البنود.`, save label `حفظ (n/total بند)`):
    - scrollable list of line cards: product name (truncated + tooltip), `code — رصيد مجمّد: <n>`, a number input (`aria-label="العدّ الفعلي لـ <name>"`, min 0), and a variance readout `فرق: +/−N` (green/red/grey).
    - summary line `n من total بند مُدخل — صافي الفرق <±N>` plus an amber `— يلزم إكمال N بند`.
    - Errors: `أدخل الكمية الفعلية لكل الأصناف قبل الحفظ.` or `لم يكتمل العدّ: n من total بند بلا كمية صحيحة. العدّ الجزئي لا يُقبل.`
  - `إلغاء الجرد` (confirm, destructive, `إلغاء الجرد`): `إلغاء جلسة الجرد <number>؟ لا يمكن التراجع.`; closes only on success.
- **States:** table skeleton / error + retry / empty `لا توجد جلسات جرد بعد — ابدأ بجرد جديد.`; buttons disable while their mutation runs.
- **Notable UX patterns:** the action set is a small state machine per row; blocked actions are shown disabled with the reason rather than failing on click; the count dialog is the only dialog in this batch with a per-line form and a live progress counter in its save label.

---

### MovementHistoryTable (`src/modules/inventory/components/MovementHistoryTable.tsx`)
- **Route:** n/a (reusable read-only movement table)
- **Purpose:** Compact 8-column history of stock movements for a given list, with links to the source documents.
- **Permissions/roles:** none in the component; inherits the host page. No actions.
- **Layout & content:** if empty, a single muted line; otherwise a horizontally scrollable table (min width 760 px).
- **Table/list columns:** `النوع` (status pill) · `المنتج` (truncated 200 px + tooltip) · `المستودع` (truncated 160 px + tooltip) · `الكمية` (signed, green/red, LTR isolate, tabular) · `المرجع` (linked `label: id`, truncated, tooltip; or `type/id` with each part isolated) · `التاريخ` (Arabic date-time) · `بواسطة` (resolved display name, truncated + tooltip) · `ملاحظات` (truncated 200 px + tooltip, `-`).
- **Filters/search/sort/pagination:** none (it renders whatever list it is given).
- **Actions:** reference links navigate to the source document (production orders to the order detail, others to the list pre-filtered by `?search=`).
- **Dialogs/drawers/modals:** none.
- **States:** loading → centered spinner + `جاري التحميل...`; empty → `لم يتم تسجيل حركات بعد`.
- **Notable UX patterns:** every wide cell is truncate + tooltip; the sign is inside the LTR isolate so an outbound movement never reads as inbound; creator is resolved id → email → raw.

### TransferStatusBadge (`src/modules/inventory/components/TransferStatusBadge.tsx`)
- **Route:** n/a
- **Purpose:** Status pill specific to stock transfers.
- **Permissions/roles:** none.
- **Layout & content:** a single rounded pill, `text-xs`, nowrap, non-shrinking.
- **Table/list columns:** n/a. Labels: `مسودة` (grey) · `موافق عليه` (blue) · `مكتمل` (green) · `ملغي` (red); unknown values fall back to the draft palette and the raw token.
- **Filters/search/sort/pagination:** none.
- **Actions:** none.
- **Dialogs/drawers/modals:** none.
- **States:** no loading/empty state of its own; unknown status → raw value shown in the neutral style.
- **Notable UX patterns:** deliberately separate from the shared `StatusBadge` because the transfer lifecycle vocabulary differs from the generic status map; the two-word Arabic label never wraps.

### DetailsDrawer (`src/components/master-data/DetailsDrawer.tsx`)
- **Route:** n/a (shared side panel used by ~10 pages)
- **Purpose:** Read-only detail panel showing a titled list of label/value fields for one record.
- **Permissions/roles:** none of its own; the pages decide when to open it.
- **Layout & content:** full-height side panel pinned to the inline-end edge (in RTL the LEFT edge), max width `92vw` on phones / 28 rem from `md` up, with a dimmed blurred backdrop over the rest. Header row (56 px) with title and `×` close button; scrollable body with a definition list of `label` (muted) above `value`.
- **Table/list columns:** n/a.
- **Filters/search/sort/pagination:** none.
- **Actions:** close via the `×` button (`aria-label="إغلاق"`), Escape, or clicking the backdrop.
- **Dialogs/drawers/modals:** it *is* the modal; it can itself host a `ConfirmDialog` on top.
- **States:** renders nothing when closed; long titles truncate with a tooltip; long values wrap.
- **Notable UX patterns:** behaves as a real modal (focus moves in, Tab is trapped, body scroll locked, focus restored on close) and stacks correctly with a confirm opened from inside it, so Escape closes only the top layer; a logical `border-s` divider keeps the panel visually attached to the backdrop in RTL; 8 % of the viewport width is always left tappable as a dismissal affordance.

## 5. Procurement & production

### لوحة التحكم - المشتريات (Procurement Dashboard) (`src/modules/procurement/pages/ProcurementDashboardPage.tsx`)
- **Route:** `/procurement/dashboard`
- **Purpose:** Overview of purchase requisitions, purchase orders and receipts, with money and quality/put-away alerts.
- **Permissions/roles:** Route requires `procurement:read`. Header actions appear only with `procurement:write`; «عرض أوامر الشراء» additionally needs `procurement:approve`.
- **Layout & content:** Page header (title + description «نظرة عامة على طلبات الشراء والأوامر والاستلامات») with action buttons «عرض الطلبات» (primary) and «عرض أوامر الشراء» (secondary, approve only). Body: optional red error banner, 4 summary cards, 3 money KPI cards, «تنبيهات الجودة والتسكين» section with 3 alert cards and two footnotes.
- **Table/list columns:** none (no table on this page).
- **Filters/search/sort/pagination:** none.
- **KPI cards (clickable buttons):**
  - «طلبات مفتوحة» / «موافقات معلقة» / «أوامر شراء معلقة» / «استلامات معلقة» (from `ProcurementSummaryCards`) — each navigates to requisitions / purchase-orders / goods-receipts.
  - «قيمة الأوامر المفتوحة» (open PO value, emerald) → purchase orders.
  - «أوامر متأخرة التسليم» (count, red) → purchase orders; tooltip «أوامر مفتوحة تجاوزت تاريخ التسليم المتوقع».
  - «قيمة المتأخرات» (amber) → purchase orders.
  - Alert cards: «استلامات محجوبة بتقرير عدم مطابقة» (red) → goods receipts; «فحوصات محتجزة» (amber) → quality inspections; «باقي التسكين» (blue) → goods receipts, with sub-line «وحدات متبقية: N» when > 0.
- **Actions:** all cards are navigation buttons (no dialogs, no mutations).
- **Dialogs/drawers/modals:** none.
- **States:** loading → card values render «…»; a failed read of any source shows a `role="alert"` banner «تعذّر تحميل بيانات لوحة المشتريات. الأرقام أدناه غير محدّثة ولا تعبّر عن حالة أوامر الشراء الفعلية.» with «إعادة المحاولة»; when the dashboard summary query itself is loading, the summary cards render a loading state.
- **Notable UX patterns:** failed reads never render as zero; footnotes «الأعداد والقيم محسوبة من أحدث 200 سجل محمّل — افتح القوائم للأرقام الكاملة.»; RTL-first Arabic copy; figures use tabular numerals and `bdi` isolation.

### طلبات الشراء (Purchase Requisitions) (`src/modules/procurement/pages/RequisitionsPage.tsx`)
- **Route:** `/procurement/requisitions`
- **Purpose:** Create and manage purchase requisitions and drive their approval flow.
- **Permissions/roles:** Requires `procurement:read`. Create button, «إرسال», «إلغاء» and «إنشاء أمر شراء» need `procurement:write`; «موافقة»/«رفض» need `procurement:approve`.
- **Layout & content:** Header «طلبات الشراء» + description «إنشاء وإدارة طلبات الشراء», primary action «طلب شراء جديد». Toolbar (search + status select), data table, pagination. Deep link `?search=` prefills the search box.
- **Table/list columns (in order):** «رقم الطلب» (sortable) · «مقدم الطلب» (truncated, «—» when empty) · «القسم» (hidden below lg) · «البنود» (hidden below lg; shows «N بنود · الإجمالي X» + first two product names or «لا بنود») · «الحالة» (status badge) · «أمر الشراء الناتج» (linked PO number + status badge, «—» if none) · «أنشئ في» (Arabic date) · «إجراءات».
- **Filters/search/sort/pagination:** search input (placeholder default «بحث...», 300 ms debounce, resets to page 1); status select with «جميع الحالات» + مسودة / مُرسل / موافق عليه / مرفوض / ملغي; column sorting on «رقم الطلب»; cursor pagination, 20 rows per page.
- **Actions (row, conditional):**
  - draft: «إرسال», «إلغاء»
  - submitted: «موافقة», «رفض»
  - approved: «إنشاء أمر شراء»
- **Dialogs/drawers/modals:**
  - Create dialog «طلب شراء جديد» (hosts `RequisitionForm`) with «حفظ» / «إلغاء».
  - «إرسال طلب الشراء» confirm: description «سيتم إرسال الطلب {prNumber} إلى الاعتماد. لن يمكن تعديله بعد الإرسال.», body = requisition summary (رقم الطلب، مقدم الطلب، القسم، البنود، الإجمالي التقديري).
  - «موافقة على طلب الشراء» confirm: «الموافقة على الطلب {prNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إنشاء أمر شراء.» + same summary.
  - «رفض طلب الشراء» confirm (destructive): «سيتم رفض الطلب {prNumber} وإعادته لمقدم الطلب مع السبب أدناه.» + summary + textarea «سبب الرفض...» (optional; stored as «Rejected» if empty).
  - «إلغاء طلب الشراء» confirm (destructive): «سيتم إلغاء الطلب {prNumber} نهائياً ولن يمكن إرساله للاعتماد بعد ذلك.»
  - Overlay «إنشاء أمر شراء من الطلب» (`role="dialog"`): subtitle «سيتم نقل بنود الطلب المعتمد إلى أمر شراء جديد. اختر المورد أولاً.»; source summary block (الطلب المصدر، البنود (N) · الإجمالي التقديري، bulleted product list with quantities); field «المورد» (searchable select, placeholder «اختر المورد...»); buttons «إلغاء» / «إنشاء أمر شراء» (disabled until a supplier is chosen; label becomes «جاري الإنشاء...»). Success toast «تم إنشاء أمر الشراء» with PO number, then navigates to purchase orders.
- **States:** table skeleton while loading; empty state «لا توجد سجلات» inside the card frame; error branch «خطأ في تحميل البيانات» + «حاول مرة أخرى»; 15 s stall converts a stuck load into that error. Mutation errors surface as an error toast «خطأ» with the Arabic message.
- **Notable UX patterns:** destructive actions use the red variant confirm; status pills; secondary columns disappear below lg; no double-submit (create button shows loading).

### أوامر الشراء (Purchase Orders) (`src/modules/procurement/pages/PurchaseOrdersPage.tsx`)
- **Route:** `/procurement/purchase-orders`
- **Purpose:** Manage the purchasing cycle: approvals, financial commitment, supplier sending and receipt follow-up.
- **Permissions/roles:** Requires `procurement:read`. Create / send / cancel / «إنشاء استلام» need `procurement:write`; approval needs `procurement:approve` (menu item is disabled with reason «يتطلب صلاحية اعتماد المشتريات (procurement:approve)» when missing).
- **Layout & content:** Header «أوامر الشراء» + description «إدارة دورة الشراء، الاعتمادات المالية، ومتابعة التوريد وإذون الاستلام.», primary action «إنشاء أمر شراء». Toolbar, table, pagination; below md the table is replaced by stacked mobile cards.
- **Table/list columns (in order):** «رقم الأمر» (sortable) · «المورد» (link to suppliers) · «طلب الشراء» (lg; PR number + status badge) · «استلامات» (lg; up to 2 GR numbers «… (+N)», plus «مستلم N · آخرها date») · «الحالة» · «الإجمالي» (end-aligned) · «البنود» (lg; «N بنود · الإجمالي X» + first two lines) · «المستلم/المتبقي» (lg; «received/ordered · متبقي N» + green progress bar) · «المستودع» (lg; up to 2 warehouse names) · «الفواتير» (md; up to 2 invoice numbers + first invoice status badge) · «التسليم المتوقع» (md) · «أنشئ في» (md) · «إجراءات».
- **Filters/search/sort/pagination:** search (300 ms debounce; also reads `?search=` and merges an exact by-id match as first row); status select «جميع الحالات» + مسودة / موافق عليه / مُرسل / تم الاستلام جزئياً / مكتمل / ملغي; sorting on «رقم الأمر»; 20 rows per page, cursor pagination.
- **Actions:** row «إجراءات» kebab menu (portalled, flips up near the viewport edge): «مستند أمر الشراء» (always) · draft: «موافقة» (disabled without approve permission) and «إلغاء» (destructive) · approved: «إرسال», «إلغاء» · sent / partially received: «إنشاء استلام» → navigates to goods receipts with the PO preselected. Mobile card shows one primary action («اعتماد الأمر» / «إرسال للمورد» / «إنشاء إذن استلام») or «عرض المستند».
- **Dialogs/drawers/modals:**
  - Create dialog «إنشاء أمر شراء» (hosts `PurchaseOrderForm`), save «حفظ».
  - «موافقة على أمر الشراء» confirm: «الموافقة على الأمر {poNumber} تعني اعتماد هذا الإنفاق ويمكن بعدها إرساله للمورد.» + PO summary (رقم الأمر، المورد، طلب الاحتياج، مركز التكلفة، المستودع، البنود/الفرعي/الضريبة/الإجمالي + per-line list, التسليم المتوقع، ملاحظات).
  - «إرسال أمر الشراء» confirm: «سيتم تحديد الأمر {poNumber} كمُرسل إلى المورد ({supplier}).» + summary.
  - «إلغاء أمر الشراء» confirm (destructive): «سيتم إلغاء الأمر {poNumber} نهائياً ولن يمكن إرساله أو الاستلام عليه بعد ذلك.» + summary.
  - Print preview «أمر شراء — معاينة الطباعة» (`OperationDocument`/`DocPrintDialog`): document fields المورد، مستودع الاستلام، التسليم المتوقع، الحالة; item lines; totals المجموع الفرعي / الضريبة / الإجمالي; notes; verification QR «رمز التحقق من المستند»; buttons «طباعة» and «إغلاق».
- **States:** skeleton loading; empty state; error branch with retry; success toasts «تم إنشاء أمر الشراء», «تمت الموافقة», «تم الإرسال», «تم الإلغاء»; error toasts otherwise.
- **Notable UX patterns:** sticky actions column; every disabled action carries a tooltip reason; deep-link isolation for movement links; mobile card layout below md; progress bar for received quantity.

### استلام البضائع (Goods Receipts) (`src/modules/procurement/pages/GoodsReceiptsPage.tsx`)
- **Route:** `/procurement/goods-receipts`
- **Purpose:** Record receipts against purchase orders, post them (stock + accounting), put them away into bins, and return goods to suppliers.
- **Permissions/roles:** Requires `procurement:read`. Create/cancel need `procurement:write`. «ترحيل» requires `procurement:write` **and** `accounting:write` **and** `accounting:post` (tooltip: «ترحيل الاستلام يتطلب صلاحيات المشتريات والمحاسبة والترحيل.»). «إرجاع» same + NCR link needs `quality:write`. «التخزين» needs `inventory:write`. NCR drawer shortcut needs `quality:write`.
- **Layout & content:** Header «استلام البضائع» + description «تسجيل استلام البضائع مقابل أوامر الشراء», primary action «استلام جديد». Toolbar, table, pagination. Deep links: `?purchaseOrderId=` auto-opens the create form (only if the PO is sent/partially received) and prefills cost centre; `?search=` prefills search and isolates the exact by-id row.
- **Table/list columns (in order):** «رقم الاستلام» (sortable) · «رقم أمر الشراء» (md; PO link + supplier name) · «المورد» (md) · «الأصناف» (up to 2 lines «product × qty unit», «+N أخرى», «الإجمالي: N») · «التخزين» (md; «مخزّن X من Y», «—» unless posted) · «المستودع» (md) · «الحالة» · «أنشئ في» (lg) · «NCR» (badge «N عدم مطابقة», red if any critical else amber; «—» if none; click opens the NCR drawer) · «إجراءات».
- **Filters/search/sort/pagination:** search (300 ms debounce); status select «جميع الحالات» + مسودة / تم الترحيل / ملغي; sorting on «رقم الاستلام»; 20 rows per page, cursor pagination.
- **Actions:** row kebab menu: «عرض» (details drawer), «مستند» (print preview) · draft: «ترحيل» (disabled with the gate/permission reason), «إلغاء» (destructive) · posted: «إرجاع» (disabled without posting permission), «التخزين» (only with `inventory:write` and remaining qty), «عرض تأثير المخزون» (navigates to stock movements filtered by this receipt).
- **Dialogs/drawers/modals:**
  - Create dialog «استلام جديد» (hosts `GoodsReceiptForm`), save «حفظ».
  - «ترحيل استلام البضائع» confirm: «سيقوم الترحيل بتحديث مستويات المخزون وتحديد البضائع كمستلمة. هل تريد المتابعة؟»; body: receipt summary (رقم الاستلام، أمر الشراء، المورد، الأصناف، الإجمالي، المستودع), «تقارير عدم المطابقة المفتوحة على هذا الاستلام: N», and a posting-gate warning list «لا يمكن الإتمام قبل معالجة النقاط التالية:» with optional «إعادة التحقق». Confirm disabled when the gate blocks or permission is missing.
  - «إلغاء استلام البضائع» confirm (destructive): «هل أنت متأكد من إلغاء استلام البضائع هذا؟» + summary + «سيبقى أمر الشراء مفتوحاً للكمية المتبقية لاستلامها لاحقاً.»
  - Drawer «تفاصيل استلام البضائع» (side sheet, fields): رقم الاستلام، رقم أمر الشراء، المورد، المستودع، الحالة، تم الاستلام بواسطة، تاريخ الاستلام، مركز التكلفة، تقارير عدم المطابقة المفتوحة، الفواتير المرتبطة (invoice links with «متبقي X / Y» + status badge), العناصر (with lot/serial/expiry sub-line), ملاحظات، سلسلة المستندات (document chain).
  - Drawer «تقارير عدم المطابقة المرتبطة بالاستلام»: per NCR «NCR {number}» with السبب، الحالة (Arabic label), التصرف (Arabic label), التشغيلة/الصنف; «NCR —» when empty; «فتح تقرير عدم المطابقة» link when `quality:write`.
  - Put-away overlay «التخزين ↓ الاستلام ↓ التخزين» (with chevrons): «استلام {grNumber}»; current item block المنتج (name + code), الكمية المستلمة, المتبقي; suggested destination bin card «حاوية الوجهة المقترحة من النظام» with code/name and «المتاح: X / capacity» (or «(السعة غير محددة)»); inputs «الكمية» (number, max = remaining) and «حاوية الوجهة» (select «اختر البن...» with «CODE — متاح: N» options + scan button); «السعة/الرصيد المتاح: N» under the select; buttons «تغيير الحاوية», «إلغاء», «تأكيد التخزين» (disabled unless qty > 0 and a bin is selected). Validation toast «أدخل كمية موجبة.»; success toast «تم التخزين» then advances to the next item or closes.
  - Return overlay «إرجاع مشتريات»: subtitle «إرجاع من الاستلام {grNumber} — حدد الكميات والسبب، واربط تقرير عدم مطابقة مفتوحاً عند الحاجة (الترحيل يسجل تصرف الإرجاع للمورد تلقائياً).»; per item: product name (code), «تم استلام X unit», quantity input (max = received); «تقرير عدم مطابقة مرتبط (اختياري)» select («بدون ربط» + open NCRs); «سبب الإرجاع *» textarea; posting-gate alert; buttons «إلغاء», «إنشاء وترحيل الإرجاع» (disabled without permission or while the gate blocks). Validation toasts «حدد كمية موجبة للإرجاع.» / «سبب الإرجاع مطلوب.». Success toasts «تم إنشاء الإرجاع» + «تم ترحيل الإرجاع».
  - Print preview «سند استلام بضائع» (fields: أمر الشراء، المستودع، الحالة، تاريخ الترحيل، lines, notes, QR, «طباعة»/«إغلاق»).
- **States:** skeleton; empty; error + retry; post/cancel failures are toasted with the receipt number («فشل ترحيل الاستلام X: …»); a blocked posting gate is reported as a toast before the dialog opens («تعذر ترحيل الاستلام»).
- **Notable UX patterns:** permission-aware disabled actions with reasons; NCR badge colour reflects criticality; every overlay dismisses via backdrop, Escape and footer buttons; quantities and units wrapped in `dir="ltr"` isolates to keep RTL reading correct; put-away progress is server-stored so it is shared across devices.

### نموذج طلب الشراء / Requisition Form (`src/modules/procurement/components/RequisitionForm.tsx`)
- **Route:** n/a (create dialog on requisitions)
- **Purpose:** Line-item entry for a purchase requisition.
- **Permissions/roles:** Inherits the page (open only with `procurement:write`).
- **Layout & content:** Fields «القسم» (select, placeholder «اختر القسم...»), «ملاحظات» (textarea), section «بنود الطلب» with «+ إضافة عنصر», per-line bordered grid cards, estimated-total strip, footer save.
- **Table/list columns:** none; each line card holds «المنتج» (select), «الكمية» (number), «الوحدة» (select), «سعر الوحدة» (number; placeholder = product purchase price or «أدخل السعر»; hint: «تكلفة المنتج (سعر الشراء)» / «المنتج بلا تكلفة مخزنية — المعروض سعر البيع» / «المنتج بلا سعر مسجل — أدخل سعر الشراء يدويًا»), «الإجمالي» (read-only computed), «إزالة».
- **Filters/search/sort/pagination:** none.
- **Actions:** «+ إضافة عنصر», per-line «إزالة», «حفظ» (shows «جاري الحفظ...» while saving / disabled).
- **Dialogs/drawers/modals:** none of its own.
- **Validation:** inline field errors; warning «بنود بلا سعر شراء: … — سعر الوحدة مطلوب لكل بند قبل الحفظ.»
- **Notable UX patterns:** selecting a product auto-fills code/name/unit and seeds the purchase price while preserving a user-typed price; total strip «الإجمالي التقديري للطلب (N بنود)».

### نموذج أمر الشراء / Purchase Order Form (`src/modules/procurement/components/PurchaseOrderForm.tsx`)
- **Route:** n/a (create dialog on purchase orders)
- **Purpose:** Build a purchase order, optionally from an approved requisition.
- **Permissions/roles:** Inherits the page (`procurement:write`).
- **Layout & content:** «المورد» (select), supplier context strip «شروط الدفع: … · العملة: …»; «طلب الاحتياج» (select, «اختر طلب الاحتياج المعتمد (اختياري)») which prefills notes and replaces line items; «مركز التكلفة» (searchable select); «المستودع» (select, prefilled from the system default warehouse); «التسليم المتوقع» (date); collapsible «تفاصيل إضافية» containing «ملاحظات»; section «بنود أمر الشراء» with «+ إضافة عنصر».
- **Table/list columns:** none; line cards «المنتج», «الكمية», «الوحدة», «سعر الوحدة» (placeholder/hint as in the requisition form), «الإجمالي» (read-only), «إزالة».
- **Filters/search/sort/pagination:** none (cost-centre select supports type-ahead search).
- **Actions:** «+ إضافة عنصر», «إزالة», «حفظ».
- **Dialogs/drawers/modals:** none of its own.
- **Validation:** inline errors; «بنود بلا سعر شراء: … — سعر الوحدة مطلوب لكل بند قبل الحفظ.»
- **Notable UX patterns:** progressive disclosure for the optional notes; supplier terms hint; product re-selection preserves a negotiated price.

### نموذج استلام البضائع / Goods Receipt Form (`src/modules/procurement/components/GoodsReceiptForm.tsx`)
- **Route:** n/a (create dialog on goods receipts)
- **Purpose:** Receive PO lines with optional lot/serial/expiry tracking.
- **Permissions/roles:** Inherits the page (`procurement:write`); PO options only include sent/partially-received orders.
- **Layout & content:** «أمر الشراء» (select; option secondary text includes supplier, expected qty and delivery date), read-only PO context card (المورد · التسليم المتوقع / الأصناف · إجمالي الأمر / المستلم سابقاً vs مطلوب), «مركز التكلفة» (searchable select; hint «موروث من PO» when inherited), «المستودع» (select), collapsible «تفاصيل إضافية» with «ملاحظات», section «بنود الاستلام» with helper «رقم التشغيلة والتسلسلي وتاريخ الانتهاء اختيارية لكل بند (تُستخدم لتتبع الدفعات).»
- **Table/list columns:** none; each line has the price grid («المنتج»، «الكمية»، «الوحدة»، «سعر الوحدة»، «الإجمالي»، «إزالة») plus a dashed sub-card «رقم التشغيلة (اختياري)» (LOT-…), «الرقم التسلسلي (اختياري)» (SN-…), «تاريخ الانتهاء (اختياري)» (date).
- **Filters/search/sort/pagination:** none.
- **Actions:** «+ إضافة عنصر», «إزالة», «حفظ».
- **Dialogs/drawers/modals:** none of its own.
- **Validation:** inline errors; «بنود بلا سعر شراء: …»; per-line PO remaining hint «المطلوب في أمر الشراء: X · المستلم سابقاً: Y · المتبقي: Z» and amber warning «تنبيه: الكمية تتجاوز المتبقي في أمر الشراء — تحقق قبل الحفظ.»
- **Notable UX patterns:** selecting a PO auto-fills its remaining lines; over-receipt is warned, not blocked; lot/serial/expiry in a separate dashed area.

### بطاقات ملخص المشتريات (`src/modules/procurement/components/ProcurementSummaryCards.tsx`)
- **Route:** n/a (used on procurement dashboard)
- **Purpose:** Four clickable KPI cards.
- **Permissions/roles:** Inherits the dashboard (`procurement:read`).
- **Layout & content:** 2-column grid on mobile, 4 on `sm`+, each card a button with a title tooltip «عرض {label}».
- **KPI cards:** «طلبات مفتوحة» (blue) → requisitions · «موافقات معلقة» (amber) → requisitions · «أوامر شراء معلقة» (emerald) → purchase orders · «استلامات معلقة» (purple) → goods receipts.
- **States:** loading → shared loading state; no summary → renders nothing.

### لوحة التحكم - الإنتاج (Production Dashboard) (`src/modules/production/pages/ProductionDashboardPage.tsx`)
- **Route:** `/production/dashboard`
- **Purpose:** Overview of BOMs, orders, work centres and production cost/variance.
- **Permissions/roles:** Requires `production:read`. All header buttons are navigation-only.
- **Layout & content:** Header «لوحة التحكم - الإنتاج» + description «نظرة عامة على قوائم المواد والأوامر ومراكز العمل»; action row (wrapping): «عرض قوائم المواد» (primary), «عرض الأوامر», «مراكز العمل», «المسارات», «تخطيط المتطلبات». Body: error banner, 4 KPI cards, «ملخص تكاليف الإنتاج» panel, «روابط سريعة» panel, «الأوامر قيد التنفيذ» table.
- **Table/list columns:** orders-in-progress table: «رقم الأمر» (link to order detail) · «المنتج» (name + code) · «الحالة» (badge) · «الكمية» (produced / planned) · «التقدم» (%) · «تاريخ البدء» · «إجراءات» («عرض» link).
- **Filters/search/sort/pagination:** none.
- **KPI cards:** «قوائم مواد نشطة» (blue) · «أوامر معلقة» (amber) · «قيد التنفيذ» (emerald) · «مكتمل اليوم» (purple).
- **Cost cards:** «إجمالي التكلفة» (+ «N أمر مكتمل») · «متوسط تكلفة الوحدة» · «إجمالي الانحراف» (+ «مواتي» green / «غير مواتي» red).
- **Quick links:** «فحص الجودة», «NCRs», «MRP», «أوامر الصيانة», «مستويات المخزون».
- **Actions:** navigation only.
- **Dialogs/drawers/modals:** none.
- **States:** values show «-» while loading or on failure; red banner «تعذّر تحميل بيانات لوحة الإنتاج. الأرقام أدناه غير محدّثة.» + «إعادة المحاولة»; costs panel error «تعذّر تحميل بيانات تكاليف الإنتاج.»; cost empty «لا توجد بيانات تكاليف (أكمل أمر إنتاج واحد على الأقل).»; orders empty «لا توجد أوامر قيد التنفيذ حالياً.»
- **Notable UX patterns:** horizontal-scroll wrapper with minimum width for the orders table; variance colours are semantic (green favourable / red unfavourable) with dark-theme variants.

### قوائم المواد (BOMs) (`src/modules/production/pages/BomsPage.tsx`)
- **Route:** `/production/boms`
- **Purpose:** Manage bills of materials: create, edit items, activate, archive, view revisions and cost sheets.
- **Permissions/roles:** Requires `production:read`. Create/edit/activate/archive and revision actions need `production:write`.
- **Layout & content:** Header «قوائم المواد» + description «إدارة قوائم المواد ومكونات المنتجات», primary action «قائمة مواد جديدة». Toolbar, 10-column table, pagination with page-size selector. Deep link `?search=`.
- **Table/list columns (in order):** «اسم القائمة» (sortable) · «المنتج» · «الإصدار» (md) · «المصنع» (lg; «عام» if none) · «النافذة الزمنية» (lg; «دائم» or from→to with chevron) · «عدد البنود» (md) · «الحالة» · «التكلفة الإجمالية» · «أنشئ في» (xl) · «إجراءات».
- **Filters/search/sort/pagination:** search «بحث في قوائم المواد...»; status select «جميع الحالات» + مسودة / نشط / مؤرشف; page size 10/20/30/50/100; cursor pagination.
- **Actions:** row buttons «ورقة التكلفة», «المراجعات», «تعديل البنود» (not archived, write), «تفعيل» (draft, write), «أرشفة» (not archived, write).
- **Dialogs/drawers/modals:**
  - Create/edit dialog «قائمة مواد جديدة» (same dialog serves edit) hosting `BomForm`; save «حفظ». Success toast on edit: «تم التحديث» with the BOM name and version.
  - «تفعيل قائمة المواد» confirm: «تفعيل قائمة المواد "{name}" (الإصدار {version}) للمنتج {product}؟ ستصبح متاحة لأوامر الإنتاج الجديدة.» + definition list (الاسم، الإصدار، المنتج، عدد البنود، التكلفة، النافذة الزمنية) + «يمكن أرشفتها لاحقاً لعكس التفعيل.»
  - «أرشفة قائمة المواد» confirm (destructive): «أرشفة … لن تكون متاحة لأوامر الإنتاج الجديدة، وتبقى الأوامر القائمة على بنودها.» + details + usage line: «جارٍ التحقق من الأوامر المفتوحة التي تستخدمها…» / «لا توجد أوامر إنتاج مفتوحة تستخدمها — الأرشفة آمنة.» / «تحذير: N من أوامر الإنتاج المفتوحة تستخدمها (PO-…) — ستُرفض الأرشفة حتى إكمالها أو إلغائها.»
  - «مراجعات قائمة المواد» dialog (`BomRevisionsDialog`).
  - «ورقة تكلفة الخلطة» dialog (`BomCostSheetDialog`).
- **States:** skeleton; empty state; error + retry; operation errors toasted («فشل تفعيل قائمة المواد.» etc.).
- **Notable UX patterns:** archived rows are frozen (no edit/archive); confirm dialogs carry facts as a definition list instead of one long sentence; secondary columns drop on smaller breakpoints; every action uses a 44px touch target on mobile.

### أوامر الإنتاج (Production Orders) (`src/modules/production/pages/ProductionOrdersPage.tsx`)
- **Route:** `/production/orders`
- **Purpose:** Create and track manufacturing orders through approve → start → complete / short-close / cancel.
- **Permissions/roles:** Requires `production:read`. Create/start/complete/short-close/cancel need `production:write`; approve needs `production:approve`.
- **Layout & content:** Header «أوامر الإنتاج» + description «إنشاء وتتبع أوامر التصنيع», primary action «أمر إنتاج جديد». Toolbar (search, status select, «تحديث»), 19-column table, pagination with page size. `?create=1` opens the create dialog.
- **Table/list columns (in order):** «رقم الأمر» (sortable) · «المنتج» · «الكمية المخططة» (sm) · «الكمية المنتجة» (md) · «المتبقي» (md) · «نسبة الإنجاز» (lg) · «الحالة» (+ amber «إغلاق مبكر» chip with reason tooltip) · «تكلفة الوحدة» (lg) · «الانحراف» (xl; signed, green favourable / red unfavourable) · «قائمة المواد» (xl) · «المسار» (xl) · «مركز التكلفة» (lg) · «المستودع» (lg) · «المسؤول» (xl) · «الهالك» (xl) · «تاريخ البدء» (sm) · «تاريخ الانتهاء» (md) · «أنشئ في» (xl) · «إجراءات».
- **Filters/search/sort/pagination:** search «بحث في أوامر الإنتاج...»; status select «جميع الحالات» + قيد الانتظار / موافق عليه / قيد التنفيذ / إتمام جزئي / مكتمل / ملغي; «تحديث» button; page size 10/20/30/50/100; sorting on «رقم الأمر».
- **Actions:** row buttons «تفاصيل» (navigate to detail) · pending: «موافقة» (approve perm) · approved: «بدء» · processing / partially completed: «إكمال», «إغلاق مبكر» · pending/approved/processing/partially completed: «إلغاء».
- **Dialogs/drawers/modals:**
  - Create dialog «إنشاء أمر إنتاج» (hosts `ProductionOrderForm`), save «حفظ»; success toast «تم» «تم إنشاء أمر الإنتاج.»
  - «موافقة على أمر الإنتاج» confirm: «الموافقة على الأمر {no} — المنتج {name} — الكمية {qty}؟» + body (قائمة المواد، المسار، التواريخ، التكلفة المتوقعة if any, النتيجة «بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا بزر «بدء» منفصل.»).
  - «بدء الإنتاج» confirm: «بدء تنفيذ الأمر …؟» + (قائمة المواد، المسار، النتيجة «ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج.»).
  - «إكمال الإنتاج» confirm with form: header facts (المخطط، المنتج حتى الآن، المتبقي، قائمة المواد المستخدمة، النتيجة «عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة.»); fields «الكمية المنتجة» (number, max = order qty), warehouse select («اختر المستودع...», aria-label «مستودع استلام المنتجات النهائية», required), «الكمية الهالكة (اختياري)» (max = remaining to account), explanatory line about scrap, «سبب الهالك (مطلوب عند تسجيل الهالك)» (appears when scrap > 0), «كمية إعادة التشغيل (اختياري)», «ملاحظات إعادة التشغيل» (appears when rework > 0); inline hints «أدخل كمية أكبر من صفر للمتابعة.» / «المستودع مطلوب — بدونه لا يمكن استلام المنتجات النهائية.» / amber «تنبيه: المواد محجوزة في «…». الإكمال في مستودع آخر سيُلغي هذا الحجز…»; confirm disabled until qty > 0 and a warehouse is chosen.
  - «إغلاق أمر الإنتاج مبكراً» confirm: «إغلاق الأمر … مع ترك الكمية غير المنتجة (…) دون إنتاج.» + facts (الكمية غير المنتجة، النتيجة «المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر.») + field «سبب الإغلاق المبكر (مطلوب)» (confirm disabled while blank).
  - «إلغاء أمر الإنتاج» confirm (destructive): «إلغاء الأمر …؟» + (المنتج حتى الآن، تنبيه «الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. … استخدم «إغلاق مبكر» بدلاً منه…»).
- **States:** skeleton; empty; error + retry; success toasts for approve/start/complete/short-close/cancel; error toasts with Arabic fallbacks; validation toasts for zero qty, missing warehouse, negative scrap/rework, missing short-close reason.
- **Notable UX patterns:** 20-column table collapses via a sm→md→lg→xl ladder with the identity/status/actions always visible; short-closed orders are visually distinguished from fully completed ones; signs are kept inside `bdi` isolates so RTL cannot invert them.

### أمر الإنتاج {رقم} (Production Order Detail) (`src/modules/production/pages/ProductionOrderDetailPage.tsx`)
- **Route:** `/production/orders/:id`
- **Purpose:** Full record of one production order: identity, costs, variance, stage times, links and journal entries.
- **Permissions/roles:** Requires `production:read`. Header actions «موافقة» (`production:approve`, pending), «بدء»/«إكمال»/«إغلاق مبكر»/«إلغاء» (`production:write`).
- **Layout & content:** Header «أمر الإنتاج {orderNumber}» + product name as description; action row (wrapping) with the status-appropriate buttons + «العودة للأوامر». Body sections in order: 4 stat cards (الكمية المخططة، المنجز الفعلي (+ % and progress bar)، المتبقي، تاريخ النهاية), «معلومات الأمر» grid (رقم الأمر، الحالة (+ «إغلاق مبكر» chip and reason)، المنتج (+ code • unit)، قائمة المواد، المسار، مركز التكلفة، الكمية المخططة، الكمية الفعلية، المتبقي، الهالك، إعادة التشغيل، نسبة الإنجاز، المسؤول، تاريخ البداية، تاريخ النهاية، أنشئ بواسطة، ملاحظات), «تحليل التكاليف» table (when costs exist), «التكاليف المتوقعة (قبل الإكمال)» table, «تحليل الانحرافات» panel (variance bar + direction pill «مواتي (أقل من التكلفة القياسية)» / «غير مواتي (أعلى من التكلفة القياسية)» + per-line table), «مراحل الإنتاج» table, «روابط مرتبطة», «قيود الدفتر اليومي», or an empty costs note «لا توجد بيانات تكاليف متاحة. يتم حساب التكاليف عند إكمال أمر الإنتاج.»
- **Table/list columns:**
  - Costs table: «البند» · «الفعلي» · «المتوقع» (conditional) with footer «الإجمالي» and «تكلفة الوحدة» rows.
  - Variance table: «البند» · «فعلي» · «متوقع» · «الانحراف».
  - Stages table (15 columns): «الم رقم» · «الاسم» · «مركز العمل» · «الحالة» · «المشغّل» · «وقت التجهيز الفعلي» · «وقت التشغيل الفعلي» · «وقت التجهيز المخطط» · «وقت التشغيل المخطط» · «الانحراف (فعلي − مخطط)» · «كمية مبدوءة» · «كمية مكتملة» · «الهالك» · «بدء المرحلة» · «انتهاء المرحلة».
- **Filters/search/sort/pagination:** none.
- **Actions:** «موافقة», «بدء», «إكمال», «إغلاق مبكر», «إلغاء», «العودة للأوامر»; related links to BOMs, routings, stock levels, NCRs and each work centre (each pre-seeds the target page's search box).
- **Dialogs/drawers/modals:** the same five confirms as the orders list («موافقة على أمر الإنتاج», «بدء الإنتاج», «إكمال الإنتاج» with the same fields, «إغلاق أمر الإنتاج مبكراً», «إلغاء أمر الإنتاج»).
- **States:** full-page loading; separate error card «تعذّر تحميل أمر الإنتاج» + «إعادة المحاولة» + «العودة للأوامر»; missing order «أمر الإنتاج غير موجود» + back link; stages failure degrades to an inline alert «تعذّر تحميل مراحل الإنتاج» with retry while the rest of the page stays.
- **Notable UX patterns:** read failure is distinguished from a missing record; sign-safe money in RTL; journal entry links show only an 8-char id prefix with a mirrored chevron.

### تشغيلات الإنتاج (Production Lots) (`src/modules/production/pages/ProductionLotsPage.tsx`)
- **Route:** `/production/lots`
- **Purpose:** Manage production lots (one material load → many packing orders) through planned → in progress → completed / cancelled.
- **Permissions/roles:** Requires `production:read`. «تشغيلة جديدة» and every start/close/cancel control need `production:write`.
- **Layout & content:** Header «تشغيلات الإنتاج» + description «حِمل مواد واحد يدخل الماكينة مرة واحدة، وتُعبَّأ منه أحجام مختلفة — كل أمر تعبئة يُخصم من التشغيلة.», primary action «تشغيلة جديدة». Filter row: search «بحث برقم التشغيلة...» + status select (disabled while searching, with hint «تصفية الحالة معطلة أثناء البحث برقم التشغيلة.»). Then a hand-rolled table or loading / error / empty block, then pagination (only when rows exist).
- **Table/list columns (in order):** «الرقم» (lot number button that opens the detail dialog) · «الاسم» · «الحالة» (coloured pill: مخطط / قيد التنفيذ / مكتملة / ملغاة) · «الأوامر» · «إجمالي الكمية» · «المكونات» («N مكون»).
- **Filters/search/sort/pagination:** free-text search on lot number; status select كل الحالات / مخطط / قيد التنفيذ / مكتملة / ملغاة (disabled during search); page size 10/20/30/50/100.
- **Actions:** «تشغيلة جديدة» (header); row lot number opens the detail dialog.
- **Dialogs/drawers/modals:**
  - «تشغيلة إنتاج جديدة»: fields «اسم التشغيلة» (required), «ملاحظات (ماكينة، وردية، مرجع)»; helper text «تُنشأ التشغيلة كقشرة تخطيط. أضف أوامر الإنتاج (أحجام التعبئة) منها، ثم ابدأ التشغيلة لتسجيل الأوزان المُدخلة فعلياً في الماكينة.»; inline error box; buttons «إلغاء» / «حفظ» («جاري الحفظ...»; disabled until a name is typed).
  - Lot detail «{lotNumber} — {name}»: subtitle «{status} · N أمر · إجمالي كمية التعبئة X» + notes; component block «المطلوب المخطط (Σ أوامر الأعضاء)» and «الأوزان المرحّلة (تنقص مع كل إتمام أمر)»; start panel for planned lots («بدء التشغيلة — تسجيل الأوزان المُدخلة (اختياري، لكل سطر: الكمية | اسم الصنف)», textarea «الأوزان الفعلية», hint «اتركها فارغة لتسجيل الأوزان المخططة كما هي.», button «بدء التشغيلة»), close panel for in-progress lots («إغلاق التشغيلة» + «يُسمح بالإغلاق بعد اكتمال أو إلغاء كل أوامر الأعضاء.»), cancel panel when no orders («إلغاء التشغيلة (فقط عندما لا تحتوي أوامر)» + «سبب الإلغاء» + destructive «إلغاء التشغيلة»), error box, and the member orders list («أوامر الإنتاج الأعضاء»), each with order link «{orderNumber} — {qty} وحدة», status badge, and «حصة هذا الأمر من التشغيلة» component lines; empty text «لا توجد أوامر بعد. أنشئ أوامر التعبئة من صفحة أوامر التشغيل واختر هذه التشغيلة في حقل «التشغيلة».»; header button «إغلاق».
- **States:** «جاري تحميل التشغيلات...»; error card with retry (Arabic message); two different empty messages (filtered vs never created).
- **Notable UX patterns:** the lot number is a real focusable button (keyboard reachable); status filter is disabled with an explicit explanation rather than silently ignored; dialogs are hand-rolled overlays (no backdrop-dismiss) with explicit close buttons.

### مراكز العمل (Work Centers) (`src/modules/production/pages/WorkCentersPage.tsx`)
- **Route:** `/production/work-centers`
- **Purpose:** Manage work centres and their capacity/cost rates.
- **Permissions/roles:** Requires `production:read`; «إضافة مركز عمل» needs `production:write`.
- **Layout & content:** Header «مراكز العمل» + description «إدارة مراكز العمل والسعات الإنتاجية», primary action «إضافة مركز عمل». Toolbar (search only), table, pagination with page size. Deep link `?search=` prefills the search (prefix match on code).
- **Table/list columns (in order):** «الكود» · «الاسم» · «السعة» (figure + Arabic unit label) · «التكلفة/ساعة» · «النفقات العامة/ساعة» (lg) · «الكفاءة» (md, %) · «الحالة».
- **Filters/search/sort/pagination:** search «بحث في مراكز العمل...»; page size 10/20/30/50/100.
- **Actions:** «إضافة مركز عمل».
- **Dialogs/drawers/modals:** «إنشاء مركز عمل» (FormDialog, save «حفظ»): «الاسم» (placeholder «مثال: آلة CNC 01»), «الكود» (disabled, auto-suggested, title «يُنشأ تلقائياً»), «الوصف», «السعة» (number), «وحدة السعة» (وحدة/ساعة، كجم/ساعة، لتر/ساعة، متر/ساعة، متر مربع/ساعة), «التكلفة في الساعة ({currency})», «النفقات العامة في الساعة ({currency})», «وقت الإعداد (دقيقة)», «الكفاءة (%)»; inline form error («الاسم، الكود، السعة، والتكلفة في الساعة مطلوبة» or the server message).
- **States:** skeleton; empty; error + retry; inline form error.
- **Notable UX patterns:** capacity unit shown in Arabic in the table (not the raw token); suggested code is unique across the whole collection.

### مسارات الإنتاج (Routings) (`src/modules/production/pages/RoutingsPage.tsx`)
- **Route:** `/production/routings`
- **Purpose:** Define manufacturing routings (sequence of steps at work centres) with standard costs.
- **Permissions/roles:** Requires `production:read`; «مسار جديد» and «تفعيل» need `production:write`.
- **Layout & content:** Header «مسارات الإنتاج» + description «تحديد خطوات وخطوات التصنيع», primary action «مسار جديد». Toolbar (search + status select), table, expandable steps panel below the table, pagination with page size.
- **Table/list columns (in order):** «التفاصيل» («عرض»/«إخفاء» toggle) · «الاسم» · «المنتج» (name + code) · «الإصدار» (md) · «المصنع» (lg; «عام») · «النافذة» (from→to or «دائم») · «الخطوات» (md; «N خطوات») · «الوقت الكلي» (minutes + «(تجهيز X + تشغيل Y)» at xl) · «التكلفة التقديرية/وحدة» · «التكاليف القياسية/وحدة» (xl; مواد / أجور / نفقات) · «الحالة» · «إجراءات».
- **Filters/search/sort/pagination:** search «بحث في المسارات...»; status select جميع الحالات / مسودة / نشط / مؤرشف; page size 10/20/30/50/100.
- **Actions:** row «تفعيل» (draft + write; disabled while pending); expand/collapse steps.
- **Expanded steps panel:** heading «خطوات المسار: {name}»; table «رقم الخطوة» · «اسم الخطوة» · «مركز العمل» · «وقت الإعداد (دقيقة)» · «وقت التشغيل (دقيقة)»; empty «لا توجد خطوات مسجلة لهذا المسار».
- **Dialogs/drawers/modals:**
  - Step 1 «مسار جديد - معلومات أساسية» (FormDialog, save advances): «المنتج» (select), «اسم المسار», «الإصدار» («1.0» default), «المصنع (اختياري)» («عام — كل المصانع» + warehouses), «ساري من» / «ساري حتى» (dates), «تكلفة المواد القياسية للوحدة», «تكلفة الأجور القياسية للوحدة», «تكلفة النفقات العامة القياسية للوحدة», «التكلفة التقديرية للوحدة (اختياري)» (placeholder «تُحسب من التكاليف القياسية»), «ملاحظات». Validation «المنتج والاسم والإصدار مطلوبة».
  - Step 2 «تحديد خطوات المسار» (FormDialog, save creates): note «الكمية لكل خطوة ثابتة = 1 (لا تُحرَّر هنا).»; repeatable step cards «خطوة N» with «إزالة» (when > 1), «اسم الخطوة», «مركز العمل», «وقت الإعداد (دقيقة)», «وقت التشغيل (دقيقة)», and a work-centre info line (capacity, cost/hour, overhead, estimated step cost); «+ إضافة خطوة»; total strip «إجمالي زمن المسار: تجهيز X + تشغيل Y = Z دقيقة»; validation «يجب أن يكون لكل خطوة اسم ومركز عمل», cost-field errors, «تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية».
- **States:** skeleton; empty; error + retry; toast on activation success/error; form errors inline.
- **Notable UX patterns:** two-step wizard (basic info → steps); row expansion for steps; activation is one-click with a toast (no confirm dialog).

### لوحة التحكم - تخطيط المتطلبات (MRP Dashboard) (`src/modules/production/pages/MrpDashboardPage.tsx`)
- **Route:** `/production/mrp`
- **Purpose:** Run material requirements planning and inspect runs, component requirements and planned purchase orders.
- **Permissions/roles:** Requires `production:read`. «تشغيل تخطيط المواد» needs `production:write`. Approve / convert-to-requisition / cancel planned orders need `procurement:write`.
- **Layout & content:** Header «لوحة التحكم - تخطيط المتطلبات» + description «تخطيط متطلبات المواد — حساب احتياجات المواد من أوامر الإنتاج», primary action «تشغيل تخطيط المواد» (label becomes «جاري تشغيل تخطيط المواد...»). Body: 4 KPI cards, «سجل تشغيل تخطيط المواد» table, and (when a run is selected) the scope banner + «متطلبات المكونات» table + «أوامر الشراء المخططة» table.
- **KPI cards:** «آخر تشغيل» (date or «لم يُشغَّل بعد»), «أوامر مخططة معلقة», «تكلفة النقص الإجمالية», «عناصر مخزون منخفض».
- **Table/list columns:**
  - Runs: «رقم التشغيل» · «الحالة» · «النطاق» (md) · «الأوامر» (md) · «المكونات» (lg) · «النقص» (lg) · «أوامر مخططة» (lg) · «إجراءات» («عرض التفاصيل»). Rows are clickable and the selected row is highlighted.
  - Results: «المكون» (name + code, with «أمر الإنتاج: {orderNumber}» link) · «الاحتياج الإجمالي» (md) · «المتوفر» (md, link to stock levels) · «الاحتياج الصافي» (md, red if > 0 else emerald) · «الكمية المقترحة» (lg) · «تكلفة الوحدة (من BOM)» (lg) · «مهلة التوريد» (lg) · «تكلفة النقص» (lg) · «الحالة» (disposition badge). Legend below: «الحالة: مخطط = بانتظار الشراء • تم الطلب = أُدرج في أمر مخطط • مُلبّى = تم تأمين الكمية • مُتجاهَل = مستبعد من الخطة.»
  - Planned orders: «رقم الأمر» (+ «أوامر المصدر (N): أمر 1، …» links) · «المنتج» · «المورد» (lg) · «المستودع» (lg) · «الكمية» · «تكلفة الوحدة» (md) · «التكلفة الإجمالية» (md) · «مدة التسليم» (lg) · «مطلوب بحلول» · «الحالة» · «طلب الشراء» (lg) · «إجراءات».
- **Filters/search/sort/pagination:** none; selection is by clicking a run row or «عرض التفاصيل».
- **Actions:** «تشغيل تخطيط المواد»; per planned order (pending): «موافقة», «تحويل إلى طلب شراء», «إلغاء» (all procurement-gated); approved: «تحويل إلى طلب شراء».
- **Dialogs/drawers/modals:**
  - «تشغيل تخطيط المواد» (ConfirmDialog): description «حساب خطة المتطلبات من أوامر الإنتاج المفتوحة ومصادر الطلب الأخرى.»; field «نطاق المستودع (اختياري)» select («كل المستودعات» + warehouses); explanatory note about per-warehouse calculation; confirm «تشغيل»; success toast «اكتمل التشغيل» «تم حساب خطة المتطلبات.».
  - «تأكيد الموافقة على الأمر المخطط» (confirm «موافقة»), «تأكيد التحويل إلى طلب شراء» (confirm «تحويل إلى طلب شراء»), «تأكيد إلغاء الأمر المخطط» (destructive, confirm «تأكيد الإلغاء») — each body is a definition list: رقم الأمر، المنتج، كود المنتج، الكمية، التكلفة الإجمالية، مدة التسليم، مطلوب بحلول، المستودع.
- **States:** separate loading / error blocks for summary, runs, results and planned orders, each error with «إعادة المحاولة»; empty run history «لا توجد تشغيلات لتخطيط المواد بعد. انقر "تشغيل تخطيط المواد" للبدء.»; empty results «لا توجد نتائج مكونات لهذا التشغيل.»; empty planned «لا توجد أوامر مخططة لهذا التشغيل.»; scope banner «نطاق التشغيل: {warehouse} — حُسبت الكميات المتوفرة والصافية مقابل رصيد هذا المستودع فقط.»
- **Notable UX patterns:** three nested tables share horizontal scroll with minimum widths; shortage figures colour-coded; status legend under the results table; every table row/section has its own failure state.

### نموذج أمر الإنتاج (`src/modules/production/components/ProductionOrderForm.tsx`)
- **Route:** n/a (create dialog on production orders)
- **Purpose:** Create a production order with BOM, quantity, warehouse and optional assignment.
- **Permissions/roles:** Inherits the page; opened with `production:write`.
- **Layout & content:** «المنتج» (select) · «مركز التكلفة» (searchable select, optional) · «قائمة المواد» (filtered to the selected product; placeholder «لا توجد قائمة مواد نشطة لهذا المنتج» when none) + explanatory line «لا توجد قائمة مواد نشطة لهذا المنتج — أنشئ وفعّل قائمة مواد لهذا المنتج أولاً. لن يتم عرض قوائم مواد لمنتج آخر.» · «التشغيلة (اختياري)» (open lots only, placeholder «بدون تشغيلة — صرف مستقل لكل أمر») + explanatory paragraph about lots · conditional BOM cost preview strip · material readiness panel · routing hint line · «الكمية» · «مستودع الإنتاج (مطلوب)» + explanation · collapsible «تفاصيل إضافية» («تاريخ البداية»، «مخصص لـ»، «ملاحظات») · «حفظ».
- **Table/list columns:** none.
- **KPI/preview blocks:** «التكلفة التقديرية للمواد (BOM name — إصدار V، N مكونات، النافذة: دائم/from→to): total — للوحدة: unit cost»; «جاهزية المواد (المستودع المختار | إجمالي المستودعات) — للاسترشاد فقط، لا يمنع الحفظ:» list «{product} — المطلوب: X unit — المتاح: Y unit ⚠️ عجز Z unit»; «جاري تحميل أرصدة المواد...»; «المسار: سيُختار «{routing}» (الإصدار V) تلقائيًا عند الحفظ.» or «المسار: لا يوجد مسار نشط لهذا المنتج — سيُنشأ الأمر بلا مراحل مسار.»
- **Filters/search/sort/pagination:** none (cost-centre type-ahead).
- **Actions:** «حفظ» («جاري الحفظ...»), section toggle.
- **Dialogs/drawers/modals:** none.
- **Validation:** inline field errors; shortages are warnings only.

### نموذج قائمة المواد (`src/modules/production/components/BomForm.tsx`)
- **Route:** n/a (create/edit dialog on BOMs)
- **Purpose:** Author a BOM header and component lines, including recipe units, waste and unit costs.
- **Permissions/roles:** Inherits the page (`production:write`).
- **Layout & content:** «المنتج» (select) · amber note when the product already has an active BOM: «تنبيه: هذا المنتج لديه قائمة مواد نشطة (الإصدار {v}). راجع الحاجة قبل إنشاء نسخة جديدة.» · «اسم القائمة» · «الإصدار» · 3-column row «المصنع / المستودع (اختياري)» («عام — كل المصانع»), «ساري من», «ساري حتى» · «ملاحظات» · section «عناصر القائمة» with «+ إضافة عنصر».
- **Table/list columns:** none; each line card: «منتج البند» · «الكمية» · «وحدة الاستهلاك للقطعة» · «تكلفة الوحدة» (placeholder = master cost or «أدخل التكلفة»; hint «مقترحة من تكلفة المنتج…» / «مستخدمة: تكلفة القائمة…» / «المنتج بلا تكلفة مخزنية — أدخل التكلفة يدويًا») · «نسبة الهدر %» · «إزالة» (only when more than one line); per-line footnote «إجمالي السطر: X • الكمية مع الهالك: Y unit».
- **Filters/search/sort/pagination:** none.
- **Actions:** «+ إضافة عنصر», «إزالة» (opens a confirm), «حفظ».
- **Dialogs/drawers/modals:** «إزالة البند» confirm (destructive): «حذف "{line}" من القائمة؟ لا يمكن التراجع بعد الحفظ.», confirm «إزالة».
- **Validation:** inline errors; unit-conversion warning line (e.g. «تنبيه: المنتج مخزَّن بوحدة «kg» ولا يوجد تحويل معلن من «جرام»…») or conversion readout «يُخصم من المخزون: N kg للقطعة.»; «بنود بلا تكلفة وحدة: … — تكلفة الوحدة مطلوبة لكل بند قبل الحفظ.»; total strip «إجمالي القائمة (يشمل نسبة الهدر)»; note «تحقق من توافر مخزون المكونات قبل الحفظ — لا يفحص النموذج الأرصدة تلقائيًا.»

### مراجعات قائمة المواد (`src/modules/production/components/BomRevisionsDialog.tsx`)
- **Route:** n/a (dialog from the BOMs list)
- **Purpose:** List BOM revisions and create / approve / cancel them.
- **Permissions/roles:** Visible actions and the create panel only with `production:write`.
- **Layout & content:** FormDialog «مراجعات قائمة المواد» with description «{bom name} — الإصدار الحالي {v}»; spinner while loading; revisions table; create panel below.
- **Table/list columns:** «المراجعة» («v{n}») · «الإصدار» · «سبب التغيير» · «بواسطة» (md) · «تاريخ الإنشاء» (lg) · «البنود» · «التكلفة (الفرق عن الحالي)» (value + «(بلا فرق)» / «(+X عن الحالي)» red / «(−X عن الحالي)» green) · «الحالة» · «إجراءات» (write only).
- **Filters/search/sort/pagination:** none.
- **Actions:** per draft revision «اعتماد» and «إلغاء»; create panel «إنشاء مراجعة جديدة» with summary (عدد البنود، التكلفة الإجمالية المخزنة، «الإصدار: من X → إلى Y»، «ستنسخ هذه المراجعة البنود الحالية كما هي دون تعديل.»), inputs «الإصدار (مثال: 2.0)» and «سبب التغيير», button «إنشاء المراجعة» («جاري الإنشاء...»; disabled until both fields are filled).
- **Dialogs/drawers/modals:** nested «اعتماد المراجعة» confirm (facts: المراجعة، الإصدار، البنود، التكلفة، النتيجة «سيرحَّل الإصدار والبنود والتكلفة إلى القائمة الحالية…») and «إلغاء المراجعة» confirm (destructive; facts incl. سبب التغيير، الإصدار الحالي، النتيجة «ستبقى مسودة ملغاة ولن تؤثر على القائمة الحالية أو أوامر الإنتاج.»).
- **States:** loading spinner; empty table row «لا توجد مراجعات بعد.»; create error shown as the dialog's error banner («فشل إنشاء المراجعة.»); approve/cancel errors as toasts.
- **Notable UX patterns:** suggested next minor version auto-fills; cost difference is colour-coded against the current BOM.

### ورقة تكلفة الخلطة (`src/modules/production/components/BomCostSheetDialog.tsx`)
- **Route:** n/a (dialog from the BOMs list)
- **Purpose:** Printable mix cost sheet with per-material share, pack contribution and totals.
- **Permissions/roles:** Read-only; available to anyone who can see the BOM list.
- **Layout & content:** Large overlay (`max-w-5xl`) titled «ورقة تكلفة الخلطة — {bom name}», subtitle with the chosen source label, optional change reason and finished-product name; «إغلاق» button. Toolbar row: «المصدر» select («الحالية (إصدار V) — total» + each revision «مراجعة V (#N, status) — total») and an amber mismatch warning «الإجمالي المحفوظ (X) يختلف عن المحسوب (Y) — راجع البنود».
- **Table/list columns:** «#» · «المواد الخام» (name + code) · «الكمية» · «السعر» (+ amber «الحالي (يُستخدم عند الاحتساب): X» or grey «بلا تكلفة مسجلة بالمنتج — تُستخدم تكلفة البند») · «النسبة %» · «الهالك %» (sm+, «—» when 0) · «سعر الخلطة (البند)» · «مساهمة العبوة (unit)» (only when the finished product has a package size). Footer row «الإجمالي» with total qty, 100%, total cost and cost per pack. The top-share row is highlighted green.
- **Summary cards:** «إجمالي الدفعة» · «التكلفة لكل وحدة» · «تكلفة العبوة (unit)» (or «اضبط حجم العبوة على المنتج») · «شامل الهالك».
- **Filters/search/sort/pagination:** source selector only.
- **Actions:** «إغلاق» (also backdrop click and Escape).
- **States:** empty «لا توجد بنود في هذه الخلطة»; revisions loading disables the source select.
- **Notable UX patterns:** horizontal-scrolling table with minimum width; sticky-style header/body/footer layout so «إغلاق» never scrolls away; all figures in Arabic-indic formatting.

## 6. Quality & assets

### لوحة الجودة (Quality Dashboard) (`src/modules/quality/pages/QualityDashboardPage.tsx`)
- **Route:** `/quality/dashboard` (module index `/quality` redirects here)
- **Purpose:** Quality overview dashboard linking to inspections, non-conformance reports and corrective/preventive actions, with headline counts and a 6‑month NCR trend.
- **Permissions/roles:** Route requires `quality:read`. The three header buttons (الفحوصات / NCRs / CAPAs) render only with `quality:write`.
- **Layout & content:** Header title "لوحة الجودة", description "مراقبة الجودة وتتبع عدم المطابقة والإجراءات التصحيحية", action slot with 3 buttons (primary "الفحوصات", secondary "NCRs", "CAPAs"). Body: 7 clickable KPI cards in a 1/3/4‑column grid, NCR trend bar card, three large quick‑link cards, and a "روابط سريعة" panel.
- **KPI cards (each is a button that navigates):**
  - "تقارير عدم مطابقة مفتوحة" → `/quality/ncrs`
  - "تقارير عدم مطابقة حرجة" → `/quality/ncrs?severity=critical`
  - "إجراءات تصحيحية مفتوحة" → `/quality/capas`
  - "إجراءات تصحيحية متأخرة" → `/quality/capas`
  - "فحوصات معلقة" → `/quality/inspections?status=in_progress`
  - "مجدولة هذا الأسبوع" (hint "الأسبوع الحالي") → `/quality/inspections?status=scheduled`
  - "نسبة المرور الأول" (value `N%`, hint "الشهر الحالي · من N فحص" or "الشهر الحالي") → `/quality/inspections?status=completed`
- **Panels:** "اتجاه تقارير عدم المطابقة (آخر 6 أشهر)" simple bar chart (count above each bar, month `MM` below) — rendered only when trend data exists. Quick‑link cards: "فحوصات الجودة", "تقارير عدم المطابقة", "الإجراءات التصحيحية والوقائية" (each with a short description). "روابط سريعة" chips: "أوامر الإنتاج" → `/production/orders`, "الأصول" → `/assets/list`, "أوامر الصيانة" → `/assets/work-orders`, "الlotات" → `/inventory/lots`.
- **Table/list columns:** none.
- **Filters/search/sort/pagination:** none.
- **Actions:** the 3 header buttons and every KPI card / quick‑link card / chip is a navigation button.
- **Dialogs/drawers/modals:** none.
- **States:** loading → centered spinner "جاري التحميل..." (LoadingState). Error → alert banner "تعذّر تحميل بيانات لوحة الجودة. الأرقام أدناه غير محدّثة." with "إعادة المحاولة" button. Empty trend → bar card hidden.
- **Notable UX patterns:** KPI tiles are whole‑card buttons with coloured figures (amber/red/blue/purple/emerald); each card has an explicit destination so the dashboard doubles as navigation.

### فحوصات الجودة (Quality Inspections) (`src/modules/quality/pages/InspectionsPage.tsx`)
- **Route:** `/quality/inspections`
- **Purpose:** Schedule, run and track incoming/in‑process/final/periodic/customer‑return inspections, with pass/fail completion.
- **Permissions/roles:** `quality:read` to view; `quality:write` for "فحص جديد" and all row actions.
- **Layout & content:** Header "فحوصات الجودة" / "جدولة وتتبع فحوصات الجودة" + primary "فحص جديد". Filter row (2 selects), data table, pagination.
- **Table/list columns (in order):** رقم الفحص · النوع · المنتج (name links to `/inventory/stock-levels?productId=…`, code underneath) · الدفعة / التسلسلي · المرجع · المعايير (count + first parameter, tooltip lists all) · الفاحص · المجدول · الحالة · النتيجة · الكمية (with completed breakdown "ناجح / راسب / معلق / عيوب %") · الإجراءات.
- **Filters/search/sort/pagination:** Status select (accessible name "تصفية حسب حالة الفحص"): جميع الحالات / مجدول / قيد التنفيذ / مكتمل / ملغي. Type select ("تصفية حسب نوع الفحص"): جميع الأنواع / وارد / قيد المعالجة / نهائي / دوري / مرتجع عميل. Deep links `?status=` and `?type=` seed the filters. All columns sortable via header; pagination "صفوف لكل صفحة" (10/20/30/50/100), "الصفحة N من M", first/prev/next/last buttons.
- **Actions:** Row: "بدء" (status مجدول), "ناجح" and "راسب" (status قيد التنفيذ), "إلغاء" (مجدول or قيد التنفيذ). Header: "فحص جديد". Column resizing enabled.
- **Dialogs/drawers/modals:**
  - **فحص جودة جديد** (create, opened by "فحص جديد" or `?create=1`), save "إنشاء الفحص": نوع الفحص (select), مرجع الفحص (select: يدوي / دفعة مخزون / رقم تسلسلي / أمر إنتاج / استلام شراء), معرف المرجع (free text for يدوي with placeholder "معرف الدفعة / أمر الإنتاج / الاستلام (اختياري)", otherwise a dependent select), المنتج (select, required), المنتج mismatch warning "تنبيه: المنتج المختار يختلف عن منتج المرجع المختار. يمكن المتابعة، لكن تحقق قبل الإنشاء.", رقم الدفعة (optional), الرقم التسلسلي (optional), اسم الفاحص (select, required), التاريخ المجدول (date, defaults today), الكمية المراد فحصها (number, required), معامل الفحص (اختياري), القيمة المتوقعة, الحد الأدنى للتفاوت / الحد الأقصى للتفاوت (2‑column grid, numbers). Inline error "المنتج والفحص والكمية مطلوبة" or "فشل في إنشاء الفحص".
  - **تأكيد نجاح الفحص / تأكيد رسوب الفحص** (confirm), opened by "ناجح"/"راسب", confirm labels "تأكيد النجاح" / "تأكيد الرسوب" (the fail variant is destructive red). Description names the inspection number, product and full quantity; body definition list (رقم الفحص، المنتج، الكمية، النتيجة) + "ملاحظات (اختياري)" textarea. The fail text warns "كامل الكمية ستحتسب راسبة، وسيُنشأ تقرير عدم مطابقة تلقائياً."
  - **إلغاء الفحص** (confirm, destructive), confirm "تأكيد الإلغاء": names inspection/product/quantity; body lists المنتج، الكمية، النتيجة ("لن تُحتسب أي كمية ولن يمكن إتمامه بعد الإلغاء.").
- **States:** loading → table skeleton (5 rows); empty → "لم يتم العثور على فحوصات."; error → shared table error block "خطأ في تحميل البيانات" + retry (no retry wired on this page); stalled read after 15s shows "تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا."
- **Notable UX patterns:** status/result pills via StatusBadge; actions column is sticky to the inline‑end edge; Latin identifiers isolated with `<bdi dir="ltr">`; row action buttons have 44px touch targets on phones.

### تقارير عدم المطابقة (Non‑Conformance Reports) (`src/modules/quality/pages/NcrsPage.tsx`)
- **Route:** `/quality/ncrs`
- **Purpose:** Log and drive non‑conformance reports through investigation → disposition → closure, and spin off CAPAs.
- **Permissions/roles:** `quality:read` to view; `quality:write` for "تقرير جديد" and row actions.
- **Layout & content:** Header "تقارير عدم المطابقة" / "تتبع وحل حالات عدم المطابقة في الجودة" + primary "تقرير جديد". Filter row, table, pagination.
- **Table/list columns (in order):** رقم التقرير · العنوان · الخطورة · المصدر · المنتج · الكمية المتأثرة · الدفعة / التسلسلي · أمر الإنتاج · الاستلام · العمر (days since reported, "–" when closed/cancelled) · العميل · المبلِّغ · المسؤول · تاريخ الاستحقاق (with "متأخر" badge when past due and still open) · الحالة · الإجراء (disposition) · المرتجعات المرتبطة · إجراءات.
- **Filters/search/sort/pagination:** Status select ("تصفية حسب حالة التقرير"): جميع الحالات / مفتوح / قيد التحقيق / احتواء / إجراء تصحيحي / تم التحقق / مغلق. Severity select ("تصفية حسب خطورة التقرير"): جميع الخطورات / حرج / رئيسي / بسيط. Deep links `?status=`, `?severity=`, `?productionOrderId=`. When an order filter is active a chip shows "أمر الإنتاج: <number>" with "✕ مسح". Column sorting + pagination (10/20/30/50/100).
- **Actions:** Row: "تحقيق" (status مفتوح or احتواء), "إجراء" (قيد التحقيق), "إغلاق" (إجراء تصحيحي or تم التحقق), "إنشاء CAPA" (إجراء تصحيحي or تم التحقق → navigates to `/quality/capas` with ncrId/ncrNumber/productId/productName/rootCause/rootCauseCategory). Header: "تقرير جديد".
- **Dialogs/drawers/modals:**
  - **تقرير عدم مطابقة جديد** (create; `?create=1` supported), save "إنشاء التقرير": العنوان* , الوصف*, الخطورة (حرج/رئيسي/بسيط), المصدر (فحص/إنتاج/عميل/تدقيق/مورد/أخرى), المنتج, رقم الدفعة, الرقم التسلسلي, أمر الإنتاج, استلام الشراء, العميل, الكمية المتأثرة* (number), الوحدة, المبلِّغ* (user select). Error "العنوان والوصف والكمية والمبلِّغ مطلوبون" / "فشل في إنشاء تقرير عدم المطابقة". Choosing an order or receipt auto‑fills product, quantity and unit.
  - **تحقيق `<NCR number>`** (investigation), save "إرسال التحقيق": read‑only info panel (المنتج، الكمية المتأثرة، المصدر), السبب الجذري* (textarea), فئة السبب الجذري (عملية/مادة/معدات/بشري/تصميم/مورد/أخرى), المسؤول (اختياري, display‑name select), تاريخ الاستحقاق (date).
  - **إجراء `<NCR number>`** (disposition), save "تطبيق الإجراء": info panel, الإجراء select (استخدام كما هو / إعادة عمل / هالك / إرجاع للمورد / تنازل), a live effect sentence e.g. "سيتم إهلاك كامل الكمية المتأثرة (10 قطعة).", ملاحظات الإجراء (textarea).
  - **إغلاق التقرير** (confirm), confirm "تأكيد الإغلاق": description includes NCR number, disposition label and quantity; body lists التصرف، الكمية المتأثرة، النتيجة ("بعد الإغلاق لن يظهر ضمن التقارير المفتوحة.").
- **States:** loading skeleton; empty "لم يتم العثور على تقارير عدم المطابقة."; shared table error block; failures of investigate/disposition surface as error toasts "خطأ".
- **Notable UX patterns:** overdue badge inside the due‑date cell, age column in days, related returns cell showing return numbers with statuses (or "N مرتجعات"), status/severity/source/disposition pills.

### الإجراءات التصحيحية والوقائية (CAPA) (`src/modules/quality/pages/CapasPage.tsx`)
- **Route:** `/quality/capas`
- **Purpose:** Track CAPA records, their action items, effectiveness verification and closure.
- **Permissions/roles:** `quality:read` to view; `quality:write` for "إجراء جديد", per‑action "إكمال", "التحقق من الفعالية" and "إغلاق".
- **Layout & content:** Header "الإجراءات التصحيحية والوقائية" / "تتبع تحليل الأسباب الجذرية وإجراءات تحسين الجودة" + primary "إجراء جديد". One status filter, then a stack of CAPA cards (not a table).
- **Card content:** header line with CAPA number, status / priority / type badges, link "رقم التقرير: <ncr>" (to `/quality/ncrs`), "خطورة المصدر: <severity> · <NCR title>" line, an overdue chip ("متأخر منذ N يوم · الموعد <date>"), title, 2‑line description, "تم N من M إجراءات" + progress bar, product link, "السبب الجذري: …", an actions list (each row: status badge, description, responsible name, "إكمال" button when not completed), and a right column: "المسؤول"، "تاريخ الإنشاء"، "الموعد النهائي"، "متبقي N يوم" or "يستحق اليوم"، plus "التحقق من الفعالية" (status قيد التحقق) and "إغلاق" (any open CAPA). Overdue cards get a red border.
- **Table/list columns:** n/a (card list).
- **Filters/search/sort/pagination:** Status select ("تصفية حسب حالة الإجراء"): جميع الحالات / مفتوح / قيد التحقيق / مخطط له / قيد التنفيذ / قيد التحقق / فعال / مغلق. No search, no pagination.
- **Actions:** Header "إجراء جديد"; card "التحقق من الفعالية", "إغلاق"; per‑action "إكمال".
- **Dialogs/drawers/modals:**
  - **إجراء تصحيحي ووقائي جديد** (create; opened by "إجراء جديد", `?create=1`, or from an NCR link `?ncrId=&ncrNumber=&productId=&productName=&rootCause=&rootCauseCategory=` which prefills the form), save "إنشاء الإجراء": العنوان* , الوصف*, نوع الإجراء (تصحيحي/وقائي/تصحيحي ووقائي), المصدر (تقرير عدم مطابقة/تدقيق/ملاحظات العميل/مراجعة داخلية/إدارة مراجعة/أخرى), تقرير عدم المطابقة (اختياري) select, a linked‑NCR info panel ("مرتبط بتقرير عدم المطابقة"، المنتج، السبب الجذري), المنتج (اختياري) only when no NCR is linked, السبب الجذري (textarea), فئة السبب الجذري, المسؤول* (user select), التاريخ المستهدف (date, default +30 days), الأولوية (مرتفع/متوسط/منخفض), معايير التحقق (textarea, placeholder "كيف سيتم قياس الفعالية؟"), divider + "بنود الإجراءات" with per‑row block "الإجراء N" (with "حذف" when more than one), وصف الإجراء*, الشخص المسؤول*, موعد الإجراء النهائي (date), and an "إضافة إجراء" button. Errors: "العنوان والوصف والمسؤول وإجراء واحد على الأقل مطلوبون" / "فشل في إنشاء الإجراء التصحيحي الوقائي".
  - **التحقق `<CAPA number>`** (effectiveness verification), save "إرسال التحقق": info panel ("الإجراءات المكتملة: N من M", "سيُسجل التحقق باسم: …"), نتيجة التحقق select (فعال / فعال جزئياً / غير فعال), plus a read‑only "معايير التحقق" panel when the CAPA has them.
  - **إكمال الإجراء** (confirm), confirm "تأكيد الإكمال": description quotes the action description and CAPA number; body lists رقم الإجراء التصحيحي، تقدم الإجراءات، النتيجة ("وهو الإجراء الأخير المتبقي، وسينتقل الإجراء التصحيحي إلى قيد التحقق." or "سيبقى لدى الإجراء التصحيحي إجراءات أخرى مفتوحة.") + "ملاحظات الإكمال (اختياري)" field (placeholder "مكتمل").
  - **إغلاق الإجراء التصحيحي** (confirm), confirm "تأكيد الإغلاق": description "سيتم إغلاق <number> (<title>)."; body lists نتيجة التحقق، الإجراءات، تنبيه ("N من M إجراءات ما زالت غير مكتملة." or "جميع الإجراءات مكتملة.").
- **States:** loading → spinner; empty → "لم يتم العثور على إجراءات."; errors from verify/complete/close appear as toasts.
- **Notable UX patterns:** overdue emphasised with a red chip and red card border, action progress bar, badges for status/priority/type, Arabic date/number formatting throughout.

### لوحة الصيانة (Maintenance Dashboard) (`src/modules/assets/pages/MaintenanceDashboardPage.tsx`)
- **Route:** `/assets/dashboard` (module index `/assets` redirects here)
- **Purpose:** Maintenance KPIs (availability, MTBF, MTTR, preventive ratio, monthly cost) plus drill‑down lists of down assets and open/overdue work orders.
- **Permissions/roles:** Route requires `assets:read`. Header shortcut buttons (الأصول / أوامر العمل / قطع الغيار) render only with `assets:write`.
- **Layout & content:** Header "لوحة الصيانة" / "إدارة الأصول وتتبع الصيانة" with 3 buttons (primary "الأصول", secondary "أوامر العمل", "قطع الغيار"). Body: 10 KPI cards (1 / 2 / 5‑column grid), a 3‑panel KPI row, a 3‑column detail‑list row, and 3 quick‑link cards.
- **KPI cards:** "أصول نشطة" (hint "من إجمالي N") · "أصول قيد الصيانة" · "أصول متوقفة" (clickable → `/assets/list?search=<asset tags>`) · "أوامر عمل مفتوحة" (hint "منها N متأخرة · يعرض N من M"; clickable → work orders search) · "أوامر عمل متأخرة" (clickable) · "التوفر" (`N%`, hint downtime hours and period) · "متوسط الزمن بين الأعطال (MTBF)" (`Nh`, hint sample size or "لا توجد أعطال متكررة كافية") · "متوسط زمن الإصلاح (MTTR)" · "نسبة الوقاية" · "التكلفة الشهرية" (amount + currency, hint "هذا الشهر (period)").
- **Panels:** MTBF panel ("متوسط الزمن بين الأعطال (MTBF)", "N ساعة", explanation), MTTR panel, "توفر الأصول" panel. Detail lists: "الأصول المتوقفة (n من M)" with asset name + tag link to the filtered assets list (or "لا توجد أصول متوقفة."), "أوامر العمل المتأخرة (n من M)" with work‑order number link, title, asset name/tag and "مجدول <date>" (or "لا توجد أوامر عمل متأخرة."), "أوامر العمل المفتوحة (n من M)" excluding overdue, with status word "قيد التنفيذ"/"مجدول" (or "لا توجد أوامر عمل مفتوحة غير متأخرة."). Quick‑link cards: "سجل الأصول" ("N أصل · N متوقفة"), "أوامر العمل" ("N مفتوحة · N متأخرة"), "قطع الغيار".
- **Table/list columns:** none (lists are simple `<ul>` rows).
- **Filters/search/sort/pagination:** none on the page; drill‑down links carry `?search=` tokens into the list pages.
- **Actions:** 3 header buttons; clickable KPI cards for down assets and work orders; detail list links; 3 quick‑link cards.
- **Dialogs/drawers/modals:** none.
- **States:** loading → spinner; error → centered alert block "خطأ في تحميل مؤشرات الصيانة" + message + "حاول مرة أخرى" button; no data → "لا توجد مؤشرات صيانة لعرضها."
- **Notable UX patterns:** each identity list states when it is a slice ("يعرض N من M") rather than implying completeness.

### سجل الأصول (Asset Register) (`src/modules/assets/pages/AssetsPage.tsx`)
- **Route:** `/assets/list`
- **Purpose:** Master register of plant assets with status lifecycle (active / maintenance / breakdown / retired), depreciation data and linked work orders.
- **Permissions/roles:** `assets:read` to view; `assets:write` for "أصل جديد" and the status‑change row actions.
- **Layout & content:** Header "سجل الأصول" / "إدارة معدات ومعدات المصنع" + primary "أصل جديد" (disabled while the list loads). Filter row (status select + search box), table, pagination.
- **Table/list columns (in order):** رمز الأصل · الاسم · الفئة · الشركة المصنعة · الموقع · الأولوية (criticality "N — label") · الساعات · تكلفة الشراء · القيمة الدفترية · الإهلاك المتراكم · آخر صيانة وقائية · آخر صيانة تصحيحية · أوامر العمل (count + open count, links to filtered work orders, or "لا أوامر") · الحالة · الإجراءات.
- **Filters/search/sort/pagination:** Status select ("تصفية حسب حالة الأصل"): جميع الحالات / نشط / غير نشط / قيد الصيانة / معطل / متقاعد. Search box (placeholder "بحث بالرمز أو الاسم…", accessible name "بحث في الأصول") filtering tag/name/manufacturer/location/serial; supports `?search=` deep link with space‑separated OR tokens. Sortable columns; pagination (10/20/30/50/100).
- **Actions:** Row: "صيانة" (نشط), "عطل" (نشط), "استعادة" (قيد الصيانة), "إصلاح" (معطل or قيد الصيانة). Hidden when the asset is متقاعد or the user lacks write. Header "أصل جديد".
- **Dialogs/drawers/modals:**
  - **أصل جديد** (create; `?create=1` supported), save "إنشاء أصل": رمز الأصل (auto‑generated `AST…`, disabled, tooltip "يُنشأ تلقائياً"), الاسم*, الوصف, الفئة (معدات/أدوات/مركبات/تكنولوجيا المعلومات/مرافق/أخرى), الرقم التسلسلي, الشركة المصنعة, الموديل, الأولوية (1 منخفض جداً … 5 حرج), الموقع, تكلفة الشراء (number), العمر الإنتاجي (سنوات), قيمة الخردة, طريقة الإهلاك (القسط الثابت / القسط المتناقص / مجموع أرقام السنين / وحدات الإنتاج), تاريخ بدء الإهلاك (date), الحساب المحاسبي المرتبط (select of accounts, disabled while loading, placeholder "اختر حساب"). Errors: "رمز الأصل ومسمى الأصل مطلوبان" / "فشل في إنشاء الأصل".
  - **Status change confirms** (destructive/default per target): "إرسال الأصل للصيانة" (confirm "إرسال للصيانة"), "تسجيل عطل" (destructive, confirm "تسجيل العطل"), "إعادة الأصل للخدمة" (confirm "إعادة للخدمة"), generic "تغيير حالة الأصل" fallback. Each description names the asset tag; body shows رمز الأصل + النتيجة (e.g. "لن يكون متاحاً للإنتاج حتى استعادته.").
- **States:** loading skeleton; empty "لم يتم العثور على أصول."; shared table error branch; success/error toasts after status change.
- **Notable UX patterns:** criticality colour‑coded (≥4 red, 3 amber), low‑emphasis secondary actions, sticky actions column.

### أوامر صيانة العمل (Maintenance Work Orders) (`src/modules/assets/pages/WorkOrdersPage.tsx`)
- **Route:** `/assets/work-orders`
- **Purpose:** Track and execute maintenance work orders: schedule, start, tick checklist tasks, complete (with spare parts and cost) or cancel.
- **Permissions/roles:** `assets:read` to view; `assets:write` for creation, editing, start and cancel; completing additionally requires `maintenance:write` (otherwise the "إكمال" control is rendered disabled as plain text with tooltip "يتطلب صلاحية maintenance:write لإتمام أمر العمل").
- **Layout & content:** Header "أوامر صيانة العمل" / "تتبع وإدارة مهام الصيانة" + primary "أمر عمل جديد". Filter row (status select, search box, "أوامري فقط" checkbox), an optional truncation banner, table, pagination.
- **Table/list columns (in order):** رقم أمر العمل · العنوان · النوع · الأولوية · الأصل (name, tag, asset status badge + location) · المجدول · المسؤول · قطع الغيار (chip per part, "×qty", links to spare parts) · المهام (done / total) · الحالة · الإجراءات.
- **Filters/search/sort/pagination:** Status select ("تصفية حسب حالة أمر العمل"): جميع الحالات / مجدول / قيد التنفيذ / مكتمل / ملغي. Search box ("بحث برقم الأمر أو الأصل…", accessible name "بحث في أوامر العمل") over number/title/asset tag/asset name/assignee; `?search=` deep link. Checkbox "أوامري فقط" (only shown when a user id exists) filters to work orders assigned to the current user. Banner when ≥500 orders are loaded: "يعرض الجدول أول 500 أمر عمل فقط — استخدم تصفية الحالة أو البحث لتضييق النتائج." Sortable columns; pagination (10/20/30/50/100).
- **Actions:** Row: "بدء" and "تعديل" (مجدول), "المهام" (قيد التنفيذ with tasks), "إكمال" (قيد التنفيذ; permission‑dependent), "إلغاء" (مجدول or قيد التنفيذ). Header "أمر عمل جديد".
- **Dialogs/drawers/modals:**
  - **أمر عمل جديد** (create; `?create=1` supported), save "إنشاء": العنوان*, الوصف, خطة الصيانة (اختياري) select (placeholder "اختر خطة صيانة لملء الحقول تلقائياً" → auto‑fills type, duration, assignee and task description), النوع (وقائي/تصحيحي/طوارئ/تنبؤي), الأولوية (منخفض/متوسط/مرتفع/حرج), الأصل* select + scan button, التاريخ المجدول* (date, default today), المدة التقديرية (دقيقة) (number, min 0), المسؤول, وصف المهمة. Errors: "العنوان والأصل مطلوبان", "التاريخ المجدول مطلوب", "المدة التقديرية لا يمكن أن تكون سالبة".
  - **تعديل `<WO number>`** (edit), description "يمكن تعديل أمر العمل ما دام لم يبدأ التنفيذ.", save "حفظ التعديلات": العنوان*, الوصف, الأولوية, التاريخ المجدول*, المدة التقديرية (دقيقة), المسؤول, المهام (سطر لكل مهمة). Errors "العنوان مطلوب", "التاريخ المجدول مطلوب", "المدة التقديرية لا يمكن أن تكون سالبة".
  - **إكمال `<WO number>`** (complete), save "إكمال": read‑only summary panel (الأصل، المشكلة، النوع · الأولوية، قطع مسجلة count + cost), ملاحظات الإكمال (textarea), التكلفة الفعلية (number), ساعات التوقف (number), المدة الفعلية (دقيقة) (number), and a dashed "قطع الغيار المستخدمة" block with القطعة select (only parts with stock > 0), scan button, الكمية (number, min 1), "إضافة" button (disabled until a part is chosen), plus a list of added lines ("name" · "qty × unit cost = total") each with "إزالة".
  - **مهام `<WO number>`** (checklist), description "سجّل تقدم تنفيذ المهام أثناء التنفيذ.", save "تم": list of tasks "N. description" with a "تم" checkbox per task and "أُنجزت" marker once completed; inline error when a toggle fails.
  - **بدء أمر العمل** (confirm), confirm "تأكيد البدء": body lists رقم أمر العمل، العنوان، الأصل، النتيجة ("سينتقل إلى قيد التنفيذ.").
  - **إلغاء أمر العمل** (confirm, destructive), confirm "تأكيد الإلغاء": body lists رقم أمر العمل، العنوان، الأصل، النتيجة ("لن يمكن تنفيذه بعد الإلغاء.").
- **States:** loading skeleton; empty "لم يتم العثور على أوامر عمل."; shared table error branch with "حاول مرة أخرى" (refetch wired); operation failures as error toasts.
- **Notable UX patterns:** status/type/priority badges, task progress fraction, spare‑part chips, 44px touch targets on mobile action buttons.

### خطط الصيانة الوقائية (Preventive Maintenance Plans) (`src/modules/assets/pages/MaintenancePlansPage.tsx`)
- **Route:** `/assets/maintenance-plans`
- **Purpose:** Define recurring preventive maintenance plans (time or operating‑hours based) and generate work orders from them.
- **Permissions/roles:** `assets:read` to view; `assets:write` for header actions and row actions.
- **Layout & content:** Header "خطط الصيانة الوقائية" / "جدولة الصيانة الوقائية وتوليد أوامر العمل" with two buttons: secondary "فحص الاستحقاق وإنشاء الأوامر" (label becomes "جارٍ الفحص…" while running) and primary "خطة جديدة". Filter row (status select + search), table, pagination.
- **Table/list columns (in order):** رقم الخطة · اسم الخطة · الأصل · النوع · التكرار (with "كل N ساعة" for hours‑based) · الاستحقاق القادم (date, or "حسب العدّاد (N ساعة)") · أوامر العمل (generated count) · الحالة (active/inactive badge) · الإجراءات.
- **Filters/search/sort/pagination:** Status select ("تصفية حسب حالة الخطة"): جميع الحالات / فعّالة / موقوفة. Search box (placeholder "بحث برقم الخطة أو الأصل…", accessible name "بحث في خطط الصيانة") over plan number, name, asset tag/name, assignee. Sortable columns; pagination (10/20/30/50/100).
- **Actions:** Header "فحص الاستحقاق وإنشاء الأوامر" (batch generation, success toast "تم فحص الاستحقاق" with counts created/skipped/evaluated; failure toast lists per‑plan messages), "خطة جديدة". Row: "تعديل", "إيقاف"/"تفعيل", "إنشاء أمر عمل".
- **Dialogs/drawers/modals:**
  - **خطة صيانة جديدة / تعديل خطة الصيانة** (create/edit, large size), save "إنشاء" / "حفظ التعديلات": اسم الخطة*, الأصل* (disabled and dimmed when editing), نوع الصيانة (disabled when editing) + التكرار in a 2‑column grid, "كل كم ساعة تشغيل"* (number, only when frequency = حسب ساعات التشغيل), المدة التقديرية (دقيقة), المسؤول, قائمة المهام (سطر لكل مهمة) textarea. Errors: "اسم الخطة والأصل مطلوبان", "عدد ساعات التشغيل مطلوب للخطط المبنية على ساعات التشغيل", or a mapped service error.
  - **إيقاف خطة الصيانة / تفعيل خطة الصيانة** (confirm), confirm "تأكيد": description "سيتم إيقاف/تفعيل الخطة <number> على الأصل <name>؟", body lists رقم الخطة، اسم الخطة، الأصل. Success toast "تم إيقاف الخطة"/"تم تفعيل الخطة".
  - **إنشاء أمر عمل من الخطة** (confirm), confirm "إنشاء الأمر": description "سيتم إنشاء أمر عمل جديد للخطة <number> على الأصل <name>؟", body lists رقم الخطة، اسم الخطة، الأصل. Success toast "تم إنشاء أمر عمل" with the new number and title.
- **States:** loading skeleton; empty "لم يتم العثور على خطط صيانة."; shared table error branch; toasts for toggle/generate/batch outcomes.
- **Notable UX patterns:** frequency label mapping, hours‑based plans show a counter instead of a date, active/inactive pill.

### مخزون قطع الغيار (Spare Parts Inventory) (`src/modules/assets/pages/SparePartsPage.tsx`)
- **Route:** `/assets/spare-parts`
- **Purpose:** Spare‑part stock register with low‑stock highlighting, consumption stats and links to the general inventory.
- **Permissions/roles:** `assets:read` to view; `assets:write` for "قطعة جديدة".
- **Layout & content:** Header "مخزون قطع الغيار" / "إدارة قطع الغيار وتتبع مستويات المخزون" + primary "قطعة جديدة". A single "عرض المخزون المنخفض" toggle button above the table (same label in both states; when active it is styled red and the list is filtered to low stock). Table + pagination.
- **Table/list columns (in order):** الكود · الاسم · الفئة · المخزون (turns red at/below minimum) · الحد الأدنى · إعادة الطلب · تكلفة الوحدة · المورد · الموقع · الاستهلاك (total used + "N أمر عمل" link to work orders) · المخزون العام ("عرض المخزون" link when linked to an inventory product, else "—").
- **Filters/search/sort/pagination:** Low‑stock toggle only. No search. Sortable columns; pagination (10/20/30/50/100).
- **Actions:** Header "قطعة جديدة" (also `?create=1`). Column "عرض المخزون" link per row. No row actions.
- **Dialogs/drawers/modals:** **قطعة غيار جديدة**, save "إنشاء": كود القطعة (auto `SP…`, disabled, tooltip "يُنشأ تلقائياً"), الاسم*, الوصف, الفئة (ميكانيكي/كهربائي/هيدروليكي/هوائي/إلكتروني/مستهلك/أخرى), كمية المخزون* (number), الحد الأدنى للمخزون, كمية إعادة الطلب, الوحدة, تكلفة الوحدة* (number), المورد, مدة التسليم (أيام), موقع التخزين. Errors: "الكود والاسم والكمية والتكلفة مطلوبة" / "فشل في إنشاء قطعة غيار".
- **States:** loading skeleton; empty "لم يتم العثور على قطع غيار."; shared table error branch.
- **Notable UX patterns:** low‑stock rows highlighted in red in the stock cell; usage cell combines quantity and work‑order count.

### جدول الإهلاك (Depreciation Schedule) (`src/modules/assets/pages/DepreciationSchedulePage.tsx`)
- **Route:** `/assets/depreciation` (additionally gated by `accounting:read` on top of the `assets:read` module guard)
- **Purpose:** Create periodic depreciation runs, review their per‑asset lines, then post or reverse them.
- **Permissions/roles:** Requires `assets:read` + `accounting:read` to enter. No per‑button permission gating inside the page.
- **Layout & content:** Header "جدول الإهلاك" / "إنشاء وترحيل جرود الإهلاك الدورية للأصول الثابتة" + primary "إنشاء جرد إهلاك جديد" (label "جاري الإنشاء..." while pending). Optional red error banner at the top, then either a spinner, an empty card, or a stack of collapsible run rows.
- **Run row content:** run number (monospace, truncated), period (`YYYY-MM`), run date, "N أصل", total amount, status badge, "ترحيل" (draft only) or "عكس" (posted only), chevron that rotates when expanded. Whole row is clickable (keyboard Enter/Space) to expand/collapse.
- **Expanded detail table columns (in order):** رقم الأصل · الاسم · التكلفة · القيمة المتبقية · الإهلاك قبل · الإهلاك خلال الفترة · الإهلاك بعد · القيمة الدفترية · مكتمل (✓ when fully depreciated). Footer row: "إجمالي الإهلاك" + total. Notes line shown above the table when present.
- **Filters/search/sort/pagination:** none.
- **Actions:** Header "إنشاء جرد إهلاك جديد"; per run "ترحيل" (draft) and "عكس" (posted); row click to expand.
- **Dialogs/drawers/modals:** **ترحيل جرد الإهلاك** (confirm), confirm "ترحيل", description "سيتم ترحيل قيود الإهلاك وتحديث القيم الدفترية للأصول.", body note "لا يمكن التراجع عن هذا الإجراء بسهولة." **عكس جرد الإهلاك** (confirm, destructive), confirm "عكس", description "سيتم عكس قيود الإهلاك واستعادة القيم الدفترية السابقة."
- **States:** loading → centered spinner; empty → card "لا توجد جرود إهلاك" + "أنشئ جرداً جديداً لبدء حساب الإهلاك."; error → red banner with the mapped message (e.g. "فشل إنشاء جرد الإهلاك", "فشل ترحيل جرد الإهلاك", "فشل عكس جرد الإهلاك").
- **Notable UX patterns:** accordion rows (a `div role="button"`, not nested buttons), horizontally scrollable detail table, right‑aligned monospace figures, run actions stop propagation so they don't toggle the row.

## 7. Sales & reports

### لوحة التحكم - المبيعات (Sales Dashboard) (`src/modules/sales/pages/SalesDashboardPage.tsx`)
- **Route:** `/sales/dashboard` (also the `/sales` index redirect)
- **Purpose:** Landing overview of the sales module: counts of quotations/orders/deliveries, revenue total, and operational alerts, with shortcuts into the three sales sub-areas.
- **Permissions/roles:** Page itself is behind `sales:read` at the route. The three header navigation buttons render only with `sales:write`. All content is read-only otherwise.
- **Layout & content:**
  - Header title `لوحة التحكم - المبيعات`, description `نظرة عامة على عروض الأسعار والأوامر والتوصيلات`.
  - Header actions (only when `sales:write`): three buttons `عروض الأسعار` (primary), `أوامر البيع`, `التوصيلات` – all pure navigation.
  - Error banner (only when the summary read fails): `تعذّر تحميل بيانات لوحة المبيعات. الأرقام أدناه غير محدّثة.` with button `إعادة المحاولة`.
  - KPI card grid (2 cols mobile → 3 cols `sm`), each card = label + big number:
    1. `عروض أسعار مسودة` – blue
    2. `أوامر معلقة` – amber
    3. `أوامر قيد التنفيذ` – purple
    4. `أوامر مكتملة` – emerald
    5. `توصيلات معلقة` – cyan
    6. `إجمالي الإيرادات` – emerald, with hint `مجموع أوامر البيع المكتملة (كل الفترات) بالعملة الحالية`
  - Section `تنبيهات تشغيلية` – 3 clickable cards, value turns red when > 0:
    - `عروض منتهية الصلاحية` → `/sales/quotations`
    - `عروض تنتهي خلال ٧ أيام` → `/sales/quotations`
    - `طلبات تجاوزت تاريخ التسليم` → `/sales/orders`
  - Bottom navigation cards (3, always visible): `عروض الأسعار` / `إنشاء ومتابعة عروض الأسعار للعملاء.`; `أوامر البيع` / `إدارة ومتابعة أوامر البيع والتسليم.`; `التوصيلات` / `متابعة توصيل الطلبات للعملاء.`
- **Table/list columns:** none.
- **Filters/search/sort/pagination:** none.
- **Actions:** header buttons and card clicks (navigation only); `إعادة المحاولة` on error.
- **Dialogs/drawers/modals:** none.
- **States:** loading → shared spinner state (`جاري التحميل...`); error → the alert banner above with retry; no explicit empty state (cards just show zeros).
- **Notable UX patterns:** KPI tiles with colour-coded figures, alert tiles linking to the list they concern, `tabular-nums` + wrapping for currency figures on narrow screens.

### عروض الأسعار (Quotations) (`src/modules/sales/pages/QuotationsPage.tsx`)
- **Route:** `/sales/quotations` (quick-create FAB links to `/sales/quotations?create=1`)
- **Purpose:** Create/edit draft quotations, approve them, and convert approved ones into sales orders.
- **Permissions/roles:** `sales:write` → create/edit/convert actions; `sales:approve` → `اعتماد`.
- **Layout & content:**
  - Header `عروض الأسعار` / `إنشاء ومتابعة عروض الأسعار`.
  - Header action: `+ عرض سعر جديد` – opens the create dialog (always resets the form first).
  - Search toolbar, table, pagination.
- **Table/list columns (in order):** `رقم العرض`, `العميل`, `الصنف` (up to 2 lines `name × qty unit`, then `+N أصناف أخرى`; hidden below `lg`), `الإجمالي` (money, end-aligned), `الحالة` (status badge), `صالح حتى` (date + inline badge `منتهية الصلاحية` or `تنتهي خلال N يوم`; hidden below `md`), `أمر البيع` (linked SO number or `-`; hidden below `xl`), `إجراءات`.
- **Filters/search/sort/pagination:** debounced search box `بحث في عروض الأسعار...` (matches quote number / customer id / status); sortable headers; pagination `صفوف لكل صفحة` select (10/20/30/50/100, default 20), `الصفحة N من M`, first/prev/next/last buttons, range `from–to من total`.
- **Actions:**
  - Row `تعديل` – draft + `sales:write` → opens the same dialog in edit mode.
  - Row `اعتماد` – draft + `sales:approve` + not expired → approves immediately (no confirm), disabled while pending.
  - Row `تحويل لأمر` – approved + `sales:write` + not expired → opens convert dialog.
  - Inline texts in the actions cell: `منتهي الصلاحية`, `ينتهي خلال N يوم`, or `-` when no action applies.
- **Dialogs/drawers/modals:**
  1. **`عرض سعر جديد` / `تعديل عرض السعر`** – FormDialog, description `اختر العميل ثم أضف بنداً أو أكثر مع الخصم والضريبة لكل سطر`, save button `إنشاء العرض` (create) or `حفظ المسودة` (edit).
     - `العميل` – searchable select (required; **disabled** in edit mode), placeholder `اختر العميل`.
     - Customer info strip when available: `الحد الائتماني: X` and `شروط الدفع: Y`.
     - Per line block (numbered `1`, `2`, …): `المنتج` picker (accessible name `المنتج`, placeholder `اختر المنتج`); delete line icon button (disabled when only one line; accessible label `حذف السطر N`); `الكمية` (number, min 1) · `سعر الوحدة (currency)` (number, step .01) · `الخصم %` · `الضريبة %` (both number 0–100, placeholder 0).
       - Stock hint: `المخزون: المتاح X / الإجمالي Y` (+ `(حسب البيانات المحملة)` when the page is partial; warning `تنبيه: الكمية المطلوبة (N) تتجاوز المتاح — استرشادي فقط ولا يمنع الحفظ.`), or `لا يوجد رصيد مخزني مسجل لهذا المنتج…`, or `تعذر عرض المخزون: بيانات الأرصدة غير محملة.`
       - Price-list hint: `سعر القائمة (خاص|افتراضي): X CUR — سارٍ الآن` (+ `— يختلف عن السعر المدخل.`), or `لا يوجد سعر خاص سارٍ — سيُستخدم سعر المنتج.`, or `اختر العميل لعرض سعر القائمة المطبق.`, or `تعذر عرض سعر القائمة: بيانات قوائم الأسعار غير محملة.`
       - When the entered price differs from list price → extra field `سبب تجاوز سعر القائمة` (text, placeholder `مطلوب لحفظ السعر المختلف`).
     - `+ إضافة بند` text button.
     - Totals preview box: `الإجمالي الفرعي` / `الخصم` / `الضريبة` / `الإجمالي`, or placeholder `اختر منتجاً وأدخل الكمية لعرض الإجمالي.`
     - `صالح حتى` (date, defaults to today + 30 days) · `ملاحظات` (text, placeholder `ملاحظات (اختياري)`).
     - Validation errors in the dialog error banner: `اختر العميل`, `حدد تاريخ انتهاء صالحاً`, `أضف صنفاً واحداً على الأقل`, `تعذر العثور على المنتج في السطر N`, `الكمية في السطر N يجب أن تكون أكبر من صفر`, `سبب تجاوز سعر القائمة مطلوب في السطر N`; server failure `فشل في حفظ عرض السعر`.
  2. **`تحويل العرض إلى أمر بيع`** – ConfirmDialog, description `سيتم إنشاء أمر بيع بحالة قيد الانتظار من العرض <no>. هل تريد المتابعة؟`, confirm `تحويل`.
     - Read-only summary panel: `العميل`, one line per item (`name × qty unit — total`, plus `(خصم X)` and `+ ضريبة Y` when present), `الإجمالي الفرعي`, `الخصم` (if > 0), `الضريبة` (if > 0), `الإجمالي`, and `صالح حتى: date` with warnings `تنبيه: العرض منتهي الصلاحية` (red) or `تنبيه: ينتهي خلال N يوم` (amber).
     - Fields: `المستودع` (searchable select, prefilled with the system default warehouse) and `مركز التكلفة` (server-searchable select, optional, placeholder `اختر مركز التكلفة (اختياري)`).
     - Inline error box on failure (`فشل في تحويل العرض إلى أمر`).
- **States:** loading skeleton in the table; empty `لا توجد عروض أسعار بعد.`; search-empty `لا توجد نتائج مطابقة للبحث.`; table error branch (shared table error card, 15-second stall fallback message `تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.`).
- **Notable UX patterns:** status badges, validity micro-badges inside the date cell, inline advisory (non-blocking) stock and price-list warnings, per-line override-reason field appearing only when needed, `?create=1` deep link, RTL-safe bidi isolates around numbers, no delete flow for quotations.

### أوامر البيع (Sales Orders) (`src/modules/sales/pages/SalesOrdersPage.tsx`)
- **Route:** `/sales/orders`
- **Purpose:** Track sales orders, confirm them, create deliveries (full or partial), short-close them, cancel them and print them.
- **Permissions/roles:** `sales:approve` → `تأكيد`; `sales:write` → `إلغاء`, `إنشاء توصيل`/`توصيل متبقي`, `إغلاق مختصر`, and the export menu. `طباعة` is ungated.
- **Layout & content:**
  - Header `أوامر البيع` / `إدارة ومتابعة أوامر البيع — يدعم التسليم الجزئي والإغلاق المختصر والشحن`.
  - Header action: export menu (`تصدير` with ⇩ icon) rendered only when at least one order exists; menu items `إكسل (xlsx)`, `ملف PDF`, `ملف CSV`, `طباعة`; export report name `تقرير أوامر البيع`, columns `رقم أمر البيع`, `العميل`, `الحالة`, `الإجمالي`, `تم الطلب بواسطة`.
- **Table/list columns (in order):** `رقم الأمر` (with amber chip `مغلق مختصراً` when short-closed), `العميل`, `عرض السعر` (link to quotations + `صالح حتى DATE • TOTAL`; hidden below `xl`), `التوصيلات` (`N توصيلات` link + up to 2 delivery lines `number • date` + `• مكتملة`; hidden below `xl`), `الأصناف` (2 lines + `+N أصناف أخرى`; hidden below `lg`), `مطلوب/مسلّم/متبقي` (ordered/delivered/remaining totals), `المستودع` (hidden below `lg`), `التواريخ` (`طلب DATE`, `مطلوب DATE`, `العمر N يوم`; hidden below `md`), `الائتمان` (`الحد X`, `هذا الطلب Y`, red `يتجاوز الحد` when over, plus exposure line `المكشوف X (ذمم A + طلبات B)` and `يتجاوز الحد الائتماني`; hidden below `xl`), `الإجمالي` (money; sub-line `خصم X` when discounted), `الحالة`, `إجراءات`.
- **Filters/search/sort/pagination:** search `بحث في أوامر البيع...` (matches doc id exactly, or SO number / customer id / orderedBy / status substring; can be seeded from `?search=`); sortable headers; pagination (default 20/page, sizes 10–100).
- **Actions (row):** `طباعة` (always) · `تأكيد` (pending + `sales:approve`) · `إلغاء` (pending or approved + `sales:write`) · `إنشاء توصيل` / `توصيل متبقي` (approved or partially delivered, not short-closed + `sales:write`) · `إغلاق مختصر` (same conditions).
- **Dialogs/drawers/modals:**
  1. **`إلغاء أمر البيع`** – destructive ConfirmDialog, description `هل تريد إلغاء الطلب <no>؟` + ` سيتم تحرير المخزون المحجوز.` when approved, confirm `تأكيد الإلغاء`.
  2. **`إغلاق مختصر`** – ConfirmDialog, description `سيتم إغلاق الطلب <no> وإلغاء الكميات المتبقية. أدخل السبب:`; body lists each line `name (code)` + `مطلوب Q • مسلّم D • متبقي R unit`, a note `سيُلغى المتبقي فقط بقيمة ≈ X — الكميات المسلّمة عبر توصيلات مكتملة لا تتأثر.`, and a required `textarea` (label sr-only `سبب الإغلاق المختصر`, placeholder `سبب الإغلاق المختصر...`); confirm `تأكيد الإغلاق` (no-op if the reason is blank).
  3. **`إنشاء طلب توصيل`** – ConfirmDialog, description `توصيل للطلب <no> — حدد الكميات لكل صنف`, confirm `إنشاء`.
     - Optional credit panel: `الحد الائتماني X`, exposure line, red `يتجاوز الحد الائتماني`.
     - Amber note when prior deliveries exist: `يوجد توصيلات سابقة لهذا الطلب — الكمية التراكمية (السابقة + هذه) يجب ألا تتجاوز المطلوب وإلا سيرفض الحفظ...`
     - Per item: `name (code)`, `طُلب Q unit`, quantity number input (min 0, max = remaining, default = remaining, accessible name `كمية التوصيل للمنتج <name>`).
     - Per item progress list: `name: مسلّم (مكتمل) D • متبقي R unit`.
     - `المستودع` (select, prefilled from the order or the system default) · `المستلم` (text, placeholder `اسم المستلم...`) · `ملاحظات` (textarea, placeholder `ملاحظات التوصيل...`).
  4. **`أمر بيع`** print preview (DocPrintDialog) – letterhead, title `أمر بيع`, `رقم الأمر: <no>`, fields `العميل`, `المستودع` (if any), `تاريخ التسليم المطلوب` (if any); line table `م`, `الصنف`, `الكمية`, `الوحدة`, `سعر الوحدة`, `الإجمالي`; totals `الخصم` (if any), `الضريبة`, `الإجمالي` (bold); notes; signature footer `التوقيع / الختم`, `التاريخ`; governance footer with generator, export id, SHA-256 and QR verification code; toolbar `طباعة` / `إغلاق`.
- **States:** loading skeleton; empty `لا توجد أوامر بيع بعد. تُنشأ أوامر البيع بتحويل عرض سعر معتمد من صفحة عروض الأسعار.`; search-empty `لا توجد نتائج مطابقة للبحث.`; table error card.
- **Notable UX patterns:** every row action is status-conditional with a 44px touch target + focus ring; the actions column is pinned to the inline-end edge; destructive confirm only for cancel; toasts for every mutation (`تم تأكيد الطلب`, `تم إلغاء الطلب`, `تم إنشاء التوصيل`, `تم الإغلاق المختصر`, `خطأ`).

### التوصيلات (Deliveries) (`src/modules/sales/pages/DeliveriesPage.tsx`)
- **Route:** `/sales/deliveries`
- **Purpose:** Follow up deliveries: ship them (carrier/tracking), complete them (stock issue + accounting), print delivery notes, open the pick list, and create sales returns.
- **Permissions/roles:**
  - `sales:write` → export menu and `شحن`.
  - `sales:write` + `inventory:write` → `إرجاع`.
  - `sales:write` + `inventory:write` + `accounting:write` + `accounting:post` → `إتمام` (otherwise disabled with a tooltip).
  - `users:read` gates the user list used only for the export's deliverer names.
  - When completion is not permitted an amber banner shows: `إتمام التوصيل يتطلب صلاحيات المبيعات والمخزون والمحاسبة والترحيل.`
- **Layout & content:** header `التوصيلات` / `متابعة توصيل الطلبات للعملاء — يدعم الشحن وتتبع الناقل والإرجاع`; export menu in the header only when `sales:write` and deliveries exist (report `تقرير التوصيلات`, columns `رقم التوصيل`, `أمر البيع`, `العميل`, `الحالة`, `المستودع`, `الناقل`, `رقم التتبع`, `تم التوصيل بواسطة`).
- **Table/list columns (in order):** `رقم التوصيل`, `أمر البيع` (link), `العميل`, `الأصناف` (2 lines + `+N أصناف أخرى`; hidden below `lg`), `مسلّم/متبقي` (`التوصيل Q` + `متبقي الطلب R / مطلوب T`; hidden below `xl`), `تاريخ الإنشاء` (hidden below `md`), `تاريخ الشحن` (`—` if none; hidden below `lg`), `الحالة` (badge), `الناقل` (`carrier / tracking`, truncated; hidden below `xl`), `المستودع` (hidden below `lg`), `إجراءات`.
- **Filters/search/sort/pagination:** search `بحث في التوصيلات...` (doc id exact, or delivery number / SO id / customer id / status / warehouse / carrier / tracking; can be seeded by `?search=`); sortable headers; pagination (20/page default, 10–100 sizes).
- **Actions (row):** `طباعة` · `قائمة الالتقاط` (link to `/sales/deliveries/:id/pick-list`) · `شحن` (pending + `sales:write`) · `إتمام` (pending or shipped; disabled without full permissions or while the posting gate is loading/blocked) · `إرجاع` (completed + return permission) · `تأثير المخزون` (completed; link to `/inventory/movements?referenceId=<id>`).
- **Dialogs/drawers/modals:**
  1. **`إتمام التوصيل`** – destructive ConfirmDialog, description `هل تريد إتمام التوصيل <no>؟ سيتم خصم المخزون من المستودع.`, confirm `إتمام`.
     - Posting-gate alert block with heading `لا يمكن الإتمام قبل معالجة النقاط التالية:` and an optional `إعادة التحقق` retry button.
     - Summary `المستودع: … • أمر البيع: …`.
     - Line list `name (code)` + `هذا التوصيل Q unit` (+ ` • مطلوب O • متبقي الطلب R`).
     - Amber warning when open NCRs exist on the products: `تحذير: يوجد N بلاغ عدم مطابقة مفتوح على أصناف هذا التوصيل — راجع الجودة قبل الإتمام.`
  2. **`شحن التوصيل`** – ConfirmDialog, description `شحن التوصيل <no> — أدخل بيانات الناقل`, confirm `تأكيد الشحن`; fields `الناقل` (text, placeholder `SMSA, Aramex...`) and `رقم التتبع` (text, placeholder `TRK-...`).
  3. **`إرجاع مبيعات`** – ConfirmDialog, description `إرجاع من التوصيل <no> — حدد الكميات والسبب`, confirm `إنشاء وترحيل الإرجاع`.
     - Posting-gate alert for the sales-return flow.
     - Per item: `name (code)`, `تم توصيل Q unit`, quantity number input (0 … delivered, accessible name `كمية الإرجاع للمنتج <name>`).
     - `تقرير عدم مطابقة مرتبط (اختياري — للربط فقط)` – select with `بدون ربط` + open NCRs (`number — title`).
     - `سبب الإرجاع *` – required textarea (`سبب الإرجاع...`).
     - Note `يوجد N إرجاع سابق لهذا التوصيل.` when applicable.
     - Client-side guards via toast: `حدد كمية موجبة للإرجاع.`, `سبب الإرجاع مطلوب.`
  4. **`سند تسليم`** print preview (DocPrintDialog) – fields `العميل`, `المستودع`, `أمر البيع`, `المستلم`, `العنوان`, `الناقل` / `رقم التتبع` (when present); line table `م`, `الصنف`, `الكمية`, `الوحدة`, `سعر الوحدة`, `الإجمالي` (price/total blank); notes; signature/governance footer; `طباعة` / `إغلاق`.
- **States:** loading skeleton; empty `لا توجد توصيلات بعد.`; search-empty `لا توجد نتائج مطابقة للبحث.`; amber permission banner when completion is not allowed; table error card.
- **Notable UX patterns:** permission-aware disabled buttons with explanatory tooltips, pre-submit posting gate with retry, NCR warning before completing, return auto-posts after creation (two toasts: `تم إنشاء الإرجاع` then `تم ترحيل الإرجاع` or `خطأ في الترحيل`).

### قائمة الالتقاط والتغليف (Pick list & packing) (`src/modules/sales/pages/DeliveryPickListPage.tsx`)
- **Route:** `/sales/deliveries/:deliveryId/pick-list`
- **Purpose:** Warehouse-side picking of a delivery's items (bin/lot/serial), packing confirmation, then completing the delivery.
- **Permissions/roles:** `inventory:write` → `تسجيل الالتقاط` and `تأكيد التغليف`; completing needs `sales:write` + `inventory:write` + `accounting:write` + `accounting:post`. Amber banner when completion is not permitted: `إتمام التوصيل يتطلب صلاحيات المبيعات والمخزون والمحاسبة والترحيل.`
- **Layout & content:**
  - Header `قائمة الالتقاط والتغليف`, description `التوصيل <no> — <customer>` (or `تجهيز أصناف التوصيل وتأكيد التغليف` while loading).
  - Header actions: `تأكيد التغليف` (only when the active pick list is draft/picking and user can pick; disabled when nothing picked) · `إتمام التوصيل` (primary; only when the delivery is pending/shipped; disabled with tooltip reason) · `العودة للتوصيلات`.
  - Delivery info card (4 fields): `التوصيل`, `العميل`, `المستودع`, `حالة التوصيل` (badge).
  - Pick-list card: pick-list selector (only when more than one) or `رقم القائمة`; `التقدم` with `picked / required` text and a progress bar; `حالة القائمة:` badge; amber `توجد قائمة مفتوحة تمنع إتمام التوصيل.` when any pick list is still draft/picking.
- **Table/list columns (in order):** `الصنف` (name + code + amber unavailability notes), `المطلوب`, `الملتقط`, `المتبقي`, `الموقع` (bin), `الدفعة / التسلسل` (selected lots `lot: qty` joined by `،` and selected serials), `المتاح` (on-hand, or `—` + `غير متحقَّق منه`), `الإجراء` (`تسجيل الالتقاط`).
- **Filters/search/sort/pagination:** none (pick-list selector acts as the only filter).
- **Actions:** `تسجيل الالتقاط` per row (disabled unless the pick list is draft/picking, remaining > 0 and user can pick), `تأكيد التغليف`, `إتمام التوصيل`, `أعد المحاولة` in the pick-detail error banner.
- **Dialogs/drawers/modals:**
  1. **`تسجيل الالتقاط`** – FormDialog (large), description `name (code)`, save `حفظ الالتقاط`.
     - Warning blocks (before controls): `تعذّر التحقق من رصيد المخزون — أعد المحاولة. لن يتم احتساب أي كمية مرجعية من هذا السجل.`, and for each failed read `تعذّر التحقق من دفعات المنتج` / `تعذّر التحقق من مواقع التخزين` / `تعذّر التحقق من الأرقام التسلسلية` + ` — أعد المحاولة قبل تسجيل الالتقاط.`
     - `الكمية المختارة (unit)` – number, min 1, max = remaining, step any; **disabled** when the product is serial-controlled.
     - `موقع التخزين` – searchable select (secondary text `المتاح: N`), only when bins are available.
     - `الدفعة` – searchable select (secondary `المتاح: N • ينتهي: DATE`), FEFO order.
     - `الرقم التسلسلي` – select of available serials only.
     - Red block when no serial is available: `لا توجد أرقام تسلسلية متاحة لهذا الصنف. راجع المخزون قبل إتمام الالتقاط.`
     - Validation toasts: `كمية غير صالحة` (`أدخل كمية بين 1 وN.`), `تعذّر التحقق من رصيد المخزون`, `تعذّر التحقق من بيانات الالتقاط`, `اختيار مطلوب` (serial / lot).
  2. **`تأكيد التغليف`** – ConfirmDialog, description `تأكيد تغليف القائمة <no>. يمكن حزم التوريد الناقص مع تسجيله في سجل التدقيق.`, confirm `تأكيد التغليف` (disabled when nothing picked); body shows `الكمية الملتقطة` `picked / required` and amber `يوجد نقص N قبل التغليف.` when short.
  3. **`إتمام التوصيل`** – destructive ConfirmDialog, description `سيتم خصم المخزون وإكمال التوصيل <no>.`, confirm `إتمام التوصيل`, with the posting-gate alert.
- **States:** page-level spinner while delivery/pick lists/detail load; three distinct error banners (delivery load, pick lists load, pick detail with retry); empty `لا توجد قائمة التقاط مرتبطة بهذا التوصيل.` with explanation `يمكن إكمال التوصيل القديم من زر الإتمام، بينما التوصيلات الجديدة تنشئ قائمة الالتقاط تلقائياً.`
- **Notable UX patterns:** three-state stock availability (`verified` number vs `unknown` = `—` + `غير متحقَّق منه`) rather than a misleading `0`; picking is blocked (fail-closed) when source data could not be verified; progress bar; the pick table is horizontally scrollable at a 900px minimum width.

### أسعار العملاء (Customer price lists) (`src/modules/sales/pages/PriceListsPage.tsx`)
- **Route:** `/sales/price-lists`
- **Purpose:** Maintain customer- (or default `*`) and product-specific prices with effective-date windows used during quotation pricing.
- **Permissions/roles:** `sales:write` → `إضافة سعر` button, the action column, deactivate/reactivate.
- **Layout & content:** header `أسعار العملاء` / `أسعار خاصة لكل عميل ومنتج مع نوافذ سريان — تُستخدم عند التسعير`; header action `إضافة سعر` (seeds the currency with the configured company currency); search toolbar; plain table (no pagination).
- **Table/list columns (in order):** `العميل` (`افتراضي` for `*`), `المنتج`, `السعر` (money + currency), `النافذة` (`from ← to` dates), `الحالة` (badge `نشط` / `غير نشط`), `إجراء` (only when `sales:write`).
- **Filters/search/sort/pagination:** search `بحث بالعميل أو المنتج...` (matches customer name, product name or price text); no sorting UI, no pagination.
- **Actions:** row `إيقاف` (red) → opens confirm; row `تفعيل` (green) → immediate, no confirmation.
- **Dialogs/drawers/modals:**
  1. **`إضافة سعر عميل`** – FormDialog, default save `حفظ`.
     - `العميل` – searchable select whose first option is `سعر افتراضي — كل العملاء`.
     - `المنتج` – searchable select.
     - `سعر الوحدة` – number (placeholder 0).
     - `العملة` – text, placeholder = company currency or `غير محددة`, hint `عملة الشركة: X` or `لم يتم إعداد عملة الشركة بعد.`
     - `ساري من` / `ساري حتى` – date inputs.
     - Amber overlap advisory (does not block save): `تنبيه: يوجد N سعر نشط متداخل لنفس العميل والمنتج` followed by up to 3 lines ` — price CUR (from ← to)` and `. يمكنك الحفظ مع ذلك.`
  2. **`إيقاف السعر`** – destructive ConfirmDialog; description names the customer/product/price/window and ends `لن يُستخدم في التسعير الجديد.`; confirm `إيقاف`.
- **States:** loading spinner; empty `لا توجد أسعار خاصة بعد — أضف سعراً افتراضياً (*) أو لعميل محدد.`; validation via error toasts: `العميل والمنتج وسعر موجب مطلوبة.`, `تاريخ الانتهاء يجب أن يكون بعد البداية.`, `فشل الإضافة`, `فشل إيقاف السعر`.
- **Notable UX patterns:** status badge for active/inactive, destructive confirm only for deactivation, non-blocking overlap warning, currency defaulting to the company's configured currency.

### مركز التقارير والتحليلات (Reports centre) (`src/modules/reports/pages/ReportsPage.tsx`)
- **Route:** `/reports` (route requires `reports:read`)
- **Purpose:** Single hub for operational and financial reports across modules, with per-tab permission gating and governed exports.
- **Permissions/roles:** each tab declares its own permission – `نظرة عامة` none, `المخزون` `inventory:read`, `الإنتاج` `production:read`, `الجودة` `quality:read`, `المشتريات` `procurement:read`, `المحاسبة` `accounting:read`. Export controls additionally need `reports:export`.
- **Layout & content:**
  - Company letterhead block at the top (company name, English name, tax id / commercial register, address, phone · email) – renders only when configured; prints with the report.
  - H1 `مركز التقارير والتحليلات`, subtitle `استعراض وتصدير تقارير الأداء التشغيلي والمالي عبر جميع وحدات المصنع.`
  - Underline tab bar: `نظرة عامة`, `المخزون`, `الإنتاج`, `الجودة`, `المشتريات`, `المحاسبة`. Disallowed tabs are disabled, 40% opacity, show the suffix `(غير مصرّح)` and the tooltip `لا تملك صلاحية قراءة هذا القسم`.
- **Table/list columns:** depends on tab – see below.
- **Filters/search/sort/pagination:**
  - No global filters.
  - Stock / Production / Procurement tabs: cursor pager `السابق` / `التالي` with a note (`عرض N … — حد 100 لكل صفحة`).
  - Quality tab: two independent cursor pagers (`الفحوصات — حد 50 لكل صفحة`, `تقارير عدم المطابقة — حد 50 لكل صفحة`).
  - Accounting tab: each sub-tab has its own date range / as-of controls.
- **Actions:** tab switching; per-section export button (`تصدير` menu: Excel / PDF / CSV / print) – disabled when the user lacks `reports:export`; pager buttons.
- **Tab contents:**
  - **نظرة عامة (Overview):** KPI section cards (4-up grid) only for domains the account can read:
    - `المخزون`: `إجمالي المنتجات`, `عناصر المخزون`, `مخزون منخفض`, `مخزون سالب`.
    - `الإنتاج`: `قوائم مواد نشطة`, `أوامر معلقة`, `قيد التنفيذ`, `مكتملة اليوم`.
    - `المشتريات`: `طلبات مفتوحة`, `بانتظار الموافقة`, `أوامر شراء مفتوحة`, `بانتظار الاستلام`.
    - `الجودة`: `تقارير عدم مطابقة مفتوحة`, `تقارير عدم مطابقة حرجة`, `إجراءات تصحيحية مفتوحة`, `إجراءات تصحيحية متأخرة`, `معدل المرور الأول`.
    - `الصيانة`: `أوامر صيانة مفتوحة`, `أوامر متأخرة`, `معدل التوفر`, `نسبة الوقاية`.
    - `تخطيط المتطلبات`: `عدد تشغيلات تخطيط المواد`, `أوامر مخططة معلقة`, `عناصر مخزون منخفضة`.
    - Footer `آخر تحديث: HH:MM:SS`; when nothing is readable: `لا توجد أقسام متاحة لصلاحياتك الحالية.`
  - **المخزون (Stock):** heading `مستويات المخزون` + export. Columns: `المنتج`, `المستودع`, `الكمية` (red if negative, amber if ≤ minimum), `الحد الأدنى`, `الدفعة/اللوت`. Export columns `رقم المنتج`, `المستودع`, `الموقع`, `الكمية`, `الحد الأدنى`, `الدفعة`, `اللوت`, `الانتهاء` (report `تقرير مستويات المخزون`).
  - **الإنتاج (Production):** heading `أوامر الإنتاج` + export. Columns: `رقم الأمر`, `المنتج`, `الحالة` (badge), `الكمية`, `المنتج الفعلي`, `تكلفة الوحدة`, `إجمالي التكلفة`, `الانحراف` (signed `+`/`-`, green when negative, red when positive, `—` when none). Export adds `تكلفة المواد`, `تكلفة الأجور`, `النفقات العامة`, `البداية`, `النهاية`, `أنشئ بواسطة` (report `تقرير أوامر الإنتاج`).
  - **الجودة (Quality):** two panels.
    - `الفحوصات`: columns `رقم الفحص`, `النوع`, `الحالة` (badge), `النتيجة` (badge, `inactive` when empty), `الفاحص`. Export columns include `المجدول`, `المكتمل`.
    - `NCRs`: columns `رقم التقرير`, `العنوان`, `الخطورة` (badge), `الحالة` (badge), `المصدر`. Export adds `المنتج`, `المبلِّغ`, `التاريخ`, `الإجراء`.
  - **المشتريات (Procurement):** heading `أوامر الشراء` + export. Columns: `رقم أمر الشراء`, `المورد`, `الحالة` (badge), `المبلغ` (`—` if null), `المتوقع` (date, LTR-isolated, `—` if none). Export columns `رقم أمر الشراء`, `المورد`, `الحالة`, `المبلغ`, `التسليم المتوقع`, `أنشئ بواسطة`.
  - **المحاسبة (Accounting):** embeds the 11 financial sub-reports documented in §8 under «التقارير المحاسبية» (the same shared component).
- **Dialogs/drawers/modals:** none on the page itself (Dunning and FX dialogs live in the accounting component).
- **States:** per-tab loading spinner; per-tab error `تعذّر تحميل بيانات هذا التقرير: <message>` (role=alert); permission-denied tab message `لا تملك صلاحية قراءة هذا التقرير. راجع مدير النظام لمنح صلاحية القراءة الخاصة به.`; empty tables simply render headers with no rows.

### Shared UI patterns used by these screens

- **Export menu (`تصدير`):** trigger with `⇩` icon, disabled when the user lacks the export permission or while an export runs; menu items `إكسل (xlsx)` (`جدول أعمال + ورقة معلومات التصدير`), `ملف PDF` (`A4 بترويسة متكررة وأرقام صفحات`), `ملف CSV` (`للاستيراد والتحليل البرمجي`), `طباعة` (`معاينة ثم طباعة أو حفظ PDF`). Every export is audited server-side; if the audit fails no file is produced.
- **Table error card:** icon + `خطأ في تحميل البيانات` + Arabic message + optional `حاول مرة أخرى`; after 15 seconds of loading a stalled read is reported as `تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا.` instead of an endless skeleton.
- **Empty state:** dashed icon card with the page's own empty message.
- **Posting gate alert:** amber block headed `لا يمكن الإتمام قبل معالجة النقاط التالية:` listing each blocking issue, with `إعادة التحقق` only when the failure was a transient period read.
- **Dialogs:** modal panels capped at 85% of viewport height, scrollable body, sticky footer; `FormDialog` footer = `إلغاء` + primary save (spinner while saving); `ConfirmDialog` footer = `إلغاء` (focused first) + confirm (red for destructive variants).
- **RTL/bidi:** all numbers and Latin tokens are wrapped in bidi isolates, logical spacing/alignment utilities (`ms-`, `end-0`, `text-start/end`) are used throughout, and the actions column is pinned to the inline-end edge.
- **Permissions:** unauthorised routes redirect to `/dashboard` with an access-denied notice; inside pages, gated controls are hidden or disabled with an explanatory tooltip.

## 8. Accounting

### دليل الحسابات (Chart of Accounts) (`src/modules/accounting/pages/ChartOfAccountsPage.tsx`)
- **Route:** `/accounting/chart-of-accounts` (index redirect of `/accounting`)
- **Purpose:** Hierarchical chart of accounts: group accounts (no posting) and detail accounts (posting). Supports create/edit/delete, search, expand/collapse, and seeding the default chart.
- **Permissions/roles:** Route requires `accounting:read`. Row actions تعديل/حذف and header إضافة حساب are gated on `accounting:write`. The seed button (تحميل دليل الحسابات الافتراضي) is shown whenever the chart is empty regardless of write permission (the save itself is refused server-side without write).
- **Layout & content:** Page header with title دليل الحسابات and description "البنية الهرمية للحسابات: المجموعات (لا تقبل ترحيل) والحسابات التفصيلية (تقبل ترحيل القيود)". Header actions: توسيع الكل, طي الكل (only when not searching and chart non-empty), تحميل دليل الحسابات الافتراضي (only when chart is empty), إضافة حساب. Below: a search row, then one bordered card containing the tree (or the flat search result list), scrollable up to 70vh. No KPI cards, tabs or sidebars.
- **Table/list columns:** Not a table but a tree of rows. Each row, in order: expand/collapse chevron (only if children), account code (رقم الحساب, monospace), account name, account type label (hidden on very small screens), a pill مجموعة (group, blue) or تفصيلي (detail, violet), active/inactive status badge, actions عرض / تعديل / حذف. Group rows are tinted and bold. The flat search result rows have the same fields minus the chevron.
- **Filters/search/sort/pagination:** One free-text search input "بحث برقم الحساب أو الاسم..." filtering on code or name (case-insensitive); when active it shows "N نتيجة" and switches from tree view to a flat list. No sorting, no pagination (tree fully rendered).
- **Actions:** توسيع الكل, طي الكل, تحميل دليل الحسابات الافتراضي, إضافة حساب, per-row عرض / تعديل / حذف (last two only with write permission), إعادة المحاولة on load error.
- **Dialogs/drawers/modals:**
  - **إضافة حساب / تعديل حساب** (form dialog, medium width): description "حسابات المجموعة لا تقبل ترحيل القيود؛ الحسابات التفصيلية هي ما يقبل الترحيل". Fields in order: الحساب الأب (searchable select, placeholder "حساب رئيسي (بدون أب)", optional), رقم الحساب (text, required, placeholder "مثال: 1110"), اسم الحساب (text, required, placeholder "مثال: النقدية"), نوع الحساب (select: الأصول/الخصوم/حقوق الملكية/الإيرادات/المصروفات; disabled when a parent is chosen because it is inherited), حساب مجموعة (checkbox; checking it unchecks posting), يسمح بالترحيل (checkbox; disabled while group), تصنيف الحساب في القوائم المالية (select: غير محدد, أصل متداول, أصل غير متداول, إهلاك تراكمي, خصم متداول, خصم غير متداول, حقوق ملكية, إيراد, تكلفة البضاعة المباعة, مصروف تشغيل, إيراد آخر, مصروف آخر), تصنيف قائمة التدفق النقدي (select: مستبعد من قائمة التدفقات النقدية, عمليات تشغيلية, عمليات استثمارية, عمليات تمويلية), حساب المخزون (لتقييم المخزون) (checkbox), الوصف (textarea). Footer buttons حفظ / إلغاء; inline destructive error banner inside the dialog when saving fails.
  - **حذف الحساب** (confirmation, destructive): description built from the account's code, name, type and group/detail state, warns that child accounts block deletion and that deletion is reversible. Confirm button حذف. Confirm is disabled when the account has children or is referenced by auto-posting settings/assets; an alert box inside reads "لا يمكن حذف هذا الحساب لأنه مضبوط ضمن بنية الترحيل التلقائي (...). غيّر الإعدادات أولاً." (references joined by "، ").
  - **Details drawer** (side drawer, opened by عرض): title = account name; fields رقم الحساب, اسم الحساب, الحساب الأب (code — name or "-"), النوع, المستوى, النوع المحاسبي (مجموعة (لا يقبل ترحيل) / تفصيلي), يسمح بالترحيل (نعم/لا), الحالة (badge), الوصف, أنشئ في (Arabic date).
- **States:** Loading = centered spinner. Error = message + إعادة المحاولة button. Empty = "لا توجد حسابات بعد" with "ابدأ بتحميل دليل الحسابات الافتراضي أو أضف حساباتك يدوياً." and a seed button (hidden while searching). Empty search result = same card with no rows. Save/delete/seed failures surface as an inline destructive banner above the list (and inside the dialog when open).
- **Notable UX patterns:** Group vs detail distinction is double-encoded (row weight/tint + blue/violet pill + posting checkbox), status pill per row, destructive confirm with a pre-check that explains *why* deletion is blocked instead of failing on submit, search switches the tree to a flat list, indentation uses logical inline-start margin (RTL-safe).

### الفترات المحاسبية (Fiscal Periods) (`src/modules/accounting/pages/FiscalPeriodsPage.tsx`)
- **Route:** `/accounting/fiscal-periods`
- **Purpose:** Manage accounting periods (open/close/lock) and track the current fiscal year.
- **Permissions/roles:** Route requires `accounting:read`. إضافة فترة is gated on `accounting:write` (disabled with tooltip "يتطلب صلاحية المحاسبة (accounting:write) لإنشاء فترة."). إغلاق/قفل are gated on `accounting:post` (disabled with tooltip "يتطلب صلاحية المحاسبة (accounting:post) لإغلاق أو قفل الفترة."). There is no reopen control.
- **Layout & content:** Page header الفترات المحاسبية, description "إدارة فترات القيود المحاسبية — الفتح والإغلاق والقفل", header action إضافة فترة. Under it: a fiscal-year line "السنة المالية الحالية: <label> (<start> - <end>)" plus link "تعديل بداية السنة من إعدادات المحاسبة" pointing to accounting settings. Then status filter chips, then the table, then three summary cards at the bottom: فترات مفتوحة (green count), فترات مغلقة (amber), فترات مقفلة (red).
- **Table/list columns:** رقم الفترة, الاسم, النوع (hidden below md), من, إلي, الحالة (badge), أغلقها (closed-by user, hidden below lg), إجراءات.
- **Filters/search/sort/pagination:** Status chips only: جميع الحالات / مفتوحة / مغلقة / مقفلة. No search, no sorting, no pagination.
- **Actions:** إضافة فترة; row actions إغلاق (only for open periods), قفل (only for closed periods), قيد الإغلاق (link to the closing journal entry when it exists).
- **Dialogs/drawers/modals:**
  - **إضافة فترة محاسبية** (form dialog, medium): description "أدخل بيانات الفترة المحاسبية الجديدة". Fields اسم الفترة (text, required, placeholder "مثال: يناير 2026"), تاريخ البداية (date, required), تاريخ النهاية (date, required), النوع (select: شهرية/ربع سنوية/سنوية; changing it autofills the start/end dates of that span). Save label إنشاء, cancel إلغاء. Validation messages appear as error toasts: "يرجى إدخال تاريخي بداية ونهاية صحيحين." and "تاريخ النهاية يجب أن يكون بعد تاريخ البداية". Server error shown in the dialog.
  - **إغلاق الفترة المحاسبية** (destructive confirm): description says the period name and date span will be closed, that a closing entry transfers net income/loss to retained earnings, and that it cannot be undone. Body shows "صافي الدخل/الخسارة للفترة: <amount>" (red when negative, "جاري الحساب..." while loading) and "حساب الأرباح المحتجزة المستهدف: <code — name>". Confirm إغلاق.
  - **قفل الفترة المحاسبية** (destructive confirm): description "سيتم قفل الفترة "<name>" (<from> - <to>) نهائياً. لا يمكن فتحها أو إضافة قيود إليها بعد ذلك." Confirm قفل.
- **States:** Loading spinner; error banner "فشل تحميل الفترات المحاسبية." (mapped message); empty "لا توجد فترات محاسبية" (plus `بحالة "<status>"` when filtered). Close/lock failures appear as error toasts.
- **Notable UX patterns:** Status chips act as the only filter; destructive confirms explain irreversibility and show computed figures before confirming; summary counters sit below the table; dates rendered with Arabic locale.

### قيود افتتاحية (Opening Entries) (`src/modules/accounting/pages/OpeningEntriesPage.tsx`)
- **Route:** `/accounting/opening-entries`
- **Purpose:** Record the opening balances on the first day of operation as a draft entry, then post it (it flows to the balance sheet) or reverse a posted one.
- **Permissions/roles:** Route requires `accounting:read`. No in-page permission gating: ترحيل/عكس/عرض are always rendered and authorization is enforced when the action runs.
- **Layout & content:** Page header قيود افتتاحية, description "رصيد ما تملكه وما عليك وما يخص المالك في أول يوم عمل — يرحل إلى قائمة المركز المالي فور الترحيل", header action قيد افتتاحي جديد. Body is either a table of opening entries or an empty dashed card. No KPI cards, tabs or filters.
- **Table/list columns:** رقم القيد (link to entry detail), التاريخ, البيان, إجمالي المدين, إجمالي الدائن, الحالة (badge), إجراءات.
- **Filters/search/sort/pagination:** None.
- **Actions:** قيد افتتاحي جديد; row actions ترحيل (draft only), عكس (posted only), عرض (link to entry detail). Success/error feedback via toasts: "تم الإنشاء", "تم الترحيل", "تم العكس".
- **Dialogs/drawers/modals:**
  - **قيد افتتاحي جديد** (form dialog, large): description "أدخل رصيد كل حساب في أول يوم عمل. موجب = مدين، سالب = دائن." Fields: تاريخ القيد * (date, defaults to today), البيان (textarea, defaults "رصيد افتتاحي"). Then a line grid with headers الحساب, الرصيد (مدين موجب / دائن سالب), and a remove column. Each line: الحساب (searchable select of posting accounts eligible for opening balances — assets/liabilities/equity only; already-used accounts are hidden from other rows; placeholder "اختر الحساب..."), الرصيد (number, step 0.01, placeholder 0.00), إزالة (disabled when only one row). Footer totals block: مدين, دائن, الفرق (green when balanced, red otherwise, with a top border). Below: "+ إضافة سطر" and an inline red warning "القيد غير متوازن — يجب أن يتساوى إجمالي المدين مع إجمالي الدائن قبل الحفظ." or "تاريخ القيد مطلوب." when applicable. If no eligible account exists, an amber notice replaces the grid: "لا توجد حسابات ترحيل من مراكز المركز المالي في دليل الحسابات. أضف حسابات أصول أو خصوم أو حقوق ملكية قابلة للترحيل أولاً." Save/cancel are the standard حفظ/إلغاء.
  - **عكس القيد الافتتاحي** (destructive confirm): description "سيتم إنشاء قيد عكسي للقيد <entryNumber>. القيد الافتتاحي المرحّل لا يُعدَّل — التصحيح يتم بقيد افتتاحي جديد." Body shows the note "تاريخ العكس يجب أن يقع داخل فترة محاسبية مفتوحة." and a تاريخ العكس (date) field. Confirm label تأكيد العكس.
- **States:** Loading text "جاري التحميل...". Empty dashed card: "لم تُسجَّل قيود افتتاحية بعد" with guidance to start with cash, banks, inventory, suppliers, capital and that posted balances appear in the balance sheet and trial balance. Errors surface as toasts ("القيد غير متوازن" with the exact difference amount, "أدخل رصيداً واحداً على الأقل.", "تاريخ القيد مطلوب.").
- **Notable UX patterns:** Signed single-column amount (positive = debit, negative = credit) instead of two columns; live balanced/unbalanced indicator; per-row account uniqueness enforced in the picker; posted entries are immutable (correction only by reversal + new entry).

### إعدادات المحاسبة (Accounting Settings) (`src/modules/accounting/pages/AccountingSettingsPage.tsx`)
- **Route:** `/accounting/settings`
- **Purpose:** Single configuration form for currency, fiscal-year start, default posting accounts (sales, purchasing, production, assets, payroll, FX), and auto-posting.
- **Permissions/roles:** Route requires `accounting:read`. Saving requires `accounting:write`: without it a read-only banner reads "العرض للقراءة فقط. تحتاج صلاحية accounting:write لحفظ إعدادات المحاسبة.", the whole form is a disabled fieldset, and the save button is disabled with tooltip "يتطلب صلاحية accounting:write".
- **Layout & content:** Plain page (not the entity layout): h1 إعدادات المحاسبة, subtitle "العملة، السنة المالية، والحسابات الافتراضية التي ترتبط بها المعاملات التشغيلية". Then success banner "تم حفظ إعدادات المحاسبة بنجاح." or a destructive save-error banner. Six bordered cards, each with an h2 + explanation:
  1. **العملة والسنة المالية** ("الأساسيات التي تعتمد عليها القيود والتقارير"): رمز العملة (searchable select with SAR/USD/EUR/AED/KWD/BHD/QAR/OMR/EGP/JOD, each labelled with its Arabic name, placeholder "اختر العملة") + amber warning "⚠ تغيير عملة الأساس بعد ترحيل قيود يؤثر على أرصدة التقارير والأرصدة الافتتاحية — راجع القيود المرحلة قبل الحفظ." + "العملة المحفوظة حالياً: <code>"; بداية السنة المالية (select of يناير…ديسمبر).
  2. **الحسابات الافتراضية** ("تُستخدم تلقائياً عند ترحيل المعاملات التشغيلية (مبيعات، مشتريات، إنتاج، مخزون)"): حساب النقدية, حساب البنك, حساب العملاء (قبض), حساب الموردين (دفع), حساب ضريبة المدخلات (مستردة), حساب ضريبة المخرجات (مستحقة), حساب المخزون, حساب الأرباح المحتجزة, حساب الإيرادات (المبيعات), حساب تكلفة البضاعة المباعة — all searchable account selects with placeholder "غير محدد".
  3. **حسابات الإنتاج** ("الحسابات المرتبطة بالدورة الإنتاجية — صرف المواد، تكلفة التحويل، البضائع التامة"): حساب المخزون تحت التشغيل (WIP), حساب البضائع التامة الصنع, حساب مصروفات التصنيع, حساب تسوية أجور التحويلات, حساب البواقي الإنتاجية, حساب فروقات التكلفة الإنتاجية.
  4. **حسابات الأصول الثابتة** ("حسابات الإهلاك والتخلص من الأصول — الإهلاك التراكمي ومصروف الإهلاك وربح/خسارة التخلص"): حساب الإهلاك التراكمي, حساب مصروف الإهلاك, حساب ربح/خسارة التخلص.
  5. **حساب فروق أسعار الصرف**: single select حساب الربح/الخسارة من فروق الصرف with explanation about period-end FX revaluation.
  6. **الرواتب والموارد البشرية**: explanation, a muted note "مصروف الراتب يُحدَّد لكل موظف على حدة." …, fields حساب مصروف الرواتب الافتراضي, حساب رواتب مستحقة, حساب مصروف مزايا الموظفين, نسبة اشتراك الموظف % (number 0–100), نسبة اشتراك صاحب العمل % (number 0–100), معامل العمل الإضافي (مثال 1.5) (number step 0.25), checkbox خصم أيام الغياب من الراتب.
  7. **الترحيل التلقائي**: checkbox ترحيل تلقائي للمعاملات المكتملة.
  Footer buttons: حفظ الإعدادات ("جاري الحفظ..." while pending; disabled unless dirty, valid and writable) and إعادة تعيين (disabled unless dirty).
- **Table/list columns:** n/a.
- **Filters/search/sort/pagination:** n/a (only the searchable pickers' own search boxes).
- **Actions:** حفظ الإعدادات, إعادة تعيين.
- **Dialogs/drawers/modals:** None.
- **States:** Loading spinner while settings or accounts load; error card "فشل تحميل إعدادات المحاسبة." (mapped); save success/error banners; read-only banner without write permission.
- **Notable UX patterns:** The entire form is disabled (not per-field) in read-only mode; every account picker is a searchable rich dropdown; currency change carries an explicit warning; payroll rates deliberately blank by default.

### فواتير الموردين (Supplier Invoices) (`src/modules/accounting/pages/SupplierInvoicesPage.tsx`)
- **Route:** `/accounting/supplier-invoices` (additionally requires `procurement:read`)
- **Purpose:** Manage supplier invoices, three-way matching against purchase orders/goods receipts, and accounting posting.
- **Permissions/roles:** Route requires `accounting:read` + `procurement:read`. إضافة فاتورة and row تعديل/مطابقة/حذف require `procurement:write`; row ترحيل requires `accounting:write` + `accounting:post` and is further disabled by a pre-post gate (open period, tax account, etc.) whose first blocking reason appears as the button tooltip.
- **Layout & content:** Page header فواتير الموردين, description "إدارة فواتير الموردين، المطابقة الثلاثية، والترحيل المحاسبي", header action إضافة فاتورة. Below: filter row, data table, pagination.
- **Table/list columns (in order):** رقم الفاتورة, المورد, فاتورة المورد (hidden below lg), التاريخ (hidden below md), الاستحقاق (hidden below lg), المجموع, المتبقي (tooltip shows paid amount), المطابقة (hidden below lg; مطابق بالكامل/مطابقة جزئية/تباين/بانتظار المطابقة), أمر الشراء / الاستلام (hidden below md; two lines "PO number" + "استلام: GR numbers"), الحالة (badge), الإجراءات (pinned to the inline-end edge).
- **Filters/search/sort/pagination:** Search input "بحث برقم الفاتورة أو المورد..."; status select with جميع الحالات, مسودة, مطابق, مرحل, مدفوعة جزئياً, مدفوعة, ملغي. Sorting on sortable columns via header buttons. Cursor pagination: page size select (10/20/30/50/100), range "from–to", first/previous/next/last buttons, "الصفحة N من M" indicator.
- **Actions:** إضافة فاتورة; row actions عرض, طباعة, and conditionally تعديل, مطابقة, حذف (draft + write), ترحيل (draft or matched + post permission). Table refresh button (on load error). Success/error toasts for post/cancel/match.
- **Dialogs/drawers/modals:**
  - **إضافة فاتورة / تعديل فاتورة** (form dialog, large) with description "أدخل بيانات الفاتورة وأضف البنود. اختر أمر شراء لاستلام البضائع المرتبطين." Fields: المورد (searchable, required; loading/error/empty messages "لا يوجد موردون مسجلون. أضف مورداً من صفحة الموردين."), رقم فاتورة المورد (text, required, placeholder INV-2026-001), أمر الشراء (searchable, optional, with server search, "has more" hint, empty message "لا يوجد أمر شراء مُرسل أو مُستلم جزئياً. افتح طلبية من صفحة أوامر الشراء ثم أرسلها لتتمكن من المطابقة معها."), مركز التكلفة (searchable, optional; a note "موروث من GR → PO" or "موروث من PO" appears when auto-filled), تاريخ الفاتورة (date, required), تاريخ الاستحقاق (date, required). Selecting a PO shows status notes: "جارٍ تحميل بنود أمر الشراء…", "تعذّر تحميل بنود أمر الشراء: …", "كل بنود هذا الأمر الشراء تم استلامها وفوترتها بالفعل. اختر أمر شراء آخر.", "تم تحميل N بند من أمر الشراء تلقائياً — راجع الكميات وعدّلها عند الحاجة." Then a collapsible **تفاصيل إضافية** section: العملة (text, placeholder = base currency), سعر الصرف (number, with hint "العملة مساوية لعملة الشركة — لا حاجة لسعر صرف." when currency equals base, else "وحدة من عملة الشركة مقابل وحدة من عملة الفاتورة."), شروط الدفع (text, e.g. Net 30). Then **استلام البضائع المرتبطة** checkbox chip list (loading text, error text, empty text "لا توجد استلامات بضائع مُرحّلة للربط. سجل الاستلام من صفحة استلامات البضائع ثم رحّله."). Then **البنود** with إضافة بند and per-line card: line number, المنتج select (placeholder "منتج"), الكود (read-only), الكمية, الوحدة, سعر الوحدة, الضريبة %, trash icon (aria "حذف البند"). Finally ملاحظات (textarea). Error banner inside dialog; save/cancel.
  - **نتيجة المطابقة الثلاثية** drawer (opened by مطابقة): title "نتيجة المطابقة — <invoiceNumber>"; fields المورد, إجمالي الفاتورة, الحالة العامة, تباين السعر الإجمالي, تباين الكمية الإجمالي, البنود المطابقة, البنود ذات التباين, تفاصيل البنود (per-line "product (code): أمر N / استلام N / فاتورة N — <match label>" joined by "؛").
  - **تفاصيل الفاتورة** drawer (عرض): fields رقم الفاتورة, فاتورة المورد, المورد, الرقم الضريبي, تاريخ الفاتورة, تاريخ الاستحقاق, شروط الدفع, أمر الشراء, استلام البضائع, الحالة, قيد اليومية (link "عرض القيد" when posted), مطابقة, الصافي قبل الضريبة, الضريبة, الإجمالي, المدفوع, الرصيد, البنود, الملاحظات, سلسلة المستندات (document chain list with related documents and their statuses).
  - **فاتورة مورد** print preview (opened by طباعة): toolbar "فاتورة مورد — معاينة الطباعة" with طباعة and إغلاق; header "رقم الفاتورة: …"; fields المورد, فاتورة المورد, أمر الشراء, تاريخ الفاتورة, تاريخ الاستحقاق, الحالة (Arabic status); line table م / الصنف / الكمية / الوحدة / سعر الوحدة / الإجمالي; totals الصافي قبل الضريبة, الضريبة, الإجمالي (bold); notes; signature/date footer; verification footer with export id, SHA-256 and QR code.
  - **إلغاء الفاتورة** destructive confirm: description "سيتم إلغاء الفاتورة <number> للمورد <name> بمبلغ <amount> <currency>. لا يمكن إلغاء فاتورة مرحلة أو مدفوعة." Confirm تأكيد الإلغاء.
- **States:** Table skeleton while loading; error panel "خطأ في تحميل البيانات" with mapped message and حاول مرة أخرى; empty "لا توجد فواتير"; a 15-second stall timeout converts a hanging load into the error state. Dialog errors: "لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء فاتورة." and "تعذر حفظ الفاتورة: تحقق من الحقول المطلوبة." (first schema error text e.g. "المورد مطلوب", "المنتج مطلوب", "الوحدة مطلوبة", "يجب إضافة بند واحد على الأقل").
- **Notable UX patterns:** Dense table with progressive column hiding per breakpoint, pinned actions column, document numbers isolated LTR, three-way match surfaced as a drawer, print preview as an in-app document, status badge colors per status, destructive cancel with a "cannot cancel posted/paid" warning.

### فواتير العملاء (Customer Invoices) (`src/modules/accounting/pages/CustomerInvoicesPage.tsx`)
- **Route:** `/accounting/customer-invoices` (requires `sales:read`)
- **Purpose:** Create, edit, post and cancel customer (tax) invoices, optionally generated from a completed delivery.
- **Permissions/roles:** Route requires `accounting:read` + `sales:read`. إضافة فاتورة and row تعديل/إلغاء require `sales:write`; row ترحيل requires `accounting:write` + `accounting:post` and is disabled when the customer's credit-limit pre-check fails (tooltip carries the Arabic credit message).
- **Layout & content:** Page header فواتير العملاء, description "إدارة فواتير العملاء — الإنشاء والترحيل والتوزيع", action إضافة فاتورة. Filter row, data table, pagination below.
- **Table/list columns (in order):** رقم الفاتورة, العميل, المبلغ, المتبقي (tooltip paid), التاريخ (hidden below md), الاستحقاق (hidden below lg), التوصيلة / أمر البيع (hidden below lg; "توصيلة: …" / "بيع: …"), الحالة (badge), الإجراءات (pinned).
- **Filters/search/sort/pagination:** Search "بحث برقم الفاتورة أو اسم العميل..."; status select جميع الحالات / مسودة / مرحل / مدفوع جزئياً / مدفوع / ملغي. Column sorting. Cursor pagination with page-size select and page indicator, same control set as supplier invoices.
- **Actions:** إضافة فاتورة; row عرض, طباعة, تعديل/إلغاء (draft + write), ترحيل (draft + post permission). Table refresh on error.
- **Dialogs/drawers/modals:**
  - **إضافة فاتورة عملاء / تعديل فاتورة** (form dialog, large): fields العميل (searchable select), التوصيلة (select of completed deliveries for the chosen customer, placeholder "اختياري — بدون توصيلة"; choosing one copies its lines, links the sales order and locks tax/discount), شروط الدفع, تاريخ الفاتورة (date), تاريخ الاستحقاق (date), العملة, سعر الصرف (number). **الأصناف** section with an explanatory line: "الفاتورة مربوطة بتوصيلة — تُنسخ البنود والضريبة من التوصيلة كما هي ولا يمكن تعديل الضريبة/الخصم هنا." or "بدون توصيلة — يمكن إدخال ضريبة/خصم لكل سطر." Each line row: المنتج select, الكمية, السعر, الضريبة and الخصم (hidden when a delivery is linked), computed line total, حذف; link "+ إضافة صنف". Finally ملاحظات (textarea).
  - **تفاصيل الفاتورة** drawer: fields رقم الفاتورة, العميل, تاريخ الفاتورة, تاريخ الاستحقاق, العملة, الصافي قبل الخصم والضريبة, الخصم, الضريبة, الإجمالي, المدفوع, المتبقي, الحالة, قيد اليومية (link), رقم التوصيلة, رقم أمر البيع, الأصناف, ملاحظات, سلسلة المستندات.
  - **فاتورة ضريبية** print preview (طباعة): fields العميل, الرقم الضريبي, تاريخ الفاتورة, تاريخ الاستحقاق, شروط الدفع, أمر البيع (if any), أمر التسليم (if any); line table; totals الخصم (when > 0), الضريبة, الإجمالي, المدفوع (when > 0), المتبقي (when > 0); notes; verification footer with QR.
  - **إلغاء الفاتورة** destructive confirm: "سيتم إلغاء الفاتورة <number> للعميل <name> بمبلغ <total> <currency> (المتبقي <balance> <currency>). ستصبح حالتها ملغي." Confirm تأكيد الإلغاء.
- **States:** Table skeleton; error + retry; empty "لا توجد فواتير عملاء"; dialog error banner for save/cancel/post failures; currency-not-configured refusal "لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء فاتورة."
- **Notable UX patterns:** Delivery linkage disables manual tax/discount editing, live line-total recompute, credit-limit gate before posting, status badges, print preview with governance footer.

### الإشعارات الدائنة (Credit Notes) (`src/modules/accounting/pages/CreditNotesPage.tsx`)
- **Route:** `/accounting/credit-notes`
- **Purpose:** Credit notes for suppliers (AP) and customers (AR) that reduce receivables/payables without stock movement.
- **Permissions/roles:** Route requires `accounting:read`. The page itself renders no permission gates (add, post, cancel always shown; the post button is disabled only by its posting gate).
- **Layout & content:** Page header الإشعارات الدائنة, description "إدارة الإشعارات الدائنة للموردين والعملاء — تقلل الذمم بدون حركة مخزنية", action إضافة إشعار. Body = plain table (not the shared data table) or a loading/empty line.
- **Table/list columns (in order):** الرقم, النوع (مورد/عميل), الطرف المقابل (hidden below md), المبلغ, الضريبة (hidden below lg), الإجمالي (with currency), الفاتورة المرتبطة (hidden below lg; link opens the supplier or customer invoice list), السبب (hidden below md; second line "ملاحظات: …" when present), التاريخ (hidden below lg), الحالة (badge), إجراءات.
- **Filters/search/sort/pagination:** None.
- **Actions:** إضافة إشعار; row ترحيل (draft only, gated by open period/tax pre-checks shown as tooltip), إلغاء (draft only, red), القيد (link to the journal entry when posted).
- **Dialogs/drawers/modals:**
  - **إضافة إشعار دائن** (form dialog, large) with description "إشعار يقلل الذمة بدون حركة مخزنية — للمرتجعات المالية وتصحيح الأسعار". Fields: النوع (select: مورد (AP) / عميل (AR)), الطرف المقابل (searchable select of suppliers or customers depending on type, placeholder "اختر..."), الفاتورة المرتبطة (اختياري) (select filtered by counterparty, first option "بدون فاتورة مرتبطة", option labels "<invoiceNumber> — <amount> <currency>"), المبلغ الأساسي (number), الضريبة (number), a read-only summary strip "الإجمالي المتوقع: <amount>", السبب * (text, placeholder "سبب الإشعار..."), ملاحظات (textarea). Save/cancel standard.
  - **إلغاء الإشعار** destructive confirm: description "سيتم إلغاء الإشعار <number> (<مورد/عميل>: <name>) بمبلغ <total> <currency>. الإشعار مسودة ولم يرحل — لن يتأثر أي قيد." Body repeats "السبب: …" and "الفاتورة المرتبطة: …" when present. Confirm تأكيد الإلغاء.
- **States:** Loading line "جاري التحميل..."; empty "لا توجد إشعارات دائنة بعد."; create validation toast "الطرف المقابل والمبلغ والسبب مطلوبة."; success/error toasts for create/post/cancel.
- **Notable UX patterns:** Single direction toggle drives both the counterparty and the invoice pickers; expected total preview; draft-only post/cancel actions; responsive column hiding with a min-width table and horizontal scroller.

### البيانات المالية الأساسية (Financial Masters) (`src/modules/accounting/pages/FinancialMastersPage.tsx`)
- **Route:** `/accounting/masters`
- **Purpose:** Maintain tax codes (with effective windows), cost centers, and FX rates (with effective dates).
- **Permissions/roles:** Route requires `accounting:read`. إضافة and the per-row إجراء column (تفعيل/إيقاف) require `accounting:write`.
- **Layout & content:** Page header البيانات المالية الأساسية, description "الأكواد الضريبية بنوافذ سريان، مراكز التكلفة، وأسعار الصرف بتاريخ سريان", action إضافة (only with write). A segmented tab bar: الأكواد الضريبية / مراكز التكلفة / أسعار الصرف (default first). One table per tab.
- **Table/list columns:**
  - الأكواد الضريبية: الكود, الاسم, النوع (hidden below lg), النسبة (percent, 4 max fraction digits), السريان (from · to, hidden below md), الحالة (badge), إجراء (only with write).
  - مراكز التكلفة: الكود, الاسم, الحالة, إجراء (only with write).
  - أسعار الصرف: من, إلى, السعر (up to 6 fraction digits), ساري من.
- **Filters/search/sort/pagination:** None (no search, sort or pagination in any tab).
- **Actions:** إضافة (opens the dialog for the active tab); per-row تفعيل / إيقاف (opens a confirm).
- **Dialogs/drawers/modals:**
  - **إضافة كود ضريبي** (form dialog): الكود * (text, placeholder VAT15), الاسم * (text, placeholder "ضريبة القيمة المضافة 15%"), النوع (select: ضريبة القيمة المضافة/ضريبة السلع والخدمات/ضريبة المبيعات/ضريبة الخصم/أخرى), النسبة (عشرية) * (number, placeholder 0.15) with a live preview strip "المعاينة: <percent>" and an amber warning when > 1: "⚠ القيمة أكبر من 1 وستُحتسب <pct>. للحصول على 15% أدخل 0.15.", ساري من (date), ساري حتى (date), ملاحظات (text).
  - **إضافة مركز تكلفة**: الكود * (placeholder CC-01), الاسم * (placeholder الإنتاج), الوصف.
  - **إضافة سعر صرف**: من عملة * (placeholder SAR), إلى عملة * (placeholder USD), السعر * (number, placeholder 0.27), ساري من * (date), ملاحظات.
  - **تفعيل البيان المالي / إيقاف البيان المالي** confirm: description states the tax code or cost center by "<code> — <name>" and explains that activating makes it usable in new invoices/entries, or that deactivating stops new use while posted entries stay unchanged. Confirm label تفعيل or إيقاف; destructive styling only for إيقاف.
- **States:** Loading state while any of the three lists loads; per-tab empty rows: "لا توجد أكواد ضريبية — أضف VAT15 مثلاً بنسبة 0.15.", "لا توجد مراكز تكلفة بعد.", "لا توجد أسعار صرف — أضف سعر SAR←USD بتاريخ سريان."; creation errors as toasts with inline messages "الكود والاسم والنسبة مطلوبة", "تاريخ الانتهاء يجب أن يكون بعد البداية", "الكود والاسم مطلوبان", "العملتان والسعر وتاريخ السريان مطلوبة".
- **Notable UX patterns:** A single "إضافة" button whose form changes with the active tab; inline rate preview with a sanity warning; activation/deactivation instead of deletion.

### المدفوعات (Payments) (`src/modules/accounting/pages/PaymentsPage.tsx`)
- **Route:** `/accounting/payments` (requires `procurement:write` OR `sales:write`; `requireAll=false`)
- **Purpose:** Supplier payments and customer receipts, with invoice allocation, advances (unallocated amounts), bank clearing, bounce handling and reversal.
- **Permissions/roles:** إضافة دفعة requires `procurement:write` or `sales:write`. Row تعديل/حذف requires `accounting:write`. Row ترحيل/عكس/تسوية/مرتجع/تطبيق مقدم require `accounting:write` + `accounting:post` (post also depends on its pre-post gate).
- **Layout & content:** Page header المدفوعات, description "إدارة مدفوعات الموردين وقبض العملاء — يدعم المقدمات والتسوية البنكية والمرتجعات", action إضافة دفعة. Filter row, data table, pagination.
- **Table/list columns (in order):** رقم الدفعة, الطرف المقابل (with an amber "مقدم <amount>" chip when unallocated > 0), النوع (دفع/قبض, hidden below md), الطريقة (Arabic method label, hidden below lg), المبلغ (with currency), التاريخ (hidden below md), الحالة (badge), الإجراءات (pinned).
- **Filters/search/sort/pagination:** Search "بحث برقم الدفعة أو الطرف المقابل..."; direction select دفع للموردين / قبض من العملاء (default دفع للموردين; changing it resets the form defaults and paging); status select جميع الحالات / مسودة / مرحل / مصفاة / مرتجع / ملغي / معكوس. Column sorting; cursor pagination with page-size select and page indicator.
- **Actions:** إضافة دفعة; row عرض, طباعة, تعديل/ترحيل/حذف (draft + manage), عكس/تسوية/مرتجع (posted + post permission), تطبيق مقدم (posted with unallocated amount), مرتجع (cleared + post permission). Refresh on error.
- **Dialogs/drawers/modals:**
  - **إضافة دفعة / تعديل دفعة** (form dialog, large) with description "أدخل بيانات الدفعة ووزعها على الفواتير المستحقة — اترك التوزيع فارغاً لإنشاء دفعة مقدمة". Fields: الطرف المقابل (searchable supplier/customer select depending on direction; placeholder "اختر المورد/العميل"), طريقة الدفع (نقدي/تحويل بنكي/شيك/بطاقة ائتمان/أونلاين/أخرى), الحساب (searchable posting-account select, placeholder "اختر الحساب (نقد/بنك)"), العملة (placeholder base currency), سعر الصرف (number), تاريخ الدفعة (date, max today), تاريخ القيمة (date), المبلغ (number), المرجع (text, e.g. cheque/transfer reference). Then **توزيع الدفعة على الفواتير (اختياري للمقدمات)** with the note "إن وُجد، يجب أن يساوي مجموع التوزيع مبلغ الدفعة: <amount> <currency>", an amber truncation warning when the outstanding list is capped ("تعرض القائمة أول 100 فاتورة مستحقة مرتبة بأقدم تاريخ استحقاق أولاً — قد لا تظهر الفواتير الأحدث هنا."), an allocation list where each row is الفاتورة (searchable select with a secondary line "تاريخ الفاتورة: … · تاريخ الاستحقاق: … · متأخرة N يوم / مستحقة خلال N يوم / مستحقة اليوم"), المبلغ المخصص (number), حذف; link إضافة توزيع. Finally الوصف (textarea).
  - **إلغاء الدفعة** destructive confirm: "سيتم إلغاء الدفعة <number> (<counterparty>) بمبلغ <amount> <currency>. التوزيعات: …. ستصبح حالتها ملغي. لا يمكن إلغاء دفعة مرحل." Confirm تأكيد الإلغاء.
  - **عكس الدفعة** destructive confirm: "سيتم عكس الدفعة … بمبلغ …. عدد التوزيعات المتأثرة: N بقيمة إجمالية … (<invoice: amount>؛ …). سيتم إنشاء قيد عكسي وإلغاء التوزيعات على الفواتير." Body: تاريخ العكس (date, default today). Confirm عكس.
  - **تطبيق دفعة مقدمة** confirm: description "تطبيق من <paymentNumber> (متبقي <amount> <currency>)"; body: الفاتورة (select of that counterparty's outstanding invoices), المبلغ (number, prefilled with min(unallocated, 1000)). Confirm تطبيق.
  - **مرتجع بنكي** destructive confirm: "سيتم تسجيل ارتجاع بنكي للدفعة … بمبلغ …. التوزيعات التي ستُعكس: …. سيتم عكس توزيعات الفاتورة وإعادة الرصيد." Body: السبب (text, placeholder "NSF, إلخ..."). Confirm تأكيد مرتجع.
  - **تفاصيل الدفعة** drawer: fields رقم الدفعة, النوع (دفع (مورد)/قبض (عميل)), الطرف المقابل, تاريخ الدفعة, تاريخ القيمة, طريقة الدفع, الحساب (code — name), العملة, سعر الصرف, المبلغ, المبلغ الأساسي, المرجع, الحالة, قيد اليومية (link when present), إجمالي الموزع, غير الموزع, التوزيعات (invoice chips linking to the invoice list, or "مقدم غير موزع …"), الوصف, سلسلة المستندات.
  - **سند دفع مورد / سند قبض عميل** print preview (طباعة): fields النوع, الطرف المقابل, تاريخ الدفعة, الطريقة, الحساب, الحالة; lines are the allocations (invoice number / counterparty / unit "توزيع" / total) or one "دفعة غير موزعة" line; totals المبلغ, إجمالي الموزع, غير الموزع; notes = description.
- **States:** Table skeleton; error + retry; empty "لا توجد مدفوعات"; dialog error banner ("فشل حفظ الدفعة" mapped) and refusal "لم يتم إعداد عملة الشركة. اضبط العملة من إعدادات المحاسبة قبل إنشاء دفعة."; toasts for reverse/clear/bounce/advance outcomes.
- **Notable UX patterns:** Direction filter doubles as the form's default direction; invoice picking auto-fills amount/currency/rate/reference/date and shows overdue/remaining-days context; advance payments get their own badge and a "تطبيق مقدم" flow; irreversible actions use destructive confirms with affected-allocation summaries.

### قيود اليومية (Journal Entries) (`src/modules/accounting/pages/JournalEntriesPage.tsx`)
- **Route:** `/accounting/journal-entries`
- **Purpose:** Browse posted entries and drafts, filtered by status and source module, expanding an entry to see its lines and post/reverse it.
- **Permissions/roles:** Route requires `accounting:read`. ترحيل/عكس inside an expanded entry require `accounting:write` + `accounting:post`.
- **Layout & content:** Plain page: h1 قيود اليومية and subtitle "تصفح القيود المحاسبية المرحلَّة والمسودات — بالوحدة المصدرة أو الحالة". Two chip rows (status, then source module), then a stacked list of entry cards, each expandable.
- **Table/list columns:** Entry card header line: entry number (link-styled button), date, source module label (hidden on phones), source document type label (hidden on phones), description, status badge, total debit amount, chevron. Expanded lines table: الحساب, الكود, مدين, دائن, الوصف; footer row المجموع with debit and credit totals.
- **Filters/search/sort/pagination:** Status chips الكل / مرحل / مسودة / معكوس (default مرحل); source chips جميع المصادر / مشتريات / مبيعات / مخزون / إنتاج / أصول / موارد بشرية / يدوي. A pagination control is rendered but inert (page 1 of a fixed 20-row load).
- **Actions:** Click a card (or Enter/Space) to expand/collapse; entry number opens the entry detail; inside an expanded draft: ترحيل; inside an expanded posted entry: عكس; source document link "عرض المستند" when resolvable.
- **Dialogs/drawers/modals:** **عكس القيد** destructive confirm: description "سيتم عكس القيد <entryNumber> بمبلغ <amount> (<description>). سيُنشأ قيد عكسي بنفس البنود والمبلغ ولا يمكن التراجع." Body: تاريخ العكس (date, default today). Confirm عكس.
- **States:** Loading spinner; error banner "فشل تحميل القيود." (mapped); empty "لا توجد قيود تطابق المرشحات."; action feedback via toasts ("تم الترحيل", "تم العكس", "خطأ").
- **Notable UX patterns:** Accordion-style cards rather than a table, amount kept visible on narrow screens, bidi-isolated document numbers, source-module chips act as a second filter dimension.

### قيد يومية (Journal Entry Detail) (`src/modules/accounting/pages/JournalEntryDetailPage.tsx`)
- **Route:** `/accounting/journal-entries/:id`
- **Purpose:** Read one journal entry in full (source document, reversal chain, lines, metadata) and post/reverse/print it.
- **Permissions/roles:** Route requires `accounting:read`. ترحيل and عكس require `accounting:write` + `accounting:post`.
- **Layout & content:** Header card: back button العودة (chevron), h1 "قيد يومية <entryNumber>", status badge, ترحيل (draft) or عكس (posted), طباعة القيد, the entry date on the opposite side, and the description on a full-width line. Then cards: المستند المصدر (three columns: الوحدة, نوع المستند, رقم المستند), سلسلة العكس (only when reversing/reversed: "يعكس القيد" → link عرض القيد الأصلي; "تم عكسه بواسطة" → link عرض قيد العكس), بنود القيد (table), معلومات إضافية (رقم القيد, العملة, تاريخ الإنشاء).
- **Table/list columns:** Journal lines: #, الحساب, الكود, مدين, دائن, البيان; footer المجموع with debit and credit totals.
- **Filters/search/sort/pagination:** None.
- **Actions:** العودة, ترحيل, عكس, طباعة القيد (browser print), عرض المستند الأصلي (link when the source resolves), links to original/reversal entries.
- **Dialogs/drawers/modals:** **عكس القيد** destructive confirm with description "سيتم عكس القيد <number> بمبلغ <amount> (<description>). سيُنشأ قيد عكسي بنفس البنود والمبلغ ولا يمكن التراجع.", a تاريخ العكس (date) field, confirm عكس.
- **States:** Loading spinner; load error message (mapped) with "العودة لقيود اليومية"; missing entry "القيد غير موجود." with the same back link; toasts for post/reverse results.
- **Notable UX patterns:** Read-first detail layout with actions in the header, reversal chain navigable both ways, print via the browser, LTR-isolated identifiers.

### التقارير المحاسبية (Accounting Reports) (`src/modules/accounting/pages/AccountingReportsPage.tsx`)
- **Route:** `/accounting/reports`
- **Purpose:** One screen hosting 11 accounting/financial reports in a tab strip, each with its own date controls and governed export.
- **Permissions/roles:** Route requires `accounting:read`. Every export/print control is disabled unless the user has `reports:export` (`canExport`).
- **Layout & content:** Company letterhead (company name, English name, tax id/registration, address, phone · email) rendered from General Settings when configured, h1 التقارير المحاسبية, subtitle "عرض التقارير المالية والمحاسبية.", then a tab bar and the active report. The 11 tabs, in order: دفتر الأستاذ العام, ميزان المراجعة, قائمة الدخل, الميزانية العمومية, التدفقات النقدية, أعمار الذمم المدينة, أعمار الذمم الدائنة, تقييم المخزون, ملخص الضريبة, المتابعة التحصيلية, التعرض للعملات.
  - Every tab has a header row with the report title + count, its date control(s), and a **تصدير** menu button (menu items: إكسل (xlsx) "جدول أعمال + ورقة معلومات التصدير"; ملف PDF "A4 بترويسة متكررة وأرقام صفحات"; ملف CSV "للاستيراد والتحليل البرمجي"; طباعة "معاينة ثم طباعة أو حفظ PDF"), plus a "أساس الاحتساب: …" basis note under the header.
  - Shared date controls: **من / إلي** date inputs + "هذا العام" shortcut (date-range reports); **حتي** date input + "اليوم" shortcut (as-of reports).
- **Table/list columns:** Per tab:
  - **دفتر الأستاذ العام** (heading "دفتر الأستاذ العام (N قيد)"): رقم الحساب, الحساب, رقم القيد, التاريخ, البيان, المصدر, المستند, مدين, دائن, الرصيد. Account filter picker (جميع الحسابات) above the table. Max 200 rows shown with a note "عرض أول 200 من أصل N سطر. تصدير CSV للحصول على الكل." and an amber warning "النطاق كبير — ضيّق الفترة لعرض وتصدير كل القيود" when truncated (export disabled in that case).
  - **ميزان المراجعة** (heading "(N حساب)"): رقم الحساب, الحساب, النوع, مدين, دائن, الرصيد (+ مدين/دائن side word). Footer الإجمالي and a full-width verdict row "الميزان متوازن" / "الميزان غير متوازن".
  - **قائمة الدخل:** statement sections (each a label + amount list + section total): الإيرادات, تكلفة البضاعة المباعة, then إجمالي الربح (bold, green when ≥ 0 else red), مصروفات التشغيل, إيرادات أخرى, مصروفات أخرى, and صافي الدخل (large, colored by sign).
  - **الميزانية العمومية:** two columns. الأصول card: الأصول المتداولة (+إجمالي), الأصول غير المتداولة (+إجمالي), إجمالي الأصول. Right column: الخصوم card (الخصوم المتداولة, الخصوم غير المتداولة, إجمالي الخصوم), حقوق الملكية card (حقوق الملكية + إجمالي, أرباح الفترة الحالية (أرباح محققة لم تُرحّل), إجمالي الخصوم وحقوق الملكية) and, when imbalanced, a red note "فرق غير مفسّر: <amount> — راجع قيودًا تشير إلى حسابات خارج شجرة الحسابات."
  - **التدفقات النقدية:** three sections (التدفقات التشغيلية / الاستثمارية / التمويلية) each listing inflows with green "+amount", إجمالي الوارد, outflows with red "-amount", إجمالي الصادر, and "صافي <section>" (green if ≥ 0 else red); footer صافي التغير في النقدية.
  - **أعمار الذمم المدينة** (heading "(N عميل)"): العميل, غير مستحق, 1-30 يوم, 31-60 يوم (hidden below md), 61-90 يوم (hidden below md), +90 يوم (red), الإجمالي, الفواتير. Row actions التفصيل (N) / إخفاء التفصيل (expands an invoice-level sub-table: الفاتورة, الاستحقاق, أيام التأخير, الشريحة, الرصيد) and عرض الفواتير (navigates to customer invoices). Footer totals row.
  - **أعمار الذمم الدائنة** (heading "(N مورد)"): same columns with المورد, same detail expansion and عرض الفواتير to supplier invoices.
  - **تقييم المخزون** (heading "(N حساب)"): رقم الحساب, الحساب, القيمة الإجمالية; footer الإجمالي.
  - **ملخص الضريبة**: card rows ضريبة المخرجات — فواتير العملاء (N), ضريبة المدخلات — فواتير الموردين (N), صافي الضريبة المستحقة (large, red when ≥ 0 else green) and the note "تُحتسب من إجمالي الضريبة على الفواتير المرحلة (غير الملغية/المسودة) ضمن الفترة. الموجب = مستحق الدفع."
  - **المتابعة التحصيلية** (heading "(N فاتورة متأخرة)"): الفاتورة, العميل, أيام التأخير, الرصيد, المستوى (colored chip: تذكير أول / تذكير ثانٍ / تصعيد), إشعارات ("N — آخر: <date>" or "—"), إجراء (تسجيل إشعار button). Level chips are sky for 1, amber for 2, red for 3.
  - **التعرض للعملات** (heading "(N فاتورة أجنبية)"): النوع (مدينة/دائنة), الفاتورة, الطرف, الرصيد الأجنبي, المحجوز, الحالي, غير المحقق (green if ≥ 0 else red; "لا سعر" when no rate). Footer "إجمالي غير المحقق (تقريبي)". Footnote "الموجب على المدينة = ربح غير محقق، وعلى الدائنة = خسارة غير محققة. زر الترحيل ينشئ قيداً إجمالياً واحداً وسجل تشغيل." and a top action button ترحيل إعادة التقييم.
- **Filters/search/sort/pagination:** Date range picker or as-of picker per tab (defaults 1 Jan of the current year → today); account picker in the general ledger; no search, sort or pagination (the GL caps at 200 rows).
- **Actions:** Tab switching; date changes; this-year/today shortcuts; account filter (GL); export menu (Excel/PDF/CSV/print) with per-tab governed data; aging "تفصيل" expand/collapse and "عرض الفواتير" navigation; dunning "تسجيل إشعار"; FX "ترحيل إعادة التقييم".
- **Dialogs/drawers/modals:**
  - **تسجيل إشعار تحصيل** (form dialog): description "توثيق إرسال تذكير للعميل — يُحتسب ضمن تاريخ المتابعة." Body: a summary grid of الفاتورة, العميل, الرصيد, أيام التأخير for the chosen invoice; القناة select (بريد إلكتروني / خطاب / اتصال / زيارة / أخرى); ملاحظات textarea. Save label تسجيل, cancel إلغاء; inline error on failure.
  - **ترحيل إعادة التقييم** (form dialog): description "سيتم إنشاء قيد إجمالي واحد بالأرباح/الخسائر غير المحققة بتاريخ التقرير. الفواتير نفسها لا تتغير (غير محقق)." Body summary: صافي غير المحقق, الفواتير الداخلة ("N من أصل M" plus "· بلا سعر: N تُستبعد" when any), بتاريخ <date>, and the note "الحسابات المستهدفة: الذمم المدينة/الدائنة مقابل حساب فروق العملة من الإعدادات." Save label تأكيد الترحيل, cancel إلغاء; success line "تم ترحيل إعادة التقييم <runNumber> — صافي غير محقق <amount>." or inline error.
  - **Print preview** of a governed report when طباعة is chosen (document print dialog with letterhead and verification footer).
- **States:** Each tab shows a loading state while its data loads; empty messages per tab: "لا توجد بيانات في هذا النطاق", "لا توجد ذمم مدينة", "لا توجد ذمم دائنة", "لا توجد بيانات مخزون", "لا توجد فواتير متأخرة — التحصيل سليم", "لا يوجد رصيد مفتوح بعملات أجنبية". Export is disabled with a tooltip when the user lacks `reports:export` or the dataset is truncated.
- **Notable UX patterns:** Every figure uses one Arabic-Indic numeral system; account codes, document numbers and currency codes are bidi-isolated; money columns are tabular and end-aligned; responsive column hiding with horizontal scrollers per table; aging rows expand into an invoice-level sub-table; basis notes explain what is included (posted entries only) on every report.

## 9. Human resources

### الموظفون (Employees) (`src/modules/hr/pages/EmployeesPage.tsx`)
- **Route:** `/hr/employees` (parent `/hr` requires `hr:read`; `/hr` index redirects to `/hr/employees`)
- **Purpose:** Employee master records and their basic salary data, bound to a login account and a payroll expense account.
- **Permissions/roles:** Visible with `hr:read`. Create, edit and delete require `hr:write` (the "إضافة موظف" header button, and the "تعديل"/"حذف" row actions, are hidden without it). "عرض التفاصيل" is always available. Owner bypasses permission checks. Without `hr:read`, the route redirects to `/dashboard` with a toast: "لا تملك صلاحية الوصول إلى هذه الصفحة" / "تم تحويلك إلى لوحة التحكم. تواصل مع مدير النظام إذا كنت تحتاج هذه الصلاحية."
- **Layout & content:** Page header with title "الموظفون" and subtitle "سجلات الموظفين وبيانات الرواتب الأساسية". Primary header action: "إضافة موظف". Toolbar search box above the table. Table card. Pagination bar underneath. A side details drawer is layered on top when opened.
- **Table/list columns (in order):** الكود (sortable) · الاسم (sortable) · المسمى الوظيفي (truncated with tooltip, "-" when empty) · القسم ("-" when empty) · الراتب الشهري (formatted gross with currency, Arabic-Indic digits, 2 decimals) · حساب مصروف الراتب (account name; red text when unassigned) · الحالة (status badge) · (unlabeled actions column, pinned to the inline-end edge).
- **Filters/search/sort/pagination:** Search field "بحث في الموظفين...", 300 ms debounce; no status filter. Sorting on الكود and الاسم only (applies within the loaded page). Pagination: "صفوف لكل صفحة" select 10/20/30/50/100 (default 20, changing returns to page 1), page range "1–20" (no total count), "الصفحة N من M", first/previous/next/last icon buttons (disabled at the ends; first/last hidden on small screens).
- **Actions:** "إضافة موظف" (header, `hr:write`) opens the create dialog; per-row overflow menu (aria-label "الإجراءات"): عرض التفاصيل (opens the drawer), تعديل (`hr:write`, pre-filled form), حذف (`hr:write`, destructive, opens the confirmation). No bulk actions, export or print.
- **Dialogs/drawers/modals:**
  - **"إضافة موظف" / "تعديل بيانات موظف"** form dialog (wide, scrollable body; footer "إلغاء" + "حفظ" with spinner). Fields in order: كود الموظف (text, required), الاسم الكامل (text, required), حساب الدخول (searchable picker of active user accounts, required), نوع التعاقد (دوام كامل / دوام جزئي / عقد / مؤقت, required), الحالة (على رأس العمل / في إجازة / غير نشط / منتهي الخدمة, required), المسمى الوظيفي, القسم, تاريخ التعيين (date, required, defaults today), تاريخ انتهاء الخدمة (date; required when status = منتهي الخدمة; cannot be earlier than hire date), البريد الإلكتروني (email, validated if filled), الهاتف, رقم الهوية / الإقامة, الجنسية, الراتب الأساسي (number, required, non-negative), بدل السكن, بدل النقل, بدلات أخرى (numbers, non-negative), مركز التكلفة, حساب مصروف الراتب (searchable picker of postable leaf expense accounts, required), البنك, رقم الآيبان, ملاحظات (textarea). Inline validation messages include "كود الموظف مطلوب", "اسم الموظف مطلوب", "حساب الدخول مطلوب لكل موظف", "تاريخ انتهاء الخدمة لا يمكن أن يسبق تاريخ التعيين", "الراتب الأساسي مطلوب", "حساب مصروف راتب الموظف مطلوب".
  - **"حذف الموظف"** confirmation (destructive, confirm "حذف", spinner): `سيتم حذف الموظف "<name>". لا يمكن حذف موظف على رأس العمل — أنهِ علاقة العمل أولاً (الحالة = منتهي الخدمة مع تاريخ انتهاء). يمكن استعادة السجل لاحقاً.`
  - **Details drawer** (title = employee full name, fallback "تفاصيل الموظف", close button "إغلاق"): الكود · الاسم · حساب الدخول · المسمى الوظيفي · القسم · نوع التعاقد · تاريخ التعيين · تاريخ انتهاء الخدمة · الراتب الأساسي · بدل السكن · بدل النقل · بدلات أخرى · الإجمالي الشهري · حساب مصروف الراتب · الحالة (badge) · أنشئ في · آخر تحديث.
- **States:** Loading → table skeleton. Empty → "لا توجد سجلات". Error → "خطأ في تحميل البيانات" + localized message + "حاول مرة أخرى". 15-second stall → "تعذّر تحميل البيانات — قد يكون الاتصال بالإنترنت منقطعًا." Save/delete errors as toasts ("خطأ" / "فشل حفظ بيانات الموظف." / "فشل حذف الموظف."); success toasts "تم الحفظ" and "تم الحذف".
- **Notable UX patterns:** Arabic-Indic digits for money; colored status pills (active green, on leave amber, inactive grey, terminated red); explanatory delete confirmation stating the business rule; sticky actions column; `?create=1` opens the create dialog.

### الحضور والانصراف (Attendance) (`src/modules/hr/pages/AttendancePage.tsx`)
- **Route:** `/hr/attendance`
- **Purpose:** Daily attendance sheet: one row per payroll-eligible employee, each row an independent employee-day record that can be corrected by re-saving the day.
- **Permissions/roles:** Visible with `hr:read`. Row status pickers and "حفظ حضور اليوم" require `hr:write`; without it the pickers are disabled and the save button hidden (read-only sheet).
- **Layout & content:** Header "الحضور والانصراف" / "تسجيل حضور الموظفين يومياً — سجل مستقل لكل موظف في كل يوم". Header actions: native date input "التاريخ" (capped at today) plus primary "حفظ حضور اليوم" (shown only with `hr:write`; "جارٍ الحفظ..." while pending). Then a (non-functional) toolbar search box, the attendance table, a pagination bar, and a counts footer. No dialogs.
- **Table/list columns (in order):** الموظف · القسم ("-" when empty) · الحالة (per-row dropdown) · مسجَّل (status badge of the already-saved record, or "-").
- **Filters/search/sort/pagination:** Only the date selector filters (changing the date clears unsaved edits). The search box is inert; no sorting; the pagination bar is single-page (page-size selector 10/20/30/50/100 has no effect, arrows disabled, "الصفحة ١ من ١").
- **Actions:** Per-row status dropdown: حاضر / غائب / إجازة / عطلة (rows with no saved record default to حاضر). One bulk action: "حفظ حضور اليوم" saves the whole sheet (disabled while saving or with no employees).
- **Dialogs/drawers/modals:** None.
- **States:** Loading skeleton while employees and the day's records load. No in-table error branch and no refresh control. Save success toast "تم الحفظ" with `تم تسجيل حضور N موظفاً ليوم <date>` (+ ` (منها M سجل مُصحَّح)` when corrections occurred); failure toast "خطأ" with fallback "فشل حفظ الحضور."
- **Notable UX patterns:** Sheet/bulk-entry rather than a dialog per employee; "مسجَّل" distinguishes the saved value from the unsaved selection; footer counters "حاضر: N · غائب: N · إجازة: N · عطلة: N" update live; per-row accessible name "حضور <employee name>".

### كشوف الرواتب (Payroll runs) (`src/modules/hr/pages/PayrollPage.tsx`)
- **Route:** `/hr/payroll`
- **Purpose:** Create a monthly payroll run as a draft, review its payslips, then approve it so the money moves and the accounting entry posts (approval is final; a correction is a new run).
- **Permissions/roles:** Visible with `hr:read`. "إنشاء كشف رواتب", "إعادة احتساب" and payslip "تعديل" require `hr:write`. "اعتماد وترحيل" requires `hr:approve` (plus accounting write/post rights at the data layer). Row actions appear only for draft runs.
- **Layout & content:** Header "كشوف الرواتب" / "إنشاء كشف رواتب شهري، مراجعته، ثم اعتماده وترحيله محاسبياً". Header actions: month input "الفترة", date input "تاريخ الاستحقاق", primary "إنشاء كشف رواتب" → "جارٍ الإنشاء..." (only with `hr:write`). Below the table:
  - Info banners: "العرض للقراءة فقط: يجب تعريف حساب مصروف الرواتب وحساب الرواتب المستحقة من إعدادات المحاسبة قبل اعتماد أي كشف رواتب." (accounts not configured); "الترحيل التلقائي معطّل — لن يمكن اعتماد كشف الرواتب." (auto-posting off); "لم تُحدَّد نسب الاشتراكات — سيُحتسب صافي الراتب دون خصم أي اشتراك."
  - Selected-run detail card (after "عرض" / "إعادة احتساب" / "اعتماد وترحيل"): header `رقم الكشف — الفترة` + status badge; four summary metrics: الموظفون · الإجمالي · الخصومات · الصافي; when approved a line "معتمد بتاريخ <date> — القيد رقم <entry number>"; then the payslip table.
- **Table/list columns (runs):** رقم الكشف · الفترة · الصافي · الحالة (approved shows "مرحل", drafts "مسودة") · (unlabeled actions).
  - Payslip table: الموظف · الإجمالي · غياب ("N يوم · amount" or "-") · اشتراك · خصم/بدل · الصافي · حساب المصروف (red when missing; "غير محدد" / "حساب غير متاح") · (actions: "تعديل" text link for drafts with `hr:write`).
- **Filters/search/sort/pagination:** No functional filters (toolbar search inert); no sorting; single-page pagination bar.
- **Actions:** "إنشاء كشف رواتب" (creates a draft and auto-selects it); per-run overflow menu: عرض (always); إعادة احتساب (draft + `hr:write`); اعتماد وترحيل (draft + `hr:approve`); per-payslip "تعديل" (draft + `hr:write`). No bulk actions, export or print.
- **Dialogs/drawers/modals:**
  - **"اعتماد كشف الرواتب"** confirmation (primary, not destructive): description "سيتم اعتماد الكشف وترحيل قيد محاسبي (مصروف الرواتب / الرواتب المستحقة). لا يمكن التراجع بعد الاعتماد."; confirm "اعتماد وترحيل" with spinner; cancel "إلغاء".
  - **"تعديل قسيمة الراتب"** form dialog: line "<employee name> — الصافي الحالي <net>"; fields "خصم آخر" and "بدل آخر" (numbers, pre-filled); footer "إلغاء" / "حفظ" (spinner).
- **States:** Loading skeleton. Empty "لا توجد سجلات". Error "خطأ في تحميل البيانات" + "حاول مرة أخرى". Toasts: create "تم الإنشاء" (`تم إنشاء كشف الرواتب <runNumber> كمسودة.`), recompute "تم", approve "تم الاعتماد", payslip "تم الحفظ"; failures "خطأ" with fallbacks.
- **Notable UX patterns:** two-step draft → approved workflow with an irreversible-approval warning stated up front; configuration problems surfaced as banners before review; approved runs are read-only; per-payslip expense account visible before approval.

## 10. Shared UI kit & design foundation

### PageTemplate (`src/components/page/PageTemplate.tsx`)
- **Type:** page template.
- **Purpose:** The standard list-page frame: header + create button, search/filter toolbar, table (or phone card list), pagination, plus the create form dialog and any confirm dialogs, all driven by one prop set.
- **Anatomy & variants:** Header (title, optional description, caller `actions`, primary "create" button `min-h-[44px]`). Optional `headerExtra` block (e.g. section tabs). Toolbar with search + optional native status `<select>` (`h-9`, default option "جميع الحالات", labelled "تصفية بالحالة"). Table area: desktop table always, plus an optional mobile stacked-card list shown below `md` (`mobileList`) with the table hidden until `md`. Pagination row. Create `FormDialog` (sizes sm/md/lg, default lg), one inline confirm dialog and an array of extra confirm dialogs. Deep-link state: `?create=1` auto-opens the create dialog and is consumed.
- **Props/options that change the UI:** title, description, actions, create label (default "إنشاء"), dialog title, whether creation is allowed, create dialog open state / loading / error, create dialog body, create dialog size; confirm dialog open state, title, description, label (default "تأكيد"), destructive vs default, loading; search value/placeholder (default "بحث...") and change handler; status filter value and options; table model, loading flag, error, refresh handler, empty message (default "لا توجد سجلات"); page index / page count / page size / total items and change handlers; column resizing; header extra; mobile list; arbitrary extra node.
- **Used by:** ~28+ ERP list pages (Users, Requisitions, Purchase Orders, Goods Receipts, Payroll, Employees, Attendance, BOMs, Categories, Warehouses, …).
- **RTL/design notes:** Create button label is `whitespace-nowrap` for long Arabic verb phrases; table owns horizontal overflow via a `min-w-0` wrapper; search box narrows at `sm` and widens at `md` so toolbar filters fit.

### PageHeader (`src/components/layout/PageHeader.tsx`)
- **Type:** layout.
- **Purpose:** Page title block with supporting line and an action slot.
- **Anatomy & variants:** Title (`text-headline-lg`), optional description (`text-body-md`, muted), optional actions row. Stacks vertically on mobile, becomes a horizontal row from `sm`.
- **Props/options that change the UI:** title, description, actions.
- **Used by:** EntityPageLayout (and therefore PageTemplate and all list pages).
- **RTL/design notes:** No negative letter tracking (Arabic is cursive); action row wraps so 2–4 actions never overflow.

### EntityPageLayout (`src/components/layout/EntityPageLayout.tsx`)
- **Type:** layout.
- **Purpose:** Full-height page column combining PageHeader with either a loading state or the page body.
- **Anatomy & variants:** Two states: loading (centered LoadingState) and content.
- **Props/options that change the UI:** title, description, actions, loading flag, children.
- **Used by:** PageTemplate.
- **RTL/design notes:** Flex column that grows to fill the content area; no directional assumptions.

### CompanyIdentityHeader (`src/components/layout/CompanyIdentityHeader.tsx`)
- **Type:** layout (document letterhead).
- **Purpose:** Company letterhead for printed documents and report pages, sourced from General Settings.
- **Anatomy & variants:** Centered block: company name (bold), English name, tax ID line ("الرقم الضريبي / السجل التجاري: …"), address, and phone · email line. Optional bottom rule (`bordered`). Renders nothing when no company name is configured.
- **Props/options that change the UI:** extra classes, bordered rule on/off.
- **Used by:** DocPrintDialog, report pages.
- **RTL/design notes:** Centered, mixed Arabic/Latin lines; secondary lines are muted small text.

### QuickCreateFab (`src/components/layout/QuickCreateFab.tsx`)
- **Type:** layout (floating action).
- **Purpose:** Floating "+" button that opens a permission-filtered shortcut menu of "create new …" actions across every module.
- **Anatomy & variants:** Round primary 48px trigger with a plus icon that rotates 45° into an "×" when open; backdrop scrim (20% black, blurred); panel above the trigger with a small heading ("quickCreate.title") and nowrap menu items. Hidden entirely when the user has no permitted action. Focus moves into the menu, roves with Tab, returns to the trigger on close/Escape.
- **Props/options that change the UI:** none exposed; content driven by permissions and i18n labels (new product, category, supplier, customer, warehouse, location, transfer, requisition, purchase order, goods receipt, BOM, production order, sales order, delivery, quotation, inspection, NCR, CAPA, asset, work order, spare part, document, user, role).
- **Used by:** AppLayout.
- **RTL/design notes:** Anchored `end-6` (bottom-left in RTL); panel width clamped to the viewport for 320px screens.

### PageSpinner (`src/components/layout/PageSpinner.tsx`)
- **Type:** feedback (route fallback).
- **Purpose:** Minimal full-area spinner for lazily loaded pages.
- **Anatomy & variants:** Centered 32px spinning ring (primary border, transparent top) with a hidden-from-sight live text "جارٍ التحميل".
- **Props/options that change the UI:** none.
- **Used by:** route lazy-loading boundaries.
- **RTL/design notes:** Direction-neutral; announced politely to assistive tech.

### ThemeToggle (`src/components/layout/ThemeToggle.tsx`)
- **Type:** layout control.
- **Purpose:** Switches between light and dark theme.
- **Anatomy & variants:** 40×40 ghost icon button; moon icon in light mode, sun icon in dark mode; hover/focus-ring states.
- **Props/options that change the UI:** extra classes.
- **Used by:** AppLayout, Sidebar, LoginPage.
- **RTL/design notes:** Accessible name swaps with state: "التبديل إلى الوضع الداكن" / "التبديل إلى الوضع الفاتح"; tooltip "الوضع الداكن"/"الوضع الفاتح".

### DataTable (`src/components/data-table/DataTable.tsx`)
- **Type:** table.
- **Purpose:** The shared TanStack-driven data table with sortable headers, pinned actions column, skeleton, error and empty states.
- **Anatomy & variants:** States: loading (table skeleton sized to real columns, 5 rows), stalled-loading → error after 15s, error (alert icon, "خطأ في تحميل البيانات", localized message, "حاول مرة أخرى" button when refresh is provided), empty (EmptyState inside the same bordered card, default "لا توجد سجلات"), populated. Populated: card frame (`rounded-xl border bg-card shadow-sm`), horizontally scrollable table with `min-w-[720px]`, header band (`bg-muted/50`, `py-4`, nowrap, sortable header becomes a button with chevron up/down indicator), zebra-less rows with hover tint (`primary/5`), selected-row state, sticky last/actions column pinned to the inline-end edge with an opaque background.
- **Props/options that change the UI:** table model, loading, error, empty message, refresh handler, accessible table label (default "جدول البيانات"), column resizing flag, resize-state callback.
- **Used by:** PageTemplate and directly by SupplierInvoices, Payments, Production Orders, Customer Invoices, Sales Orders, Routings, Quotations, Deliveries, Work Centers, Lots, Serial Numbers, Inspections.
- **RTL/design notes:** Actions column renders on the LEFT in RTL and is pinned so it never scrolls out of reach; logical `pe-4`, `end-0`, `border-s` throughout; horizontal scroller is the only sideways-scrolling element.

### TableToolbar (`src/components/data-table/TableToolbar.tsx`)
- **Type:** table (toolbar).
- **Purpose:** Row above the table holding the search box and any filter controls.
- **Anatomy & variants:** Search input (full-width on mobile, `w-64` at `sm`, `w-72` at `md`) + optional children filter group that wraps.
- **Props/options that change the UI:** search value/placeholder, change handler, children (filters).
- **Used by:** PageTemplate.
- **RTL/design notes:** Stacks below `sm`, row from `sm`; 16px bottom padding sets the shared rhythm with the table and pagination.

### SearchInput (`src/components/data-table/SearchInput.tsx`)
- **Type:** field.
- **Purpose:** Debounced search box with leading magnifier and a clear button.
- **Anatomy & variants:** 36px input with leading search icon, trailing "×" clear button that appears only when there is a value; native WebKit clear affordance suppressed; focus ring, hover border, disabled state.
- **Props/options that change the UI:** value, change handler, placeholder (default "بحث..."), debounce delay (default 300 ms), extra classes.
- **Used by:** TableToolbar.
- **RTL/design notes:** Uses logical padding (`ps-9 pe-9`) so the icon sits at the start (right) and the clear button at the end (left); clear button label "مسح البحث".

### PaginationControls (`src/components/data-table/PaginationControls.tsx`)
- **Type:** table (pagination).
- **Purpose:** Page-size selector, row range and page navigation.
- **Anatomy & variants:** Page-size group ("صفوف لكل صفحة" + select 10/20/30/50/100 + range `from–to` with total " من N"), pager group with first/previous/page-status/next/last icon buttons (40×40). First/last hidden below `sm`. Disabled buttons are 50%-opacity muted; enabled ones hover-tint.
- **Props/options that change the UI:** page index, page count, total items, page size, page change handler, page-size change handler, accessible label (default "التنقل بين الصفحات").
- **Used by:** PageTemplate.
- **RTL/design notes:** Chevrons are mirrored with `rtl:scale-x-[-1]`; range is wrapped in a `bdi dir="ltr"` so the en dash does not reorder the two numbers; status reads "الصفحة N من M"; buttons labelled "الصفحة الأولى/السابقة/التالية/الأخيرة".

### ActionsMenu (`src/components/data-table/ActionsMenu.tsx`)
- **Type:** table (row actions menu).
- **Purpose:** The three-dot row action menu that floats above the table without being clipped by its scroller.
- **Anatomy & variants:** 40×40 ghost trigger with a horizontal ellipsis ("الإجراءات"). Panel is a 224px wide (`min-w-[12rem]`) bordered menu with a soft shadow, scrollable with a 120–320px max height, flipping above the trigger when there is little room below, and clamped inside the viewport edges. Items: 44px tall, nowrap, hover accent, destructive items red, disabled items at 50% opacity with a tooltip explaining why.
- **Props/options that change the UI:** item list, each with label, click handler, default vs destructive variant, disabled flag, disabled reason.
- **Used by:** every list page's actions column (~40 tables).
- **RTL/design notes:** Menu anchors to the trigger's left edge in RTL with two-sided viewport clamping; Escape closes and returns focus to the trigger, Tab closes without stealing focus; arrow keys/Home/End roam the items.

### DetailsDrawer (`src/components/master-data/DetailsDrawer.tsx`)
- **Type:** drawer.
- **Purpose:** Read-only side panel that lists a record's fields as label/value pairs.
- **Anatomy & variants:** Side sheet: blurred dark backdrop + panel on the inline-end side, 44px header with truncating title and "إغلاق" icon button, scrollable body with a definition list (muted label above each value). Open/closed only; `max-w-[92vw]` on phones, `md:max-w-md` on desktop, full height.
- **Props/options that change the UI:** open state, open-change handler, title, field array (label + arbitrary value node).
- **Used by:** DocumentsPage, UsersPage, and other master-data pages (10 pages).
- **RTL/design notes:** Drawer sits at the LEFT edge in RTL (`justify-end` resolves left) with `border-s` on the side facing the backdrop; focus is trapped, Escape closes, body scroll locks, and it participates in the shared modal stack so a confirm over it does not close both.

### FormDialog (`src/components/feedback/FormDialog.tsx`)
- **Type:** dialog.
- **Purpose:** The standard create/edit modal shell with header, scrollable body, error banner and save/cancel footer.
- **Anatomy & variants:** Centered panel (max height 85dvh) over a blurred 60% black backdrop; sizes sm (`max-w-md`) / md (`max-w-lg`, default) / lg (`max-w-2xl`). Header (muted tint, title truncated, optional scrollable description up to 28dvh, "إغلاق" close button). Scrollable body. Optional red error banner (assertive). Footer with outlined cancel ("إلغاء") and primary save ("حفظ") that turns into a small spinner while loading; both disabled while loading; footer wraps and the primary button becomes full-width on phones.
- **Props/options that change the UI:** open, open-change handler, title, description, body content, save handler, save label, cancel label, loading, error text, size.
- **Used by:** PageTemplate and ~23 pages' create/edit flows.
- **RTL/design notes:** Logical padding, Arabic-safe line height (`leading-snug`), Escape respects the loading state, focus moves to the first field on open and is restored on close; the body is deliberately not a `<form>` so nested forms are safe.

### ConfirmDialog (`src/components/feedback/ConfirmDialog.tsx`)
- **Type:** dialog.
- **Purpose:** Confirmation prompt for destructive or gated actions.
- **Anatomy & variants:** Centered `max-w-md` panel (85dvh cap) over the same blurred backdrop; header with title, scrollable description, close button; optional child body; footer with cancel ("إلغاء") and confirm ("تأكيد") default or destructive red variant; spinner in the confirm button while loading; `confirmDisabled` possible. Focus lands on cancel.
- **Props/options that change the UI:** open, open-change handler, title, description, confirm handler, confirm label, cancel label, default vs destructive, loading, extra disable reason, children.
- **Used by:** PageTemplate, DocumentActions, and ~59 call sites.
- **RTL/design notes:** Same modal-stack, focus-trap and body-lock behaviour as the drawer; long Arabic titles truncate with a hover title, descriptions scroll.

### DocPrintDialog (`src/components/feedback/DocPrintDialog.tsx`)
- **Type:** dialog (printable document).
- **Purpose:** Print preview of a business document (invoice, order, etc.) with a letterhead, line items, totals, notes, signature block, and a governance footer carrying an export id, SHA-256 and QR verification code.
- **Anatomy & variants:** Full-screen overlay (`z-[100]`) with an A4-width sheet (`210mm`, max 95vw). Toolbar (title + "معاينة الطباعة", "طباعة" and "إغلاق" buttons, hidden when printing). Sheet body: CompanyIdentityHeader letterhead, centered title + doc number, two-column field grid with dotted separators, scrollable line-item table (م / الصنف / الكمية / الوحدة / سعر الوحدة / الإجمالي), totals block (strong rows bold with a top rule), notes ("ملاحظات:"), signature/date footer ("التوقيع / الختم"), and the verification footer: creator, export id, creation date (UTC), full SHA-256, an explanatory sentence, plus a white QR card ("امسح الرمز للتحقق"). If the audit write fails, the footer is replaced by a red alert stating the print was not audited and verification is disabled.
- **Props/options that change the UI:** open, close handler, title, document number, extra header fields, line items (code, name, quantity, unit, unit price, total), totals rows (label/value/strong), notes, footer label, machine report code, whether report-export permission is required.
- **Used by:** document/print flows across sales and accounting pages.
- **RTL/design variants:** Sheet is explicitly `dir="rtl"`; Latin identifiers isolated in LTR isolates; print hides the app chrome entirely via a body class.

### DocumentExportMenu (`src/components/feedback/DocumentExportMenu.tsx`)
- **Type:** feedback (export control).
- **Purpose:** One button that offers the four renditions of a document: Excel, PDF, CSV and print.
- **Anatomy & variants:** 36px outlined trigger with a "⇩" glyph and the label "تصدير" or the busy format's label. Dropdown menu (`role="menu"`, "صيغة التصدير") with four items, each showing an icon, label and a hint line: "إكسل (xlsx)", "ملف PDF", "ملف CSV", "طباعة". Disabled trigger when export is not allowed (tooltip carries the reason). Print opens the governed DocumentPrintDialog.
- **Props/options that change the UI:** data getter, can-export flag, disabled reason, exported callback.
- **Used by:** ReportExportButton and report pages.
- **RTL/design notes:** Menu is anchored `end-0` and width-clamped (`min(20rem, 100vw-1.5rem)`); closes on outside click or Escape.

### ReportExportButton (`src/components/feedback/ReportExportButton.tsx`)
- **Type:** feedback.
- **Purpose:** Report-specific façade over the export menu; every report export is governed (permission-gated server audit round trip).
- **Anatomy & variants:** Identical to DocumentExportMenu (trigger + four formats).
- **Props/options that change the UI:** can-export, data getter, disabled reason.
- **Used by:** reports module (e.g. AccountingReportComponents as `ExportCsvButton`).
- **RTL/design notes:** No unique styling of its own.

### EmptyState (`src/components/feedback/EmptyState.tsx`)
- **Type:** feedback.
- **Purpose:** Placeholder for an empty collection or unconfigured section.
- **Anatomy & variants:** Dashed-border rounded card (`bg-card/50`), optional icon, title (`text-lg`), optional muted description, and an action row holding either a custom action, a primary create button ("إضافة عنصر جديد" by default), or both.
- **Props/options that change the UI:** icon, title, description, action node, create handler, create label, classes.
- **Used by:** DataTable's empty state and various pages.
- **RTL/design notes:** Centered, compact vertical padding (40–48px) so short tables don't get pushed a viewport away.

### LoadingState (`src/components/feedback/LoadingState.tsx`)
- **Type:** feedback.
- **Purpose:** The standard in-page loading indicator.
- **Anatomy & variants:** Centered 32px spinning ring (primary) + muted message, default "جاري التحميل...".
- **Props/options that change the UI:** message.
- **Used by:** EntityPageLayout, DocumentList, report and dashboard pages.
- **RTL/design notes:** Direction-neutral and centered.

### Skeleton (`src/components/feedback/Skeleton.tsx`)
- **Type:** feedback.
- **Purpose:** Pulsing gray placeholder shapes for loading layouts.
- **Anatomy & variants:** Three exports: a basic bar/block skeleton (`animate-pulse rounded-md bg-muted`), a table skeleton (header cells matching the real table's padding + N rows × M columns), a card skeleton (short label + big value), and a full dashboard skeleton (title block, 2/4-column KPI grid, 2/3-column list grid) that mirrors the real dashboard breakpoints.
- **Props/options that change the UI:** row and column counts for the table; arbitrary classes for the base skeleton.
- **Used by:** DataTable (table skeleton), DashboardSkeleton on the dashboard page.
- **RTL/design notes:** Uses logical `text-start` header alignment; no directional icons.

### Toast (`src/components/feedback/toast/Toast.tsx`)
- **Type:** feedback.
- **Purpose:** Global notification stack (provider + hook) for success, error, info and warning messages, with de-duplication.
- **Anatomy & variants:** Provider renders children plus a fixed stack at the bottom inline-end corner (bottom-left in RTL; opposite edge from the FAB below `sm`), stacking newest-first, max 70dvh tall and scrollable. Each toast: tinted card (green/red/blue/amber with dark variants), severity icon, bold title, optional description, a "N×" repeat counter pill (labelled "تكرر N مرات"), and an "إغلاق التنبيه" button. Auto-dismiss after 4s (extendable on repeats) with a 300ms slide/fade exit. Error toasts use alert/assertive semantics; others polite status.
- **Props/options that change the UI:** per-toast type, title, description, duration, repeat count; the hook returns show, dismiss and dismiss-all.
- **Used by:** app shell; ~111 call sites across modules.
- **RTL/design notes:** Exit animation is mirrored for RTL; English service errors are localized centrally before display; the container is pointer-transparent so it never blocks the table or FAB beneath it.

### TextField (`src/components/forms/TextField.tsx`)
- **Type:** field.
- **Purpose:** Labelled single-line input with hint and validation error.
- **Anatomy & variants:** 40px input (`h-10`) with label above (`leading-snug`), placeholder, hover border tint, focus ring, disabled state, destructive border + ring when invalid. Numeric inputs are forced LTR with tabular figures and native spinners removed. Date inputs additionally echo the selected date in Arabic numerals underneath.
- **Props/options that change the UI:** label, error, hint, all native input attributes (type, placeholder, value, disabled, required…), classes, forwarded ref.
- **Used by:** forms throughout all modules.
- **RTL/design notes:** Error is announced (`role="alert"`) and shown in destructive red; hint is quiet muted text and is suppressed while an error is shown; the Arabic date echo is `dir="ltr"`.

### TextAreaField (`src/components/forms/TextAreaField.tsx`)
- **Type:** field.
- **Purpose:** Multi-line text input with label and error.
- **Anatomy & variants:** Minimum 80px tall box with snug Arabic line height, same border/focus/disabled/invalid treatment as TextField.
- **Props/options that change the UI:** label, error, native textarea attributes, classes, ref.
- **Used by:** notes/description fields across modules.
- **RTL/design notes:** Error `role="alert"`; deliberately not shrunk to the 40px control height because long Arabic notes need the room.

### SelectField (`src/components/forms/SelectField.tsx`)
- **Type:** field.
- **Purpose:** Searchable, rich dropdown picker that stays compatible with native select usage (form registration, value/change).
- **Anatomy & variants:** Trigger button (40px) showing either the muted placeholder or the selection as "label · code", truncated with a hover title, plus a chevron. Open panel: a floating search box ("بحث بالاسم أو الكود...") over a listbox of two-line options (bold primary label, mono code chip, muted secondary line, check mark on the selected one, highlighted active row). List states: loading ("جاري تحميل العناصر…"), load error ("تعذّر تحميل العناصر: …"), no results ("لا توجد نتائج مطابقة"), empty ("لا توجد عناصر لعرضها", overridable), and a "showing first N only" notice when the list is truncated. Keyboard: arrow keys move the highlight, Enter picks, Escape closes only the picker.
- **Props/options that change the UI:** label, error, option list, placeholder, search callback, accessible name, has-more flag, loading, load error, empty message, container classes, trigger classes, native select attributes, ref.
- **Used by:** product/supplier/customer/warehouse pickers and filter dropdowns on dozens of pages (27 pages render it inside FormDialog).
- **RTL/design notes:** Panel is portalled and positioned against the trigger, clamped to the viewport, flipping above when needed, and kept inside an open dialog's accessibility tree; native hidden select keeps forms working.

### CheckboxField (`src/components/forms/CheckboxField.tsx`)
- **Type:** field.
- **Purpose:** Checkbox with an inline label and optional error.
- **Anatomy & variants:** 16px checkbox + wrapping label row; focus ring, disabled state, red error text below.
- **Props/options that change the UI:** label, error, native checkbox attributes, classes, ref.
- **Used by:** forms with boolean flags ("نشط" toggles, settings).
- **RTL/design notes:** Row wraps so a long Arabic sentence label never pushes other controls off the panel.

### PostingGateAlert (`src/components/forms/PostingGateAlert.tsx`)
- **Type:** feedback (form alert).
- **Purpose:** Lists the reasons a posting gate is blocking an action, or renders nothing.
- **Anatomy & variants:** Amber-tinted bordered box with a bold lead ("لا يمكن الإتمام قبل معالجة النقاط التالية:"), a bullet list of issue messages, and an optional "إعادة التحقق" outlined button shown only when the issue is a retryable period-check failure.
- **Props/options that change the UI:** issue list, loading flag, retry handler.
- **Used by:** DeliveriesPage, DeliveryPickListPage.
- **RTL/design notes:** List is `list-inside list-disc`; colors have explicit dark variants.

### DocumentUploader (`src/components/documents/DocumentUploader.tsx`)
- **Type:** document widget.
- **Purpose:** Drag-and-drop or click-to-browse file upload zone with client-side validation.
- **Anatomy & variants:** Dashed 2px bordered zone (64px padding) with an upload icon and two lines of copy ("أسقط ملف هنا أو انقر للتصفح"; "PDF, DOCX, XLSX, PNG, JPG — حد أقصى 3 ميجابايت"). Drag-over state highlights the border in primary. Uploading state swaps the content for a small spinner + "جاري الرفع...". Errors: unsupported type ("نوع الملف غير مدعوم. المسموح: …") and oversize ("الملف كبير جداً. الحد الأقصى 3 ميجابايت.").
- **Props/options that change the UI:** upload handler, loading flag, external error.
- **Used by:** documents module upload flows.
- **RTL/design notes:** Text centered; accepted extensions listed in Latin LTR.

### DocumentPreview (`src/components/documents/DocumentPreview.tsx`)
- **Type:** document widget (overlay).
- **Purpose:** Inline preview of an uploaded document (image, PDF, or unsupported-type notice).
- **Anatomy & variants:** Full-screen blurred backdrop with a centered panel (`max-w-4xl`, 90vh cap). Header: file-type chip (pdf/docx/xlsx/image/file), truncated filename, and "إغلاق" button. Body: images contained, PDFs in an embedded frame (70vh), other types get a file icon + "معاينة هذا النوع من الملفات غير متاحة" + "استخدم زر التحميل للفتح في التطبيق الأصلي".
- **Props/options that change the UI:** MIME type, base64 content, file name, close handler.
- **Used by:** DocumentList.
- **RTL/design notes:** Backdrop click closes; Escape closes only when topmost; focus enters the close button.

### DocumentList (`src/components/documents/DocumentList.tsx`)
- **Type:** document widget.
- **Purpose:** Vertical list of an entity's documents with preview, download and delete.
- **Anatomy & variants:** States: loading (LoadingState), error (red line "فشل في تحميل المستندات: …"), empty ("لم يتم رفع أي مستندات بعد"), and rows. Each row: colored file-type chip (PDF red, DOCX blue, XLSX green, other gray), truncated name with hover title, size and Arabic-formatted date line, a status pill (hidden on phones), and action buttons.
- **Props/options that change the UI:** documents, loading, error, download/delete handlers, downloading/deleting flags, preview document + preview content + MIME type, preview close handler.
- **Used by:** documents module and entity detail pages.
- **RTL/design notes:** Rows wrap so actions drop to a second line instead of squeezing the filename; dates use ar-EG numerals.

### DocumentChain (`src/components/documents/DocumentChain.tsx`)
- **Type:** document widget.
- **Purpose:** Shows the related-document chain of a business document as linked nodes (e.g. requisition → PO → receipt → invoice → payment).
- **Anatomy & variants:** States: loading ("جارٍ تحميل سلسلة المستندات…"), error ("تعذر تحميل سلسلة المستندات: …"), empty ("لا توجد مستندات مرتبطة."), and a list. Each node row: root marker "●" or child marker "↳", a link (primary, underlined on hover) or plain text with `<bdi>`-isolated document number, a " · type label" suffix and a status pill; relation kind in parentheses ("مصدر", "مرتبط", "مخزون", "محاسبة", "جودة"). Extra notices for restricted types ("توجد مستندات مرتبطة لا تملك صلاحية عرضها: …") and underivable relations ("العلاقات غير قابلة للاشتقاق: …").
- **Props/options that change the UI:** document id (null hides it), document type, max depth (default 6).
- **Used by:** accounting supplier invoices, other document detail pages.
- **RTL/design notes:** Explicit `dir="rtl"` with a logical `border-s` rail and `ps-3` indentation so the connector line sits on the right; relation labels are Arabic.

### DocumentActions (`src/components/documents/DocumentActions.tsx`)
- **Type:** document widget.
- **Purpose:** Per-row download and delete controls.
- **Anatomy & variants:** Two compact 28px text buttons: "تحميل" with a download icon, and "حذف" in destructive red with a trash icon; both disabled while their operation runs (download shows a spinner). Delete opens a destructive ConfirmDialog ("حذف المستند", description mentions permanent removal, confirm label "حذف").
- **Props/options that change the UI:** download/delete handlers, downloading/deleting flags.
- **Used by:** DocumentList.
- **RTL/design notes:** Icon-only buttons carry titles and accessible labels in Arabic; the row wraps.

### StatusBadge (`src/components/data-display/StatusBadge.tsx`)
- **Type:** badge.
- **Purpose:** Small colored pill that renders an entity status in Arabic.
- **Anatomy & variants:** Rounded-full pill (`px-2.5 py-0.5`, 12px semibold, nowrap). A large status→color map (green for success/active/completed/approved/posted/paid, amber for pending/partial/partially_paid, blue for draft/open/in-progress, red for cancelled/rejected/critical/expired/overdue, gray for inactive/closed/archived, plus violet, indigo, sky, orange, yellow, purple, teal, slate, cyan, pink for domain-specific states), each with a dark-mode tint. Unknown statuses fall back to the gray "inactive" look and render a warning icon + the raw token isolated in LTR; in dev it also logs a warning.
- **Props/options that change the UI:** status token, classes.
- **Used by:** DocumentList, DocumentChain, and most table pages.
- **RTL/design notes:** Arabic labels live in a separate label map (e.g. "تم الاستلام", "تسليم جزئي", "إرجاع للمورد"); the fallback isolates Latin tokens so bidi does not scramble them.

### ScanButton (`src/components/ux/ScanButton.tsx`)
- **Type:** field (utility action).
- **Purpose:** Optional barcode/QR scan button with an always-available manual entry fallback.
- **Anatomy & variants:** Small outlined button labelled "مسح" or "جارٍ المسح…" while active, with a muted helper line below for problems. Distinct messages for: unsupported browser ("المسح الضوئي غير مدعوم في هذا المتصفح. أدخل القيمة يدوياً."), denied camera ("تم رفض إذن الكاميرا…"), no code captured ("لم يتم التقاط أي رمز. أدخل القيمة يدوياً."), scanner start failure. Falls back to a manual prompt ("أدخل القيمة الممسوحة (الإدخال اليدوي متاح دائماً):").
- **Props/options that change the UI:** scan callback, button label.
- **Used by:** scanning-enabled forms.
- **RTL/design notes:** Helper text is muted small Arabic; the button is disabled while scanning.

### ProgressiveDisclosure (`src/components/ux/ProgressiveDisclosure.tsx`)
- **Type:** feedback (disclosure).
- **Purpose:** Collapsible "advanced options" section plus related disclosure helpers.
- **Anatomy & variants:** Four exports: (1) disclosure card — bordered clickable header with truncating label (default "خيارات متقدمة") and rotating chevron, body with a top border when open; (2) FormSection — a fieldset with a legend heading; (3) AdvancedToggle — disclosure with a caller label; (4) CollapsibleCard — bordered card with optional icon, title, arbitrary header actions and chevron; default open for cards, closed for disclosures.
- **Props/options that change the UI:** label/title, default open, classes, trigger classes, children, icon, actions.
- **Used by:** long create forms (BOMs, orders, settings).
- **RTL/design notes:** Header uses logical `text-start`; long Arabic labels truncate rather than push the chevron off the card.

### ContextualError (`src/components/ux/ContextualError.tsx`)
- **Type:** feedback.
- **Purpose:** Rich error panel plus a family of inline message components (error, field error, validation summary, success, info, warning).
- **Anatomy & variants:** ContextualError: bordered tinted panel with an icon chosen by category (amber triangle for validation, red alert for permission/generic, blue info for state), bold message, mono code chip, collapsible "تفاصيل الخطأ" JSON block, optional "دليل المساعدة" link, "إعادة المحاولة" primary button when recoverable, and "إغلاق" link. InlineError: compact red strip with message + code chip. FieldError: small red line. ValidationError: list of "field:" + Arabic-comma-joined messages. Success (green), Info (blue) and Warning (amber) message strips each with an icon, message and dismiss link "إغلاق".
- **Props/options that change the UI:** error (Error, context object or string), retry handler, dismiss handler, show-details flag, classes; message/code for inline variants; field→messages map; message and dismiss for the colored strips.
- **Used by:** pages and forms that need richer error presentation than a toast.
- **RTL/design notes:** All variants have dark-mode pairs; Latin field names are isolated as `bdi dir="ltr"` including the colon, and lists are joined with the Arabic comma "،".

### BidiText (`src/components/ux/BidiText.tsx`)
- **Type:** feedback (text utility).
- **Purpose:** Renders mixed Arabic/Latin text with machine tokens isolated so identifiers keep their order inside an RTL sentence.
- **Anatomy & variants:** Plain text when nothing looks like a machine token; otherwise the string is split into runs where code-like tokens (e.g. `PO-000002`) are wrapped in LTR isolates and Arabic prose is left as fragments. Visible text is unchanged.
- **Props/options that change the UI:** the text string.
- **Used by:** SelectField option rows (label, code, secondary line).
- **RTL/design notes:** Prevents a count like "١٠ أصناف" from attaching to the wrong token next to a Latin code.

### icons.tsx (`src/components/ux/icons.tsx`)
- **Type:** design token (icon set).
- **Purpose:** Hand-written inline SVG icon library (Lucide-style 24×24 stroke icons) so no icon font or external package is needed.
- **Anatomy & variants:** ~55 exports: chevrons (down/right/left/up), plus, minus, search, filter, settings, eye, edit, trash, check, x, alert circle, info, loader (spinning), arrows (right/left), home, user, package, truck, factory, receipt, shopping cart, shield, wrench, book open, layout dashboard, users, archive, map pin, file text, help circle, bar chart, credit card, alert triangle, check circle, x circle, menu, moon, sun, bell, refresh, download, upload, clock, calendar, dollar sign, git branch, share, external link, lock, unlock. Each is a function component taking an optional size/color class (default `h-4 w-4`), inheriting `currentColor`, stroke width 2, round caps/joins, and `aria-hidden`.
- **Props/options that change the UI:** CSS class (size and color).
- **Used by:** ProgressiveDisclosure, ContextualError, nav and pages.
- **RTL/design notes:** Directional icons (arrows, chevrons) are not auto-mirrored; consumers flip them where needed.

### DocumentPrintDialog (`src/lib/document/DocumentPrintDialog.tsx`)
- **Type:** dialog (print).
- **Purpose:** Print preview for a governed (already audited) business document rendered from the canonical document model.
- **Anatomy & variants:** Same shell as DocPrintDialog: `z-[100]` overlay, A4-width white sheet, toolbar with "{title} — معاينة الطباعة" and "طباعة" / "إغلاق" buttons hidden when printing, then the DocumentPrintSheet. Escape closes; the app chrome is hidden while printing is open.
- **Props/options that change the UI:** open, close handler, canonical model, document identity.
- **Used by:** DocumentExportMenu (print choice).
- **RTL/design notes:** Sheet is RTL; print styles come from index.css named pages.

### DocumentPrintSheet (`src/lib/document/DocumentPrintSheet.tsx`)
- **Type:** document widget (print sheet).
- **Purpose:** The formal corporate print layout of a canonical document model: letterhead, title, facts, table, totals, and an audit-proof footer.
- **Anatomy & variants:** Ordered sections: (1) letterhead with company name (largest), detail lines, contact block in the opposite corner, strong rule; (2) centered title and subtitle; (3) centered "facts" strip (label above value, bordered top/bottom); (4) data table with gray header band, alternating row tint, right-aligned header cells, per-cell alignment (start/center/end), numeric cells isolated LTR, a bold totals row with a heavy top rule; empty message "لا توجد بيانات لعرضها"; (5) footer: "✓" status line, export id and full SHA-256 in mono, a legal note, and a 64px QR code with "امسح الرمز للتحقق". Paper orientation follows the model (portrait/landscape) via named print pages.
- **Props/options that change the UI:** document model (title, subtitle, columns, rows, totals, orientation), identity (company info, export id, hash).
- **Used by:** DocumentPrintDialog.
- **RTL/design notes:** Explicit `dir="rtl"`, IBM Plex Sans Arabic, logical `text-start`/`text-end` utilities, and `<bdi dir="ltr">` around every numeric or Latin value (a minus sign would otherwise detach from the amount).

### PageTransition (`src/components/motion/PageTransition.tsx`)
- **Type:** layout (motion).
- **Purpose:** Fade transition wrapper for route content.
- **Anatomy & variants:** Opacity-only tween (0 → 1, 250ms, ease-out curve) on enter and exit; deliberately no vertical movement.
- **Props/options that change the UI:** children only.
- **Used by:** route outlet in the app shell.
- **RTL/design notes:** No transform, so portalled popovers from inside the page are not trapped under a stacking context.

### Design tokens (`src/index.css`) + document root (`index.html`)
- **Type:** design token.
- **Purpose:** Defines the ELHAMD ERP design system (derived from a Stitch mockup set) as Tailwind v4 theme variables, plus RTL typography and print rules; `index.html` sets the document language/direction and the pre-paint theme.
- **Anatomy & variants:**
  - **Color:** light theme (background `#f7f8fa`, foreground `#1a1c23`, card white, primary `#6d08e6` purple, ring `#863bff`, muted `#f1f3f7`, muted text `#4a4e5a`, border/input `#d3d7e2`, destructive `#ba1a1a`, sidebar white) and dark theme (background `#111318`, card `#171a21`, popover `#1e222b`, primary `#d3bbff` lilac with dark-purple foreground, destructive `#ffb4ab`, border `#323746`, sidebar `#0c0e12`). Additional Stitch surface ramp (surface, surface-dim … container-highest, on-surface, outline), brand purple/cyan, tertiary orange, and semantic success/warning/info/error families each with container and on-colors.
  - **Type scale:** display-lg 36/44 bold, headline-lg 24/34 bold, headline-md 20/28 semibold, title-lg 18/26, title-md 16/24, body-lg 15/24, body-md 14/22, body-sm 13/20, label-lg 14/20 semibold, label-md/sm 12/16 semibold, mono-md 13/20, mono-sm 12/16.
  - **Radius:** base `--radius` 0.75rem (12px), with xs 6px, sm 8px, md 10px, lg 12px, xl 16px.
  - **Shadows:** five very soft levels (xs … xl), keeping cards flat and border-led.
  - **Base styles:** 16px root font, antialiased, Arabic-friendly line-height 1.85 (paragraphs 1.9, headings 1.35), `letter-spacing: normal` (cursive Arabic must not be tracked), ligatures/kerning on, pretty text wrapping.
  - **RTL:** `html[dir="rtl"]` sets RTL direction and right text alignment (LTR variant aligns left); `index.html` is `lang="ar" dir="rtl"`.
  - **Print:** hides the app while a print document is open, neutralizes shadows/tables, defines named A4 portrait/landscape pages with 12/10/14/10 mm margins, repeats table headers on each page and avoids splitting rows.
  - **Extras:** subtle sidebar noise texture and a purple→cyan gradient wash for dashboard/auth headers.
- **Props/options that change the UI:** theme class (`dark` on the root element, persisted under `elhamd-erp-theme` and applied before first paint by an inline script), document direction attribute.
- **Used by:** the whole application.
- **RTL/design notes:** Arabic-first, logical-property-first layout; both themes are fully specified rather than an inverted palette.

### Design foundation

- **Fonts:** IBM Plex Sans Arabic (primary, self-hosted from `public/fonts`), Noto Sans Arabic fallback, then system UI fonts; Source Code Pro for monospace/identifiers; the print sheet pins IBM Plex Sans Arabic explicitly.
- **Color & theme:** purple-forward brand (`#6d08e6` primary in light, lilac `#d3bbff` in dark) on a cool near-white / near-black neutral ramp from the Stitch surface scale, plus brand cyan accents and full semantic families (success green, warning amber, info blue, error red) each with container/on-container pairs. Every component ships explicit dark variants. Cards are white/near-black with thin borders and whisper-soft shadows rather than heavy elevation.
- **Spacing & radius:** 4px-based spacing with generous 16px cell/page padding; radii 6/8/10/12/16px (default 12px) plus fully rounded pills and circular icon buttons; control heights are standardized at 36px (toolbar controls) and 40px (form fields and dialog buttons), with 44px minimum touch targets for menu items and primary page buttons.
- **RTL direction:** Arabic-first RTL throughout (`lang="ar" dir="rtl"`); components use logical properties (`ps/pe`, `start/end`, `border-s`, `text-start`) rather than physical left/right; icons that imply direction are explicitly mirrored where needed; Latin identifiers, numbers, export ids and hashes are isolated in `<bdi dir="ltr">` so bidi reordering never detaches them from their labels; mixed text is split into runs by the BidiText utility.
- **Breakpoints:** standard Tailwind scale, with the app's real thresholds being `sm` (640px) for two-column toolbars/headers and `md` (768px) for the mobile card list → table switch; layouts are explicitly hardened down to a 320px viewport.
- **Icon set:** a custom inline SVG set (`src/components/ux/icons.tsx`) of Lucide-style 24×24, 2px-stroke, `currentColor` icons (~55 glyphs) plus per-component inline icons; no icon font dependency.
- **Visual language:** dense but breathable enterprise ERP for a factory floor — Arabic-first, table-centric (sortable, sticky action columns, carded tables, skeletons instead of spinners for grids), bordered flat surfaces, pill status badges with a large semantic color vocabulary, modal-heavy workflows (dialogs, drawers, print sheets) with strict focus trapping and a shared modal stack, consistent empty/error/loading states, toast-based feedback with de-duplication, and print-ready governed documents carrying verification QR codes and audit hashes.
