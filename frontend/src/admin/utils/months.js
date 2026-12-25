/** "2026-02" → "2026-03". */
export const nextMonth = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * Sparse monthly rows ([{ month, [key] }]) → one { month, value } per month from the first to the last,
 * so a chart shows months without data as zero instead of skipping them. Capped at 120 months.
 */
export function fillMonthSeries(rows, key = 'count') {
  if (!rows?.length) return [];
  const sorted = [...rows].sort((a, b) => a.month.localeCompare(b.month));
  const byMonth = new Map(sorted.map((r) => [r.month, r[key]]));
  const out = [];
  for (let m = sorted[0].month; m <= sorted.at(-1).month && out.length < 120; m = nextMonth(m)) out.push({ month: m, value: byMonth.get(m) ?? 0 });
  return out;
}
