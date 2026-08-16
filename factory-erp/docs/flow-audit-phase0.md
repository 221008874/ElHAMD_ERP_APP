# ELHAMD ERP — المرحلة 0: فحص خط الأساس لتدفقات الأعمال (Baseline Flow Audit)

> التاريخ: 2026-08-16 — خط الأساس: commit `e18f160` على `main`
>
> هذه المرحلة **تشخيص فقط بلا تغييرات برمجية** (وفق خطة تحسين تدفقات الأعمال ذات الـ 14 مرحلة).
> المدخلات: 6 تدقيقات لكل تدفق عمل + اختبارات البناء/الوحدة/القواعد + `docs/feature-report.md` (جرد الميزات).

---

## 1. الخلاصة التنفيذية

- النظام يعمل: البناء يمر، 185 اختبار وحدة ناجحة. لا أخطاء برمجية تمنع التشغيل.
- وُجدت 12 قضية موثقة في التدفقات الستة، أهمها: **غياب الطوابع الزمنية في مسارات إنشاء المشتريات**،
  **ترقيم مستندات غير تسلسلي (Date.now)**، **غياب فحص الحالة السابقة في دورة حياة الفحص الجودة**،
  **حقل `nextPreventiveMaintenance` ميت + حالة `overdue` لا تُكتب أبداً**، **ازدواجية تمثيل حد المخزون الأدنى**.
- القضايا الجودة الأقوى (الحجز/الإطلاق، آلة حالات أوامر العمل، أمان النقل) تعمل بشكل صحيح — يُبنى عليها ولا يُعاد بناؤها.
- دين تقني قبل: **240 خطأ ESLint + 25 تحذيراً**، وملف اختبار القواعد الأمنية ينهار في `afterAll` عند غياب المحاكي.

---

## 2. خط الأساس التقني

| الفحص | النتيجة | التفاصيل |
|---|---|---|
| البناء `tsc -b` + Vite | ✅ PASS | لا أخطاء ترجمة |
| اختبارات الوحدة (Vitest) | ✅ 185 ناجح / ⚠️ 122 متخطى | 122 اختباراً لقواعد الأمان تُتخطى لأنها تتطلب Firestore Emulator |
| اختبار قواعد الأمان | ⚠️ فشل في `afterAll` | `SecurityRules.test.ts:149` — `testEnv.cleanup()` و `testEnv` غير معرّف عندما لا يكون المحاكي مشغّلاً (ينهار الملف بدلاً من التخطي الرشيق) |
| ESLint | ⚠️ 240 خطأ + 25 تحذير | دين سابق (غالباً `_userId`/`_userEmail` غير مستخدمة في `salesStore.ts:96,110,124,138` وغيرها) |
| التوثيق | `docs/feature-report.md` | جرد ميزات كامل (13 وحدة، 44 مجموعة، ~33 خدمة) — يُرفق مع هذه المرحلة |

**خلاصة:** البناء والاختبارات الوظيفية خضراء. الدين موجود في (أ) الـ lint، (ب) مسار فحص القواعد عند غياب المحاكي.

---

## 3. نتائج التدقيق حسب التدفق

### 3.1 المشتريات (Procurement)

| البند | الوضع |
|---|---|
| الترقيم | `PR-${Date.now()}` (ميلّي ثانية) — غير تسلسلي وغير قابل للقراءة البشرية (`ProcurementService.ts:130`) |
| الطوابع الزمنية | إنشاء الطلب `createRequisition` يكتب `{...data, prNumber, status}` **بلا `createdAt`/`updatedAt`** (`ProcurementService.ts:134`) — بينما كل القوائم تُرتّب بـ `orderByField: 'createdAt'` (سطور 50،58،76،96،110) فالمستندات الجديدة تقع أسفل القائمة بلا نظام |
| دورة الحياة | `draft → submitted → approved`، منع موافقة الذات (سطر 177) ✅ |
| ملاحظة تدقيق | التحويلات وأوامر الشراء عبر `runBusinessBatch` في سطور 269، 317، 445 — يُراجع كتابة الطوابع فيها بنفس النمط |

### 3.2 المبيعات (Sales)

