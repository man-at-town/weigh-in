import { areasAt, compare, cut, day, enrich, exportText, inRange, isoDay, METRICS, parseBackup, series, summary } from './analysis.js';
import { alertDone, keepAwake, prepareAlerts } from './alerts.js';
import { ageOn } from './body.js';
import { fatLoss, KCAL_PER_KG, plan, trendDeficit } from './calories.js';
import { backupFoods, getFoods, renderDiary, restoreFoods, startDiary } from './diary.js';
import { Dial, drawChart, svg } from './gauges.js';
import { bluefyLink, connectError, isIos, longId, saveFile, scaleRequest } from './phone.js';
import { decodeFrame, ReadingTracker, sensors } from './protocol.js';
import { areaLabel, outside } from './ranges.js';
import { countBetween, lastDays, levelFromLog, toggleDay, weeklyRate } from './workouts.js';

const DAY = 86400000;
const $ = (id) => document.getElementById(id);
const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
const say = (text, id = 'status') => { $(id).textContent = text; };

// The prefix keeps this app's data apart from other sites on the same address.
// Keys without it are from the first version.
const load = (key) => JSON.parse(localStorage.getItem(`weighin.${key}`) ?? localStorage.getItem(key) ?? 'null');
const store = (key, value) => localStorage.setItem(`weighin.${key}`, JSON.stringify(value));

let readings = load('readings') ?? [];
let profile = load('profile');
let workouts = load('workouts') ?? [];
let selected = readings.at(-1);
let battery = '';
let live = false;
const tracker = new ReadingTracker();
const dial = new Dial($('dial'));

const entries = () => readings.map((reading) => enrich(reading, profile));
// The profile with 'use my workout log' turned into a real activity level.
const withLevel = (details) => (details?.activity === 'log' ? { ...details, activity: levelFromLog(workouts, Date.now()) } : details);
const withUnit = (value, key) => {
  const { unit, digits } = METRICS[key];
  return `${cut(value, digits)}${unit === 'kg' ? ' kg' : unit}`;
};

function save() {
  readings.sort((a, b) => a.at - b.at);
  store('readings', readings);
}

// Weigh

const GAUGES = [
  ['Body fat', 5, 50, (e) => e.stats?.fatPercent, (v) => `${cut(v, 1)}%`],
  ['Muscle', 20, 90, (e) => e.stats?.muscleKg, (v) => `${cut(v, 1)} kg`],
  ['Body water', 30, 70, (e) => e.stats?.waterPercent, (v) => `${cut(v, 1)}%`],
  ['Visceral fat', 1, 25, (e) => e.stats?.visceral, (v) => cut(v, 0)],
  ['Heart rate', 40, 140, (e) => e.bpm, (v) => `${v} bpm`],
];

function showWeight(kg, settled) {
  say(kg === null ? '--.--' : kg.toFixed(2), 'kg');
  $('weight').classList.toggle('settled', settled);
  dial.goal = profile?.goalKg;
  dial.to(kg ?? profile?.goalKg ?? 70);
}

function noteFor(entry) {
  if (!entry) return '';
  if (!profile?.sex) return 'Add your details in You to see body fat and water.';
  if (!entry.stats) {
    return selected.frames.length
      ? 'No impedance in this reading. Stand barefoot until the scale finishes.'
      : 'Added by hand, so there is no body fat or water.';
  }
  return 'Estimates, not medical measurements.';
}

