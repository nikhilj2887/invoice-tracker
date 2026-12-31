import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
function moduleOf(path,replacements={}) {
 let source=readFileSync(new URL('../src/lib/'+path,import.meta.url),'utf8');
 for(const [k,v] of Object.entries(replacements))source=source.replaceAll("'"+k+"'",JSON.stringify(v));
 return 'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText).toString('base64');
}
const money=moduleOf('money.ts'),utils=moduleOf('invoiceUtils.ts',{'./money':money,'./currencies':moduleOf('currencies.ts')}),dashboard=moduleOf('dashboardMetrics.ts',{'./money':money,'./invoiceUtils':utils});
const {accountBalance,accountPeriod,accountMovement,reconcile,financeMetrics,unallocatedReceipts,parseInr,actualDate,csvCell}=await import(moduleOf('financeMetrics.ts',{'./money':money,'./dashboardMetrics':dashboard}));
const today='2026-12-31',range={start:'2026-12-01',end:today};
const bank={id:'bank',name:'Operating',kind:'Bank',opening_date:'2026-12-01',opening_balance:10000},cash={id:'cash',name:'Cash',kind:'Cash',opening_date:'2026-12-01',opening_balance:0};
const e=(id,kind,amount,extra={})=>({id,kind,amount,account_id:'bank',entry_date:'2026-12-15',category:'Hosting',voided_at:null,...extra});
const r=(id,amount,extra={})=>({id,received_inr:amount,receipt_date:'2026-12-15',voided_at:null,...extra});
test('exact minor-unit cashbook: transfer affects both accounts but no consolidated revenue/expense',()=>{
 const entries=[e('a','expense',10.21),e('b','transfer',1000.12,{destination_id:'cash'}),e('c','other_income',50.01),e('d','funding',40.20),e('e','withdrawal',5.03)];
 assert.equal(accountMovement(entries[1],'cash'),100012n);
 assert.equal(accountBalance(bank,entries,today),9074.85);
 assert.equal(accountBalance(cash,entries,today),1000.12);
 const m=financeMetrics({accounts:[bank,cash],entries,statements:[]},[],range,today);
 assert.equal(m.income,50.01);assert.equal(m.expenses,10.21);assert.equal(m.surplus,39.8);
});
test('invoice credit counted once whether allocated or not; voids excluded; fees not subtracted again',()=>{
 const receipts=[r('p1',146000,{bank_charges_inr:100}),r('p2',149000),r('p3',100,{voided_at:today})];
 const entries=[e('a','invoice_receipt',146000,{payment_id:'p1'}),e('b','expense',2000),e('c','expense',20,{voided_at:today}),e('d','invoice_receipt',149000,{payment_id:'p2',voided_at:today})];
 const m=financeMetrics({accounts:[bank],entries,statements:[]},receipts,range,today);
 assert.equal(m.income,295000);assert.equal(m.expenses,2000);assert.equal(m.surplus,293000);
 assert.equal(m.bankBalance,154000);assert.deepEqual(unallocatedReceipts(receipts,entries).map(p=>p.id),['p2']);
});
test('opening balance and pre-period movements carried forward, future/pre-opening never included',()=>{
 const entries=[e('a','expense',100,{entry_date:'2026-11-30'}),e('b','funding',100,{entry_date:'2026-12-02'}),e('c','expense',200,{entry_date:'2026-12-22'}),e('d','other_income',50,{entry_date:'2027-01-01'})];
 assert.equal(accountBalance(bank,entries,'2026-11-30'),null);
 assert.deepEqual(accountPeriod(bank,entries,{start:'2026-12-20',end:'2027-01-01'},today),{opening:10100,inflow:0,outflow:200,closing:9900,start:'2026-12-20',end:today});
});
test('statement difference uses date-specific balances, changes after void and never posts adjustment',()=>{
 const entries=[e('a','expense',500),e('b','funding',1000,{entry_date:'2026-12-30'})];
 const statement={statement_date:'2026-12-20',statement_balance:9500};
 assert.deepEqual(reconcile(statement,bank,entries),{book:9500,difference:0,matched:true});
 entries[0].voided_at=today;
 assert.deepEqual(reconcile(statement,bank,entries),{book:10000,difference:-500,matched:false});
 assert.equal(accountBalance(bank,entries,today),11000);
});
test('period selection by actual transaction and receipt date, category and monthly aggregates',()=>{
 const receipts=[r('a',100,{receipt_date:'2026-11-30'}),r('b',200),r('c',300,{receipt_date:'2027-01-01'})];
 const entries=[e('a','expense',20,{category:'Hosting'}),e('b','expense',30,{category:'Salaries'}),e('c','expense',50,{category:'Hosting'}),e('d','expense',90,{entry_date:'2026-11-30'})];
 const m=financeMetrics({accounts:[bank],entries,statements:[]},receipts,range,today);
 assert.equal(m.income,200);assert.equal(m.expenses,100);
 assert.deepEqual(m.categories,[{category:'Hosting',amount:70},{category:'Salaries',amount:30}]);
 assert.deepEqual(m.months,[{month:'2026-12',income:200,expense:100,surplus:100}]);
});
test('validate decimal/date and protect CSV formula fields',()=>{
 assert.equal(parseInr('1000.05'),1000.05);assert.equal(parseInr('-5.50',true),-5.5);assert.equal(parseInr('0',true),0);
 for(const val of ['','NaN','Infinity','0','-1','1.001','1000000000000'])assert.throws(()=>parseInr(val));
 assert.throws(()=>actualDate('2026-02-30',today));assert.throws(()=>actualDate('2027-01-01',today));
 assert.equal(csvCell('=SUM(1,1)'),'"\'=SUM(1,1)"');assert.equal(csvCell('a"b'),'"a""b"');assert.equal(csvCell(-1),'"-1"');
});
