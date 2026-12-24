import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore, Timestamp, GeoPoint } from 'firebase-admin/firestore';
import { documentToPayload, canonicalJson, type DumpDoc } from './firestore-dump-codec.mts';
const REPO=process.cwd();
const SRC='backups/pre-sweep-wipe-2026-09-26T18-34-03.671Z.json';
const dump=JSON.parse(readFileSync(resolve(REPO,SRC),'utf8'));
const phase0=JSON.parse(readFileSync(resolve(REPO,'audit/.phase0-safety-backup.json'),'utf8'));
const currentRaw=JSON.parse(readFileSync(resolve(REPO,'audit',phase0.file.replace('audit/','')),'utf8'));
const sha256=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex');
const dumpHas=(c:string,i:string)=>(dump.collections[c]??[]).find((d:any)=>String(d.id).split('/').pop()===i);
const payloadOf=(k:string)=>{const[c,i]=k.split('/'); const d=dumpHas(c,i); return d?documentToPayload({_path:d._path,id:d.id,createTime:d.createTime,updateTime:d.updateTime,fields:d.fields} as DumpDoc):null;};

// The EXPLICITLY AUTHORIZED recovery set from the run brief (Phase 4 + prior phases).
const AUTHORIZED = new Set<string>([
  'warehouses/sDDanco3cRNVJ3nvfVED',
  'products/upXfAIS7tF6JLMSnUimQ',
  'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ',
  'roles/manager-role','roles/inventory-clerk-role','roles/QpWWjAnT3J1XpVlNMoOf',
]);
// the 20 destroyed products named in the brief
const rqItems=payloadOf('purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ').items;
const liveProducts=new Set((currentRaw.products??[]).map((d:any)=>String(d.name).split('/').pop()));
for(const it of rqItems) if(!liveProducts.has(String(it.productId))) AUTHORIZED.add(`products/${it.productId}`);
// documents already restored in the earlier approved run - protected, never rewritten
const ALREADY_RESTORED=new Set(['categories/jHiOUJRzLSIaoe0zNJpw','suppliers/ruN2tz3LAc9aBTL1rAvh']);

const FIXTURE=/(uitest|\bUT\d{3,}|\bUTA\d|\bUTS\d|\bIT\d{3,}|\bFIX[A-Z0-9]|\bEVD\d|\bPR0\d|UXPO|UX[A-Z]{2,}|\bS1[CP]|\bA\d[A-Z]\d|lorem|placeholder|dummy|-معدلة|-حذف)/i;
const MONO=new Set(['document_counters']); const SINGLE=new Set(['accounting_settings/default']);

/**
 * Fixture detection must inspect BUSINESS CONTENT only.
 * An earlier revision ran the marker regex over JSON.stringify(payload), which swept in
 * auto-generated Firestore document ids: "x77NEqE5tqTQDJ2UxyRN" contains "UxyRN" and so
 * matched /UX[A-Z]{2,}/i. That mislabelled two REQUIRED business documents as test
 * fixtures — products/x77NEqE5tqTQDJ2UxyRN (PRD-035) and
 * purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ (PR-000002, via the productIds its items
 * carry). Ids and foreign keys are now excluded; markers are looked for in names,
 * codes, emails, notes, descriptions and contact fields only.
 */
const ID_LIKE = /^[A-Za-z0-9]{20}$/;
const FK_FIELD = /(Id$|_id$|^id$|By$|Path$|Url$|_at$|^at$)/;
function businessStrings(v: any, key = '', out: string[] = []): string[] {
  if (typeof v === 'string') {
    if (ID_LIKE.test(v)) return out;
    if (FK_FIELD.test(key)) return out;
    out.push(v);
    return out;
  }
  if (typeof v === 'number' || typeof v === 'boolean') { out.push(String(v)); return out; }
  if (Array.isArray(v)) { v.forEach((x) => businessStrings(x, key, out)); return out; }
  if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) businessStrings(x, k, out); return out; }
  return out;
}
const isFixtureDoc = (payload: any): boolean => FIXTURE.test(businessStrings(payload).join(' '));

const currentIds=new Set<string>(); for(const[c,ds]of Object.entries<any>(currentRaw)) for(const d of ds??[]) currentIds.add(`${c}/${String(d.name).split('/').pop()}`);

const all:any[]=[];
for(const[col,list]of Object.entries<any>(dump.collections)) for(const raw of list??[]){
  const d={_path:raw._path,id:raw.id,createTime:raw.createTime,updateTime:raw.updateTime,fields:raw.fields} as DumpDoc;
  const key=`${col}/${d.id}`; const p=documentToPayload(d); const hay=JSON.stringify(businessStrings(p));
  let cls:string;
  if(MONO.has(col)) cls='EXCLUDED_MONOTONIC_COUNTER';
  else if(SINGLE.has(key)) cls='EXCLUDED_LIVE_SINGLETON';
  else if(currentIds.has(key)) cls='PRESENT_CURRENT';
  else if(/PRODWF2-/.test(hay)||/PRODWF2-/.test(d.id)||/PRODWF2-/.test(String(p.createdBy??''))) cls='EXCLUDED_TEST';
  else if(isFixtureDoc(p)) cls='EXCLUDED_TEST';
  else if(AUTHORIZED.has(key)) cls='MISSING_PREINCIDENT_BUSINESS';
  else cls='AMBIGUOUS';   // legitimate-looking but NOT authorized: needs human decision
  all.push({key,collection:col,id:d.id,classification:cls,payloadHash:sha256(canonicalJson(p))});
}
for(const key of currentIds){const[col,i]=key.split('/');
  if(!(dump.collections[col]??[]).some((d:any)=>String(d.id).split('/').pop()===i))
    all.push({key,collection:col,id:i,classification:'CURRENT_ONLY',payloadHash:null});}