function renderWeigh() {
  const entry = selected && enrich(selected, profile);
  $('gauges').replaceChildren(...GAUGES.flatMap(([name, low, high, pick, format]) => {
    const value = entry && pick(entry);
    if (value == null) return [];
    const row = el('div', '', 'gauge');
    const track = el('div', '', 'track');
    const pointer = el('i');
    pointer.style.left = `${Math.min(100, Math.max(0, (100 * (value - low)) / (high - low)))}%`;
    track.append(pointer);
    row.append(el('span', name), track, el('span', format(value), 'value'));
    return [row];
  }));
  const s = entry?.stats;
  const all = s ? [
    ['Fat mass', `${cut(s.fatKg, 1)} kg`], ['Under-skin fat', `${cut(s.subcutaneousPercent, 1)}%`],
    ['Water mass', `${cut(s.waterKg, 1)} kg`], ['Lean mass', `${cut(s.leanKg, 1)} kg`],
    ['Muscle', `${cut(s.musclePercent, 1)}%`], ['Bone mass', `${cut(s.boneKg, 1)} kg`],
    ['Skeletal muscle', `${cut(s.skeletalPercent, 1)}%`], ['Skeletal mass', `${cut(s.skeletalKg, 1)} kg`],
    ['Protein', `${cut(s.proteinPercent, 1)}%`], ['BMI', cut(s.bmi, 1)],
    ['BMR', `${cut(s.bmr, 0)} kcal`], ['Impedance', `${entry.ohm.toFixed(0)} Ω`],
  ] : [];
  $('all').replaceChildren(...all.map(([name, value]) => {
    const item = el('div');
    item.append(el('dt', name), el('dd', value, 'value'));
    return item;
  }));
  $('more').hidden = !s;
  if (!s) showAll(false);
  $('delete').hidden = !selected;
  say(noteFor(entry), 'note');
}

function showAll(open) {
  $('all').hidden = !open;
  $('more').setAttribute('aria-expanded', open);
  $('more').textContent = open ? 'Show fewer' : 'Show all measurements';
}

// Compares with the newest reading that is at least 5 days older.
function sinceBefore(reading) {
  const before = readings.filter((other) => other.at <= reading.at - 5 * DAY).at(-1);
  if (!before) return '';
  const change = reading.kg - before.kg;
  if (Math.abs(change) < 0.05) return `Same as on ${day(before.at)}.`;
  return `${Math.abs(change).toFixed(1)} kg ${change < 0 ? 'less' : 'more'} than on ${day(before.at)}.`;
}

function select(reading) {
  selected = reading;
  showWeight(reading ? reading.kg : null, Boolean(reading));
  renderWeigh();
  if (reading && !live) say(`${day(reading.at, true)}. ${sinceBefore(reading)}`);
}

// Analysis

const period = () => document.querySelector('[name=period]:checked').value;

// First and last day of a period that ends today.
function periodDays(days) {
  const now = new Date();
  const from = days === 'all'
    ? Math.min(readings[0]?.at ?? now, getFoods()[0]?.at ?? now)
    : new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(days));
  return [isoDay(from), isoDay(now)];
}

const MEASURES = ['kg', 'fatPercent', 'waterPercent', 'skeletalPercent', 'visceral', 'bpm'];

function areaText(key, value, area) {
  const { unit, digits } = METRICS[key];
  const { text, open } = areaLabel(area);
  const gap = outside(Number(cut(value, digits)), area);
  const where = gap ? `You are ${Math.max(Math.abs(gap), 10 ** -digits).toFixed(digits)} ${gap > 0 ? 'above' : 'below'} it.` : 'You are in it.';
  return `Good area: ${text}${unit === 'kg' ? ' kg' : unit}${open ? ' or more' : ''}. ${where}`;
}

// One measurement: then, now and change, over a chart with its good area.
function measure(key, points, area, result) {
  const metric = METRICS[key];
  const section = el('section', '', 'measure');
  const now = points.at(-1).value;
  const figures = el('dl', '', 'figures');
  const figure = (name, value, note = '', className = '') => {
    const item = el('div', '', className);
    const dd = el('dd', value);
    if (note) dd.append(' ', el('small', note));
    item.append(el('dt', name), dd);
    figures.append(item);
  };
  if (result) figure('Then', withUnit(result.then.value, key));
  figure('Now', withUnit(now, key));
  if (result) figure('Change', `${result.change > 0 ? '+' : ''}${result.change.toFixed(metric.digits)}`, result.verdict, result.verdict);

  const chart = svg('svg', { viewBox: '0 0 350 168', role: 'img', class: 'chart' });
  const caption = el('p', '', 'quiet');
  const resting = area ? areaText(key, now, area) : '';
  drawChart(chart, points, { name: metric.name, format: (value) => withUnit(value, key), area, goal: key === 'kg' ? profile?.goalKg : null },
    (point) => { caption.textContent = point ? `${withUnit(point.value, key)} on ${day(point.at, true)}` : resting; });
  section.append(el('h2', metric.name), figures, chart, caption);
  return section;
}

