// Used by the pages and the Worker, so both always work out the same numbers.
const LOCALE = { AUD: 'en-AU', PHP: 'en-PH', NZD: 'en-NZ', USD: 'en-US', GBP: 'en-GB', EUR: 'en-IE', SGD: 'en-SG' };
export const CURRENCIES = Object.keys(LOCALE);

/** Cents to "$1,200.00". */
export const money = (cents, currency) =>
  new Intl.NumberFormat(LOCALE[currency], { style: 'currency', currency }).format(cents / 100);

/** "1,200.5" to 120050. Returns null when it isn't an amount. */
export function toCents(text) {
  const t = String(text).replace(/[\s,$₱£€]/g, '').replace('−', '-');
  if (!/^-?(\d+\.?\d{0,2}|\.\d{1,2})$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export const linePrice = (line, rate) => (line.auto ? Math.round((line.hours || 0) * rate) : line.price);

/** Everything in cents. taxRate is in hundredths of a percent: 1000 is 10%. */
export function totals(quote) {
  const subtotal = quote.lines.reduce((sum, l) => sum + l.price, 0);
  const tax = Math.round((subtotal * quote.taxRate) / 10000);
  const total = subtotal + tax;
  return { subtotal, tax, total, deposit: Math.round((total * quote.deposit) / 100) };
}

/** True only once the last valid day is over everywhere, so nobody loses part of the day to time zones. */
export const expired = (validUntil, now = Date.now()) =>
  Boolean(validUntil) && new Date(now - 12 * 3600e3).toISOString().slice(0, 10) > validUntil;

export const isIn = (item) => item.state === 'sent' || item.state === 'approved' || item.state === 'none';
export const MAX_FILE = 95_000_000;
export const fileSize = (n) =>
  n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
