// Daily calorie and protein suggestions for healthy adults.
import { bmr } from './body.js';

export const ACTIVITY = {
  sitting: { factor: 1.2, text: 'mostly sitting' },
  light: { factor: 1.375, text: 'exercise 1 to 3 days a week' },
  moderate: { factor: 1.55, text: 'exercise 3 to 5 days a week' },
  high: { factor: 1.725, text: 'hard exercise 6 to 7 days a week' },
};

// Share of maintenance calories for each goal.
const SHARE = { fat: 0.8, both: 0.85, muscle: 1.1 };
const LOWEST = { male: 1500, female: 1200 };
// Energy in 1 kg of body fat. It is the same for everyone.
export const KCAL_PER_KG = 7700;
const tens = (value) => Math.round(value / 10) * 10;

// Null when details are missing or the person is under 18.
export function plan(kg, age, profile) {
  if (!profile?.sex || !ACTIVITY[profile.activity] || age < 18) return null;
  const base = bmr(kg, profile.cm, age, profile.sex);
  const maintain = base * ACTIVITY[profile.activity].factor;
  const square = (profile.cm / 100) ** 2;
  const aim = profile.aim ?? 'both';
  let target = maintain * SHARE[aim];
  let reason = { fat: 'to lose fat', both: 'to lose fat slowly while building muscle', muscle: 'to gain muscle' }[aim];
  if (target < maintain) {
    if (kg < 18.5 * square) [target, reason] = [maintain, 'to hold your weight, because it is below the healthy range'];
    else if (profile.goalKg && kg <= profile.goalKg) [target, reason] = [maintain, 'to hold your weight, because you are at your goal'];
    // Never suggest eating less than the body uses at rest.
    else target = Math.min(maintain, Math.max(target, base, LOWEST[profile.sex]));
  }
  return {
    bmr: tens(base),
    maintain: tens(maintain),
    target: tens(target),
    reason,
    // Based on a healthy weight, so extra fat does not inflate it.
    protein: Math.round((1.6 * Math.min(kg, 25 * square)) / 5) * 5,
    kgPerWeek: ((target - maintain) * 7) / KCAL_PER_KG,
  };
}

const DAY = 86400000;
const daysFor = (deficit) => Math.round(KCAL_PER_KG / deficit);

// What it takes to lose 1 kg of fat. Null when losing weight is not advised:
// at the goal already, or 1 kg less would be below the healthy range.
export function fatLoss(kg, food, profile) {
  if (!food || kg - 1 < 18.5 * (profile.cm / 100) ** 2 || (profile.goalKg && kg <= profile.goalKg)) return null;
  const deficit = food.maintain - food.target;
  const lowest = Math.max(food.bmr, LOWEST[profile.sex]);
  return {
    // Under 50 kcal a day is too small to plan with.
    own: deficit >= 50 ? { deficit, days: daysFor(deficit), goalWeeks: profile.goalKg ? Math.round(((kg - profile.goalKg) * KCAL_PER_KG) / deficit / 7) : null } : null,
    // Only speeds that keep food at or above what the body needs at rest.
    speeds: [250, 500, 750].filter((cut) => food.maintain - cut >= lowest)
      .map((cut) => ({ deficit: cut, eat: food.maintain - cut, days: daysFor(cut) })),
  };
}

// Average daily deficit that the weight change suggests, positive for a loss.
// Null under 3 weeks, because water swings hide the trend.
export function trendDeficit(points) {
  if (points.length < 2) return null;
  const days = (points.at(-1).at - points[0].at) / DAY;
  return days < 21 ? null : ((points[0].value - points.at(-1).value) * KCAL_PER_KG) / days;
}
