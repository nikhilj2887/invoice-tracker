import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function moduleOf(file, replacements = {}) {
  let source = readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8');
  for (const [key, value] of Object.entries(replacements)) source = source.replaceAll("'" + key + "'", JSON.stringify(value));
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020,
  }});
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}
const moneyURL = moduleOf('money.ts');
const currencyURL = moduleOf('currencies.ts');
const utilsURL = moduleOf('invoiceUtils.ts', { './money': moneyURL, './currencies': currencyURL });
const money = await import(moneyURL);
const utils = await import(utilsURL);
const pdf = await import(moduleOf('pdfGenerator.ts', { './invoiceUtils': utilsURL }));

test('money rounds half away from zero consistently with PostgreSQL', () => {
  assert.equal(money.calculateLineTotal(0.5, 0.01), 0.01);
  assert.equal(money.calculateLineTotal(1.5, 1.01), 1.52);
  assert.equal(money.calculateSubtotal([{ quantity:1, price:0.1 }, { quantity:1, price:0.2 }]), 0.3);
  assert.equal(money.calculateTax(0.05, 10), 0.01);
  assert.equal(money.calculateTotal(22600, 0.01), 22600.01);
  assert.equal(money.calculateTax(22600, 7), 1582);
  assert.equal(money.validMoneyInput(0.001), false);
  assert.equal(money.validMoneyInput(1.01), true);
  assert.equal(money.validMoneyInput(Infinity), false);
  assert.throws(() => money.toMinorUnits(NaN));
});

test('calendar dates and effective overdue status do not misclassify due-today or paid invoices', () => {
  assert.equal(utils.localDateKey(new Date(2027, 0, 1, 1)), '2027-01-01');
  assert.equal(utils.effectiveStatus('2027-01-01', 'Pending', '2027-01-01'), 'Pending');
  assert.equal(utils.effectiveStatus('2026-12-31', 'Pending', '2027-01-01'), 'Overdue');
  assert.equal(utils.effectiveStatus('2026-12-31', 'Paid', '2027-01-01'), 'Paid');
  assert.equal(utils.effectiveStatus('2027-01-02', 'Overdue', '2027-01-01'), 'Pending');
});

test('PDF treats stored strings as text, rejects unsafe URLs, and retains DKK totals', () => {
  const hostile = '<img src=x onerror=alert(1)>&"';
  const invoice = { invoice_number: hostile, invoice_date:'2027-01-01', due_date:'2027-01-31',
    currency:'DKK', status:'Pending', subtotal:22600, tax:0, total:22600,
    client:{ name:hostile, address:hostile, email:hostile, phone:hostile },
    notes: hostile + '\nsecond line', invoice_items:[{description:hostile,quantity:2,price:11300,total:22600}] };
  const company = {company_name:hostile,company_address:'First\nSecond', company_email:hostile,
    company_phone:hostile,logo_url:'javascript:alert(7)',signature_url:'data:text/html,<script>alert(7)</script>'};
  const html = pdf.buildInvoiceHtml(invoice, company);
  assert.ok(!html.includes(hostile));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&amp;&quot;'));
  assert.ok(html.includes('First<br>Second'));
  assert.ok(html.includes('second line'));
  assert.ok(!html.includes('javascript:alert(7)'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes("default-src 'none'"));
  assert.match(html.replace(/\s+/g, ' '), /DKK 22,600.00/);
  assert.equal(pdf.safeImageUrl('https://example.com/logo.png'), 'https://example.com/logo.png');
  assert.equal(pdf.safeImageUrl('https://user:password@example.com/logo.png'), '');
  assert.equal(pdf.safeImageUrl('http://unexpected.example/logo.png'), '');
  assert.equal(pdf.safeImageUrl('http://127.0.0.1:54321/logo.png'), 'http://127.0.0.1:54321/logo.png');
  assert.ok(pdf.buildInvoiceHtml({...invoice, client:null}, company).includes('Client unavailable'));
});
