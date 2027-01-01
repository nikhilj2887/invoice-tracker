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
const metrics=moduleOf('financeMetrics.ts',{'./money':money,'./dashboardMetrics':dashboard});
const {headers,parseCsv,validateRows,errorCsv,dateValue}=await import(moduleOf('expenseImport.ts',{'./financeMetrics':metrics,'./money':money}));
const today='2027-01-01',accounts=[{id:'bank',name:'Operating',kind:'Bank',opening_date:'2026-12-01'}];
const row=(ref='ABC')=>['2026-12-31','Operating','1,250.55','Other','Vendor, Ltd',ref,'notes'];
test('CSV quoted fields, newline, BOM, trailing empty columns and errors',()=>{
 assert.deepEqual(parseCsv('\ufeffA,B,C\r\n"x,y","say ""yes""",\r\n'),[['A','B','C'],['x,y','say "yes"','']]);
 assert.throws(()=>parseCsv('"unfinished'));assert.throws(()=>parseCsv('"closed"x'));
});
test('preview validates INR, dates, categories, accounts and duplicate rows',()=>{
 const good=validateRows([headers,row()],accounts,[],today,()=> 'request');
 assert.equal(good[0].error,'');assert.equal(good[0].value.amount,1250.55);
 const [first,second]=validateRows([headers,row(),row()],accounts,[],today);
 assert.equal(first.error,'');assert.match(second.error,/duplicate/i);
 for(const [index,value] of [[0,'2027-01-02'],[0,'2026-11-30'],[1,'Unknown'],[2,'10.001'],[2,'=100'],[2,'1,2,3'],[3,'Unknown'],[4,'']]){
  const r=row();r[index]=value;assert.ok(validateRows([headers,r],accounts,[],today)[0].error);
 }
 const existing={kind:'expense',voided_at:null,account_id:'bank',entry_date:'2026-12-31',amount:1250.55,counterparty:'vendor, ltd',reference:'abc'};
 assert.match(validateRows([headers,row()],accounts,[existing],today)[0].error,/duplicate/i);
 assert.throws(()=>validateRows([['wrong'],row()],accounts,[],today));
 assert.equal(dateValue('31-12-2026'),'2026-12-31');
 assert.match(errorCsv([{line:2,cells:['=1'],error:'Invalid'}]),/"'=1"/);
});
