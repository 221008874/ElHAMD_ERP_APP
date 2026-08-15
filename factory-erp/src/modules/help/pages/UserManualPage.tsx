import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from '../../../i18n';
import { cn } from '../../../lib/utils';
import { PageHeader } from '../../../components/layout/PageHeader';
import {
  ManualSection,
  Flow,
  Callout,
  Steps,
  Bullets,
  Facts,
  PermChip,
  PermTable,
  ModuleIcon,
} from '../ManualKit';

interface SectionDef {
  id: string;
  icon: string;
  title: string;
  subtitle: string;
  keywords: string;
}

const SECTIONS: SectionDef[] = [
  { id: 'getting-started', icon: 'log-in', title: 'البدء', subtitle: 'تسجيل الدخول وأول خطواتك داخل النظام', keywords: 'دخول تسجيل بدء سجل خروج كلمة مرور حساب دور' },
  { id: 'usability', icon: 'mouse-pointer', title: 'استخدام الواجهة', subtitle: 'الأزرار والجداول والنوافذ والبحث وكيفية التعامل مع كل عنصر', keywords: 'استخدام واجهة جدول بحث فرز فلترة زر نافذة إنشاء سريع إشعار ترقيم صفحات' },
  { id: 'workflows', icon: 'git-branch', title: 'سير العمل الشامل', subtitle: 'سيناريوهات كاملة من البداية للنهاية عبر الوحدات', keywords: 'سير عمل سيناريو رحلة تدفق توريد إنتاج بيع جودة صيانة خطوات كاملة' },
  { id: 'dashboard', icon: 'layout-dashboard', title: 'لوحة التحكم', subtitle: 'المؤشرات الرئيسية والانتقال السريع للوحدات', keywords: 'لوحة مؤشر إحصائية منتجات مخزون أوامر مفتوح تنبيه' },
  { id: 'users', icon: 'user-plus', title: 'المستخدمون', subtitle: 'إنشاء الحسابات وتعديلها وتعطيلها', keywords: 'مستخدم حساب إضافة تعديل تعطيل تفعيل حذف بريد' },
  { id: 'roles', icon: 'users', title: 'الأدوار والصلاحيات', subtitle: 'من يستطيع رؤية وتنفيذ ماذا', keywords: 'دور صلاحية مالك مسؤول مدير مستخدم عرض كتابة حذف موافقة' },
  { id: 'audit-logs', icon: 'shield-check', title: 'سجل التدقيق', subtitle: 'تتبّع من فعل ماذا ومتى', keywords: 'تدقيق سجل مراجعة إجراء مورد مستخدم تاريخ وقت' },
  { id: 'master-data', icon: 'folder', title: 'البيانات الأساسية', subtitle: 'الفئات والمنتجات والموردون والعملاء والمستودعات', keywords: 'فئة منتج مورد عميل مستودع مكان كود باركود' },
  { id: 'inventory', icon: 'archive', title: 'المخزون', subtitle: 'المستويات والحركات والتحويلات والتسويات والدفعات', keywords: 'مخزون تحويل حركة تسوية دفعة رقم تسلسلي جرد مستودع' },
  { id: 'procurement', icon: 'shopping-cart', title: 'المشتريات', subtitle: 'طلبات الشراء وأوامر الشراء واستلام البضائع', keywords: 'شراء طلب أمر مورد استلام بضاعة موافقة إرسال' },
  { id: 'production', icon: 'factory', title: 'الإنتاج', subtitle: 'قوائم المواد وأوامر الإنتاج ومراكز العمل وMRP', keywords: 'إنتاج بوم قائمة مواد أمر تصنيع مركز عمل مسار تخطيط متطلبات' },
  { id: 'quality', icon: 'shield', title: 'الجودة', subtitle: 'الفحوصات وتقارير عدم المطابقة والإجراءات التصحيحية', keywords: 'جودة فحص عدم مطابقة ncr capa إجراء تصحيحي تحقيق' },
  { id: 'assets', icon: 'wrench', title: 'الأصول والصيانة', subtitle: 'المعدات وأوامر العمل وقطع الغيار', keywords: 'أصل صيانة أمر عمل معدة قطعة غيار عطل' },
  { id: 'sales', icon: 'receipt', title: 'المبيعات', subtitle: 'عروض الأسعار وأوامر البيع والتسليمات', keywords: 'بيع عرض سعر أمر تسليم عميل حجز مخزون' },
  { id: 'documents', icon: 'file-text', title: 'المستندات', subtitle: 'رفع وتنزيل المستندات وحذفها', keywords: 'مستند رفع تحميل تنزيل حذف pdf docx ملف' },
  { id: 'reports', icon: 'bar-chart-3', title: 'التقارير', subtitle: 'التبويبات المجمّعة وتصدير CSV', keywords: 'تقرير تصدير csv ملخص إحصائيات' },
  { id: 'settings', icon: 'settings', title: 'الإعدادات', subtitle: 'الملف الشخصي وكلمة المرور والإشعارات', keywords: 'إعدادات ملف شخصي كلمة مرور إشعار تنبيه' },
  { id: 'faq', icon: 'help-circle', title: 'الأسئلة الشائعة', subtitle: 'حلول سريعة للمشاكل المتكررة', keywords: 'سؤال جواب مشكلة خطأ حل استكشاف' },
];

const PERMISSION_ROWS = [
  { domain: 'المستخدمون', read: 'users:read', write: 'users:write', extra: 'delete: users:delete' },
  { domain: 'الأدوار', read: 'roles:read', write: 'roles:write', extra: '—' },
  { domain: 'المنتجات', read: 'products:read', write: 'products:write', extra: 'delete: products:delete' },
  { domain: 'الفئات', read: 'categories:read', write: 'categories:write', extra: '—' },
  { domain: 'الموردون', read: 'suppliers:read', write: 'suppliers:write', extra: 'delete: suppliers:delete' },
  { domain: 'العملاء', read: 'customers:read', write: 'customers:write', extra: 'delete: customers:delete' },
  { domain: 'المستودعات', read: 'warehouses:read', write: 'warehouses:write', extra: '—' },
  { domain: 'الأماكن', read: 'locations:read', write: 'locations:write', extra: '—' },
  { domain: 'المخزون', read: 'inventory:read', write: 'inventory:write', extra: 'transfer: inventory:transfer' },
  { domain: 'المشتريات', read: 'procurement:read', write: 'procurement:write', extra: 'approve: procurement:approve' },
  { domain: 'الإنتاج', read: 'production:read', write: 'production:write', extra: 'approve: production:approve' },
  { domain: 'الجودة', read: 'quality:read', write: 'quality:write', extra: '—' },
  { domain: 'الأصول', read: 'assets:read', write: 'assets:write', extra: '—' },
  { domain: 'المبيعات', read: 'sales:read', write: 'sales:write', extra: 'approve: sales:approve' },
  { domain: 'التقارير', read: 'reports:read', write: '—', extra: 'export: reports:export' },
  { domain: 'التدقيق', read: 'audit:read', write: '—', extra: '—' },
  { domain: 'الإعدادات', read: 'settings:read', write: 'settings:write', extra: '—' },
  { domain: 'المستندات', read: 'documents:read', write: 'documents:write', extra: '—' },
];

