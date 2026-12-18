// BRVM annual calendars, closure notices, and verified partial coverage.
const closures = {
  2026: new Set([
    '2026-01-01', '2026-03-16', '2026-03-20', '2026-04-06',
    '2026-05-01', '2026-05-14', '2026-05-25', '2026-05-27',
    '2026-08-07', '2026-08-25', '2026-12-25',
  ]),
  // January coverage uses BRVM’s weekday rule and Côte d’Ivoire’s statutory New Year holiday.
  2027: new Set(['2027-01-01']),
};
const coverageEnd = { 2027: '2027-01-31' };

/**
 * Count the participation date as day one when the exchange is open.
 * @param {string} start UTC date
 * @param {string} term Positive whole number of sessions
 * @param {string} today UTC date
 */
export function fundSchedule(start, term, today) {
  const count = Number(term);
  const cursor = new Date(start + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(+cursor) ||
      cursor.toISOString().slice(0, 10) !== start || !/^\d+$/.test(term) ||
      !Number.isSafeInteger(count) || count < 1) {
    return { end: '', elapsed: 0, missingYear: null };
  }

  let elapsed = 0;
  let counted = 0;
  while (counted < count) {
    const year = cursor.getUTCFullYear();
    const calendar = closures[year];
    const date = cursor.toISOString().slice(0, 10);
    const lastKnownDate = coverageEnd[year];
    if (!calendar || (lastKnownDate && date > lastKnownDate)) {
      return { end: '', elapsed, missingYear: year };
    }
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !calendar.has(date)) {
      counted += 1;
      if (date <= today) elapsed += 1;
      if (counted === count) return { end: date, elapsed, missingYear: null };
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { end: '', elapsed, missingYear: null };
}
