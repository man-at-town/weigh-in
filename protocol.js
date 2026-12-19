// Cult Smart Scale packet decoding. Layout confirmed against captures/*.jsonl.
//
//   [0]     0xCF
//   [1..2]  uint16 LE. The high 2 bits say what the low 14 bits hold:
//           2 = impedance in 1/10 ohm, 3 = heart rate in bpm, 0 = nothing
//   [3..4]  weight, uint16 LE, 1/100 kg
//   [5..8]  unknown
//   [9]     0x00 settled, 0x01 live
//   [10]    XOR of bytes 0..9

export function decodeFrame(bytes) {
  if (bytes.length !== 11 || bytes[0] !== 0xcf) return null;
  if (bytes.slice(0, 10).reduce((a, b) => a ^ b, 0) !== bytes[10]) return null;
  const field = bytes[1] | (bytes[2] << 8);
  const tag = field >> 14;
  const value = field & 0x3fff;
  return {
    kg: (bytes[3] | (bytes[4] << 8)) / 100,
    ohm: tag === 2 ? value / 10 : null,
    bpm: tag === 3 ? value : null,
    settled: bytes[9] === 0x00,
    hex: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
  };
}

// The scale sends a settled frame with impedance, then another about 10 seconds
// later with heart rate, each one twice. All of these belong to one reading.
const SAME_READING_KG = 0.3;

export class ReadingTracker {
  current = null;

  // Returns the reading when it is new or has changed, otherwise null.
  push(frame, now = Date.now()) {
    if (!frame.settled) {
      if (frame.kg < 1) this.current = null;
      return null;
    }
    if (frame.kg <= 0) return null;
    const open = this.current;
    if (open && Math.abs(open.kg - frame.kg) < SAME_READING_KG) {
      if (open.frames.includes(frame.hex)) return null;
      open.frames.push(frame.hex);
      return open;
    }
    this.current = { at: now, kg: frame.kg, frames: [frame.hex] };
    return this.current;
  }

  reset() {
    this.current = null;
  }
}

// Impedance and heart rate of a saved reading, taken from its raw frames.
export function sensors(reading) {
  const frames = reading.frames.map((hex) => decodeFrame(Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16))));
  return {
    ohm: frames.find((frame) => frame?.ohm)?.ohm ?? null,
    bpm: frames.find((frame) => frame?.bpm)?.bpm ?? null,
  };
}