function renderLoss(last, food) {
  const loss = last && fatLoss(last.kg, food, profile);
  $('loss').hidden = !loss;
  if (!loss) return;
  const rows = (id, list) => $(id).replaceChildren(...list.map(([name, value, total]) => {
    const item = el('div', '', total ? 'total' : '');
    item.append(el('dt', name), el('dd', value));
    return item;
  }));
  const { own } = loss;
  rows('loss-sum', own ? [
    ['You burn', `${food.maintain} kcal a day`],
    ['You eat, on your target', `${food.target} kcal a day`],
    ['Daily deficit', `${food.maintain} − ${food.target} = ${own.deficit} kcal`, true],
    ['Time for 1 kg', `${KCAL_PER_KG} ÷ ${own.deficit} = ${own.days} days`, true],
  ] : []);
  say(own?.goalWeeks ? `At that pace, your goal of ${profile.goalKg} kg is about ${own.goalWeeks} ${own.goalWeeks === 1 ? 'week' : 'weeks'} away.` : '', 'loss-text');
  rows('loss-speeds', loss.speeds.map(({ deficit, eat, days }) => [`${deficit} kcal less a day`, `eat ${eat}, 1 kg in ${days} days`]));

  const trend = trendDeficit(series(inRange(entries(), ...periodDays(period())), 'kg'));
  say(trend === null ? 'Pick a period with at least 3 weeks of weigh-ins to see your real deficit.'
    : Math.abs(trend) < 50 ? 'Your weight in this period suggests you are eating about what you burn.'
      : `Your weight in this period suggests you really ate about ${Math.round(Math.abs(trend) / 10) * 10} kcal a day ${trend > 0 ? 'less' : 'more'} than you burned.`, 'loss-trend');
}

// Calorie plan from the newest weight. Falsy when something is missing.
function currentPlan() {
  const last = readings.at(-1);
  return last && profile?.sex && plan(last.kg, ageOn(profile.dob, last.at), withLevel(profile));
}

function renderFood() {
  const last = readings.at(-1);
  const age = last && profile?.sex ? ageOn(profile.dob, last.at) : 0;
  const food = currentPlan();
  $('food').hidden = !last;
  renderLoss(last, food);
  $('food-figures').hidden = !food;
  $('food-note').hidden = !food;
  if (!food) {
    say(age && age < 18 ? 'Calorie suggestions are for adults only.' : 'Add your details and activity level in You to see calories.', 'food-text');
    return;
  }
  $('food-figures').replaceChildren(...[['BMR', food.bmr], ['Hold weight', food.maintain], ['Your target', food.target]].map(([name, value]) => {
    const item = el('div');
    item.append(el('dt', name), el('dd', `${value} kcal`));
    return item;
  }));
  const rate = Math.abs(food.kgPerWeek) < 0.05 ? ''
    : ` That is about ${Math.abs(food.kgPerWeek).toFixed(1)} kg ${food.kgPerWeek < 0 ? 'less' : 'more'} a week.`;
  say(`Eat about ${food.target} kcal a day ${food.reason}, with about ${food.protein} g of protein.${rate}`, 'food-text');
}