function normalize(value: string): string {
  return value.toLocaleLowerCase('ar').replace(/[\u0640\p{M}]/gu, '');
}

function filterSections(rawQuery: string): SectionDef[] {
  const q = normalize(rawQuery.trim());
  if (!q) return SECTIONS;
  return SECTIONS.filter((s) =>
    normalize(`${s.title} ${s.subtitle} ${s.keywords}`).includes(q),
  );
}

export default function UserManualPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState<string>(SECTIONS[0]?.id ?? 'getting-started');
  const [openIds, setOpenIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(SECTIONS.map((s) => [s.id, true])),
  );

  const visible = useMemo(() => filterSections(query), [query]);

  const visibleIds = useMemo(() => new Set(visible.map((s) => s.id)), [visible]);

  const handleQueryChange = (value: string) => {
    setQuery(value);
    const list = filterSections(value);
    setActiveId(list[0]?.id ?? SECTIONS[0]?.id ?? 'getting-started');
  };

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveId(entry.target.id);
        }
      },
      { rootMargin: '-15% 0px -70% 0px' },
    );
    for (const s of visible) {
      const el = document.getElementById(s.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [visible]);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const toggle = (id: string) => setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  const setAll = (open: boolean) => setOpenIds(Object.fromEntries(SECTIONS.map((s) => [s.id, open])));

  const toggleAll = () => {
    const anyClosed = SECTIONS.some((s) => !openIds[s.id]);
    setAll(anyClosed);
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={t('userManual.title')}
        description={t('userManual.description')}
        actions={
          <button
            onClick={toggleAll}
            className="inline-flex h-9 items-center justify-center rounded-md border px-3 text-sm font-medium transition-colors hover:bg-accent"
          >
            {SECTIONS.some((s) => !openIds[s.id]) ? 'عرض الكل' : 'طي الكل'}
          </button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <aside className="order-2 lg:order-1">
          <div className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
            <div className="rounded-xl border bg-card p-3 shadow-sm">
              <div className="relative">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                >
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                  placeholder="ابحث في الدليل..."
                  className="w-full rounded-md border bg-background px-9 py-1.5 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                {query && (
                  <button
                    onClick={() => handleQueryChange('')}
                    aria-label="مسح البحث"
                    className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>

              <nav className="mt-3 space-y-0.5" aria-label="أقسام الدليل">
                {visible.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => scrollTo(s.id)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm transition-colors',
                      activeId === s.id
                        ? 'bg-primary/10 font-medium text-primary'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <ModuleIcon name={s.icon} className="h-4 w-4 shrink-0" />
                    <span className="truncate">{s.title}</span>
                  </button>
                ))}
                {visible.length === 0 && (
                  <p className="px-2.5 py-2 text-sm text-muted-foreground">لا توجد نتائج مطابقة.</p>
                )}
              </nav>
            </div>
          </div>
        </aside>

        <div className="order-1 space-y-4 lg:order-2">
          {!query.trim() && (
            <Callout tone="info" title={t('userManual.quickStartTitle')}>
              <p className="mb-2 text-sm leading-relaxed">
                ابدأ بإعداد بياناتك الأساسية بالترتيب المقترح، ثم انطلق إلى وحدات العمل:
              </p>
              <Steps
                items={[
                  <>البدء من قسم <strong>البيانات الأساسية</strong>: الفئات ← المنتجات ← المستودعات ← الأماكن ← الموردون ← العملاء.</>,
                  <>ثم استخدم وحدة <strong>المخزون</strong> لتسجيل الأرصدة، و<strong>المشتريات</strong> لتدفق التوريد، و<strong>المبيعات</strong> للطلبات والتسليم.</>,
                  <>تابع <strong>الجودة</strong> و<strong>الأصول والصيانة</strong> و<strong>الإنتاج</strong> حسب طبيعة عمل مصنعك.</>,
                  <>في أي وقت اضغط زر <strong>الإنشاء السريع</strong> (الزر العائم أسفل الشاشة) لإنشاء عنصر جديد بخطوة واحدة.</>,
                ]}
              />
            </Callout>
          )}

          {visible.map((s) => (
            <ManualSection
              key={s.id}
              id={s.id}
              icon={s.icon}
              title={s.title}
              subtitle={s.subtitle}
              open={!!(openIds[s.id] && visibleIds.has(s.id))}
              onToggle={() => toggle(s.id)}
            >
              <SectionContent id={s.id} />
            </ManualSection>
          ))}
        </div>
      </div>
    </div>
  );
}

function SectionContent({ id }: { id: string }) {
  switch (id) {
    case 'getting-started':
      return <GettingStartedContent />;
    case 'usability':
      return <UsabilityContent />;
    case 'workflows':
      return <WorkflowsContent />;
    case 'dashboard':
      return <DashboardContent />;
    case 'users':
      return <UsersContent />;
    case 'roles':
      return <RolesContent />;
    case 'audit-logs':
      return <AuditLogsContent />;
    case 'master-data':
      return <MasterDataContent />;
    case 'inventory':
      return <InventoryContent />;
    case 'procurement':
      return <ProcurementContent />;
    case 'production':
      return <ProductionContent />;
    case 'quality':
      return <QualityContent />;
    case 'assets':
      return <AssetsContent />;
    case 'sales':
      return <SalesContent />;
    case 'documents':
      return <DocumentsContent />;
    case 'reports':
      return <ReportsContent />;
    case 'settings':
      return <SettingsContent />;
    case 'faq':
      return <FaqContent />;
    default:
      return null;
  }
}

function GettingStartedContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'صفحة الدخول', value: <PermChip>/auth/login</PermChip> },
          { label: 'بعد الدخول', value: <PermChip>/dashboard</PermChip> },
          { label: 'لغة الواجهة', value: 'العربية (RTL)' },
        ]}
      />
      <Steps
        items={[
          <>افتح التطبيق — ستنتقل إلى شاشة <strong>تسجيل الدخول</strong>.</>,
          <>أدخل <strong>البريد الإلكتروني</strong> و<strong>كلمة المرور</strong> ثم اضغط تسجيل الدخول.</>,
          <>نسيت كلمة المرور؟ اضغط <strong>نسيت كلمة المرور؟</strong> — ستصل رسالة إعادة تعيين إلى بريدك.</>,
          <>ستنتقل بعدها إلى <strong>لوحة التحكم</strong>. إذا لم يُحدَّد دور لحسابك، ستدخل دون رؤية الوحدات.</>,
        ]}
      />
      <Callout tone="warning" title="لا تظهر لك أي وحدات؟">
        <p className="text-sm leading-relaxed">
          حسابك لا يملك دوراً بعد. اطلب من مدير النظام تعيين دور لك من شاشة <strong>المستخدمين</strong>.
        </p>
      </Callout>
      <Callout tone="info">
        <p className="text-sm leading-relaxed">
          حالياً لا يوجد زر تسجيل خروج ظاهر في الواجهة؛ تنتهي الجلسة تلقائياً عند انتهاء صلاحية رمز الدخول.
        </p>
      </Callout>
      <div>
        <h3 className="mb-2 text-sm font-semibold">عناصر مشتركة داخل النظام</h3>
        <Bullets
          items={[
            <><strong>الإنشاء السريع</strong>: الزر العائم أسفل يمين الشاشة يفتح قائمة الإجراءات السريعة (منتج، تحويل، أمر شراء، أمر إنتاج، عرض سعر) — كل إجراء مقيّد بصلاحية.</>,
            <><strong>جرس الإشعارات</strong>: في الشريط العلوي، يعرض عدد غير المقروء ويتحدّث كل 30 ثانية. انقر الإشعار لفتح رابطه، أو <strong>عرض الكل</strong> لصفحة الإشعارات الكاملة.</>,
            <><strong>الجداول المشتركة</strong>: كل شاشات القوائم تدعم البحث والفرز بالنقر على رأس العمود وترقيم الصفحات، والإنشاء/التعديل في نافذة، والحذف عبر نافذة تأكيد.</>,
          ]}
        />
      </div>
    </>
  );
}