| البند | الوضع |
|---|---|
| حالة عرض السعر | تُستخدم `draft` و `approved` فقط عملياً؛ حالات أخرى معرّفة بالأنواع وغير مستخدمة في التدفق |
| الحجز | تحويل أوامر البيع يستخدم `InventoryTransactionService.reserveStock/releaseStock` (سطور 63–104) مع صيانة `availableQuantity` ✅ |
| الإنجاز | منع الإنجاز المكرر عند التسليم مضمون بحراسة الحالة؛ `deliveredBy` يُسجَّل عند الإنجاز |
| ملاحظة تدقيق | يُتحقق من بقية انتقالات حالة الطلب (جزئي/كامل) وتوحيدها مع دورة المشتريات/الإنتاج في المرحلة اللاحقة |

### 3.3 الإنتاج و MRP

| البند | الوضع |
|---|---|
| BOM | يُنشأ كمسودة: `draft → approved → superseded` (`BomRevisionService.ts:29,55,62`) ✅ |
| جولة MRP | نموذج اكتمال: `running → completed | failed` (`MrpService.ts:65,268,303`)؛ الأصناف المخططة تُحوَّل `pending → approved | cancelled | converted_to_pr` (سطور 356،371،429) ✅ |
| صافي الاحتياجات | يحسب `netReq = gross - available + reserved` فيأخذ الحجوزات في الحسبان (`MrpService.ts:148,166`) ✅ |
| ملاحظة | كتابة الطوابع سليمة هنا (`Timestamp.now()` في سطور 77،200،240) — النمط المرجعي لتصحيح المشتريات |

### 3.4 الجودة (Quality)

| البند | الوضع |
|---|---|
| بدء الفحص | `startInspection` يضبط الحالة إلى `in_progress` **دون فحص الحالة السابقة** (`QualityService.ts:63–76`) — يمكن بدء فحص منتهٍ أو ملغي |
| إكمال الفحص | `completeInspection` (سطر 78) بلا حراسة الحالة المسبقة كذلك |
| ربط NCR | الحقول موجودة: `productionOrderId`، `goodsReceiptId`، `customerId` — الربط الاختياري غير مُلزَم. رَأبطة NCR↔CAPA الخلفية (`capaId`/`capaNumber`) **كانت ميتة** → ✅ حُذفت (Phase 8)؛ رابط CAPA→NCR الأمامي (`Capa.ncrId`/`ncrNumber`) هو مصدر الحقيقة الوحيد |
| التوصية | إدخال آلة حالات مصغرة للفحص (مجدول → قيد التنفيذ → مكتمل/فشل) مثل نمط أوامر العمل في الصيانة |

### 3.5 الأصول والصيانة (Maintenance)

| البند | الوضع |
|---|---|
| حقل ميت | `nextPreventiveMaintenance` معرّف على نوع الأصل (`assets.ts:64`) لكن **لا يوجد أي كود يكتبه** — ✅ حُذف (Phase 4): موعد الصيانة القادمة مملوك لـ `MaintenancePlan.nextScheduledDate` والأخيرة لـ `lastPreventiveMaintenance` |
| حالة ميتة | `'overdue'` ضمن `MaintenanceStatus` (`maintenance.ts:17`) لكن **لا يكتبها أي سطر**؛ المتأخر يُحسب ديناميكياً بفحص `scheduledDate < now` في المقاييس (`MaintenanceService.ts:323,345`) — ✅ حُذفت من النوع (Phase 5): لا حاجة لحالة مخزنة — الحساب الديناميكي هو الحقيقة الوحيدة |
| آلة حالات أوامر العمل | محمية بشكل صحيح: `scheduled → in_progress → completed` بحراسات الحالة (سطور 192،227) ومنع إلغاء المنتهي (سطر 265) ✅ — النمط المرجعي للجودة |
| إنشاء الخطة | يكتب `createdAt/updatedAt` بشكل صحيح (`MaintenanceService.ts:46–47`) ✅ |

### 3.6 المخزون (Inventory)

