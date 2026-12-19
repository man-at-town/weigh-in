import { compare, cut, day, enrich, exportText, inRange, isoDay, METRICS, parseBackup, series, summary } from './analysis.js';
import { Dial, drawChart, drawRuler } from './gauges.js';
import { decodeFrame, ReadingTracker, sensors } from './protocol.js';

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
let selected = readings.at(-1);
let battery = '';
let live = false;
const tracker = new ReadingTracker();
const dial = new Dial($('dial'));

const entries = () => readings.map((reading) => enrich(reading, profile));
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

function setDefaultRange() {
  const last = readings.at(-1)?.at ?? Date.now();
  const recent = readings.find((reading) => reading.at >= last - 90 * DAY)?.at ?? last;
  $('from').value = isoDay(recent);
  $('to').value = isoDay(last);
}

function renderAnalysis() {
  const range = inRange(entries(), $('from').value, $('to').value);
  say(summary(range, profile), 'verdict');

  const weight = series(range, 'kg');
  $('ruler').toggleAttribute('hidden', !weight.length);
  if (weight.length) {
    const now = weight.at(-1).value;
    const then = weight[0].value;
    const markers = [{ value: now, label: `Now ${now.toFixed(1)}`, now: true }];
    if (weight.length > 1) markers.push({ value: then, label: `Then ${then.toFixed(1)}` });
    if (profile?.goalKg) markers.push({ value: profile.goalKg, label: `Goal ${profile.goalKg.toFixed(1)}`, goal: true });
    drawRuler($('ruler'), markers);
    $('ruler').setAttribute('aria-label', `${markers.map((marker) => marker.label).join(', ')} kg`);
  }

  $('trend').hidden = !weight.length;
  const key = document.querySelector('[name=metric]:checked').value;
  const points = series(range, key);
  $('chart').toggleAttribute('hidden', !points.length);
  if (points.length) {
    drawChart($('chart'), points, (value) => withUnit(value, key), (point, touched) =>
      say(`${METRICS[key].name} ${withUnit(point.value, key)} on ${day(point.at, true)}.${touched || points.length < 2 ? '' : ' Touch the chart for other days.'}`, 'point'));
  } else {
    say('No body readings in these dates. Weigh in barefoot, and add your details in You.', 'point');
  }

  const rows = Object.entries(METRICS).flatMap(([name, metric]) => {
    const result = compare(range, name, profile);
    if (!result) return [];
    const row = el('tr');
    const head = el('th', metric.name);
    head.scope = 'row';
    const change = el('td', `${result.change > 0 ? '+' : ''}${result.change.toFixed(metric.digits)}`, result.verdict);
    if (result.verdict) change.append(el('small', result.verdict));
    row.append(head, el('td', withUnit(result.then.value, name)), el('td', withUnit(result.now.value, name)), change);
    return [row];
  });
  $('table').tBodies[0].replaceChildren(...rows);
  $('table').hidden = !rows.length;
  $('muscle-note').hidden = rows.length < 2;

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
  $('open-export').disabled = !readings.length;
}

// Export

function renderExport() {
  const range = inRange(entries(), $('export-from').value, $('export-to').value);
  say(exportText(range, profile, document.querySelector('[name=ask]:checked').value, $('notes').value), 'preview');
  say('', 'copied');
}