function UsabilityContent() {
  return (
    <>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الجدول — البحث والفرز والترقيم</h3>
        <Bullets
          items={[
            <><strong>البحث</strong>: حقل أعلى الجدول يفلتر النتائج لحظياً بمطابقة النص في السجلات (مثل الاسم أو الكود).</>,
            <><strong>الفرز</strong>: اضغط على <strong>رأس أي عمود</strong> للترتيب تصاعدياً ثم تنازلياً (الاسم، الكود، التاريخ...).</>,
            <><strong>ترقيم الصفحات</strong>: أزرار التالي/السابق أسفل الجدول؛ بعض الشاشات تعرض عدد الصفحات والبعض يتنقل بالمسح.</>,
            <><strong>صفوف قابلة للنقر</strong>: في شاشات مثل المستخدمين، زر <strong>عرض</strong> يفتح لوحة التفاصيل الجانبية.</>,
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">النوافذ (Dialogs)</h3>
        <Bullets
          items={[
            <><strong>إنشاء/تعديل</strong>: يفتحان نافذة نموذج بنفس النموذج — عند التعديل تكون الحقول معبأة مسبقاً، والحقول غير القابلة للتغيير (مثل البريد) معطّلة.</>,
            <><strong>التأكيد</strong>: كل عملية حذف أو تعطيل أو موافقة تعرض نافذة تأكيد قبل التنفيذ؛ الأزرار الخطرة بلون أحمر.</>,
            <><strong>الإغلاق</strong>: زر × أعلى النافذة أو النقر خارجها يلغي العملية دون حفظ.</>,
            <><strong>أخطاء النموذج</strong>: تظهر رسالة حمراء داخل النافذة أو أسفل الحقل (مثل «الاسم مطلوب»).</>,
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الإجراءات السريعة</h3>
        <Bullets
          items={[
            <><strong>الإنشاء السريع</strong>: الزر العائم أسفل الشاشة (Plus) يفتح قائمة إجراءات: منتج، تحويل، أمر شراء، أمر إنتاج، عرض سعر — كل إجراء يظهر فقط إذا كنت تملك صلاحيته.</>,
            <><strong>جرس الإشعارات</strong>: في الشريط العلوي يعرض عدد غير المقروءة، يتحدّث كل 30 ثانية. اضغط الإشعار لفتح رابطه أو «عرض الكل» للصفحة الكاملة.</>,
            <><strong>زر التحديث</strong>: في صفحات القوائم يعيد جلب البيانات يدوياً دون إعادة تحميل الصفحة.</>,
            <><strong>التصدير</strong>: زر تصدير CSV يظهر فقط لمن يملك صلاحية التصدير في وحدة التقارير.</>,
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الحالات العامة</h3>
        <Bullets
          items={[
            <><strong>تحميل</strong>: عند فتح أي صفحة يظهر هيكل تحميل (Skeleton) حتى تجهز البيانات.</>,
            <><strong>فارغ</strong>: لا توجد بيانات — رسالة توضيحية في منتصف الصفحة.</>,
            <><strong>خطأ</strong>: فشل الاتصال بالخادم — رسالة خطأ مع زر إعادة المحاولة.</>,
            <><strong>غير مصرح</strong>: صلاحية ناقصة — الواجهة تخفي الصفحة/الزر، وإن وصلت برابط مباشر يعرض «غير مصرح». القواعد الخلفية ترفض أيضاً برسالة permission denied.</>,
          ]}
        />
      </div>
      <Callout tone="info" title="حالات الحفظ والفشل">
        <p className="text-sm leading-relaxed">
          عند إرسال أي عملية ناجحة تظهر رسالة تأكيد قصيرة أعلى الصفحة. عند الفشل (مثل نفاد الكمية أو الموافقة الذاتية) تظهر رسالة
          توضح السبب — اقرأها قبل إعادة المحاولة، فبعض القيود مقصودة (فصل المهام بين منشئ وموافق).
        </p>
      </Callout>
    </>
  );
}

function WorkflowsContent() {
  return (
    <>
      <Callout tone="info" title="كيف تقرأ هذا القسم">
        <p className="text-sm leading-relaxed">
          سيناريوهات متكاملة تعبر وحدات متعددة. كل سيناريو يبدأ من حالة شائعة وينتهي بحالة مكتملة، مع الإشارة إلى
          الصلاحيات المطلوبة في كل خطوة.
        </p>
      </Callout>

      <div>
        <h3 className="mb-2 text-sm font-semibold">١) من مخزون منخفض إلى بضاعة في المستودع</h3>
        <Steps
          items={[
            <>راقب <strong>مستويات المخزون</strong> — المنتجات ذات الكمية دون الحد الأدنى تظهر بحالة <strong>مخزون منخفض</strong>.</>,
            <>أنشئ <strong>طلب شراء (PR)</strong> بالمخزون المطلوب (يتطلب <PermChip>procurement:write</PermChip>) وأرسله.</>,
            <>موظف آخر (يملك <PermChip>procurement:approve</PermChip>) <strong>يعتمد</strong> الطلب — لا يمكنك اعتماد طلب أنشأته بنفسك.</>,
            <>حول الطلب المعتمد إلى <strong>أمر شراء (PO)</strong>، اعتمده وأرسله للمورد.</>,
            <>عند وصول البضاعة سجّل <strong>إشعار استلام (GR)</strong> مقابل الأمر المُرسل ورحّله — تُكتب حركات الوارد وتزيد الكميات.</>,
          ]}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">٢) من قائمة مواد إلى إنتاج مكتمل</h3>
        <Steps
          items={[
            <>جهّز <strong>قائمة مواد (BOM)</strong> للمنتج النهائي و<strong>فعّلها</strong> (يتطلب <PermChip>production:write</PermChip>).</>,
            <>أنشئ <strong>أمر إنتاج</strong> للكمية المطلوبة.</>,
            <>موظف آخر <strong>يعتمد</strong> الأمر (<PermChip>production:approve</PermChip>)، ثم <strong>ابدأ المعالجة</strong> — تُضبط المراحل على قيد التنفيذ.</>,
            <>أنجز المهام على مراكز العمل ثم <strong>أكمل الأمر</strong> — تُستهلك مواد قائمة المواد وتزداد كمية المنتج النهائي في المخزون.</>,
          ]}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">٣) من عرض سعر إلى تسليم</h3>
        <Steps
          items={[
            <>أنشئ <strong>عرض سعر</strong> للعميل (يتطلب <PermChip>sales:write</PermChip>).</>,
            <>وافق العميل — <strong>حوّل العرض إلى أمر بيع</strong>، وحدّد المستودع ثم <strong>أكّد</strong> (يتطلب <PermChip>sales:approve</PermChip>) — التأكيد <strong>يحجز المخزون</strong>.</>,
            <>أنشئ <strong>تسليماً</strong> للأمر، ثم <strong>أكمله</strong> — يُنقص المخزون (يحرر الحجز) ويتحول الأمر إلى مكتمل.</>,
          ]}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">٤) من عيب إلى إجراء تصحيحي</h3>
        <Steps
          items={[
            <>سجّل <strong>تقرير عدم مطابقة (NCR)</strong> عند اكتشاف عيب (يتطلب <PermChip>quality:write</PermChip>).</>,
            <>ابدأ <strong>التحقيق</strong> لتحديد السبب الجذري، ثم اتخذ الإجراء المناسب (خردة / إعادة عمل / استخدام كما هو / إرجاع).</>,
            <>أنشئ <strong>CAPA</strong> من NCR لمعالجة المسبب الجذري، ونفّذ بنوده.</>,
            <>بعد التنفيذ <strong>تحقق</strong> من الفعالية — النجاح يجعل الإجراء <strong>فعالاً</strong> ويُغلق، والفشل يعيده إلى <strong>مفتوح</strong>.</>,
          ]}
        />
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">٥) من عطل آلة إلى إصلاحها</h3>
        <Steps
          items={[
            <>افتح سجل الأصول وحدد الآلة المتعطلة (يتطلب <PermChip>assets:read</PermChip>).</>,
            <>أنشئ <strong>أمر عمل</strong> يدوياً (أو من خطة صيانة) وسجّل التكلفة المتوقعة وساعات التعطل.</>,
            <>عيّن الفني، وابدأ <strong>قيد التنفيذ</strong>.</>,
            <>عند الانتهاء <strong>أكمل الأمر</strong> — تُرصد التكلفة الفعلية، وتُحدّث حالة التوفر في لوحة الصيانة.</>,
          ]}
        />
      </div>

      <Callout tone="warning" title="قاعدة فصل المهام">
        <p className="text-sm leading-relaxed">
          في التحويلات وأوامر الشراء وأوامر الإنتاج: <strong>لا يمكنك الموافقة على ما أنشأته</strong> — تحتاج مستخدماً ثانياً.
          الاستثناء الوحيد هو تأكيد أوامر البيع (يسمح لنفس المستخدم). صمّم أدوارك بحيث يكون لكل منشئ موافق مختلف.
        </p>
      </Callout>
    </>
  );
}

function DashboardContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'المسار', value: <PermChip>/dashboard</PermChip> },
          { label: 'يتطلب', value: 'تسجيل الدخول فقط' },
          { label: 'التحديث', value: 'تلقائي عند فتح الصفحة' },
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">بطاقات المؤشرات (KPIs)</h3>
        <Bullets
          items={[
            <><strong>المخزون</strong>: إجمالي المنتجات، عناصر المخزون، <strong>مخزون منخفض</strong>، و<strong>مخزون سالب</strong> — البطاقات ذات اللمسة الحمراء تنبّه لحالات تحتاج تدخلاً.</>,
            <><strong>الإنتاج</strong>: أوامر الإنتاج قيد التنفيذ والمعلقة.</>,
            <><strong>المشتريات</strong>: طلبات الشراء المفتوحة.</>,
            <><strong>الجودة</strong>: NCRs مفتوحة وCAPAs متأخرة.</>,
            <><strong>الصيانة</strong>: أوامر عمل متأخرة ومعدل التوفر %.</>,
            <><strong>MRP</strong>: العناصر المخططة المعلقة.</>,
          ]}
        />
      </div>
      <Callout tone="info" title="وحدات سريعة">
        <p className="text-sm leading-relaxed">
          أسفل المؤشرات تظهر <strong>بطاقات الوحدات</strong> (المخزون، المشتريات، الإنتاج، الجودة، الأصول، المبيعات) — كل بطاقة
          تنقلك إلى لوحة الوحدة المقابلة، وتُخفى تلقائياً إذا لم تملك صلاحية قراءة تلك الوحدة.
        </p>
      </Callout>
      <p className="text-sm text-muted-foreground">
        أسفل الصفحة يُعرض <strong>آخر تحديث</strong> للبيانات — المؤشرات تُجمع من كل الوحدات لحظة فتح الصفحة.
      </p>
    </>
  );
}

function UsersContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب العرض', value: <PermChip>users:read</PermChip> },
          { label: 'إنشاء / تعديل / تعطيل', value: <PermChip>users:write</PermChip> },
          { label: 'حذف', value: <PermChip>users:delete</PermChip> },
        ]}
      />
      <Steps
        items={[
          <>من <strong>المستخدمون</strong> اضغط <strong>إضافة مستخدم</strong>.</>,
          <>أدخل <strong>البريد الإلكتروني</strong> (فريد، لا يتغير بعد الإنشاء)، <strong>كلمة المرور</strong>، <strong>الاسم المعروض</strong>، اختر <strong>الدور</strong>، وأدخل الهاتف (اختياري).</>,
          <>احفظ — سيتمكن المستخدم من تسجيل الدخول فوراً بالبيانات المدخلة.</>,
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">العمليات المتاحة</h3>
        <Bullets
          items={[
            <><strong>عرض</strong>: تفاصيل الحساب (الاسم، البريد، الدور، الهاتف، الحالة، التواريخ).</>,
            <><strong>تعديل</strong>: تغيير الاسم المعروض والهاتف فقط — <strong>البريد غير قابل للتعديل</strong>، وتغيير كلمة المرور لا يتم من هنا.</>,
            <><strong>تعطيل / تفعيل</strong>: المستخدم المعطَّل لا يستطيع تسجيل الدخول، ويُحفظ حسابُه وبياناته.</>,
            <><strong>حذف</strong>: يظهر فقط لمن يملك <PermChip>users:delete</PermChip>، ولا يمكنك حذف حسابك الحالي.</>,
          ]}
        />
      </div>
      <Callout tone="warning" title="قيود الأدوار">
        <p className="text-sm leading-relaxed">
          دور <strong>owner</strong> محجوز ولا يمكن إسناده (مستخدم النظام المُنشأ أولاً فقط). إسناد دور
          <PermChip>admin</PermChip> يتطلب صلاحية <PermChip>roles:write</PermChip> إضافية — خلافاً للأدوار الأخرى.
        </p>
      </Callout>
      <Callout tone="danger" title="انتبه">
        <p className="text-sm leading-relaxed">
          تعطيل أو حذف المستخدم <strong>لا يُنهي جلسته الحالية</strong> فوراً؛ يسري المنع عند محاولة الوصول/تحديث الرمز
          (الترخيص يُفحص في كل طلب). أعد تحميل الصفحة لديك لتأكيد الأثر.
        </p>
      </Callout>
    </>
  );
}

function AuditLogsContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'المسار', value: <PermChip>/audit-logs</PermChip> },
          { label: 'يتطلب', value: <PermChip>audit:read</PermChip> },
          { label: 'النطاق', value: 'آخر 200 سجل' },
        ]}
      />
      <p className="text-sm leading-relaxed">
        سجل تدقيق للعمليات: <strong>الإجراء</strong> (create / update / delete / APPROVED / REJECTED / COMPLETED /
        STARTED / GOODS_RECEIPT_CREATED) مع <strong>المورد (resource)</strong>، <strong>المستخدم</strong> و<strong>البريد</strong>،
        و<strong>الوقت</strong>.
      </p>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الترشيح</h3>
        <Bullets
          items={[
            <><strong>حقل البحث عن مستخدم</strong>: اكتب جزءاً من البريد للفلترة حسب المستخدم.</>,
            <><strong>حقل المورد</strong>: اكتب اسم المورد (مثلاً منتج أو أمر شراء) للفلترة حسب المورد.</>,
            <><strong>القائمة المنسدلة للإجراء</strong>: فلترة حسب نوع العملية.</>,
            <><strong>زر التحديث</strong>: إعادة جلب آخر 200 سجل.</>,
          ]}
        />
      </div>
      <Callout tone="info">
        <p className="text-sm leading-relaxed">
          السجل <strong>قراءة فقط</strong> — لا يمكن حذف أو تعديل السجلات. لكل عملية حرجة في النظام (إنشاء/حذف/موافقة/إكمال)
          يُكتب سجل تلقائياً.
        </p>
      </Callout>
    </>
  );
}

function RolesContent() {
  return (
    <>
      <Bullets
        items={[
          <>لكل مستخدم <strong>دور</strong> (roleId) يشير إلى وثيقة في مجموعة الأدوار، والدور قائمة <strong>صلاحيات</strong>.</>,
          <>الواجهة <strong>تخفي</strong> العناصر والإجراءات التي لا تملك صلاحيتها، والواجهة الخلفية <strong>تعيد التحقق</strong> من نفس الصلاحيات — الإخفاء للتسهيل فقط، والقواعد هي جهة التنفيذ.</>,
          <>دور <strong>owner</strong> (المالك) يتجاوز كل فحوصات الصلاحيات — حساب خاص وحيد، حافظ عليه بأمان.</>,
        ]}
      />
      <Callout tone="danger" title="مهم">
        <p className="text-sm leading-relaxed">
          حتى لو رأيت زراً في الواجهة، سيرفض النظام العملية إذا لم يكن لديك الصلاحية الفعلية (رسالة
          <PermChip>permission denied</PermChip>). تأكد من صلاحيات دورك من شاشة الأدوار.
        </p>
      </Callout>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الصلاحيات الكاملة حسب المجال</h3>
        <PermTable rows={PERMISSION_ROWS} />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الأدوار الجاهزة</h3>
        <Bullets
          items={[
            <><strong>admin-role</strong>: جميع الصلاحيات.</>,
            <><strong>manager-role</strong>: قراءة وكتابة عبر المجالات، بلا حذف/موافقة لوظائف الأشخاص.</>,
            <><strong>inventory-clerk-role</strong>، <strong>procurement-officer-role</strong>، <strong>production-supervisor-role</strong>، <strong>sales-rep-role</strong>، <strong>viewer-role</strong>: وصول مقيّد حسب المجال.</>,
          ]}
        />
      </div>
      <Callout tone="info" title="إدارة الأدوار">
        <p className="text-sm leading-relaxed">
          من شاشة <strong>الأدوار</strong> يمكنك إنشاء دور مخصص واختيار صلاحياته، وتعيين الأدوار للمستخدمين يتم من شاشة <strong>المستخدمين</strong>. الأدوار النظامية محمية من الحذف.
        </p>
      </Callout>
    </>
  );
}

