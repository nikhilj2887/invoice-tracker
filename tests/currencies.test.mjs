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

// Evaluate the actual analytics module with a minimal mock of the query builder.
const mockSource = `
const invoices = [
  { currency: 'USD', status: 'Paid', total: 1000, invoice_date: '2026-12-01', client_id: 'a', client: {name:'USD client'} },
  { currency: 'DKK', status: 'Paid', total: 11300, invoice_date: '2026-12-01', client_id: 'b', client: {name:'DKK client'} },
  { currency: 'DKK', status: 'Paid', total: 11300, invoice_date: '2026-12-02', client_id: 'b', client: {name:'DKK client'} },
  { currency: 'DKK', status: 'Pending', total: 22600, invoice_date: '2026-12-03', client_id: 'b', client: {name:'DKK client'} }
];
export const isOverdue = () => false;
export const supabase = {
  from() {
    let rows = [...invoices];
    const builder = {
      select() { return builder; },
      eq(field, value) { rows = rows.filter(row => row[field] === value); return builder; },
      order(field) { rows.sort((a,b) => a[field].localeCompare(b[field])); return builder; },
      then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); },
    };
    return builder;
  }
};
`;
const mockURL = asModule(mockSource);
const analytics = await import(asModule(readFileSync(new URL('../src/lib/analytics.ts', import.meta.url), 'utf8')
  .replace("from './supabase'", `from '${mockURL}'`)
  .replace("from './invoiceUtils'", `from '${mockURL}'`)));

test('paid revenue, monthly totals and client rankings are currency-specific', async () => {
  const dkk = await analytics.getDashboardStats('DKK');
  assert.equal(dkk.totalRevenue, 22600);
  assert.equal(dkk.averageInvoiceValue, 11300);
  assert.equal(dkk.totalInvoices, 4);
  assert.equal(dkk.paidInvoices, 3);
  assert.equal((await analytics.getDashboardStats('USD')).totalRevenue, 1000);
  assert.deepEqual(await analytics.getMonthlyRevenue('DKK'), [{ month:'2026-12', revenue:22600 }]);
  assert.deepEqual(await analytics.getTopClients(5, 'DKK'), [{ name:'DKK client', revenue:22600 }]);
  assert.deepEqual(await analytics.getTopClients(5, 'USD'), [{ name:'USD client', revenue:1000 }]);
});