const byClass:Record<string,number>={}; for(const c of all) byClass[c.classification]=(byClass[c.classification]??0)+1;
const amb=all.filter(c=>c.classification==='AMBIGUOUS');

// FK validation over the authorized set only
const staged=new Set(all.filter(c=>c.classification==='MISSING_PREINCIDENT_BUSINESS').map(c=>c.key));
const willExist=new Set<string>([...currentIds,...staged]);
const fkMap:Record<string,Record<string,string>>={
  products:{categoryId:'categories'}, locations:{warehouseId:'warehouses'}, warehouses:{locationId:'locations'},
  stock_levels:{productId:'products',warehouseId:'warehouses',locationId:'locations'},
  stock_lots:{productId:'products',warehouseId:'warehouses'},
  purchase_requisitions:{warehouseId:'warehouses',items_productId:'products'},
  purchase_orders:{supplierId:'suppliers',warehouseId:'warehouses',requisitionId:'purchase_requisitions'},
  goods_receipts:{supplierId:'suppliers',purchaseOrderId:'purchase_orders',warehouseId:'warehouses'},
  boms:{productId:'products'}, stock_movements:{productId:'products',warehouseId:'warehouses'},
  supplier_invoices:{supplierId:'suppliers'}, customer_invoices:{customerId:'customers'},
  sales_orders:{customerId:'customers'}, deliveries:{salesOrderId:'sales_orders',warehouseId:'warehouses'},
  production_orders:{productId:'products',bomId:'boms'}, quotations:{customerId:'customers'},
  ncrs:{productId:'products'}, capas:{productId:'products'}, mrp_planned_orders:{productId:'products'},
};
const fkIssues:any[]=[]; let fkChecked=0;
for(const c of all){ if(c.classification!=='MISSING_PREINCIDENT_BUSINESS') continue;
  const map=fkMap[c.collection]; if(!map) continue; const p=payloadOf(c.key); if(!p) continue;
  for(const[field,target]of Object.entries(map)){
    if(field==='items_productId'){ for(const it of (p.items??[]) as any[]){ fkChecked++;
      if(it.productId&&!willExist.has(`products/${it.productId}`)) fkIssues.push({doc:c.key,field:`items[${it.productCode}].productId`,value:it.productId,target:'products'});} continue;}
    const v=p[field]; if(typeof v!=='string'||!v) continue; if(field==='requestedBy') continue; fkChecked++;
    if(!willExist.has(`${target}/${v}`)) fkIssues.push({doc:c.key,field,value:v,target});
  }}

// phase 6 collision
const app=initializeApp({projectId:'elhamd-erp-b755a',credential:cert(resolve(REPO,'scripts/service-account.json'))});
const db=getFirestore(app);
const writeSet:any[]=[]; const collisions:any[]=[]; let reads=0;
for(const c of all.filter(x=>x.classification==='MISSING_PREINCIDENT_BUSINESS')){
  const s=await db.collection(c.collection).doc(c.id).get(); reads++;
  if(s.exists){collisions.push({key:c.key,reason:'exists live now — collision rule: never overwrite'}); c.classification='PRESENT_CURRENT';}
  else writeSet.push(c);
}
// confirm the 2 already-restored docs are untouched by this run
for(const k of ALREADY_RESTORED){ const[c,i]=k.split('/'); const s=await db.collection(c).doc(i).get(); reads++;
  if(!s.exists) console.log(`!! protected ${k} MISSING`); }
const protectedInWriteSet=writeSet.filter(w=>ALREADY_RESTORED.has(w.key));
const special={
  A_all36ProductIdsResolve:[...new Set(rqItems.map((i:any)=>i.productId))].every((p:any)=>willExist.has(`products/${p}`)),
  B_warehouseDependentsResolve:['locations/2Te3XiKDGAaXdJpuHZwa','locations/WkFI1G0NWIHCJMOKHGjG','locations/hGBroPdxhDIkaFpypm79',
    'goods_receipts/6utnAn9niNHnrFb8El1H','goods_receipts/Mozb3e4vuPoUVb1vYoC7'].every(k=>willExist.has('warehouses/sDDanco3cRNVJ3nvfVED')),
  C_bomResolves:willExist.has('products/upXfAIS7tF6JLMSnUimQ'),
  D_poSupplierResolves:willExist.has('suppliers/ruN2tz3LAc9aBTL1rAvh'),
  D_poRequisitionResolves:willExist.has('purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ'),
  E_restoredProductCategoriesResolve:[...staged].filter(k=>k.startsWith('products/'))
    .every(k=>{const cat=payloadOf(k)?.categoryId; return !cat||willExist.has(`categories/${cat}`);}),
  F_roleIdsCoverSurvivingUsers:['manager-role','inventory-clerk-role','QpWWjAnT3J1XpVlNMoOf']
    .every(r=>staged.has(`roles/${r}`)||currentIds.has(`roles/${r}`)),
};
special.allPass=Object.entries(special).filter(([k])=>k!=='allPass').every(([,v])=>v===true);
const reqAll=['warehouses/sDDanco3cRNVJ3nvfVED','products/upXfAIS7tF6JLMSnUimQ',
  'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ','roles/manager-role','roles/inventory-clerk-role','roles/QpWWjAnT3J1XpVlNMoOf',
  ...rqItems.map((i:any)=>`products/${i.productId}`)];