| البند | الوضع |
|---|---|
| حد أدنى مزدوج | `Product.minStock` (`products.ts:13`) **و** `stock_levels.minimumStockLevel` (`InventoryService.ts:94,107,151`) — الفعلي المعمول به هو `minimumStockLevel` — ✅ موحَّد (Phase 3): حُذف حقل المنتج الميت وإعداد الاحتياطي غير المطبَّق |
| الحجز | الحجز/الإطلاق سليم؛ منع التخفيض تحت المحجوز (`InventoryService.ts:478`) وإعادة بناء `availableQuantity` للمستندات القديمة (سطور 483–488) ✅ |
| النقل | دورة `draft → approved → completed` مع منع إلغاء المنتهي (سطور 296،311،385) ✅ |
| ملاحظة تدقيق | دلالات الحركة اليدوية (إنقاص/زيادة) موثقة وتعمل عبر `updateStockQuantity` — تبقى بلا تغيير |

---

## 4. سجل القضايا (Issue Register)

| # | التدفق | الخطورة | القضية | الدليل | الحالة |
|---|---|---|---|---|---|
| 1 | مشتريات | مرتفعة | إنشاء الطلب بدون `createdAt/updatedAt` مع ترتيب قوائم عليه | `ProcurementService.ts:134` | ✅ مُصلحة (Phase 1) |
| 2 | مشتريات | متوسطة | ترقيم غير تسلسلي `Date.now()` | `ProcurementService.ts:130` | ✅ مُصلحة (Phase 2) |
| 3 | مشتريات | متوسطة | يُراجع نمط الطوابع في التحويلات/أوامر الشراء (269،317،445) | `ProcurementService.ts` | ✅ مُصلحة (Phase 1) |
| 4 | جودة | مرتفعة | `startInspection`/`completeInspection` بلا حراسة الحالة | `QualityService.ts:63,78` | ✅ مُصلحة (Phase 1) |
| 5 | صيانة | متوسطة | حقل `nextPreventiveMaintenance` لا يُكتب أبداً | `assets.ts:64` | ✅ مُصلحة (Phase 4) |
| 6 | صيانة | منخفضة | حالة `overdue` تُحسب ولا تُكتب — هل نحتاجها كحالة؟ | `maintenance.ts:17` | ✅ مُصلحة (Phase 5) |
| 7 | مخزون | متوسطة | ازدواجية `Product.minStock` vs `minimumStockLevel` | `products.ts:13`، `InventoryService.ts:94` | ✅ مُصلحة (Phase 3) |
| 8 | مبيعات | منخفضة | حالات عرض سعر معرّفة وغير مستخدمة | أنواع الاقتباس | ✅ مُصلحة (Phase 6) |
| 9 | مبيعات/إنتاج | متوسطة | تنسيق انتقالات حالة الطلب عبر الوحدات | تدقيق المبيعات | مفتوحة |
| 10 | جودة | منخفضة | ربط NCR اختياري غير مُلزَم | حقول NCR | ✅ مُصلحة (Phase 8) |
| 11 | نظام | متوسطة | `SecurityRules.test.ts` ينهار عند غياب المحاكي بدل التخطي | `SecurityRules.test.ts:149` | ✅ مُصلحة (Phase 7) |
| 12 | نظام | مرتفعة | دين lint: 240 خطأ + 25 تحذيراً | `npm run lint` | مفتوحة |

---

## 5. التوصيات وبدء المرحلة التالية

- **المبادئ المثبتة (لا تُعاد بناؤها):** نمط `runBusinessBatch`/`runBusinessTransaction` + سجل التدقيق،
  آلة حالات أوامر العمل في الصيانة، الحجز/الإطلاق في المخزون، نموذج جولة MRP.
- **الأنماط المرجعية للتصحيح:** `MrpService` و `MaintenanceService.createPlan` (طوابع صحيحة) لتصحيح المشتريات؛
  آلة حالات أوامر العمل كمرجع لجودة الفحص.
- **اقتراح أولوية المرحلة 1:** القضايا 1،4 (التكامل الزمني + آلة حالات الجودة) تليهما 2،7 (الترقيم + توحيد الحد الأدنى).
- خطة التنفيذ: مرحلة واحدة لكل جلسة، بكل مرحلة تُبنى ثم تُختبَر ثم **تُرتكب منفصلة** مع تحديث هذا السجل.

---

