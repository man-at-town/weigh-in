// Food diary sums and text. A food is
// { id, at, name, count, per, photo, label }, where `per` holds the nutrition
// values for one piece or for 100 g, and the photos are image blobs or null.
export const NUTRIENTS = {
  kcal: { name: 'Calories', unit: 'kcal' },
  protein: { name: 'Protein', unit: 'g' },
  carbs: { name: 'Carbs', unit: 'g' },
  sugar: { name: 'Sugar', unit: 'g' },
  fat: { name: 'Fat', unit: 'g' },
  sodium: { name: 'Sodium', unit: 'mg' },
};
const KEYS = Object.keys(NUTRIENTS);

// Nutrients in everything eaten. Only the ones that were filled in.
export function totals({ count, per }) {
  if (!per) return {};
  const share = count * (per.basis === '100' ? per.grams / 100 : 1);
  return Object.fromEntries(KEYS.filter((key) => per[key] != null).map((key) => [key, per[key] * share]));
}

// Sums for a list, and how many foods have no calories.
export function dayTotals(foods) {
  const sum = { missing: 0 };
  for (const food of foods) {
    const eaten = totals(food);
    if (eaten.kcal == null) sum.missing += 1;
    for (const [key, value] of Object.entries(eaten)) sum[key] = (sum[key] ?? 0) + value;
  }
  return sum;
}

export const amount = (value, key) =>
  `${key === 'kcal' || key === 'sodium' ? Math.round(value) : Number(value.toFixed(1))} ${NUTRIENTS[key].unit}`;

// Lines for the AI export. `dayOf` turns a time into yyyy-mm-dd.
export function foodLines(foods, dayOf) {
  if (!foods.length) return [];
  const lines = ['', 'Food diary. Some days may be incomplete. Estimate foods that have no values from their name and count.'];
  let date = '';
  for (const food of foods) {
    if (dayOf(food.at) !== date) {
      date = dayOf(food.at);
      lines.push(`${date}:`);
    }
    const eaten = Object.entries(totals(food)).map(([key, value]) => `${key === 'kcal' ? '' : `${NUTRIENTS[key].name.toLowerCase()} `}${amount(value, key)}`);
    lines.push(`- ${food.count} x ${food.name || 'food without a name'}${eaten.length ? `: ${eaten.join(', ')}` : ''}`);
  }
  return lines;
}

const number = (value) => Number.isFinite(value) && value >= 0;
const image = (value) => (typeof value === 'string' && value.startsWith('data:image/jpeg;base64,') ? value : null);

// One food from a backup file, where photos are data URLs. Null when it is broken.
export function parseFood(food) {
  if (!food || typeof food.id !== 'string' || !Number.isFinite(food.at) || !(number(food.count) && food.count > 0)) return null;
  let per = null;
  if (food.per && (food.per.basis === 'one' || (food.per.basis === '100' && number(food.per.grams)))) {
    per = { basis: food.per.basis, grams: number(food.per.grams) ? food.per.grams : null };
    for (const key of KEYS) per[key] = number(food.per[key]) ? food.per[key] : null;
  }
  return { id: food.id, at: food.at, name: String(food.name ?? ''), count: food.count, per, photo: image(food.photo), label: image(food.label) };
}
