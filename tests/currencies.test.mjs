import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function asModule(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  });
  return 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
}

const currencies = await import(asModule(readFileSync(new URL('../src/lib/currencies.ts', import.meta.url), 'utf8')));
const { currencyOptions, formatCurrency, getCurrencySymbol } = currencies;
const normalize = amount => amount.replace(/\s+/g, ' ');

test('DKK is offered once and uses an unambiguous English amount format', () => {
  assert.equal(currencyOptions.filter(option => option.value === 'DKK').length, 1);
  assert.equal(normalize(formatCurrency(11300, 'DKK')), 'DKK 11,300.00');
  assert.equal(normalize(formatCurrency(22600, 'DKK')), 'DKK 22,600.00');
  assert.equal(normalize(formatCurrency(45200.25, 'DKK')), 'DKK 45,200.25');
  assert.equal(getCurrencySymbol('DKK'), 'DKK ');
});

test('existing currency options and their previous formatting are preserved', () => {
  const original = {
    USD: 'en-US', EUR: 'en-DE', INR: 'en-IN', GBP: 'en-GB', AED: 'en-US',
    AUD: 'en-AU', CAD: 'en-CA', SGD: 'en-SG', JPY: 'ja-JP', CNY: 'zh-CN',
    SAR: 'en-US', QAR: 'en-US',
  };
  assert.equal(currencyOptions.length, 13);
  for (const [currency, locale] of Object.entries(original)) {
    assert.ok(currencyOptions.find(option => option.value === currency));
    assert.equal(formatCurrency(12345.67, currency), new Intl.NumberFormat(locale, {
      style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(12345.67));
  }
});

test('database migration retains all existing currency codes and adds DKK', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261230171812_add_dkk_currency.sql', import.meta.url), 'utf8');
  for (const option of currencyOptions) assert.ok(sql.includes(`'${option.value}'`));
  assert.match(sql, /ADD CONSTRAINT invoices_currency_check/);
});


// Evaluate the actual aggregator with a deliberately minimal query mock.
const moneyURL = asModule(readFileSync(new URL('../src/lib/money.ts', import.meta.url), 'utf8'));
const currencyURL = asModule(readFileSync(new URL('../src/lib/currencies.ts', import.meta.url), 'utf8'));
const utilsURL = asModule(readFileSync(new URL('../src/lib/invoiceUtils.ts', import.meta.url), 'utf8')
  .replaceAll("'./currencies'", JSON.stringify(currencyURL)).replaceAll("'./money'", JSON.stringify(moneyURL)));
const mockURL = asModule('export const supabase = {};');
const analytics = await import(asModule(readFileSync(new URL('../src/lib/analytics.ts', import.meta.url), 'utf8')
  .replaceAll("'./supabase'", JSON.stringify(mockURL))
  .replaceAll("'./invoiceUtils'", JSON.stringify(utilsURL))
  .replaceAll("'./money'", JSON.stringify(moneyURL))));
const invoices = [
  { currency: 'USD', status: 'Paid', total: 1000, invoice_date: '2026-12-01', due_date: '2026-12-25', client_id: 'a', client: {name:'USD client'} },
  { currency: 'DKK', status: 'Paid', total: 11300, invoice_date: '2026-12-01', due_date: '2026-12-25', client_id: 'b', client: {name:'DKK client'} },
  { currency: 'DKK', status: 'Paid', total: 11300, invoice_date: '2026-12-02', due_date: '2026-12-25', client_id: 'b', client: {name:'DKK client'} },
  { currency: 'DKK', status: 'Pending', total: 22600, invoice_date: '2026-12-03', due_date: '2027-01-02', client_id: 'b', client: {name:'DKK client'} }
];

test('paid invoice values, monthly totals and client rankings are currency-specific', () => {
  const dkk = analytics.summarizeDashboard(invoices, 'DKK', '2026-12-31');
  assert.equal(dkk.stats.totalRevenue, 22600);
  assert.equal(dkk.stats.averageInvoiceValue, 11300);
  assert.equal(dkk.stats.totalInvoices, 4);
  assert.equal(dkk.stats.paidInvoices, 3);
  assert.equal(analytics.summarizeDashboard(invoices, 'USD', '2026-12-31').stats.totalRevenue, 1000);
  assert.equal(dkk.monthlyRevenue.length, 6);
  assert.deepEqual(dkk.monthlyRevenue.at(-1), { month:'2026-12', revenue:22600 });
  assert.deepEqual(dkk.topClients, [{ name:'DKK client', revenue:22600 }]);
  assert.equal(dkk.stats.pendingInvoices, 1);
});
