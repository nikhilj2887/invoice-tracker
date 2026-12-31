import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
function moduleOf(file,replacements={}){
 let source=readFileSync(new URL('../src/lib/'+file,import.meta.url),'utf8');
 for(const [k,v] of Object.entries(replacements))source=source.replaceAll("'"+k+"'",JSON.stringify(v));
 return 'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText).toString('base64');
}
const money=moduleOf('money.ts');
const utils=moduleOf('invoiceUtils.ts',{'./money':money,'./currencies':moduleOf('currencies.ts')});
const dashboard=moduleOf('dashboardMetrics.ts',{'./money':money,'./invoiceUtils':utils});
const {dashboardMetrics,ALL_CLIENTS,currencyBreakdown}=await import(dashboard);
const {receiptMetrics,validateReceipt,netRate,indiaDateKey,availableReceiptMinor}=await import(moduleOf('receiptMetrics.ts',{'./money':money,'./dashboardMetrics':dashboard}));
const sample=(id,extra={})=>({id,invoice_number:'INV-'+id,client_id:'c1',client:{id:'c1',name:'DK Test'},invoice_date:'2026-11-01',due_date:'2026-12-01',created_at:'2026-11-01T00:00:00Z',currency:'DKK',total:22600,status:'Pending',recorded_payment_total:11300,...extra});
const receipt=(id,extra={})=>({id,invoice_id:'1',currency:'DKK',amount_applied:11300,received_inr:146000,bank_charges_inr:100,deductions_inr:20,receipt_date:'2026-12-30',voided_at:null,...extra});
const range={start:'2026-12-01',end:'2026-12-31'};
const form={amount:'11300',credit:'146000.00',charges:'100',deductions:'20',date:'2026-12-30',reference:'BANK',method:'Bank transfer',notes:''};

test('partial recorded settlements reduce outstanding, aging and overdue but not invoice face value',()=>{
 const m=dashboardMetrics([sample('1')],'DKK',range,'2026-12-31');
 assert.equal(m.billed,22600);assert.equal(m.applied,11300);assert.equal(m.paid,0);
 assert.equal(m.outstanding,11300);assert.equal(m.overdue,11300);assert.equal(m.aging[1].amount,11300);
 assert.equal(m.clientSummary[0].applied,11300);
 assert.equal(currencyBreakdown([sample('1')],'2026-12-31')[0].outstanding,11300);
});
test('legacy marked-paid invoice remains paid but actual collections are not invented',()=>{
 const i=sample('1',{status:'Paid',payment_legacy_paid:true,recorded_payment_total:0});
 assert.equal(dashboardMetrics([i],'DKK',range,'2026-12-31').outstanding,0);
 assert.equal(receiptMetrics([],[i],range,ALL_CLIENTS).received,0);
 assert.equal(availableReceiptMinor(i),2260000n);
});
test('receipt month independent of invoice date; void and outside-period receipts excluded',()=>{
 const invoices=[sample('1')];
 const rows=[receipt('a'),receipt('b',{received_inr:149000,receipt_date:'2026-12-31'}),receipt('c',{receipt_date:'2027-01-01'}),receipt('d',{voided_at:'2026-12-31T00:00:00Z'})];
 const m=receiptMetrics(rows,invoices,range,ALL_CLIENTS);
 assert.equal(m.received,295000);assert.equal(m.count,2);assert.equal(m.charges,200);assert.equal(m.deductions,40);
 assert.equal(m.months[0].credit,295000);assert.equal(m.clients[0].credit,295000);
});
test('original currencies isolated while INR credit sums by client and date',()=>{
 const invoices=[sample('1'),sample('2',{currency:'INR',client_id:'c2',client:{id:'c2',name:'INR Test'}})];
 const rows=[receipt('a',{received_inr:0.1}),receipt('b',{invoice_id:'2',currency:'INR',amount_applied:0.2,received_inr:0.2})];
 const m=receiptMetrics(rows,invoices,range,ALL_CLIENTS);
 assert.equal(m.received,0.3);assert.deepEqual(m.currencies.map(r=>[r.currency,r.applied,r.credit]),[['DKK',11300,0.1],['INR',0.2,0.2]]);
 assert.equal(receiptMetrics(rows,invoices,range,'c2').received,0.2);
});
test('receipt validation rejects overpayments, precision, invalid dates and missing actual credit',()=>{
 assert.deepEqual(validateReceipt(form,sample('1'),'2026-12-31'),{amount:11300,credit:146000,charges:100,deductions:20});
 for(const patch of [{amount:'11300.01'},{credit:''},{credit:'0'},{credit:'0.001'},{charges:'-1'},{date:'2027-01-01'},{date:'2026-02-30'}])assert.throws(()=>validateReceipt({...form,...patch},sample('1'),'2026-12-31'));
});
test('INR receipt reconciliation and actual net rate, India receipt calendar',()=>{
 const i=sample('1',{currency:'INR',total:1000,recorded_payment_total:0});
 assert.throws(()=>validateReceipt({...form,amount:'1000',credit:'900',charges:'10',deductions:'0'},i,'2026-12-31'),/must equal/);
 assert.equal(validateReceipt({...form,amount:'1000',credit:'900',charges:'30',deductions:'70'},i,'2026-12-31').credit,900);
 assert.equal(netRate(receipt('a',{received_inr:295000,amount_applied:22600})).toFixed(4),'13.0531');
 assert.equal(indiaDateKey(new Date('2026-12-31T19:00:00Z')),'2027-01-01');
});
