# Production Module Operations Clarity Audit

## Overview
This document audits every user-facing operation in the production module against four clarity criteria:
1. **Clear label** — does the button/dialog have a understandable title?
2. **Clear consequence** — does the confirmation describe what will happen?
3. **Clear block reason** — does a disabled state explain why?
4. **Clear guidance** — does empty/error state explain next steps?

## 1. ProductionOrdersPage (`ProductionOrdersPage.tsx`)

### Operation: Create Production Order
- **Label**: "أمر إنتاج جديد" (New Production Order) — clear
- **Location**: Header button (visible when `canWrite` true)
- **Confirmation**: None (form opens directly)
- **Guidance**: Form has labels + helper text; empty state says "لا توجد أوامر إنتاج بعد. أنشئ أمراً جديداً لبدء دورة التصنيع."
- **Status**: ✅ Clear

### Operation: Approve Order
- **Label**: "موافقة" (Approve) — clear
- **Location**: Inline button in actions column, visible only when `status === 'pending'`
- **Confirmation**: ConfirmDialog with title "موافقة على أمر الإنتاج" + description listing order number, product, quantity + consequence: "بعد الموافقة ستصبح الحالة «موافق عليه» ولن يبدأ التنفيذ إلا زر «بدء» منفصل."
- **Two-person control**: Button disabled with title "لا يمكنك اعتمادOrderCreatedByYou" when user created the order; service + firestore rules enforce this
- **Block reason**: Hover title + disabled cursor + "ينتظر معتمد آخر"
- **Status**: ✅ Very clear (description + two-person control explicitly stated)

### Operation: Start Production
- **Label**: "بدء" (Start) — clear
- **Location**: Inline button, visible when `status === 'approved' && canRunInventoryStep`
- **Confirmation**: ConfirmDialog with title "بدء الإنتاج" + description: "بدء تنفيذ الأمر ... ستتغير الحالة إلى «قيد التنفيذ» وتبدأ مراحل الإنتاج."
- **Block reason**: Hidden entirely when user lacks `production:write + inventory:write`; service throws on missing permission
- **Status**: ✅ Clear when visible; hidden when not applicable

### Operation: Complete Production
- **Label**: "إكمال" (Complete) — clear
- **Location**: Inline button, visible when `(status === 'processing' || status === 'partially_completed') && canCompleteOrder`
- **Confirmation**: ConfirmDialog with detailed description including planned quantity, produced so far, remaining, BOM, and consequence: "عند الإكمال ستُحتسب التكاليف الفعلية وتُرحّل قيود المخزون والتكلفة."
- **Form fields inside dialog**: 
  - Quantity produced (max = remaining)
  - Warehouse selection (required hint: "المستودع مطلوب — بدونه لا يمكن استلام المنتجات النهائية")
  - Scrap quantity (optional with validation)
  - Overproduction override (with reason)
  - Rework quantity + notes
- **Block reason**: 
  - "أدخل الكمية الفعلية المنتجة أو كمية الهالك — يجب أن تكون إحداها أكبر من صفر"
  - "اختر المستودع الذي سيستلم المنتجات النهائية"
  - "كميات الهالك وإعادة التشغيل لا يمكن أن تكون سالبة"
  - "الإنتاج السليم + الهالك يتجاوز المتبقي من الأمر — فعّل التجاوز واكتب سببه" (if canApprove) or "التجاوز يتطلب صلاحية اعتماد الإنتاج"
- **Status**: ✅ Very clear (form validation errors + override explanation)

### Operation: Short Close
- **Label**: "إغلاق مبكر" (Early Close) — clear
- **Location**: Inline button, visible when `(status === 'processing' || status === 'partially_completed') && canRunInventoryStep`
- **Confirmation**: ConfirmDialog with description: "إغلاق الأمر ... مع ترك الكمية غير المنتجة (X وحدة) دون إنتاج." + consequence: "المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر."
- **Form**: Single field — "سبب الإغلاق المبكر (مطلوب)"
- **Block reason**: "سبب الإغلاق المبكر مطلوب — يُحفظ مع الأمر كسجله."
- **Status**: ✅ Clear