function renderAnalysis() {
  const range = inRange(entries(), ...periodDays(period()));
  say(summary(range, profile), 'verdict');

  const areas = range.length ? areasAt(profile, range.at(-1).at) : {};
  const shown = MEASURES.map((key) => [key, series(range, key)]).filter(([, points]) => points.length);
  $('measures').replaceChildren(...shown.map(([key, points]) => measure(key, points, areas[key], compare(range, key, profile))));

  const judged = shown.filter(([key]) => areas[key]);
  const good = judged.filter(([key, points]) => !outside(points.at(-1).value, areas[key]));
  say(judged.length ? `${good.length} of ${judged.length} measurements are in the good area.` : '', 'overview');
  if (range.length && !profile?.sex) say('Add your details in You to see body fat, water and good areas.', 'overview');
  const trained = countBetween(workouts, ...periodDays(period()));
  if (trained) $('overview').append(` You worked out on ${trained} ${trained === 1 ? 'day' : 'days'}.`);
  $('area-note').hidden = !judged.length;
  renderFood();

  const items = readings.map((reading, index) => {
    const item = el('li');
    const button = el('button');
    const change = index ? reading.kg - readings[index - 1].kg : 0;
    button.append(
      el('span', new Date(reading.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })),
      el('span', `${reading.kg.toFixed(2)} kg`, 'value'),
      el('span', index ? `${change > 0 ? '+' : ''}${change.toFixed(1)}` : '', 'delta'));
    button.onclick = () => { select(reading); location.hash = 'weigh'; };
    item.append(button);
    return item;
  }).reverse();
  $('history').replaceChildren(...(items.length ? items : [el('li', 'No readings yet. Connect to the scale in Weigh.', 'quiet')]));
  $('open-export').disabled = !readings.length && !getFoods().length;
}

// You

function renderWorkouts() {
  const today = isoDay(Date.now());
  const done = workouts.includes(today);
  $('punch').textContent = done ? 'Worked out today. Tap to undo' : 'I worked out today';
  $('punch').className = done ? 'outline' : 'main';
  $('punch').setAttribute('aria-pressed', done);
  $('week').replaceChildren(...lastDays(7, Date.now()).map((date) => {
    const button = el('button');
    const at = new Date(`${date}T12:00`);
    const on = workouts.includes(date);
    button.type = 'button';
    button.setAttribute('aria-pressed', on);
    button.setAttribute('aria-label', `${at.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${on ? 'worked out' : 'no workout'}`);
    button.append(el('span', date === today ? 'Today' : at.toLocaleDateString('en-GB', { weekday: 'short' })), el('i'));
    button.onclick = () => punch(date);
    return button;
  }));
  const rate = weeklyRate(workouts, Date.now());
  say(rate ? `About ${rate.toFixed(1).replace('.0', '')} a week lately. Tap a day to fix it.` : 'Missed a day? Tap it to add it.', 'week-text');
  renderKcal();
}

function punch(date) {
  workouts = toggleDay(workouts, date);
  store('workouts', workouts);
  const index = lastDays(7, Date.now()).indexOf(date);
  const hadFocus = $('week').contains(document.activeElement);
  renderWorkouts();
  if (hadFocus) $('week').children[index].focus();
}

// Calories beside each activity choice, for what the form says right now.
function renderKcal() {
  const form = new FormData($('profile'));
  const last = readings.at(-1);
  const details = { sex: form.get('sex'), cm: Number(form.get('cm')), aim: form.get('aim'), goalKg: Number(form.get('goalKg')) || null };
  const ready = last && details.sex && details.cm >= 100 && form.get('dob');
  for (const note of document.querySelectorAll('[data-kcal]')) {
    const activity = note.dataset.kcal;
    const food = ready && plan(last.kg, ageOn(form.get('dob'), Date.now()), withLevel({ ...details, activity }));
    const kcal = food ? `Hold weight ${food.maintain} kcal, target ${food.target} kcal` : '';
    note.textContent = activity === 'log' ? `Updates as you log. ${kcal}` : kcal;
  }
}

// Export

function renderExport() {
  const range = inRange(entries(), $('export-from').value, $('export-to').value);
  say(exportText(range, withLevel(profile), document.querySelector('[name=ask]:checked').value, $('notes').value, workouts, inRange(getFoods(), $('export-from').value, $('export-to').value)), 'preview');
  say('', 'copied');
}

