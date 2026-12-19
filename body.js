// Body composition estimates for adults.
//
// Lean mass and visceral fat use the formulas common to Mi and 1byone
// scales. MALE_LEAN_SCALE and the lean mass shares are fitted to ONE Cult app
// result, from a man, so other people may see drift from the Cult app. The
// formulas for women have not been compared with the Cult app at all.
const MALE_LEAN_SCALE = 1.04;
const SHARE_OF_LEAN = { muscle: 0.9, water: 0.648, skeletal: 0.4965, protein: 0.2, bone: 0.048 };
const SUBCUTANEOUS_SHARE_OF_FAT = 2 / 3;

export function ageOn(dob, at) {
  const [year, month, day] = dob.split('-').map(Number);
  const date = new Date(at);
  const hadBirthday = date.getMonth() + 1 > month || (date.getMonth() + 1 === month && date.getDate() >= day);
  return date.getFullYear() - year - (hadBirthday ? 0 : 1);
}

// Mifflin-St Jeor: the usual choice for calorie planning, and it needs no impedance.
export const bmr = (kg, cm, age, sex) => 10 * kg + 6.25 * cm - 5 * age + (sex === 'male' ? 5 : -161);

function leanMass(kg, ohm, cm, age, sex) {
  const base = 9.058 * (cm / 100) ** 2 + 0.32 * kg + 12.226 - 0.0068 * ohm - 0.0542 * age;
  if (sex === 'male') return base * MALE_LEAN_SCALE;
  const byWeight = kg < 50 ? 1.02 : kg > 60 ? 0.96 : 1;
  return (base - (age < 50 ? 9.25 : 7.25)) * byWeight * (cm > 160 ? 1.03 : 1);
}

function visceralFat(kg, cm, age, sex) {
  if (sex === 'male') {
    return cm < 1.6 * kg + 63
      ? (305 * kg) / (0.0826 * cm * cm - 0.4 * cm + 48) - 2.9 + 0.15 * age
      : 0.15 * age + kg * (0.765 - 0.0015 * cm) - 0.143 * cm - 5;
  }
  return kg <= 0.5 * cm - 13
    ? 0.07 * age + kg * (0.691 - 0.0024 * cm) - 0.027 * cm - 10.5
    : 0.07 * age + (500 * kg) / (1.45 * cm + 0.1158 * cm * cm - 120) - 6;
}

// Returns null without impedance: body fat cannot be estimated from weight alone.
export function bodyStats(kg, ohm, cm, age, sex) {
  if (!ohm) return null;
  const lean = Math.min(kg, leanMass(kg, ohm, cm, age, sex));
  const fat = kg - lean;
  const percent = (part) => (100 * part) / kg;
  return {
    bmi: kg / (cm / 100) ** 2,
    fatPercent: percent(fat),
    fatKg: fat,
    subcutaneousPercent: percent(fat) * SUBCUTANEOUS_SHARE_OF_FAT,
    visceral: Math.max(1, visceralFat(kg, cm, age, sex)),
    leanKg: lean,
    waterPercent: percent(lean * SHARE_OF_LEAN.water),
    waterKg: lean * SHARE_OF_LEAN.water,
    muscleKg: lean * SHARE_OF_LEAN.muscle,
    musclePercent: percent(lean * SHARE_OF_LEAN.muscle),
    skeletalKg: lean * SHARE_OF_LEAN.skeletal,
    skeletalPercent: percent(lean * SHARE_OF_LEAN.skeletal),
    proteinPercent: percent(lean * SHARE_OF_LEAN.protein),
    boneKg: lean * SHARE_OF_LEAN.bone,
    bmr: bmr(kg, cm, age, sex),
  };
}
