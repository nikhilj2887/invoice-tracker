/** PostgreSQL numeric(10,2) has a two-decimal scale. Use integer minor units
 * and half-away-from-zero rounding to match numeric ROUND on the server. */
type Decimal = number | string;

function fraction(value: Decimal): [bigint, bigint] {
  const match = String(value).trim().match(/^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new Error('Invalid decimal amount');
  const digits = match[2] + (match[3] ?? '');
  const exponent = Number(match[4] ?? 0) - (match[3]?.length ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100 || digits.length > 100) {
    throw new Error('Decimal amount out of range');
  }
  const coefficient = BigInt(digits) * (match[1] === '-' ? -1n : 1n);
  return exponent >= 0
    ? [coefficient * 10n ** BigInt(exponent), 1n]
    : [coefficient, 10n ** BigInt(-exponent)];
}

function roundRatio(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator * sign;
  return sign * ((absolute * 2n + denominator) / (denominator * 2n));
}

export function toMinorUnits(value: Decimal): bigint {
  const [n, d] = fraction(value);
  return roundRatio(n * 100n, d);
}

export function fromMinorUnits(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Amount exceeds safe display range');
  }
  return Number(value) / 100;
}

export function calculateLineTotal(quantity: Decimal, price: Decimal): number {
  const [qn, qd] = fraction(quantity);
  const [pn, pd] = fraction(price);
  return fromMinorUnits(roundRatio(qn * pn * 100n, qd * pd));
}

export function calculateSubtotal(items: Array<{ quantity: Decimal; price: Decimal }>): number {
  return fromMinorUnits(items.reduce((sum, item) => sum + toMinorUnits(calculateLineTotal(item.quantity, item.price)), 0n));
}

/** Rate is a percentage: 18 means 18%. */
export function calculateTax(subtotal: Decimal, taxPercent: Decimal = 0): number {
  const [n, d] = fraction(taxPercent);
  return fromMinorUnits(roundRatio(toMinorUnits(subtotal) * n, d * 100n));
}

export function calculateTotal(subtotal: Decimal, tax: Decimal): number {
  return fromMinorUnits(toMinorUnits(subtotal) + toMinorUnits(tax));
}

export function validMoneyInput(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0 || value > 99999999.99) return false;
  const [n, d] = fraction(value);
  return (n * 100n) % d === 0n;
}