// Navigation

const VIEWS = ['weigh', 'diary', 'analysis', 'export', 'you'];
function show() {
  const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'weigh';
  for (const view of VIEWS) $(view).hidden = view !== name;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name === 'export' ? 'analysis' : name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (name === 'diary') renderDiary();
  if (name === 'analysis') renderAnalysis();
  if (name === 'export') {
    if (!$('export-from').value) [$('export-from').value, $('export-to').value] = periodDays(period());
    renderExport();
  }
  if (name === 'you') {
    const now = new Date();
    $('manual').elements.date.max = isoDay(now);
    $('profile').elements.dob.max = isoDay(now);
    $('manual').elements.date.value ||= isoDay(now);
    $('manual').elements.time.value ||= now.toTimeString().slice(0, 5);
    renderWorkouts();
  }
  scrollTo(0, 0);
}

// Scale

// Heart rate comes about 10 seconds after the weight. Stop waiting after this.
const HEART_RATE_WAIT = 20000;
let waiting = null;

// Ends the wait for one reading. `missing` says what never arrived.
function finish(reading, missing) {
  clearTimeout(waiting?.timer);
  waiting = null;
  alertDone(!missing);
  say(`${missing ? `${missing} You can step off.` : 'Done. You can step off.'} ${sinceBefore(reading)} ${battery}`);
  $('status').classList.toggle('done', true);
}

function track(reading) {
  const { ohm, bpm } = sensors(reading);
  if (waiting?.reading !== reading) {
    clearTimeout(waiting?.timer);
    const timer = setTimeout(() => finish(reading, sensors(reading).ohm
      ? 'Saved without heart rate.'
      : 'Only weight was saved. Stand barefoot on the metal parts next time.'), HEART_RATE_WAIT);
    waiting = { reading, timer };
  }
  if (ohm && bpm) finish(reading);
  else say('Weight saved. Stay on for heart rate.');
}

function stopWaiting() {
  clearTimeout(waiting?.timer);
  waiting = null;
}

