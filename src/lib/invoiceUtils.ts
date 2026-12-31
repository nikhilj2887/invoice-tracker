export { formatCurrency, getCurrencySymbol } from './currencies';
export { calculateLineTotal, calculateSubtotal, calculateTax, calculateTotal } from './money';

/** YYYY-MM-DD represents a local calendar date, not a UTC timestamp. */
export function localDateKey(date = new Date()): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
}

export function isOverdue(dueDate: string, status: string, today = localDateKey()): boolean {
  return status !== 'Paid' && dueDate < today;
}

export function effectiveStatus(dueDate: string, status: string, today = localDateKey()): 'Paid' | 'Pending' | 'Overdue' {
  return status === 'Paid' ? 'Paid' : isOverdue(dueDate, status, today) ? 'Overdue' : 'Pending';
}

function dateOnly(date: string): Date {
  return new Date(date + 'T00:00:00');
}

export function formatDate(date: string): string {
  return dateOnly(date).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric',
  });
}

export function formatDateShort(date: string): string {
  return dateOnly(date).toLocaleDateString('en-US', {
    year: '2-digit', month: '2-digit', day: '2-digit',
  });
}
