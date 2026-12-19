// Good areas for adults. Each is [low, high], or null when there is none to show.
//
// Fat: healthy ranges by age and sex from Gallagher et al. 2000, as printed in
//   Tanita's charts. Water and visceral fat: Tanita.
// Skeletal muscle: the bottom of Omron's normal band. More is fine, so no top.
// Weight: WHO healthy BMI, 18.5 to 25.
// Heart rate: usual adult resting range.
export function goodAreas(profile, age) {
  if (!profile?.sex || age < 18) return {};
  const male = profile.sex === 'male';
  const band = age < 40 ? 0 : age < 60 ? 1 : 2;
  const square = (profile.cm / 100) ** 2;
  return {
    kg: [18.5 * square, 25 * square],
    fatPercent: (male ? [[8, 20], [11, 22], [13, 25]] : [[21, 33], [23, 34], [24, 36]])[band],
    waterPercent: male ? [50, 65] : [45, 60],
    skeletalPercent: [(male ? [33.3, 33.1, 32.9] : [24.3, 24.1, 23.9])[band], Infinity],
    visceral: [1, 12],
    bpm: [60, 100],
  };
}

// "8 to 20", or just the bottom edge when there is no top.
export const areaLabel = ([low, high], digits = 1) => {
  const edge = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(digits));
  return high === Infinity ? { text: edge(low), open: true } : { text: `${edge(low)} to ${edge(high)}`, open: false };
};

// How far a value is outside its area: negative below, positive above, 0 inside.
export const outside = (value, [low, high]) => (value < low ? value - low : value > high ? value - high : 0);