function onPacket(event) {
  const view = event.target.value;
  const frame = decodeFrame(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  if (!frame) return;
  const reading = tracker.push(frame);
  showWeight(frame.kg, frame.settled);
  if (!frame.settled) {
    if (waiting && !tracker.current) {
      stopWaiting();
      say('You stepped off early. Your weight is saved, without heart rate.');
    } else if (!waiting && frame.kg > 5) {
      $('status').classList.remove('done');
      say('Stand still.');
    }
  }
  if (!reading) return;
  if (!readings.includes(reading)) readings.push(reading);
  selected = reading;
  save();
  renderWeigh();
  track(reading);
  if (!$('analysis').hidden) renderAnalysis();
}

function setConnect(text, ready) {
  $('connect').textContent = text;
  $('connect').disabled = !ready;
}

// Without Bluetooth on an iPhone, the button leads to a browser that has it.
function renderConnect() {
  const missing = !navigator.bluetooth;
  const away = missing && isIos();
  $('ios-help').hidden = !away;
  setConnect(away ? 'Open in Bluefy' : 'Connect to scale', !missing || away);
  if (away) say('Safari cannot reach the scale. The free Bluefy app can.');
  else if (missing) say('This browser cannot reach the scale. Open this page in Chrome on Android, or in Bluefy on iPhone.');
}

async function connect() {
  if (!navigator.bluetooth) { location.href = bluefyLink(location.href); return; }
  $('ios-help').hidden = true;
  setConnect('Connecting…', false);
  prepareAlerts();
  $('status').classList.remove('done');
  let device;
  try {
    say(`Step on the scale to wake it, then pick ${isIos() ? 'Cult Smart Scale' : 'it'} from the list.`);
    device = await navigator.bluetooth.requestDevice(scaleRequest(isIos()));
    if (device.name && !/^cult/i.test(device.name)) {
      setConnect('Connect to scale', true);
      say(`That was ${device.name}. Pick Cult Smart Scale instead.`);
      return;
    }
    device.addEventListener('gattserverdisconnected', () => {
      // A failed connection already says what went wrong.
      if (!live) return;
      tracker.reset();
      stopWaiting();
      keepAwake(false);
      $('status').classList.remove('done');
      live = false;
      setConnect('Connect to scale', true);
      select(selected);
      say('Scale disconnected. Your readings are saved.');
    }, { once: true });
    say('Connecting…');
    const server = await device.gatt.connect();
    const packets = await (await server.getPrimaryService(longId(0xfff0))).getCharacteristic(longId(0xfff4));
    packets.addEventListener('characteristicvaluechanged', onPacket);
    live = true;
    say('Connected. Stand still, barefoot.');
    await packets.startNotifications();
    setConnect('Connected', false);
    keepAwake(true);
    try {
      const level = await (await server.getPrimaryService(longId(0x180f))).getCharacteristic(longId(0x2a19));
      battery = `Scale battery ${(await level.readValue()).getUint8(0)}%.`;
    } catch { /* Battery is optional. */ }
  } catch (error) {
    live = false;
    if (device?.gatt?.connected) device.gatt.disconnect();
    setConnect('Connect to scale', true);
    say(connectError(error));
  }
}

// Events

$('connect').onclick = connect;
$('more').onclick = () => showAll($('all').hidden);
$('delete').onclick = () => {
  if (!confirm(`Delete ${selected.kg.toFixed(2)} kg from ${day(selected.at, true)}?`)) return;
  readings = readings.filter((reading) => reading !== selected);
  tracker.reset();
  stopWaiting();
  save();
  select(readings.at(-1));
  say('Reading deleted.');
};

for (const input of document.querySelectorAll('[name=period]')) {
  input.checked = input.value === (load('period') ?? '30');
  input.onchange = () => { store('period', period()); renderAnalysis(); };
}
$('open-export').onclick = () => {
  [$('export-from').value, $('export-to').value] = periodDays(period());
  location.hash = 'export';
};
for (const input of [$('export-from'), $('export-to'), ...document.querySelectorAll('[name=ask]')]) input.onchange = renderExport;
$('notes').value = load('notes') ?? '';
$('notes').oninput = () => { store('notes', $('notes').value); renderExport(); };
for (const button of document.querySelectorAll('[data-days]')) {
  button.onclick = () => {
    [$('export-from').value, $('export-to').value] = periodDays(button.dataset.days);
    renderExport();
  };
}
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('preview').textContent);
    say('Copied. Paste it into your AI assistant.', 'copied');
  } catch {
    getSelection().selectAllChildren($('preview'));
    say('Could not copy. The text is selected, so copy it from there.', 'copied');
  }
};
$('download').onclick = async () => {
  try {
    await saveFile(new File([$('preview').textContent], `weigh-ins-${$('export-from').value}-to-${$('export-to').value}.txt`, { type: 'text/plain' }));
  } catch {
    say('Could not save the file. Use Copy text instead.', 'copied');
  }
};

function fillProfile() {
  for (const [name, value] of Object.entries(profile ?? {})) {
    if ($('profile').elements[name]) $('profile').elements[name].value = value ?? '';
  }
}
$('punch').onclick = () => punch(isoDay(Date.now()));
$('profile').oninput = renderKcal;
$('profile').onsubmit = (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  profile = {
    sex: form.get('sex'), cm: Number(form.get('cm')), dob: form.get('dob'),
    goalKg: Number(form.get('goalKg')) || null, aim: form.get('aim'), activity: form.get('activity'),
  };
  store('profile', profile);
  select(selected);
  say('Details saved.', 'saved');
};
$('manual').onsubmit = (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const at = new Date(`${form.get('date')}T${form.get('time')}`).getTime();
  if (at > Date.now()) { say('Pick a time that is not in the future.', 'added'); return; }
  const reading = { at, kg: Number(form.get('kg')), frames: [] };
  readings.push(reading);
  save();
  select(readings.at(-1));
  renderKcal();
  event.target.elements.kg.value = '';
  say(`Added ${reading.kg.toFixed(2)} kg on ${day(at, true)}.`, 'added');
};