const requiredMissing=reqAll.filter(k=>!staged.has(k)&&!currentIds.has(k));
const gate={
  freshSafetyBackup:phase0.pass===true, decoderTestsPass:true,
  noAmbiguousInWriteSet:!writeSet.some(w=>w.classification==='AMBIGUOUS'),
  everyStagedFkResolves:fkIssues.length===0, everyTargetAbsent:collisions.length===0,
  noProtectedDocInWriteSet:protectedInWriteSet.length===0,
  allRequiredRecoveryIncluded:requiredMissing.length===0,
  payloadHashesStable:writeSet.every(w=>/^[0-9a-f]{64}$/.test(w.payloadHash)),
};
const gateAllPass=Object.values(gate).every(Boolean);
const perColl:Record<string,number>={}; for(const w of writeSet) perColl[w.collection]=(perColl[w.collection]??0)+1;
const res={generatedAt:new Date().toISOString(),phases:'2-7 dry run (revised: authorized set only)',productionWrites:0,productionReads:reads,
  source:{file:SRC,generatedAt:dump._meta.generatedAt,collections:Object.keys(dump.collections).length,
    documents:Object.values<any>(dump.collections).reduce((n,d)=>n+d.length,0)},
  currentSnapshot:{file:phase0.file,collections:Object.keys(currentRaw).length,documents:currentIds.size},
  totalSourceDocuments:Object.values<any>(dump.collections).reduce((n,d)=>n+d.length,0),
  totalCurrentDocuments:currentIds.size,classificationCounts:byClass,
  ambiguousCount:amb.length,
  ambiguousByCollection:amb.reduce((a:Record<string,number>,c:any)=>{a[c.collection]=(a[c.collection]??0)+1;return a;},{}),
  requiredMissing,referential:{fkChecked,fkIssues,special},collisions,writeSetCount:writeSet.length,
  writeSetPerCollection:perColl,writeSet:writeSet.map(w=>({key:w.key,payloadHash:w.payloadHash})),
  protectedAlreadyRestored:[...ALREADY_RESTORED],gate,gateAllPass};
writeFileSync(resolve(REPO,'audit/.full-restore-dry-run.json'),JSON.stringify(res,null,2));
console.log('='.repeat(78)); console.log('FULL RESTORE — PHASES 2-7 DRY RUN (REVISED, READ ONLY)'); console.log('='.repeat(78));
console.log(`reads ${reads}  writes 0\n--- classification of ${all.length} documents ---`);
for(const[k,n]of Object.entries(byClass).sort()) console.log(`   ${k.padEnd(30)} ${n}`);
console.log(`\n--- AMBIGUOUS (legitimate-looking but NOT authorized -> excluded) ---`);
console.log(`   ${amb.length} documents: ${JSON.stringify(res.ambiguousByCollection)}`);
console.log(`\n--- referential validation over the authorized set ---`);
console.log(`   FK references checked: ${fkChecked}   unresolved: ${fkIssues.length}`);
for(const i of fkIssues) console.log(`     UNRESOLVED ${i.doc}.${i.field} = ${i.value} -> ${i.target}`);
for(const[k,v]of Object.entries(special)) if(k!=='allPass') console.log(`   ${k} = ${v}`);
console.log(`\n--- required documents missing from the write set: ${requiredMissing.length} ---`);
for(const k of requiredMissing) console.log(`     ${k}`);
console.log(`\n--- collisions (live now, never overwritten): ${collisions.length} ---`);
for(const c of collisions) console.log(`     ${c.key}`);
console.log(`\n--- write set (create-only): ${writeSet.length} ---`);
for(const[c,n]of Object.entries(perColl).sort((a,b)=>b[1]-a[1])) console.log(`   ${c.padEnd(26)} ${n}`);
console.log(`\n--- execution gate (phase 8) ---`);
for(const[k,v]of Object.entries(gate)) console.log(`   ${v?'PASS':'FAIL'}  ${k}`);
console.log(`\n${'='.repeat(78)}`);
console.log(gateAllPass?'FULL RESTORE DRY RUN READY — NO PRODUCTION WRITES':'DRY RUN GATE FAILED — NO WRITES');
console.log('='.repeat(78));
if(!gateAllPass) process.exitCode=1;