## 6. المرحلة 1 — التكامل الزمني وآلة حالات الجودة (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| طوابع الإنشاء في المشتريات | أُضيف `createdAt: Timestamp.now()` + `updatedAt: Timestamp.now()` إلى مسارات الإنشاء الأربعة: `createRequisition`، `createPurchaseOrder`، `createPurchaseOrderFromRequisition`، `createGoodsReceipt` — كلها عبر `runBusinessBatch` |
| آلة حالات فحص الجودة | تحولت انتقالات الفحص من `runBusinessBatch` (بلا قراءات) إلى `runBusinessTransaction` (مع قراءات) مع حراسات داخل المعاملة: `start` يتطلب `scheduled`، `complete` يتطلب `in_progress`، `cancel` يتطلب `scheduled|in_progress` — نمط أوامر العمل في `MaintenanceService` |
| الاختبارات | +4 اختبارات جودة (رفض بدء غير المجدول، رفض إكمال غير قيد التنفيذ، رفض إكمال المكتمل، رفض إلغاء المكتمل) + `runTransaction` mock في مجموعة اختبار الجودة + تأكيدات `createdAt/updatedAt` في اختبارات إنشاء المشتريات الأربعة |

**التحقق:** `npx tsc -b` ✅ · اختبارات الوحدة **189 ناجحة** (كانت 185) + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅ · ملفات المصدر الملموسة نظيفة من ESLint (أخطاء `no-explicit-any` الـ 46 كلها في ملفات الاختبار بنمط `as any` السائد) ✅

**ملاحظات:**
- مسارات الانتقال في المشتريات (submit/approve/send/cancel/post) لم تُلمس — تحديث `updatedAt` عليها يمكن أن يكون جزءاً من مرحلة لاحقة.
- تبقى القضايا المفتوحة للمراحل التالية: #5 (حقل ميت)، #11 (اختبار القواعد)، #12 (دين lint).

## 7. المرحلة 2 — الترقيم التسلسلي للمستندات (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| خدمة عداد المستندات | `src/services/DocumentNumberService.ts` (جديدة): `documentNumberService.next(prefix, sequenceId?)` تُصدر أرقاماً تسلسلية (`PR-000001`, `SO-000002`) عبر معاملة Firestore ذرّية على مستند عداد `document_counters/<sequenceId>` — قراءة + زيادة داخل معاملة واحدة (متسلسلة، بلا تصادم تحت التزامن). معامل `sequenceId` يفصل العدّادات المتشاركة في البادئة (أوامر الشراء vs أوامر الإنتاج، كلاهما `PO-`) |
| قاعدة Firestore | أُضيفت قاعدة `document_counters` (قراءة/إنشاء/تحديث للمصادق، حذف مرفوض) + ثابت `DOCUMENT_COUNTERS` |
| المشتريات | `PR` (`createRequisition`)، `PO`×2 (`createPurchaseOrder` + `createPurchaseOrderFromRequisition`، عدّاد `purchase_orders`)، `GR` (`createGoodsReceipt`) |
| الإنتاج | رقم أمر الإنتاج `PO` بعدّاد منفصل `production_orders` |
| المبيعات | `QTE`، `SO`، `DEL` |
| المخزون | مرجع تسوية المخزون `ADJ` — أُخرج توليده من داخل المعاملة إلى أعلى `createAdjustment` (فشل/إعادة محاولة لن تُنتج مرجعاً مكرراً) |
| الجودة | `QI`، `NCR`، `CAPA` |
| الصيانة | `MP`، `WO`×2 (عدّاد `maintenance_work_orders` مشترك) |
| MRP | رقم تشغيل `MRP` |
| الاختبارات | `DocumentNumberService.test.ts` (جديدة، 8 اختبارات: أول رقم، التسلسل، فصل البادئات، فصل `sequenceId`، حشو مخصص، الاستمرار عبر مثيلات، التعافي من قيمة تالفة، كتابة القيمة) + اختبار تكامل تسلسلي في المشتريات (`PR-000001` ثم `PR-000002`) + mock `runTransaction` في `MrpService.test.ts` |

**التحقق:** `npx tsc -b` ✅ · اختبارات الوحدة **198 ناجحة** (كانت 189) + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅ · ملفات المصدر الملموسة نظيفة من ESLint ✅

