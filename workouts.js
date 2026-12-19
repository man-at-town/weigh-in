// The workout log: a list of local days, 'yyyy-mm-dd', each at most once.
import { isoDay } from './analysis.js';

const WINDOW = 28;
const shift = (now, days) => {
  const date = new Date(now);
  return isoDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
};

export const toggleDay = (log, day) =>
  (log.includes(day) ? log.filter((other) => other !== day) : [...log, day].sort());

export const lastDays = (count, now) => Array.from({ length: count }, (_, index) => shift(now, index - count + 1));

export const countBetween = (log, from, to) => log.filter((day) => day >= from && day <= to).length;

// Workouts a week over the last 4 weeks. A newer log is averaged over the days
// it covers, but never fewer than 7, so one workout does not count as daily.
export function weeklyRate(log, now) {
  const today = shift(now, 0);
  const recent = log.filter((day) => day > shift(now, -WINDOW) && day <= today);
  if (!recent.length) return 0;
  const started = log[0] <= shift(now, -WINDOW) ? WINDOW : lastDays(WINDOW, now).reverse().indexOf(log[0]) + 1;
  return (recent.length * 7) / Math.max(7, started);
}

export function levelFromLog(log, now) {
  const rate = Math.round(weeklyRate(log, now));
  return rate < 1 ? 'sitting' : rate <= 3 ? 'light' : rate <= 5 ? 'moderate' : 'high';
}