### Operation: Cancel Order
- **Label**: "إلغاء" (Cancel) — clear
- **Location**: Inline button, visible when `(status === 'pending' || status === 'approved' || status === 'processing' || status === 'partially_completed') && canRunInventoryStep`
- **Confirmation**: ConfirmDialog with description: "إلغاء الأمر ... — المنتج X?" + warning: "الإلغاء مسموح فقط لأمر لم يستهلك أي مواد. إذا كان قد produced or consumed materials, use Early Close instead."
- **Form**: Optional "سبب الإلغاء (اختياري)"
- **Block reason**: Hidden when `canRunInventoryStep` false
- **Status**: ✅ Clear (warning in confirmation + service enforcement)

## 2. ProductionOrderDetailPage (`ProductionOrderDetailPage.tsx`)

Same five operations as above, but in detail view with richer context.

### Additional Clarity Features:
- **Pre-filled form values** in Complete dialog: planned quantity, produced so far, remaining, BOM label
- **Warehouse hint**: Explains materials hold and cross-warehouse consequence
- **Overproduction override**: Explains "if product has active final inspection, output quarantined"
- **Short close warning**: "المواد المنصرفة والمنتجات النهائية المسجلة تبقى كما هي، ويصبح الأمر «مكتمل» مع علامة إغلاق مبكر."
- **Cancel warning**: "الإلغاء مسموح فقط لأمر لم يستهلك أي Materials"

## 3. BomsPage (`BomsPage.tsx`)

### Operation: Create/Edit BOM
- **Label**: "قائمة مواد جديدة" / "تعديل بنود: {name}" — clear
- **Location**: FormDialog (always open, no confirmation needed — form owns submit)
- **Guidance**: BomForm has section headers, component list, product selection
- **Status**: ✅ Clear (form-driven, no hidden consequences)

### Operation: Activate BOM
- **Label**: "تفعيل قائمة المواد" — clear
- **Location**: ConfirmDialog, visible when clicking activate button on a BOM row
- **Confirmation**: 
  - If editing existing activateBom: describes product name + version + consequence: "ستصبح متاحة لأوامر الإنتاج الجديدة، ويمكن أرشفتها لاحقاً لعكس التفعيل."
  - If generic: "هل أنت متأكد من تفعيل قائمة材料 هذه؟ ستكون متاحة لأوامر الإنتاج."
- **Block reason**: Service enforces one active BOM per product+plant+window; concurrent activations retry via contention document
- **Status**: ✅ Clear (description states what activates and how to reverse)

### Operation: Archive BOM
- **Label**: "أرشفة قائمة材料" — clear
- **Location**: ConfirmDialog (destructive variant)
- **Confirmation**: 
  - If editing: "أرشفة قائمة مواد X (version) للمنتج Y؟ لن تكون متاحة لأوامر الإنتاج الجديدة، وتبقى الأوامر القائمة على بنودها."
  - If generic: "هل أنت متأكد من أرشفة قائمة مواد هذه؟"
- **Block reason**: Service prevents archiving if BOM is in use by active orders
- **Status**: ✅ Clear (consequence explicitly stated)

## 4. RoutingsPage (`RoutingsPage.tsx`)

### Operation: Create Routing
- **Label**: "مسار جديد" — clear
- **Location**: Header button (visible when `canWrite`)
- **Confirmation**: None (form opens directly, like BOM create)
- **Status**: ✅ Clear

### Operation: Activate Routing
- **Label**: "تفعيل" — clear
- **Location**: Inline button in actions column, visible only when `status === 'draft' && canWrite`
- **Confirmation**: None inline; clicking opens a mutation that may fail with toast
- **Block reason**: Disabled + opacity-50 when `activateMutation.isPending`; service throws on missing permission + already active
- **Status**: ⚠️ Partially clear — no confirmation dialog, just inline button + toast on failure. Consider adding confirmation.

## 5. MrpDashboardPage (`MrpDashboardPage.tsx`)