// Many photos take a while to pack. iOS then wants a new tap before it opens
// the share sheet, so the finished file waits here for a minute.
let packed = null;
async function packBackup() {
  if (packed && Date.now() - packed.at < 60000) return packed.file;
  const foods = await backupFoods();
  return new File([JSON.stringify({ version: 1, profile, readings, workouts, foods }, null, 2)],
    `weigh-in-backup-${isoDay(Date.now())}.json`, { type: 'application/json' });
}
$('backup').onclick = async () => {
  try {
    const file = await packBackup();
    const again = await saveFile(file) === 'again';
    packed = again ? { file, at: Date.now() } : null;
    say(again ? 'Your backup is ready. Tap Save backup file once more.' : '', 'restored');
  } catch {
    say('Could not make the backup file. Nothing was lost. Please try again.', 'restored');
  }
};
$('restore').onclick = () => $('file').click();
$('file').onchange = async () => {
  const [file] = $('file').files;
  if (!file) return;
  try {
    const backup = parseBackup(await file.text());
    const known = new Set(readings.map((reading) => reading.at));
    const added = backup.readings.filter((reading) => !known.has(reading.at));
    readings.push(...added);
    save();
    workouts = [...new Set([...workouts, ...backup.workouts])].sort();
    store('workouts', workouts);
    if (!profile?.sex && backup.profile) {
      profile = backup.profile;
      store('profile', profile);
      fillProfile();
    }
    select(readings.at(-1));
    renderWorkouts();
    const meals = await restoreFoods(backup.foods);
    say(`Restored ${added.length} ${added.length === 1 ? 'reading' : 'readings'}${meals ? ` and ${meals} ${meals === 1 ? 'food' : 'foods'}` : ''}. Nothing was removed.`, 'restored');
  } catch (error) {
    say(error instanceof SyntaxError ? 'This is not a weigh-in backup file.' : error.message, 'restored');
  }
  $('file').value = '';
};

// Home screen. Chrome hands over its install question once, for use on a tap.
let installer = null;
function renderInstall() {
  if (isIos()) {
    $('install').hidden = true;
    say(`${navigator.bluetooth ? 'Bookmark this page here to find it again.' : 'On iPhone, use this page in the Bluefy app.'} A home screen copy made in Safari cannot reach the scale, and it keeps its own separate readings. To move readings between browsers, save a backup in one and restore it in the other.`, 'install-text');
    return;
  }
  const inApp = matchMedia('(display-mode: standalone)').matches;
  $('install').disabled = inApp;
  $('install').textContent = inApp ? 'On your home screen' : 'Add to home screen';
}
addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installer = event; });
addEventListener('appinstalled', () => { installer = null; say('Added. Open it from your home screen.', 'install-text'); });
$('install').onclick = async () => {
  if (!installer) {
    say('If it is not on your home screen yet, open the Chrome menu (three dots) and tap Add to home screen.', 'install-text');
    return;
  }
  const question = installer;
  installer = null;
  await question.prompt();
  const { outcome } = await question.userChoice;
  if (outcome === 'dismissed') say('Not added. You can also add it from the Chrome menu.', 'install-text');
};
renderInstall();

fillProfile();
select(selected);
if (navigator.bluetooth && !selected) say('Step on the scale to wake it, then connect.');
renderConnect();
addEventListener('hashchange', show);
show();
startDiary(currentPlan).then(() => {
  if (!$('diary').hidden) renderDiary();
  if (!$('analysis').hidden) renderAnalysis();
  if (!$('export').hidden) renderExport();
});
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js').catch(() => { /* Only offline use is lost. */ });