**ملاحظات:**
- العداد يعمل بمعاملة منفصلة عن كتابة المستند؛ قد تحدث فجوات أرقام عند فشل الإنشاء لاحقاً — مقصود (يضمن التفرد، لا اللا-فجوات).
- بقي رقم الأمر المخطط داخل التشغيل (`MrpService.ts:222`) كما هو — تسلسلي ضمن التشغيل أصلاً.
- الأرقام التسلسلية تخص المستندات الجديدة فقط؛ المستندات الحالية تحتفظ بأرقامها القديمة.

## 8. المرحلة 3 — توحيد حد المخزون الأدنى (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| حذف الحقل الميت | حُذف `minStock`/`maxStock` من `Product`/`ProductCreate`/`ProductUpdate` (`src/types/firebase/products.ts`) — لم يكن أي كود يقرؤهما أو يكتبهما (لا schema ولا نموذج ولا خدمة ولا بيانات بذر) — فأصبح `stock_levels.minimumStockLevel` هو **المصدر الوحيد** لحد المخزون |
| حذف الإعداد الميت | حُذف `lowStockThreshold` من `GeneralSettings`/`GeneralSettingsUpdate` (`general_settings.ts`) ومن schema الإعدادات (`modules/settings/schemas.ts`) ومن نموذج صفحة الإعدادات العامة — كان التوثيق يدّعي أنه نسبة احتياطية عند غياب الحد الأدنى لكن **لا يستهلكه أي كود** (فحص grep شامل) — إزالة بلا فقدان وظيفة فعلية |
| إبقاء المعمول به | `minimumStockLevel` هو الفعلي في `getLowStock`/`getStockSummary`/`listStockLevels(lowStockOnly)` ويُعدَّل من صفحة مستويات المخزون (`setMinimumStockLevel`) — لم يُلمس |

**التحقق:** `npx tsc -b` ✅ · اختبارات الوحدة **198 ناجحة** (كما في المرحلة 2) + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅ · `grep` كامل للمشروع: لا مراجع متبقية لـ `minStock`/`maxStock`/`lowStockThreshold` خارج تسمية i18n غير المستخدمة لمستويات المخزون (`ar.ts:311`)

**ملاحظات:**
- تبقى القضايا المفتوحة: #8، #9، #10، #11، #12.

## 9. المرحلة 4 — حذف حقل `nextPreventiveMaintenance` الميت (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| حذف الحقل الميت | حُذف `nextPreventiveMaintenance` من نوع `Asset` (`src/types/firebase/assets.ts:64`) — **لا يقرؤه أو يكتبه أي كود** (فحص grep شامل: المطابقة الوحيدة كانت تعريف النوع نفسه) |
| المصدر الوحيد للموعد القادم | `MaintenancePlan.nextScheduledDate` — مملوك للخطة ومستهلك في `generateWorkOrder` (`MaintenanceService.ts:113`) — بلا حالة مكررة قابلة للانحراف على مستوى الأصل |
| الإبقاء | `Asset.lastPreventiveMaintenance` (تاريخ آخر صيانة وقائية) مكتوب عند إكمال أمر العمل الوقائي (`MaintenanceService.ts:247`) — لم يُلمس |

**التحقق:** `npx tsc -b` ✅ · اختبارات الوحدة **198 ناجحة** + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅ · `grep` كامل للمشروع: لا مراجع متبقية لـ `nextPreventiveMaintenance` ✅

**ملاحظات:**
- لا واجهة خطط صيانة بعد (خطافات `useMaintenancePlan*` معرّفة لكن لا صفحة تستدعيها) — عند بناء واجهة الخطط لاحقاً، يكون الموعد القادم من `MaintenancePlan.nextScheduledDate` مباشرة.
- تبقى القضايا المفتوحة: #6 (حالة `overdue`)، #8، #9، #10، #11، #12.

