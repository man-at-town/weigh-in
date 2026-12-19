// Comparing readings over time, and the plain-text export for AI assistants.
import { ageOn, bodyStats } from './body.js';
import { ACTIVITY, plan } from './calories.js';
import { foodLines, parseFood } from './food.js';
import { sensors } from './protocol.js';
import { areaLabel, goodAreas, outside } from './ranges.js';

// Cut off instead of rounding, because the Cult app does the same.
export const cut = (value, digits) => (Math.trunc(value * 10 ** digits + 1e-6) / 10 ** digits).toFixed(digits);

export function enrich(reading, profile) {
  const { ohm, bpm } = sensors(reading);
  const stats = profile?.sex
    ? bodyStats(reading.kg, ohm, profile.cm, ageOn(profile.dob, reading.at), profile.sex)
    : null;
  return { at: reading.at, kg: reading.kg, ohm, bpm, stats };
}

// `same` is the change that is too small to call. `better` is the good
// direction: 1 up, -1 down, null for no verdict. With `byArea`, moving towards
// the good area is better, and moving within it gets no verdict.
//
// Muscle gets no verdict on purpose. In these formulas it mostly follows body
// weight and hardly reacts to impedance, so any weight loss would look like
// muscle loss whether or not it was.
export const METRICS = {
  kg: { name: 'Weight', unit: 'kg', digits: 1, same: 0.2, value: (e) => e.kg },
  fatKg: { name: 'Fat mass', unit: 'kg', digits: 1, same: 0.2, better: -1, value: (e) => e.stats?.fatKg },
  muscleKg: { name: 'Muscle mass', unit: 'kg', digits: 1, same: 0.2, better: null, value: (e) => e.stats?.muscleKg },
  fatPercent: { name: 'Body fat', unit: '%', digits: 1, same: 0.2, byArea: true, value: (e) => e.stats?.fatPercent },
  skeletalPercent: { name: 'Skeletal muscle', unit: '%', digits: 1, same: 0.2, better: null, value: (e) => e.stats?.skeletalPercent },
  waterPercent: { name: 'Body water', unit: '%', digits: 1, same: 0.2, byArea: true, value: (e) => e.stats?.waterPercent },
  visceral: { name: 'Visceral fat', unit: '', digits: 0, same: 1, byArea: true, value: (e) => e.stats && Math.trunc(e.stats.visceral) },
  bpm: { name: 'Heart rate', unit: ' bpm', digits: 0, same: 1, better: null, value: (e) => e.bpm },
};

export const areasAt = (profile, at) => (profile?.sex ? goodAreas(profile, ageOn(profile.dob, at)) : {});

export const series = (entries, key) =>
  entries.map((entry) => ({ at: entry.at, value: METRICS[key].value(entry) })).filter((point) => point.value != null);

function weightVerdict(then, now, profile) {
  if (profile?.goalKg) {
    const closer = Math.abs(then - profile.goalKg) - Math.abs(now - profile.goalKg);
    return closer > 0 ? 'better' : 'worse';
  }
  if (profile?.aim === 'fat') return now < then ? 'better' : 'worse';
  if (profile?.aim === 'muscle') return now > then ? 'better' : 'worse';
  return '';
}

// First against last value in the list. Null when there are fewer than two.
export function compare(entries, key, profile) {
  const points = series(entries, key);
  if (points.length < 2) return null;
  const [then, now] = [points[0], points.at(-1)];
  const change = now.value - then.value;
  const metric = METRICS[key];
  let verdict = '';
  if (Math.abs(change) < metric.same - 1e-9) verdict = 'same';
  else if (key === 'kg') verdict = weightVerdict(then.value, now.value, profile);
  else if (metric.byArea) {
    const area = areasAt(profile, now.at)[key];
    const closer = area ? Math.abs(outside(then.value, area)) - Math.abs(outside(now.value, area)) : 0;
    if (closer) verdict = closer > 0 ? 'better' : 'worse';
  } else if (metric.better) verdict = Math.sign(change) === metric.better ? 'better' : 'worse';
  return { then, now, change, verdict };
}

export const day = (at, withYear = false) =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) });

const moved = (change, unit) => `${change < 0 ? 'down' : 'up'} ${Math.abs(change).toFixed(1)} ${unit}`;

export function summary(entries, profile) {
  const weight = compare(entries, 'kg', profile);
  if (!weight) return entries.length ? 'One reading in this period. Weigh in again, or pick a longer one.' : 'No readings in this period.';
  const since = `since ${day(weight.then.at)}`;
  const first = weight.verdict === 'same' ? `Weight is steady ${since}.` : `Weight is ${moved(weight.change, 'kg')} ${since}.`;
  const fat = compare(entries, 'fatKg', profile);
  if (!fat) return first;
  const fatSince = fat.then.at === weight.then.at ? '' : ` since ${day(fat.then.at)}`;
  return `${first} Fat is ${fat.verdict === 'same' ? 'steady' : moved(fat.change, 'kg')}${fatSince}.`;
}

export const inRange = (entries, from, to) => {
  const start = new Date(`${from}T00:00`).getTime();
  const end = new Date(`${to}T23:59:59.999`).getTime();
  return entries.filter((entry) => entry.at >= start && entry.at <= end);
};