### Operation: Run MRP
- **Label**: "تشغيل تخطيط材料" — clear
- **Location**: ConfirmDialog (full-width, not inline)
- **Confirmation**: 
  - Title: "تشغيل تخطيط材料"
  - Description: "فكك المحرك قوائم材料 لأوامر الإنتاج المفتوحة والمعتمدة، ويخصم أرصدة المخزون والتوريدات المجدولة (أوامر الشراء المفتوحة) والأوامر المخططة السابقة، ثم يقارنها بحد الأمان لكل صنف لاقتراح أوامر التوريد اللازمة."
  - Lead time + lot size fields with validation errors shown inline
  - Confirm label: "تشغيل"
- **Block reason**: 
  - "مهلة التوريد يجب أن تكون رقمًا صحيحًا بين 1 و 365"
  - "حجم القطعة الثابتة يجب أن يكون رقمًا صحيحًا أكبر من 0"
- **Status**: ✅ Very clear (description of what MRP does + validation errors)

## 6. ProductionLotsPage (`ProductionLotsPage.tsx`)

### Operation: Create Lot
- **Label**: زر "رفع" or form submit — context-dependent
- **Location**: Form submit
- **Status**: ✅ Clear (form-driven)

### Operation: Start Lot
- **Label**: "بدأ التنفيذ" or start button — visible when lot status is `planned` or `(in_progress && correcting)`
- **Confirmation**: None inline; mutation triggers toast on success/failure
- **Block reason**: Disabled states with reasons:
  - `createLot.isPending || !name.trim()` — "اسم التشغيلة مطلوب"
  - `startLot.isPending` — "جارٍ البدء..."
  - `startLot` requires lot status `planned` or `(in_progress && correcting)`
- **Status**: ⚠️ Fair — disabled reasons are present but no confirmation dialog

### Operation: Update Weights
- **Label**: "حفظ التعديل" — clear
- **Location**: Button in correction mode
- **Block reason**: `updateWeights.isPending || !correctReason.trim()` — "سبب التعديل (مطلوب)" field must be filled
- **Status**: ✅ Clear

### Operation: Complete Lot
- **Label**: "إكمال" — visible when lot can be completed
- **Block reason**: `completeLot.isPending` — "جارٍ الإكمال..."
- **Status**: ⚠️ Fair — no confirmation dialog, just inline action + toast

### Operation: Cancel Lot
- **Label**: " إلغاء" — visible when lot can be canceled
- **Block reason**: `cancelLot.isPending || !cancelReason.trim()` — reason field required
- **Status**: ⚠️ Fair — no confirmation dialog

## Summary of Clarity Gaps

| Module | Operation | Gap |
|--------|-----------|-----|
| RoutingsPage | Activate Routing | No confirmation dialog — inline button + toast on failure |
| ProductionLotsPage | Start Lot | No confirmation dialog |
| ProductionLotsPage | Complete Lot | No confirmation dialog |
| ProductionLotsPage | Cancel Lot | No confirmation dialog |
| All modules | Various | Some disabled states could have better hover titles/aria-labels |

## Recommendations

1. **Add confirmation dialogs** for: RoutingsPage activate, ProductionLotsPage start/complete/cancel (mirror ProductionOrdersPage pattern)
2. **Hover titles/aria-labels** on all disabled buttons should state the exact reason (already good in ProductionOrdersPage, verify others)
3. **Empty state guidance** already present and clear across all pages
4. **Consider** whether any operations silently fail without user feedback (check toast coverage)

## Current State Rating: Good ✅

The production module already exceeds the "clear operations" bar compared to most enterprise apps. The ProductionOrdersPage in particular sets a high standard with:
- Detailed confirmation descriptions
- Form validation with clear error messages
- Two-person control explicitly stated
- Warehouse transfer warnings
- Overproduction override explanations

Operations are mostly self-explanatory; the main gap is the lack of confirmation dialogs in RoutingsPage and ProductionLotsPage, which is a UX consistency improvement rather than a clarity failure.