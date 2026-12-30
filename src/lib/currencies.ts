/** Supported ISO 4217 currencies and display settings. */
const currencyConfig = {
  USD: { locale: 'en-US', symbol: '$', label: 'USD - US Dollar ($)' },
  EUR: { locale: 'en-DE', symbol: '€', label: 'EUR - Euro (€)' },
  INR: { locale: 'en-IN', symbol: '₹', label: 'INR - Indian Rupee (₹)' },
  GBP: { locale: 'en-GB', symbol: '£', label: 'GBP - British Pound (£)' },
  DKK: { locale: 'en-US', symbol: 'DKK ', label: 'DKK - Danish Krone (kr.)' },
  AED: { locale: 'en-US', symbol: 'د.إ ', label: 'AED - UAE Dirham (د.إ)' },
  AUD: { locale: 'en-AU', symbol: 'A$', label: 'AUD - Australian Dollar (A$)' },
  CAD: { locale: 'en-CA', symbol: 'C$', label: 'CAD - Canadian Dollar (C$)' },
  SGD: { locale: 'en-SG', symbol: 'S$', label: 'SGD - Singapore Dollar (S$)' },
  JPY: { locale: 'ja-JP', symbol: '¥', label: 'JPY - Japanese Yen (¥)' },
  CNY: { locale: 'zh-CN', symbol: '¥', label: 'CNY - Chinese Yuan (¥)' },
  SAR: { locale: 'en-US', symbol: '﷼ ', label: 'SAR - Saudi Riyal (﷼)' },
  QAR: { locale: 'en-US', symbol: '﷼ ', label: 'QAR - Qatari Riyal (﷼)' },
} as const;

export type Currency = keyof typeof currencyConfig;

export const currencyOptions = (Object.keys(currencyConfig) as Currency[]).map(value => ({
  value,
  label: currencyConfig[value].label,
}));

export function getCurrencySymbol(currency: Currency): string {
  return currencyConfig[currency]?.symbol || `${currency} `;
}

export function formatCurrency(amount: number, currency: Currency = 'USD', decimals = 2): string {
  // Explicitly display DKK rather than the ambiguous "kr" symbol.
  // English formatting matches the contract amounts and the rest of the app.
  try {
    return new Intl.NumberFormat(currencyConfig[currency]?.locale || 'en-US', {
      style: 'currency',
      currency,
      currencyDisplay: currency === 'DKK' ? 'code' : 'symbol',
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch (error) {
    console.error('Currency formatting error:', error);
    return `${getCurrencySymbol(currency)}${amount.toFixed(decimals)}`;
  }
}