// yyyy-mm-dd in local time, the format date inputs use.
export function isoDay(at) {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

const AIMS = { fat: 'lose fat', muscle: 'gain muscle', both: 'lose fat and gain muscle' };
const ASKS = {
  diet: 'Please prepare a practical diet plan for me, based on the body scale data below. Give daily calories and protein, and a sample week of meals. First ask me about anything important that is missing, such as activity level, health conditions or medication.',
  training: 'Please prepare a practical training plan for me, based on the body scale data below. First ask me about anything important that is missing, such as experience, equipment, injuries or health conditions.',
  data: 'Here is my body scale data.',
};

export function exportText(entries, profile, ask, notes, workouts = [], foods = []) {
  const lines = [ASKS[ask], ''];
  if (!entries.length) return [...lines, 'There are no readings in these dates.', ...foodLines(foods, isoDay)].join('\n');
  const last = entries.at(-1);
  if (profile?.sex) {
    lines.push('About me', `- Age ${ageOn(profile.dob, last.at)}, ${profile.sex}, ${profile.cm} cm tall`, `- Goal: ${AIMS[profile.aim ?? 'both']}`);
    if (profile.goalKg) lines.push(`- Goal weight: ${profile.goalKg} kg`);
    if (ACTIVITY[profile.activity]) lines.push(`- Activity: ${ACTIVITY[profile.activity].text}`);
  }
  const trained = workouts.filter((date) => date >= isoDay(entries[0].at) && date <= isoDay(last.at)).length;
  if (trained) lines.push(`- Workout days logged from ${day(entries[0].at)} to ${day(last.at)}: ${trained}`);
  if (notes?.trim()) lines.push(`- Food, allergies and routine: ${notes.trim()}`);
  if (lines.at(-1) !== '') lines.push('');

  lines.push(`Changes, ${day(entries[0].at, true)} to ${day(last.at, true)}`);
  const areas = areasAt(profile, last.at);
  let changes = 0;
  for (const [key, metric] of Object.entries(METRICS)) {
    const result = compare(entries, key, profile);
    if (!result) continue;
    changes += 1;
    const show = (value) => `${cut(value, metric.digits)}${metric.unit === 'kg' ? ' kg' : metric.unit}`;
    lines.push(`- ${metric.name}: ${show(result.then.value)} to ${show(result.now.value)} (${result.change > 0 ? '+' : ''}${result.change.toFixed(metric.digits)})${areas[key] ? `, usual healthy range ${areaLabel(areas[key]).text}${areaLabel(areas[key]).open ? ' or more' : ''}` : ''}`);
  }
  if (!changes) lines.push('- Only one reading, so there is no change to show');
  const food = profile?.sex && plan(last.kg, ageOn(profile.dob, last.at), profile);
  if (food) {
    lines.push('', 'Calorie estimates (Mifflin-St Jeor), please check them', `- BMR: ${food.bmr} kcal a day`, `- To hold my weight: ${food.maintain} kcal a day`,
      `- App suggestion: ${food.target} kcal and about ${food.protein} g protein a day, ${food.reason}`);
  }

  lines.push('', 'Readings, last one of each day', 'date, weight kg, fat %, fat kg, muscle kg, water %, visceral fat, heart rate');
  const daily = new Map(entries.map((entry) => [isoDay(entry.at), entry]));
  for (const [date, { kg, stats, bpm }] of daily) {
    lines.push([date, kg.toFixed(2), ...['fatPercent', 'fatKg', 'muscleKg', 'waterPercent'].map((key) => stats && cut(stats[key], 1)),
      stats && Math.trunc(stats.visceral), bpm].map((value) => value ?? '-').join(', '));
  }
  lines.push(...foodLines(foods, isoDay), '', 'About the data: fat, muscle and water are estimates from a home scale, calculated from weight, height, age, sex and foot-to-foot impedance. The muscle figure mostly follows body weight, so do not read it as proof of muscle gained or lost. A dash means it was not measured.');
  return lines.join('\n');
}

// Accepts a backup file, or the plain list that older versions exported.
export function parseBackup(text) {
  const data = JSON.parse(text);
  const readings = Array.isArray(data) ? data : data?.readings;
  const valid = Array.isArray(readings) && readings.every((r) => Number.isFinite(r?.at) && Number.isFinite(r.kg) && r.kg > 0
    && Array.isArray(r.frames) && r.frames.every((hex) => /^[0-9a-f]{22}$/.test(hex)));
  if (!valid) throw new Error('This is not a weigh-in backup file.');
  const p = data.profile;
  const okProfile = p && ['male', 'female'].includes(p.sex) && Number.isFinite(p.cm) && /^\d{4}-\d\d-\d\d$/.test(p.dob);
  return {
    readings: readings.map(({ at, kg, frames }) => ({ at, kg, frames })),
    profile: okProfile ? { sex: p.sex, cm: p.cm, dob: p.dob, goalKg: Number(p.goalKg) || null, aim: p.aim in AIMS ? p.aim : 'both', ...((p.activity in ACTIVITY || p.activity === 'log') && { activity: p.activity }) } : null,
    workouts: Array.isArray(data.workouts) ? data.workouts.filter((date) => /^\d{4}-\d\d-\d\d$/.test(date)) : [],
    foods: Array.isArray(data.foods) ? data.foods.map(parseFood).filter(Boolean) : [],
  };
}
