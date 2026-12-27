// Geometry and colour generation use only experience identity and optional RGBA samples.
export type PreviewPalette = readonly [violet: string, blue: string, cyan: string, accent: string, star: string];
const palettes: PreviewPalette[] = [
  ['#bf7bff', '#8875ff', '#50dbff', '#bea2ff', '#f8f3ff'],
  ['#ac86ff', '#826fff', '#68f1fa', '#eb9be8', '#f7fcff'],
  ['#dc8bff', '#8a89ff', '#60caff', '#82f4eb', '#fff7ff']
];

export function previewSeed(id: string) {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  return seed >>> 0;
}

export function previewPalette(seed: number, pixels?: Uint8ClampedArray): PreviewPalette {
  const base = palettes[seed % palettes.length];
  if (!pixels) return base;
  // Pick the two strongest hue groups. Neither highlights nor shadows set brightness.
  const groups = Array.from({ length: 12 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const range = max - min;
    if (pixels[i + 3] < 180 || max < 56 || min > 206 || range < 22) continue;
    const hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
    const group = groups[(Math.round(hue * 2) + 12) % 12];
    group.weight += range;
    group.r += r * range / max;
    group.g += g * range / max;
    group.b += b * range / max;
  }
  const [first, second] = groups.sort((a, b) => b.weight - a.weight);
  if (first.weight < 120) return base;
  function blend(color: string, group: typeof first, strength: number) {
    const channels = [group.r, group.g, group.b].map((sum, i) => {
      const brand = parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
      return Math.round(brand + strength * (72 + 183 * sum / group.weight - brand));
    });
    return 'rgb(' + channels.join(',') + ')';
  }
  return [blend(base[0], first, 0.27), base[1], blend(base[2], second.weight ? second : first, 0.2),
    blend(base[3], first, 0.86), base[4]];
}

export function createPreviewParticles(seed: number, count: number) {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return Array.from({ length: count }, (_, i) => {
    const angle = random() * 2 * Math.PI;
    const y = random() * 2 - 1;
    const phase = angle * 3 + y * 5;
    const radius = i % 12 === 0 ? 1 + 0.28 * random() : 0.98 + 0.035 * Math.sin(phase) + random() * 0.028;
    const ring = radius * Math.sqrt(1 - y * y);
    return {
      x: Math.cos(angle) * ring, y: y * radius, z: Math.sin(angle) * ring,
      phase, light: random(), scatter: 0.45 + random() * 1.25
    };
  });
}

// Reuse a single output vector. Positive time brings the front hemisphere right.
export function projectParticle(point: { x: number; y: number; z: number }, cosine: number, sine: number,
  out: { x: number; y: number; z: number }) {
  const depth = point.z * cosine - point.x * sine;
  out.x = point.x * cosine + point.z * sine;
  out.y = point.y * 0.96 - depth * 0.28;
  out.z = depth * 0.96 + point.y * 0.28;
}