## 10. المرحلة 5 — حذف حالة `overdue` المخزنة في الصيانة (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| حذف الحالة الميتة | حُذف `'overdue'` من `MaintenanceStatus` (`src/types/firebase/maintenance.ts:17`) — **لا يكتبها أي سطر** (فحص grep شامل): لا مسار إنشاء/انتقال يُنتجها، وفلتر أوامر العمل لا يعرضها |
| الحساب الديناميكي يبقى | التأخر يبقى مفهوماً مشتقاً في `getMetrics` (`scheduledDate < now` لأوامر `scheduled` → `overdueWorkOrders`) — حقيقة وحيدة لا تُخزَّن ولا تتعفّن؛ `MaintenanceMetrics.overdueWorkOrders` لم يُلمس |
| دورة الحالة المخزنة | `scheduled → in_progress → completed \| cancelled` — أمر عمل مجدول تجاوز تاريخه يبقى `scheduled` وقابلاً للبدء (سلوك صحيح غير متغير) |
| الإبقاء | `StatusBadge` يحتفظ بتنسيق `overdue` ('متأخر') لأنه لا يزال مستخدماً لحالات CAPA (`CapaStatus`) — لم يُلمس |

**التحقق:** `npx tsc -b` ✅ · اختبارات الوحدة **198 ناجحة** + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅ · `grep` شامل: لا مراجع لـ `overdue` كقيمة `MaintenanceStatus` (المراجع الباقية كلها مشتقة: مقاييس/داشبورد/CAPA) ✅

**ملاحظات:**
- كتابة الحالة الفعلية كانت ستتطلب بنية تحتية غير موجودة (مؤقّت/دالة سحابية) + انتقال كسول + تحديث الفلتر و `startWorkOrder` — تجنّبناه لأن الحساب الديناميكي أصدق وأبسط.
- تبقى القضايا المفتوحة: #8، #9، #10، #11، #12.

## 11. المرحلة 6 — تضييق حالات عرض السعر إلى دورته الفعلية (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| نوع حالة مخصص | `QuotationStatus = 'draft' \| 'approved'` جديد في `src/types/firebase/quotations.ts` — يُستخدم في `Quotation.status` و `QuotationUpdate.status` |
| حذف الحالات الميتة | حُذفت `DocumentStatus` من `src/types/firebase/common.ts` وإعادة تصديرها من `index.ts` — **كانت معرّفة لعروض الأسعار حصرياً** (فحص grep: لا مستهلك آخر) لكن دورة الاقتباس لا تستخدم منها سوى `draft → approved` |
| توافق قواعد Firestore | القواعد تُلزم فعلياً النطاق نفسه (`firestore.rules:497-503`): تحديث مسموح فقط `draft → approved` (التحويل إلى أمر بيع) أو تعديل حر ضمن `draft` — `pending/rejected/cancelled` لم تكن مسموحة أصلاً |
| مسارات الكتابة | `createQuotation` → `status: 'draft'` (`SalesService.ts:61`) و `convertToOrder` → `status: 'approved'` (`SalesService.ts:93`) — فقط هاتان القيمتان تُكتبان |

**التحقق:** `npx tsc -b` ✅ · `eslint` نظيف على الملفات الملموسة ✅ · اختبارات الوحدة **198 ناجحة** + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅

**ملاحظات:**
- تبقى القضايا المفتوحة: #9، #10، #11، #12.

## 12. المرحلة 7 — تخطي قواعد الأمان النظيف عند غياب المحاكي (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| فحص جاهزية المحاكي | `probeEmulator()` — اتصال TCP قصير (`127.0.0.1:8081`) في وقت تحميل الوحدة؛ `EMULATOR_UP` يحدد قبل تسجيل المجموعات. رفض الاتصال/انتهاء المهلة (1 ثانية) يُرجِع `false` فوراً (ECONNREFUSED فوري محلياً) |
| تخطي المجموعات الـ19 | `const maybeDescribe = EMULATOR_UP ? describe : describe.skip;` — كل المجموعات (وصلات أمان، تحولات، أدوار، حراس...) تُسجَّل عبر `maybeDescribe`؛ عند غياب المحاكي تُخطى كلها كملف واحد `1 skipped` بدل الانهيار |
| حراسة الخطافات | `beforeAll` يعود مبكراً عند غياب المحاكي (لا `initializeTestEnvironment` → لا `fetch failed`)؛ `afterAll` ينظّف فقط إذا `testEnv` مُعرَّف (`RulesTestEnvironment \| undefined`) |

