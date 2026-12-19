// The Food tab: one day at a time, and one form to add or change a food.
import { isoDay } from './analysis.js';
import { amount, dayTotals, NUTRIENTS, totals } from './food.js';
import { allFoods, fromDataUrl, putFoods, removeFood, shrink, toDataUrl } from './foodstore.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text = '', className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
const say = (text) => { $('food-status').textContent = text; };
const form = $('food-form');
const fields = form.elements;

let foods = [];
let shownDay = isoDay(Date.now());
let editing = null;
let photos = { photo: null, label: null };
// Goes up when the form opens or closes, so a slow photo cannot land in the wrong food.
let session = 0;
let getTarget = () => null;
let urls = [];

export const getFoods = () => foods;

function picture(blob, alt) {
  const image = el('img');
  image.src = URL.createObjectURL(blob);
  image.alt = alt;
  urls.push(image.src);
  return image;
}

function dropPictures() {
  urls.forEach((url) => URL.revokeObjectURL(url));
  urls = [];
}

function dayName(iso) {
  const now = new Date();
  if (iso === isoDay(now)) return 'Today';
  if (iso === isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  return new Date(`${iso}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function foodItem(food) {
  const item = el('li');
  const button = el('button');
  const eaten = totals(food);
  const about = el('span', '', 'about');
  const time = new Date(food.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  about.append(el('b', food.name || 'No name'), el('small', `${food.count} eaten at ${time}`));
  const thumb = el('span', '', 'thumb');
  if (food.photo) thumb.append(picture(food.photo, ''));
  button.append(thumb, about, el('span', eaten.kcal == null ? '' : amount(eaten.kcal, 'kcal'), 'value'));
  button.onclick = () => openForm(food);
  item.append(button);
  return item;
}

export function renderDiary() {
  if (!form.hidden) return;
  dropPictures();
  $('diary-day').textContent = dayName(shownDay);
  $('day-after').disabled = shownDay >= isoDay(Date.now());
  const list = foods.filter((food) => isoDay(food.at) === shownDay);
  const sum = dayTotals(list);
  const target = getTarget();
  const figures = [
    ['Eaten', amount(sum.kcal ?? 0, 'kcal')],
    ...(target ? [['Target', amount(target.target, 'kcal')]] : []),
    ['Protein', target ? `${Math.round(sum.protein ?? 0)} of ${target.protein} g` : amount(sum.protein ?? 0, 'protein')],
  ];
  $('diary-figures').replaceChildren(...figures.map(([name, value]) => {
    const item = el('div');
    item.append(el('dt', name), el('dd', value));
    return item;
  }));
  $('diary-missing').textContent = sum.missing
    ? `${sum.missing} ${sum.missing === 1 ? 'food has' : 'foods have'} no calories filled in, so you ate more than this.` : '';
  $('foods').replaceChildren(...(list.length ? list.map(foodItem) : [el('li', 'Nothing logged on this day.', 'quiet')]));
}

function renderPhotos() {
  dropPictures();
  for (const kind of ['photo', 'label']) {
    const blob = photos[kind];
    $(`${kind}-shown`).replaceChildren(...(blob ? [picture(blob, kind === 'photo' ? 'Photo of the food' : 'Photo of the label')] : []));
    $(`${kind}-remove`).hidden = !blob;
  }
}

// The nutrition part of the form, or null when nothing is filled in.
function readPer() {
  const values = Object.fromEntries(Object.keys(NUTRIENTS).map((key) => [key, fields[key].value === '' ? null : Number(fields[key].value)]));
  if (Object.values(values).every((value) => value == null)) return null;
  const basis = fields.basis.value;
  return { basis, grams: basis === '100' ? Number(fields.grams.value) : null, ...values };
}

function renderSum() {
  const by100 = fields.basis.value === '100';
  const per = readPer();
  $('grams-field').hidden = !by100;
  fields.grams.required = Boolean(by100 && per);
  const count = Number(fields.count.value);
  const eaten = per && (!by100 || per.grams > 0) && count > 0 ? totals({ count, per }) : {};
  const text = Object.entries(eaten).map(([key, value]) => `${NUTRIENTS[key].name.toLowerCase()} ${amount(value, key)}`).join(', ');
  $('food-sum').textContent = text && `You ate: ${text}`;
}

function openForm(food = null) {
  session += 1;
  editing = food;
  form.reset();
  photos = { photo: food?.photo ?? null, label: food?.label ?? null };
  const at = new Date(food?.at ?? Date.now());
  fields.date.max = isoDay(Date.now());
  fields.date.value = food ? isoDay(at) : shownDay;
  fields.time.value = at.toTimeString().slice(0, 5);
  if (food) {
    fields.name.value = food.name;
    fields.count.value = food.count;
    for (const [key, value] of Object.entries(food.per ?? {})) fields[key].value = value ?? '';
  }
  $('nutrition').open = Boolean(food?.per || food?.label);
  $('food-form-title').textContent = food ? 'Change food' : 'Add food';
  $('food-remove').hidden = !food;
  $('day-view').hidden = true;
  form.hidden = false;
  say('');
  renderPhotos();
  renderSum();
  scrollTo(0, 0);
}

function closeForm(message = '') {
  session += 1;
  editing = null;
  photos = { photo: null, label: null };
  form.hidden = true;
  $('day-view').hidden = false;
  renderDiary();
  say(message);
  scrollTo(0, 0);
}

async function addPhoto(kind, input) {
  const [file] = input.files;
  if (!file) return;
  const started = session;
  say('Adding photo…');
  $('food-save').disabled = true;
  try {
    // Labels have small print, so they keep more detail.
    const small = await shrink(file, kind === 'label' ? 1800 : 1280);
    if (started === session) {
      photos[kind] = small;
      renderPhotos();
      say('');
    }
  } catch {
    if (started === session) say('Could not read that photo. Try another one.');
  }
  $('food-save').disabled = false;
  input.value = '';
}

async function saveFood(event) {
  event.preventDefault();
  const name = fields.name.value.trim();
  if (!name && !photos.photo) { say('Add a photo or a name first.'); return; }
  const at = new Date(`${fields.date.value}T${fields.time.value}`).getTime();
  const food = { id: editing?.id ?? crypto.randomUUID(), at, name, count: Number(fields.count.value), per: readPer(), ...photos };
  $('food-save').disabled = true;
  try {
    await putFoods([food]);
    foods = [...foods.filter((other) => other.id !== food.id), food].sort((a, b) => a.at - b.at);
    shownDay = isoDay(at);
    closeForm('Food saved.');
  } catch (error) {
    say(error?.name === 'QuotaExceededError' ? 'Not saved: this phone is out of storage space.' : 'Not saved. Please try again.');
  }
  $('food-save').disabled = false;
}

async function deleteFood() {
  const { id, name } = editing;
  if (!confirm(`Delete ${name || 'this food'}?`)) return;
  try {
    await removeFood(id);
    foods = foods.filter((food) => food.id !== id);
    closeForm('Food deleted.');
  } catch {
    say('Not deleted. Please try again.');
  }
}

function moveDay(step) {
  const date = new Date(`${shownDay}T12:00`);
  date.setDate(date.getDate() + step);
  shownDay = isoDay(date);
  say('');
  renderDiary();
}

// Runs `change` on both photos of every food.
const withPhotos = (list, change) => Promise.all(list.map(async (food) => ({
  ...food, photo: food.photo && await change(food.photo), label: food.label && await change(food.label),
})));

// Foods as plain data for the backup file, photos included.
export const backupFoods = () => withPhotos(foods, toDataUrl);

// Adds the foods that are not here yet. Returns how many.
export async function restoreFoods(list) {
  const known = new Set(foods.map((food) => food.id));
  const added = await withPhotos(list.filter((food) => !known.has(food.id)), fromDataUrl);
  await putFoods(added);
  foods = [...foods, ...added].sort((a, b) => a.at - b.at);
  return added.length;
}

// `target` gives the daily plan, or something falsy when there is none.
export async function startDiary(target) {
  getTarget = target;
  $('food-add').onclick = () => openForm();
  $('food-cancel').onclick = () => closeForm();
  $('food-remove').onclick = deleteFood;
  $('day-before').onclick = () => moveDay(-1);
  $('day-after').onclick = () => moveDay(1);
  for (const input of form.querySelectorAll('input[type=file]')) input.onchange = () => addPhoto(input.dataset.kind, input);
  for (const button of form.querySelectorAll('[data-pick]')) button.onclick = () => $(button.dataset.pick).click();
  for (const kind of ['photo', 'label']) $(`${kind}-remove`).onclick = () => { photos[kind] = null; renderPhotos(); };
  form.oninput = renderSum;
  form.onsubmit = saveFood;
  // A closed section would hide the field that needs fixing.
  form.addEventListener('invalid', (event) => { if ($('nutrition').contains(event.target)) $('nutrition').open = true; }, true);
  try {
    foods = (await allFoods()).sort((a, b) => a.at - b.at);
  } catch {
    say('Could not open the food diary. Reload the app to try again.');
  }
}
