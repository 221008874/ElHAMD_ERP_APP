const fs = require('fs');
const crypto = require('crypto');
const sa = JSON.parse(fs.readFileSync('scripts/service-account.json', 'utf8'));

async function saToken() {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const p = Buffer.from(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })).toString('base64url');
  const s = crypto.createSign('RSA-SHA256');
  s.update(h + '.' + p);
  const assertion = h + '.' + p + '.' + s.sign(sa.private_key, 'base64url');
  const t = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) }).then(r => r.json());
  return t.access_token;
}

const DEFAULT_CHART = [
  { code: '1000', name: 'الأصول', accountType: 'asset', level: 1, isGroup: true, allowPosting: false, description: 'الموارد المملوكة للمنشأة' },
  { code: '1100', name: 'الأصول المتداولة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false },
  { code: '1110', name: 'النقدية', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, category: 'current_asset' },
  { code: '1120', name: 'البنوك', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, category: 'current_asset' },
  { code: '1130', name: 'حسابات القبض', accountType: 'asset', level: 3, parentCode: '1100', isGroup: false, allowPosting: true, description: 'المبالغ المستحقة للعملاء', category: 'current_asset', cashFlowCategory: 'operating' },
  { code: '1140', name: 'المخزون', accountType: 'asset', level: 3, parentCode: '1100', isGroup: true, allowPosting: false, category: 'current_asset' },
  { code: '1141', name: 'المواد الخام', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'المخزون من المواد الخام المستخدمة في الإنتاج', category: 'current_asset', isInventory: true },
  { code: '1145', name: 'المخزون تحت التشغيل (WIP)', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'تكلفة المواد والعمالة والmişروفات المحملة على الإنتاج الجاري', category: 'current_asset', isInventory: true },
  { code: '1150', name: 'البضائع التامة الصنع', accountType: 'asset', level: 4, parentCode: '1140', isGroup: false, allowPosting: true, description: 'تكلفة المنتجات المكتملة الإنتاج', category: 'current_asset' },
  { code: '1200', name: 'الأصول غير المتداولة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false },
  { code: '1210', name: 'المباني', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1220', name: 'الآلات والمعدات', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1230', name: 'المركبات', accountType: 'asset', level: 3, parentCode: '1200', isGroup: false, allowPosting: true, category: 'non_current_asset', cashFlowCategory: 'investing' },
  { code: '1290', name: 'إهلاك الأصول الثابتة', accountType: 'asset', level: 2, parentCode: '1000', isGroup: true, allowPosting: false, description: 'حسابات الإهلاك التراكمي (حساب خصم)' },
  { code: '1291', name: 'إهلاك المباني', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للمباني', category: 'accum_depreciation' },
  { code: '1292', name: 'إهلاك الآلات والمعدات', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للآلات والمعدات', category: 'accum_depreciation' },
  { code: '1293', name: 'إهلاك المركبات', accountType: 'asset', level: 3, parentCode: '1290', isGroup: false, allowPosting: true, description: 'الإهلاك التراكمي للمركبات', category: 'accum_depreciation' },
  { code: '2000', name: 'الخصوم', accountType: 'liability', level: 1, isGroup: true, allowPosting: false, description: 'الالتزامات المالية على المنشأة' },
  { code: '2100', name: 'الخصوم المتداولة', accountType: 'liability', level: 2, parentCode: '2000', isGroup: true, allowPosting: false },
  { code: '2110', name: 'حسابات الدفع', accountType: 'liability', level: 3, parentCode: '2100', isGroup: false, allowPosting: true, description: 'المبالغ المستحقة للموردين', category: 'current_liability' },
  { code: '2120', name: 'الاستحقاقات', accountType: 'liability', level: 3, parentCode: '2100', isGroup: false, allowPosting: true, category: 'current_liability' },
  { code: '2200', name: 'الخصوم غير المتداولة', accountType: 'liability', level: 2, parentCode: '2000', isGroup: true, allowPosting: false },
  { code: '2210', name: 'القروض طويلة الأجل', accountType: 'liability', level: 3, parentCode: '2200', isGroup: false, allowPosting: true, category: 'non_current_liability', cashFlowCategory: 'financing' },
  { code: '3000', name: 'حقوق الملكية', accountType: 'equity', level: 1, isGroup: true, allowPosting: false },
  { code: '3100', name: 'رأس المال', accountType: 'equity', level: 2, parentCode: '3000', isGroup: false, allowPosting: true, category: 'equity', cashFlowCategory: 'financing' },
  { code: '3200', name: 'الأرباح المحتجزة', accountType: 'equity', level: 2, parentCode: '3000', isGroup: false, allowPosting: true, category: 'equity' },
  { code: '4000', name: 'الإيرادات', accountType: 'revenue', level: 1, isGroup: true, allowPosting: false },
  { code: '4100', name: 'إيرادات المبيعات', accountType: 'revenue', level: 2, parentCode: '4000', isGroup: false, allowPosting: true, category: 'revenue', cashFlowCategory: 'operating' },
  { code: '5000', name: 'المصروفات', accountType: 'expense', level: 1, isGroup: true, allowPosting: false },
  { code: '5100', name: 'تكلفة البضاعة المباعة', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'cogs', cashFlowCategory: 'operating' },
  { code: '5200', name: 'مصروفات التشغيل', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5300', name: 'الرواتب والأجور', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5400', name: 'الإيجار والمرافق', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5500', name: 'مصروفات التصنيع', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة العمالة والآلات المحملة على الإنتاج', category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5600', name: 'البواقي الإنتاجية', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة المواد والمنتجات التالفة أثناء الإنتاج', category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5700', name: 'فروقات التكلفة الإنتاجية', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'الفرق بين التكلفة الفعلية والتكلفة المعيارية', category: 'operating_expense', cashFlowCategory: 'operating' },
  { code: '5800', name: 'مصروف الإهلاك', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'تكلفة إهلاك الأصول الثابتة', category: 'other_income' },
  { code: '5900', name: 'خسارة التخلص من الأصول', accountType: 'expense', level: 2, parentCode: '5000', isGroup: false, allowPosting: true, description: 'الخسارة الناتجة عن التخلص من أصل', category: 'other_expense' },
];

const FISCAL_PERIODS = [
  { id: '2026', name: '2026', status: 'open', granularity: 'yearly', startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T23:59:59Z' },
  { id: '2027', name: '2027', status: 'open', granularity: 'yearly', startDate: '2027-01-01T00:00:00Z', endDate: '2027-12-31T23:59:59Z' },
];

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  return { stringValue: String(v) };
}
function toFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    // timestamps
    if (k === 'createdAt' || k === 'updatedAt' || k === 'startDate' || k === 'endDate') {
      fields[k] = { timestampValue: v };
    } else {
      fields[k] = toValue(v);
    }
  }
  return fields;
}

(async () => {
  const token = await saToken();
  const now = new Date().toISOString();
  console.log('Restoring accounts...');
  let writes = DEFAULT_CHART.map(a => ({
    update: {
      name: `projects/${sa.project_id}/databases/(default)/documents/accounts/${a.code}`,
      fields: toFields({
        code: a.code,
        name: a.name,
        accountType: a.accountType,
        level: a.level,
        parentCode: a.parentCode ?? null,
        isGroup: a.isGroup,
        allowPosting: a.allowPosting,
        description: a.description ?? null,
        category: a.category ?? null,
        cashFlowCategory: a.cashFlowCategory ?? null,
        isInventory: a.isInventory ?? null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
    }
  }));
  // batchWrite max 500 per request
  for (let i = 0; i < writes.length; i += 500) {
    const batch = writes.slice(i, i+500);
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:batchWrite`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ writes: batch })
    }).then(r => r.json());
    console.log(`Accounts batch ${i/500+1}:`, JSON.stringify(res).slice(0,120));
  }
  console.log(`Restored ${DEFAULT_CHART.length} accounts`);

  console.log('Restoring fiscal periods...');
  writes = FISCAL_PERIODS.map(p => ({
    update: {
      name: `projects/${sa.project_id}/databases/(default)/documents/fiscal_periods/${p.id}`,
      fields: toFields({
        name: p.name,
        periodNumber: p.id,
        status: p.status,
        granularity: p.granularity,
        startDate: p.startDate,
        endDate: p.endDate,
        createdAt: now,
        updatedAt: now,
      })
    }
  }));
  for (let i = 0; i < writes.length; i += 500) {
    const batch = writes.slice(i, i+500);
    const res = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents:batchWrite`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ writes: batch })
    }).then(r => r.json());
    console.log(`Periods batch ${i/500+1}:`, JSON.stringify(res).slice(0,120));
  }
  console.log(`Restored ${FISCAL_PERIODS.length} fiscal periods`);
  console.log('Done');
})().catch(e => { console.error(e); process.exit(1); });