function MasterDataContent() {
  return (
    <>
      <Callout tone="info" title="الترتيب المقترح للإعداد">
        <p className="text-sm leading-relaxed">
          الفئات ← المنتجات ← المستودعات ← الأماكن ← الموردون ← العملاء
        </p>
      </Callout>
      <Bullets
        items={[
          <><strong>الفئات</strong>: تنظيم كتالوج المنتجات (الاسم + الوصف).</>,
          <><strong>المنتجات</strong>: الكود (SKU)، الاسم، الفئة، الوحدة، الباركود، الوصف.</>,
          <><strong>الموردون</strong>: دليل الموردين مع بيانات التواصل والعنوان والرقم الضريبي وشروط السداد.</>,
          <><strong>العملاء</strong>: بيانات التواصل والعنوان و<strong>حد الائتمان</strong> (يُستخدم في المبيعات).</>,
          <><strong>المستودعات</strong>: السجلات الفعلية التي ترتبط بها كميات المخزون.</>,
          <><strong>الأماكن</strong>: أماكن التخزين داخل المستودع.</>,
        ]}
      />
    </>
  );
}

function InventoryContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>inventory:read</PermChip> },
          { label: 'التحويلات', value: <PermChip>inventory:transfer</PermChip> },
          { label: 'الموافقة والإكمال', value: <PermChip>inventory:write</PermChip> },
        ]}
      />
      <Bullets
        items={[
          <><strong>مستويات المخزون</strong>: الكمية والمحجوز والمتاح لكل مستودع مع شارة الحالة (متوفر / مخزون منخفض / نفذ من المخزون).</>,
          <><strong>الحركات</strong>: سجل كل حركة (النوع، المنتج، المستودع، الكمية، المرجع)، مع إمكانية تسجيل حركة يدوية.</>,
          <><strong>التسويات</strong>: تصحيح الكميات بعد الجرد (تلف، خسارة، تصحيح عد، استخدام إنتاجي).</>,
          <><strong>الدفعات</strong>: تتبع تاريخ الانتهاء وحالة الجودة للدفعات.</>,
          <><strong>الأرقام التسلسلية</strong>: تتبع القطع الفردية.</>,
          <><strong>تخطيط المستودع</strong>: مناطق (تخزين، استلام، شحن، حجر صحي...) وأرفف بالسعة وتتبع الاستغلال.</>,
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">الدفعات (Lots) والأرقام التسلسلية (Serial Numbers)</h3>
        <Bullets
          items={[
            <><strong>الدفعات</strong>: تُربط بمنتج للتمييز بين مجموعات الإنتاج/الاستلام — السجل يعرض الرقم وتاريخ الانتهاء ورمز الحالة وكمية الدفعة. تُسجل تلقائياً عند الاستلام أو الإنتاج إن أُدخل رقم دفعة.</>,
            <><strong>الأرقام التسلسلية</strong>: لتتبع قطعة واحدة بعينها من شرائها حتى استهلاكها — تُسجل عند الاستلام والإنتاج وتُرصد عند الحركات (التحويل، المبيعات، أوامر العمل). عمود <strong>الحالة</strong> يوضح مكان القطعة (متاح / محجوز / مباع...).</>,
            <><strong>التخطيط</strong>: صفحة تخطيط المستودع تعرض المناطق والأرفف مع <strong>السعة المستخدمة</strong> — تساعد في معرفة المواقع المتاحة قبل وضع المخزون.</>,
          ]}
        />
        <Callout tone="info">
          <p className="text-sm leading-relaxed">
            تعقب الدفعات والأرقام التسلسلية ضروري لصناعات التتبع الكامل (تتبع جودة، استرجاع، ضمانات، شحنات).
            إن لم تستخدمها، يمكنك ترك الحقول فارغة.
          </p>
        </Callout>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">دورة حياة التحويل</h3>
        <Flow
          steps={[
            { label: 'مسودة' },
            { label: 'موافق عليه', tone: 'success' },
            { label: 'مكتمل', tone: 'success' },
          ]}
          cancelled
        />
      </div>
      <Callout tone="warning" title="قاعدة مهمة">
        <p className="text-sm leading-relaxed">
          <strong>لا يمكنك الموافقة على تحويل أنشأته بنفسك</strong> — يجب أن يوافق مستخدم آخر. الإكمال يتحقق من الكمية
          وينقص المصدر ويزيد الوجهة في معاملة واحدة.
        </p>
      </Callout>
    </>
  );
}

function ProcurementContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>procurement:read</PermChip> },
          { label: 'الإنشاء', value: <PermChip>procurement:write</PermChip> },
          { label: 'الموافقة', value: <PermChip>procurement:approve</PermChip> },
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">طلبات الشراء (PR)</h3>
        <Flow
          steps={[
            { label: 'مسودة' },
            { label: 'مُرسل' },
            { label: 'معتمد', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          الإرسال من المسودة فقط، والموافقة/الرفض على الطلبات المُرسلة. <strong>لا يمكنك الموافقة أو رفض طلب أنشأته بنفسك.</strong>
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">أوامر الشراء (PO)</h3>
        <Flow
          steps={[
            { label: 'مسودة' },
            { label: 'معتمد', tone: 'success' },
            { label: 'مُرسل', tone: 'info' },
            { label: 'مكتمل / مستلم جزئياً', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          الموافقة من المسودة فقط (<strong>لا تقبل موافقة النفس</strong>)، ثم الإرسال ثم الاستلام. التعديل متاح في مرحلة المسودة.
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">إشعارات الاستلام (GR)</h3>
        <Flow
          steps={[
            { label: 'مسودة' },
            { label: 'مرحَّل', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          تُسجَّل مقابل أمر شراء <strong>مُرسل</strong>، والترحيل يكتب حركات الوارد. الإشعارات المرحَّلة لا يمكن إلغاؤها.
        </p>
      </div>
    </>
  );
}

function ProductionContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>production:read</PermChip> },
          { label: 'الإنشاء', value: <PermChip>production:write</PermChip> },
          { label: 'الموافقة', value: <PermChip>production:approve</PermChip> },
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">قوائم المواد (BOM)</h3>
        <Flow
          steps={[
            { label: 'مسودة' },
            { label: 'نشط', tone: 'success' },
            { label: 'مؤرشف' },
          ]}
        />
        <p className="mt-2 text-sm leading-relaxed">
          قائمة مكونات الصنف (منتج، كمية، تكلفة وحدة، نسبة هالك %). التفعيل من المسودة فقط.
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">أوامر الإنتاج</h3>
        <Flow
          steps={[
            { label: 'قيد الانتظار' },
            { label: 'معتمد', tone: 'success' },
            { label: 'قيد المعالجة', tone: 'info' },
            { label: 'مكتمل', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          <strong>لا يمكنك الموافقة على أمر أنشأته بنفسك.</strong> البدء يضبط المراحل على قيد التنفيذ، والإكمال يستهلك مواد قائمة المواد.
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">مراكز العمل (Work Centers)</h3>
        <Bullets
          items={[
            <>الموارد التي ينفَّذ عليها العمل: <strong>الاسم</strong>، <strong>الكود</strong> (يُقترح تلقائياً WC-...)، <strong>السعة</strong> مع وحدتها (وحدة/ساعة، كجم/ساعة، لتر/ساعة، متر/ساعة، متر مربع/ساعة)، <strong>التكلفة في الساعة</strong>، <strong>وقت الإعداد بالدقائق</strong>، و<strong>الكفاءة %</strong> (افتراضياً 100).</>,
            <>التكلفة في الساعة والكفاءة يُستخدمان في حساب تكاليف المسارات وأوامر الإنتاج.</>,
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">المسارات (Routings)</h3>
        <Bullets
          items={[
            <>ترتيب خطوات تصنيع منتج معيّن: اربط المسار بـ <strong>منتج</strong> واسم و<strong>إصدار</strong> (مثل 1.0).</>,
            <>لكل خطوة: <strong>اسم</strong>، <strong>مركز عمل</strong>، <strong>وقت الإعداد</strong> و<strong>وقت التشغيل</strong> (بالدقائق).</>,
            <>الجدول يعرض <strong>عدد الخطوات</strong> و<strong>الوقت الكلي</strong> (إجمالي إعداد + تشغيل) لكل مسار.</>,
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">MRP (تخطيط المتطلبات)</h3>
        <Bullets
          items={[
            <>يعرض الأوامر المخططة والمتطلبات الصافية والمخزون المتوقع والأوامر المتأخرة.</>,
            <>إجراءات الأوامر المخططة: <strong>اعتماد</strong>، <strong>إلغاء</strong>، أو <strong>تحويل إلى طلب شراء</strong> (يتطلب صلاحية المشتريات).</>,
            <>يعمل بهامش أمان 10% ومهلة افتراضية 14 يوماً.</>,
          ]}
        />
      </div>
    </>
  );
}

function QualityContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>quality:read</PermChip> },
          { label: 'الإجراءات التعديلية', value: <PermChip>quality:write</PermChip> },
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">الفحوصات</h3>
        <Flow
          steps={[
            { label: 'مجدول' },
            { label: 'قيد التنفيذ', tone: 'info' },
            { label: 'مكتمل', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          الإكمال يسجل النتيجة وكميات الناجح / الراسب / المحتجز.
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">تقارير عدم المطابقة (NCR)</h3>
        <Flow
          steps={[
            { label: 'مفتوح' },
            { label: 'قيد التحقيق', tone: 'info' },
            { label: 'إجراء متخذ', tone: 'warning' },
            { label: 'مغلق', tone: 'success' },
          ]}
        />
        <p className="mt-2 text-sm leading-relaxed">
          التحقيق يسجل السبب الجذري، والإجراء المتخذ أحد: خردة، إعادة عمل، استخدام كما هو، إرجاع.
        </p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">الإجراءات التصحيحية (CAPA)</h3>
        <Flow
          steps={[
            { label: 'مفتوح' },
            { label: 'قيد التحقق', tone: 'info' },
            { label: 'فعال', tone: 'success' },
          ]}
        />
        <p className="mt-2 text-sm leading-relaxed">
          يكتمل كل بنود الإجراء ثم التحقق: نجاح التحقق يضبط <strong>فعال</strong>، وفشله يعيد الإجراء إلى <strong>مفتوح</strong>.
        </p>
      </div>
    </>
  );
}

function AssetsContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>assets:read</PermChip> },
          { label: 'الإجراءات التعديلية', value: <PermChip>assets:write</PermChip> },
        ]}
      />
      <Bullets
        items={[
          <><strong>الأصول</strong>: سجل المعدات والآلات.</>,
          <><strong>أوامر العمل</strong>: مهام الصيانة (تلقائية من الخطط أو يدوية) مع التكلفة وساعات التعطل.</>,
          <><strong>قطع الغيار</strong>: كتالوج القطع المستهلكة.</>,
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">دورة حياة أمر العمل</h3>
        <Flow
          steps={[
            { label: 'مجدول' },
            { label: 'قيد التنفيذ', tone: 'info' },
            { label: 'مكتمل', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          الأوامر المكتملة لا يمكن إلغاؤها.
        </p>
      </div>
    </>
  );
}

function SalesContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>sales:read</PermChip> },
          { label: 'الإنشاء', value: <PermChip>sales:write</PermChip> },
          { label: 'الموافقة', value: <PermChip>sales:approve</PermChip> },
        ]}
      />
      <Bullets
        items={[
          <><strong>عروض الأسعار</strong>: تُنشأ كمسودة (QTE-…)، ويمكن <strong>تحويلها إلى أمر بيع</strong>.</>,
          <><strong>أوامر البيع</strong>: تُنشأ مباشرة أو من عرض سعر (SO-…). التأكيد يحجز المخزون ويشترط تحديد مستودع.</>,
          <><strong>التسليمات</strong>: مرتبطة بأمر بيع؛ إكمال تسليم ينقص المخزون وينقل الأمر إلى مكتمل.</>,
        ]}
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold">دورة حياة أمر البيع</h3>
        <Flow
          steps={[
            { label: 'قيد الانتظار' },
            { label: 'معتمد', tone: 'success' },
            { label: 'مكتمل', tone: 'success' },
          ]}
          cancelled
        />
        <p className="mt-2 text-sm leading-relaxed">
          الإلغاء للأوامر المعتمدة يحرّر الحجوزات. يكتمل الأمر تلقائياً عند اكتمال كل تسليماته.
        </p>
      </div>
      <Callout tone="info" title="استثناء قاعدة موافقة النفس">
        <p className="text-sm leading-relaxed">
          خلافاً للتحويلات وأوامر الإنتاج، <strong>يمكن لنفس المستخدم تأكيد أمر البيع</strong> إذا كان يملك صلاحية الموافقة.
        </p>
      </Callout>
    </>
  );
}

function DocumentsContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>documents:read</PermChip> },
          { label: 'الرفع / الحذف', value: <PermChip>documents:write</PermChip> },
          { label: 'الحد الأقصى', value: '10 ميجابايت' },
        ]}
      />
      <Steps
        items={[
          <>اضغط <strong>رفع مستند</strong>، اختر ملفاً بالنقر أو الإفلات، ثم اختر <strong>الوحدة</strong> ونوع المرجع ورقمه (اختياري) واضغط رفع.</>,
          <>لتنزيل مستند اضغط <strong>تحميل</strong> في صفّه — سيُفتح أو يُنزَّل حسب النوع.</>,
          <>لحذف مستند اضغط <strong>حذف</strong> وأكّد — الحذف <strong>نهائي</strong> من المستودع.</>,
        ]}
      />
      <Callout tone="warning" title="الأنواع المسموحة">
        <p className="text-sm leading-relaxed">
          <strong>PDF، DOCX، XLSX، PNG، JPG</strong> فقط، وبحد أقصى 10 ميجابايت. أي نوع آخر أو ملف أكبر يُرفض برسالة توضيحية.
        </p>
      </Callout>
      <Callout tone="info" title="أين تُخزَّن الملفات؟">
        <p className="text-sm leading-relaxed">
          تُخزَّن الملفات في <strong>مستودع GitHub</strong> (وليس Firestore)، وتُدار عبر دوال خلفية — لذلك حذف مستند يستغرق لحظة ويظهر في التاريخ نهائياً.
        </p>
      </Callout>
    </>
  );
}

function ReportsContent() {
  return (
    <>
      <Facts
        items={[
          { label: 'يتطلب', value: <PermChip>reports:read</PermChip> },
          { label: 'أزرار التصدير', value: <PermChip>reports:export</PermChip> },
        ]}
      />
      <Bullets
        items={[
          <>التبويبات: <strong>نظرة عامة، المخزون، الإنتاج، الجودة، المشتريات</strong> — جداول مجمّعة لكل وحدة.</>,
          <>أزرار <strong>التصدير (CSV)</strong> تظهر فقط عند امتلاكك صلاحية التصدير؛ بدونها تُخفى أدوات التصدير تماماً.</>,
        ]}
      />
    </>
  );
}

function SettingsContent() {
  return (
    <>
      <Bullets
        items={[
          <><strong>الملف الشخصي</strong>: عرض بياناتك (الاسم، البريد، الدور، تاريخ الإنشاء) وتعديل الاسم والهاتف.</>,
          <><strong>تغيير كلمة المرور</strong>: أدخل الحالية + الجديدة (8 أحرف كحد أدنى) + التأكيد. الخدمة تعيد مصادقتك أولاً قبل التحديث.</>,
          <><strong>الإشعارات</strong>: قائمة كاملة مع عدد غير المقروء، وإجراءات تحديد كمقروء ومسح الكل.</>,
        ]}
      />
    </>
  );
}

function FaqContent() {
  const faqs: [string, string][] = [
    ['فشل تسجيل الدخول برسالة خطأ', 'تأكد من البريد وكلمة المرور، أو أن الحساب غير معطَّل. للاستعادة استخدم "نسيت كلمة المرور؟".'],
    ['دخلت النظام ولا تظهر عناصر القائمة', 'حسابك بلا دور معيّن — اطلب من المسؤول تعيين دور من شاشة المستخدمين.'],
    ['أرى أزراراً لكنها ترفض العملية', 'دورك يفتقر إلى الصلاحية الفعلية — تحقق من صلاحيات دورك في شاشة الأدوار.'],
    ['رفض رفع مستند', 'الملف أكبر من 10 ميجابايت أو ليس من الأنواع المسموحة (PDF/DOCX/XLSX/PNG/JPG).'],
    ['"Cannot approve your own transfer"', 'قاعدة فصل المهام: لا يمكنك الموافقة على ما أنشأته — يجب أن يوافق مستخدم آخر.'],
    ['"Only pending deliveries can be completed"', 'التسليم معالَج بالفعل — لا يمكن إكمال التسليم أكثر من مرة.'],
    ['زر تصدير CSV غير موجود', 'دورك يفتقر إلى صلاحية تصدير التقارير (reports:export).'],
    ['أخطاء "permission denied" في الكونسول', 'قواعد الأمان ترفض الإجراء بسبب صلاحية الدور — راجع الأدوار، أو سجّل الدخول بدور أوسع.'],
  ];
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
            <th className="px-3 py-2 text-start font-medium">العَرَض</th>
            <th className="px-3 py-2 text-start font-medium">السبب / الحل</th>
          </tr>
        </thead>
        <tbody>
          {faqs.map(([q, a]) => (
            <tr key={q} className="border-b align-top last:border-0">
              <td className="px-3 py-2 font-medium whitespace-nowrap">{q}</td>
              <td className="px-3 py-2 leading-relaxed text-muted-foreground">{a}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
