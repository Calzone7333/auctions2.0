const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const count = new Intl.NumberFormat('en-IN');

export const formatINR = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : inr.format(Number(n)));
export const formatCount = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : count.format(Number(n)));

/** ₹1.25 Cr / ₹68.5 L style for compact display. */
export function formatINRCompact(n) {
  const v = Number(n);
  if (n == null || n === '' || Number.isNaN(v)) return '—';
  if (v >= 1e7) return `₹${trim(v / 1e7)} Cr`;
  if (v >= 1e5) return `₹${trim(v / 1e5)} L`;
  return formatINR(v);
}
const trim = (x) => (Math.round(x * 100) / 100).toString();

// Auction dates are Indian local time (the API sends them with +05:30), so they are always shown in IST,
// whatever the visitor's own time zone is.
const IST = 'Asia/Kolkata';

export function formatDate(d, opts = { day: '2-digit', month: 'short', year: 'numeric' }) {
  if (!d) return '—';
  const date = new Date(d);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { timeZone: IST, ...opts });
}

export function formatDateTime(d) {
  return formatDate(d, { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
}

/** Date with time only when the source recorded one (`timeKnown`); otherwise the date alone. */
export function formatAuctionDate(d, timeKnown = true) {
  if (!d) return 'Date to be confirmed';
  return timeKnown ? `${formatDateTime(d)} IST` : formatDate(d);
}

export const cn = (...c) => c.filter(Boolean).join(' ');
