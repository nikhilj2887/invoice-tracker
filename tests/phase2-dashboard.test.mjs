import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function moduleOf(file, replacements = {}) {
  let source = readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8');
  for (const [key, value] of Object.entries(replacements)) source = source.replaceAll("'" + key + "'", JSON.stringify(value));
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}
const money = moduleOf('money.ts');
const utils = moduleOf('invoiceUtils.ts', { './money': money, './currencies': moduleOf('currencies.ts') });
const { ALL_CLIENTS, UNKNOWN_CLIENT, periodRange, validDateKey, dashboardClients, filterDashboard, currencyBreakdown, dashboardMetrics, invoiceTrend } = await import(moduleOf('dashboardMetrics.ts', { './invoiceUtils': utils, './money': money }));
const today = '2027-01-01';
const all = { start: '', end: '' };
const invoice = (id, overrides = {}) => ({
  id, invoice_number: 'INV-' + id, client_id: 'a', client: { id: 'a', name: 'Alpha' },
  invoice_date: '2027-01-01', due_date: '2027-01-31', created_at: '2027-01-01T10:00:00Z',
  total: 11300, currency: 'DKK', status: 'Pending', ...overrides,
});

test('period presets use calendar month, calendar quarter and Indian April–March financial year', () => {
  assert.deepEqual(periodRange('month', '2028-02-12', all), { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(periodRange('quarter', '2027-12-31', all), { start: '2027-10-01', end: '2027-12-31' });
  assert.deepEqual(periodRange('fy', '2027-03-31', all), { start: '2026-04-01', end: '2027-03-31' });
  assert.deepEqual(periodRange('fy', '2027-04-01', all), { start: '2027-04-01', end: '2028-03-31' });
  assert.deepEqual(periodRange('all', today, all), all);
});

test('custom ranges reject invalid, incomplete and reversed dates; inclusively filter invoice dates', () => {
  for (const date of ['2027-02-29', '2027-13-01', '2027-02-30', '', 'Jan 1']) assert.equal(validDateKey(date), false);
  assert.equal(validDateKey('2028-02-29'), true);
  assert.equal(periodRange('custom', today, { start: '2027-01-02', end: today }), null);
  assert.equal(periodRange('custom', today, { start: today, end: '' }), null);
  const range = periodRange('custom', today, { start: today, end: '2027-01-31' });
  assert.deepEqual(filterDashboard([invoice('before',{invoice_date:'2026-12-31'}), invoice('first'), invoice('last',{invoice_date:'2027-01-31'}), invoice('after',{invoice_date:'2027-02-01'})], range, ALL_CLIENTS).map(i => i.id), ['first','last']);
});

test('currency isolation and exact minor-unit totals; paid is not bank receipts', () => {
  const rows = [invoice('1',{status:'Paid',total:0.1}), invoice('2',{status:'Paid',total:0.2}), invoice('3',{total:22600}), invoice('4',{total:0.01,due_date:'2026-12-31'}), invoice('5',{currency:'INR',total:150000,status:'Paid'}), invoice('6',{currency:'USD',total:200})];
  const m = dashboardMetrics(rows, 'DKK', all, today);
  assert.equal(m.billed, 22600.31); assert.equal(m.paid, 0.3);
  assert.equal(m.outstanding,22600.01); assert.equal(m.pending,22600); assert.equal(m.overdue,0.01);
  assert.deepEqual([m.count,m.paidCount,m.pendingCount,m.overdueCount],[4,2,1,1]);
  assert.equal(m.recent.length,4); assert.equal(m.topClients[0].paid,0.3);
  const currencies = currencyBreakdown(rows,today);
  assert.deepEqual(currencies.map(c=>[c.currency,c.billed]),[['DKK',22600.31],['INR',150000],['USD',200]]);
  assert.equal('bankBalance' in m,false); assert.equal('profit' in m,false);
});

test('client filter uses stable IDs, not equal names; unknown client remains selectable', () => {
  const rows = [invoice('1'),invoice('2',{client_id:'b',client:{id:'b',name:'Alpha'}}),invoice('3',{client_id:null,client:null})];
  assert.equal(dashboardClients(rows).length,3);
  assert.deepEqual(filterDashboard(rows,all,'b').map(i=>i.id),['2']);
  assert.deepEqual(filterDashboard(rows,all,UNKNOWN_CLIENT).map(i=>i.id),['3']);
  assert.equal(filterDashboard(rows,all,ALL_CLIENTS).length,3);
});

test('aging boundaries and due-today status are calendar-based; paid invoices never age', () => {
  const rows = ['2027-01-01','2026-12-31','2026-12-02','2026-12-01','2026-11-02','2026-11-01','2026-10-03','2026-10-02'].map((due_date,i)=>invoice(String(i),{due_date,total:1,status:'Overdue'}));
  rows.push(invoice('paid',{due_date:'2026-01-01',total:100,status:'Paid'}));
  const m = dashboardMetrics(rows,'DKK',all,today);
  assert.deepEqual(m.aging.map(r=>r.count),[1,2,2,2,1]);
  assert.equal(m.overdue,7); assert.equal(m.outstanding,8); assert.equal(m.paid,100);
});

test('upcoming includes today and day 30, excludes overdue, paid and day 31, sorted by due date', () => {
  const rows = [invoice('31',{due_date:'2027-02-01'}),invoice('30'),invoice('today',{due_date:today,status:'Overdue'}),invoice('over',{due_date:'2026-12-31'}),invoice('paid',{status:'Paid'})];
  const m = dashboardMetrics(rows,'DKK',all,today);
  assert.deepEqual(m.upcoming.map(i=>i.id),['today','30']); assert.equal(m.upcomingCount,2);
});

test('trend contains empty months, correct grouping and signed legacy values', () => {
  const rows=[invoice('1',{invoice_date:'2026-11-01',status:'Paid',total:0.1}),invoice('2',{invoice_date:'2027-01-01',total:0.2}),invoice('3',{invoice_date:'2027-01-01',status:'Paid',total:-0.01})];
  const trend=invoiceTrend(rows,{start:'2026-11-01',end:'2027-01-31'});
  assert.equal(trend.grouping,'month');
  assert.deepEqual(trend.rows.map(r=>[r.billed,r.paid]),[[0.1,0.1],[0,0],[0.19,-0.01]]);
  assert.equal(invoiceTrend(rows,{start:'2025-01-01',end:'2027-01-31'}).grouping,'quarter');
  assert.equal(invoiceTrend(rows,{start:'2020-01-01',end:'2027-01-31'}).grouping,'year');
});

test('empty or unrepresented currency has no fabricated values, recent invoices or upcoming amounts', () => {
  const m=dashboardMetrics([invoice('1')],'INR',all,today);
  assert.deepEqual([m.count,m.billed,m.paid,m.outstanding,m.overdue],[0,0,0,0,0]);
  assert.deepEqual(m.recent,[]); assert.deepEqual(m.upcoming,[]); assert.deepEqual(m.topClients,[]);
});