function download(name, text, type) {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// Navigation

const VIEWS = ['weigh', 'analysis', 'export', 'you'];
function show() {
  const name = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'weigh';
  for (const view of VIEWS) $(view).hidden = view !== name;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name === 'export' ? 'analysis' : name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (name === 'analysis') renderAnalysis();
  if (name === 'export') {
    $('export-from').value ||= $('from').value;
    $('export-to').value ||= $('to').value;
    renderExport();
  }
  if (name === 'you') {
    const now = new Date();
    $('manual').elements.date.max = isoDay(now);
    $('profile').elements.dob.max = isoDay(now);
    $('manual').elements.date.value ||= isoDay(now);
    $('manual').elements.time.value ||= now.toTimeString().slice(0, 5);
  }
  scrollTo(0, 0);
}

// Scale

function onPacket(event) {
  const view = event.target.value;
  const frame = decodeFrame(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  if (!frame) return;
  const reading = tracker.push(frame);
  showWeight(frame.kg, frame.settled);
  if (!reading) return;
  if (!readings.includes(reading)) readings.push(reading);
  selected = reading;
  save();
  setDefaultRange();
  renderWeigh();
  say(`Saved. ${sinceBefore(reading)} ${sensors(reading).bpm ? battery : 'Stay on for heart rate.'}`);
  if (!$('analysis').hidden) renderAnalysis();
}

function setConnect(text, ready) {
  $('connect').textContent = text;
  $('connect').disabled = !ready;
}

async function connect() {
  setConnect('Connecting…', false);
  let device;
  try {
    say('Step on the scale to wake it, then pick it from the list.');
    device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'Cult' }],
      optionalServices: [0xfff0, 0x180f],
    });
    device.addEventListener('gattserverdisconnected', () => {
      tracker.reset();
      live = false;
      setConnect('Connect to scale', true);
      select(selected);
      say('Scale disconnected. Your readings are saved.');
    }, { once: true });
    say('Connecting…');
    const server = await device.gatt.connect();
    const packets = await (await server.getPrimaryService(0xfff0)).getCharacteristic(0xfff4);
    packets.addEventListener('characteristicvaluechanged', onPacket);
    live = true;
    say('Connected. Stand still, barefoot.');
    await packets.startNotifications();
    setConnect('Connected', false);
    try {
      const level = await (await server.getPrimaryService(0x180f)).getCharacteristic(0x2a19);
      battery = `Scale battery ${(await level.readValue()).getUint8(0)}%.`;
    } catch { /* Battery is optional. */ }
  } catch (error) {
    live = false;
    if (device?.gatt.connected) device.gatt.disconnect();
    setConnect('Connect to scale', true);
    say(error.name === 'NotFoundError'
      ? 'No scale picked. Step on it to wake it, then connect again.'
      : `Could not connect: ${error.message} Close the Cult app, then try again.`);
  }
}

// Events

$('connect').onclick = connect;
$('more').onclick = () => showAll($('all').hidden);
$('delete').onclick = () => {
  if (!confirm(`Delete ${selected.kg.toFixed(2)} kg from ${day(selected.at, true)}?`)) return;
  readings = readings.filter((reading) => reading !== selected);
  tracker.reset();
  save();
  setDefaultRange();
  select(readings.at(-1));
  say('Reading deleted.');
};

for (const input of [$('from'), $('to'), ...document.querySelectorAll('[name=metric]')]) input.onchange = renderAnalysis;
$('open-export').onclick = () => {
  $('export-from').value = $('from').value;
  $('export-to').value = $('to').value;
  location.hash = 'export';
};
for (const input of [$('export-from'), $('export-to'), ...document.querySelectorAll('[name=ask]')]) input.onchange = renderExport;
$('notes').value = load('notes') ?? '';
$('notes').oninput = () => { store('notes', $('notes').value); renderExport(); };
for (const button of document.querySelectorAll('[data-days]')) {
  button.onclick = () => {
    const { days } = button.dataset;
    $('export-to').value = isoDay(Date.now());
    $('export-from').value = isoDay(days === 'all' ? readings[0]?.at ?? Date.now() : Date.now() - days * DAY);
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
$('download').onclick = () =>
  download(`weigh-ins-${$('export-from').value}-to-${$('export-to').value}.txt`, $('preview').textContent, 'text/plain');

function fillProfile() {
  for (const [name, value] of Object.entries(profile ?? {})) {
    if ($('profile').elements[name]) $('profile').elements[name].value = value ?? '';
  }
}
$('profile').onsubmit = (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  profile = {
    sex: form.get('sex'), cm: Number(form.get('cm')), dob: form.get('dob'),
    goalKg: Number(form.get('goalKg')) || null, aim: form.get('aim'),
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
  setDefaultRange();
  select(readings.at(-1));
  event.target.elements.kg.value = '';
  say(`Added ${reading.kg.toFixed(2)} kg on ${day(at, true)}.`, 'added');
};

$('backup').onclick = () =>
  download(`weigh-in-backup-${isoDay(Date.now())}.json`, JSON.stringify({ version: 1, profile, readings }, null, 2), 'application/json');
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
    if (!profile?.sex && backup.profile) {
      profile = backup.profile;
      store('profile', profile);
      fillProfile();
    }
    setDefaultRange();
    select(readings.at(-1));
    say(`Restored ${added.length} ${added.length === 1 ? 'reading' : 'readings'}. Nothing was removed.`, 'restored');
  } catch (error) {
    say(error instanceof SyntaxError ? 'This is not a weigh-in backup file.' : error.message, 'restored');
  }
  $('file').value = '';
};

fillProfile();
setDefaultRange();
select(selected);
if (!navigator.bluetooth) {
  say('This browser cannot reach the scale. Open this page in Chrome on Android.');
  $('connect').disabled = true;
} else if (!selected) {
  say('Step on the scale to wake it, then connect.');
}
addEventListener('hashchange', show);
show();
navigator.storage?.persist?.();
navigator.serviceWorker?.register('sw.js');
