/**
 * CSV export built from data the admin API already returned. Nothing is fetched or invented here.
 * Cells that a spreadsheet would run as a formula (=, +, -, @, tab, CR) are prefixed with ' (CSV injection).
 */
const FORMULA = /^[=+\-@\t\r]/;

export function cell(v) {
  if (v == null) return '';
  let s = String(v);
  if (FORMULA.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** columns: [{ header, value: (row) => any }] */
export const toCsv = (columns, rows) =>
  [columns.map((c) => cell(c.header)).join(','), ...rows.map((r) => columns.map((c) => cell(c.value(r))).join(','))].join('\r\n');

export function downloadCsv(filename, csv) {
  // BOM so Excel opens ₹ and Indian place names correctly.
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export const stamp = () => new Date().toISOString().slice(0, 10);
