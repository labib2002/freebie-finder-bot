export const WIDTH = 120;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Bar {
  x: number;
  w: number;
  guard: boolean;
}

const cache = new Map<string, { bars: Bar[]; digits: string }>();

export function pattern(slug: string) {
  let found = cache.get(slug);
  if (found) return found;
  const next = random(hash(slug));
  const pick = <T,>(options: T[]) => options[Math.floor(next() * options.length)];
  const bars: Bar[] = [];
  const guard = (x: number) => {
    bars.push({ x, w: 1, guard: true }, { x: x + 2, w: 1, guard: true });
    return x + 4;
  };
  let x = guard(0);
  while (x < WIDTH - 8) {
    const w = pick([1, 1, 1, 2, 2, 3, 4]);
    bars.push({ x, w, guard: false });
    x += w + pick([1, 1, 2, 2, 3]);
  }
  guard(WIDTH - 3);
  let digits = "";
  for (let i = 0; i < 13; i++) digits += Math.floor(next() * 10);
  found = { bars, digits: `${digits[0]} ${digits.slice(1, 7)} ${digits.slice(7)}` };
  cache.set(slug, found);
  return found;
}