**التحقق:** `npm test` → **16 ملفات ناجحة + 1 ملف متخطى (SecurityRules) — صفر انهيار** ✅ · **198 اختباراً ناجحاً** + 122 متخطاة ✅ · `eslint` نظيف على الملف ✅ · `npx tsc -b` ✅ (ملف الاختبار خارج فحص tsc أصلاً). عند تشغيل المحاكي (Firebase) تعمل المجموعات الـ19 كلها كالمعتاد — الحارس لا يغيّر سلوك الوضع المتصل

**ملاحظات:**
- أصبح `npx vitest run --exclude '**/SecurityRules.test.ts'` الموصى به في `go-live-checklist.md` اختيارياً (لا يضر) — البقاء به إجراء حماية إضافي لا ضرر منه.
- تبقى القضايا المفتوحة: #9، #12.

## 13. المرحلة 8 — حذف رابطة NCR↔CAPA الخلفية الميتة (مُنفَّذة 2026-08-16)

| التغيير | التفاصيل |
|---|---|
| حذف الحقول الميتة | حُذف `capaId`/`capaNumber` من `Ncr` و `NcrUpdate` (`src/types/firebase/ncr.ts`) — **لا يقرؤهما أو يكتبهما أي سطر** (فحص grep شامل: المطابقات الوحيدة كانت تعريفات النوع نفسه) |
| مصدر الحقيقة الوحيد | الرابط الرسمي هو **اتجاه CAPA→NCR** (`Capa.ncrId`/`capaNumber`، `CapaCreate.ncrId`/`ncrNumber`) — `createCapa` ينشر `...data` فيخزّن الرابط؛ لا نسخة مكررة على جانب NCR قابلة للانحراف |
| إبقاء المسار الأمامي | لم يُفرض `source === 'ncr'` ⇒ `ncrId` لأن نموذج إنشاء CAPA في الواجهة (`CapasPage.tsx`) يبدأ بـ `source: 'ncr'` افتراضياً **دون** `ncrId` — فرضه سيكسر التدفق الواقعي؛ الواجهة تبقى كتحديث لاحق اختياري |
| اختبار مصحّح | اختبار `createCapa` كان يمرر حقلاً وهمياً `sourceNcrId` (غير موجود في `CapaCreate`، يسقط بصمت عبر `as any`) → استُبدل بالحقول الفعلية `source: 'ncr'` + `ncrId` + `ncrNumber` مع تأكيد تخزينها على وثيقة CAPA |
| التوثيق | `docs/business-logic.md:183` كانت تزعم رابطة NCR→CAPA (لا وجود لها) → حُدّثت لتوثيق الاتجاه الفعلي |

**التحقق:** `npx tsc -b` ✅ · `eslint` نظيف على الملفات الملموسة ✅ · اختبارات الوحدة **198 ناجحة** + 122 متخطاة (قواعد الأمان، بلا محاكي) ✅

**ملاحظات:**
- `Ncr.productId/productCode/productName` و `productionOrderId` و `goodsReceiptId` و `customerId` و `warehouseId` روابط اختيارية لكنها مكتوبة فعلاً عبر `NcrCreate` → لم تُلمس.
- تبقى القضايا المفتوحة: #9 (تنسيق انتقالات الحالة عبر الوحدات)، #12 (دين lint: 240 خطأ + 25 تحذيراً).

## الملفات ذات الصلة
- `src/services/ProcurementService.ts`، `src/services/QualityService.ts`، `src/services/MaintenanceService.ts`
- `src/services/MrpService.ts`، `src/services/InventoryService.ts`، `src/services/InventoryTransactionService.ts`
- `src/services/DocumentNumberService.ts`، `src/services/__tests__/DocumentNumberService.test.ts` (جديدة)
- `src/services/ProductionService.ts`، `src/services/SalesService.ts`، `src/constants/collections.ts`، `firestore.rules`
- `src/types/firebase/assets.ts`، `maintenance.ts`، `products.ts`، `general_settings.ts`، `quotations.ts`، `common.ts`، `ncr.ts`
- `src/services/__tests__/SecurityRules.test.ts`، `src/services/__tests__/QualityService.test.ts`
- `docs/business-logic.md` — توثيق رابطة CAPA→NCR الفعلية
- `docs/feature-report.md` — جرد الميزات الكامل (رفيق هذه المرحلة)
