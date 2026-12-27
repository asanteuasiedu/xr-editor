import { createPreviewParticles, previewPalette, previewSeed, projectParticle } from '../utils/particlePreview';
import { observePreview } from './previewScheduler';

// Only approved public derivatives reach this cache. Retain colors, never pixels or account IDs.
const colors = new Map<string, ReturnType<typeof previewPalette>>();
function sample(image: HTMLImageElement, seed: number) {
  const url = image.currentSrc || image.src;
  const cached = colors.get(url);
  if (cached) return cached;
  try {
    const tiny = document.createElement('canvas');
    tiny.width = 24;
    tiny.height = 12;
    const ctx = tiny.getContext('2d');
    if (ctx) {
      ctx.drawImage(image, 0, 0, 24, 12);
      const palette = previewPalette(previewSeed(url), ctx.getImageData(0, 0, 24, 12).data);
      if (colors.size >= 16) colors.delete(colors.keys().next().value!);
      colors.set(url, palette);
      return palette;
    }
  } catch { /* Unsampleable images still work as regular thumbnails. */ }
  return previewPalette(seed);
}

const ease = (t: number) => t * t * (3 - 2 * t);

// A draw is synchronous, so all cards can reuse these short-lived coordinates.
// Batch dots by opacity and color to avoid hundreds of compositing operations.
const desktopCount = 576;
const alphaLevels = [0.16, 0.27, 0.52, 0.72, 0.88, 1];
const batches = Array.from({ length: alphaLevels.length * 5 }, () => ({
  points: new Float32Array(3 * desktopCount), end: 0
}));

export function mountPreview(canvas: HTMLCanvasElement, id: string, image: HTMLImageElement | null) {
  const seed = previewSeed(id);
  const point = { x: 0, y: 0, z: 0 };
  const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
  let particles: ReturnType<typeof createPreviewParticles> = [];
  let palette = previewPalette(seed);
  let context: CanvasRenderingContext2D | null = null;
  let glow: CanvasGradient | undefined;
  let width = 0, height = 0, radius = 0;
  let time = 0, rotation = seed % 628 / 100;
  const speed = 0.065 + (seed % 23) / 1000;
  let pointerX = 0, pointerY = 0;
  let rippleX = 0, rippleY = 0, age = 2;
  let hover = false, focus = false, pinned = false, still = false;
  let energy = 0, delay = 0, progress = 0;
  let loaded = false, sampled = false;
  const engaged = () => hover || focus || pinned;
  const reveal = () => loaded && engaged();
  const fallback = () => {
    context = null;
    canvas.dataset.fallback = 'true';
  };

  function resize(w: number, h: number) {
    width = w;
    height = h;
    radius = Math.min(w, h) * 0.35;
    glow = undefined;
  }

  function prepare() {
    if (!context) {
      // Prefer software rasterization for these small batches of subpixel dots.
      context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return fallback();
    }
    const compact = lowPower || window.innerWidth <= 640;
    const count = compact ? 288 : desktopCount;
    if (count !== particles.length) particles = createPreviewParticles(seed, count);
    const dpr = Math.min(devicePixelRatio || 1, compact ? 1.25 : 1.5);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.transform = 'translateZ(0)';
    context.setTransform(dpr, 0, 0, dpr, canvas.width / 2, canvas.height / 2);
    glow = context.createRadialGradient(0, 0, 0, 0, 0, radius * 1.36);
    glow.addColorStop(0, '#3e238841');
    glow.addColorStop(0.57, '#7040db4a');
    glow.addColorStop(0.72, '#804aff62');
    glow.addColorStop(0.8, '#6431d22d');
    glow.addColorStop(1, '#42169700');
  }

  function paint(ctx: CanvasRenderingContext2D, spread: number) {
    ctx.clearRect(-width / 2, -height / 2, width, height);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.88 + energy * 0.12;
    ctx.fillStyle = glow!;
    ctx.fillRect(-width / 2, -height / 2, width, height);
    const r = radius * (1 + 0.044 * energy);
    for (const direction of [-1, 1]) {
      const minor = r * (direction > 0 ? 0.32 : 0.68);
      const angle = direction * rotation * 2.1 + 0.55;
      ctx.save();
      ctx.rotate(-0.43 * direction);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.27, minor, 0, 0, 2 * Math.PI);
      ctx.lineWidth = 0.7;
      ctx.strokeStyle = direction > 0 ? '#a3dfff59' : '#b38aff49';
      ctx.stroke();
      ctx.translate(r * 1.27 * Math.cos(angle), minor * Math.sin(angle));
      ctx.fillStyle = '#72dfff44';
      ctx.beginPath();
      ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#efffff';
      ctx.fillRect(-1.25, -1.25, 2.5, 2.5);
      ctx.restore();
    }
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    const sizeScale = Math.max(0.86, Math.min(1.55, r / 59)) * (particles.length < 300 ? 1.22 : 1);
    for (const batch of batches) batch.end = 0;
    for (const p of particles) {
      projectParticle(p, cos, sin, point);
      const wave = Math.sin(p.phase + time * 0.76);
      const depth = Math.min(1, Math.max(0, point.z));
      const scale = 1 + 0.022 * wave + 0.04 * depth + p.scatter * spread * 1.7;
      let x = point.x * scale, y = point.y * scale;
      let highlight = 0;
      if (point.z > -0.03 && (age < 1 || energy > 0)) {
        const dx = x - pointerX, dy = y - pointerY;
        const strength = energy * Math.exp(-7 * (dx * dx + dy * dy));
        const distance = Math.sqrt((x - rippleX) ** 2 + (y - rippleY) ** 2) - age * 2.15;
        const ripple = age < 1 ? Math.exp(-10 * distance * distance - age * 3) * Math.cos(distance * 16) : 0;
        x += dx * strength * 0.66 + (x - rippleX) * ripple * 0.26;
        y += dy * strength * 0.66 + (y - rippleY) * ripple * 0.26;
        highlight = Math.min(1, strength + Math.max(0, ripple));
      }
      const size = sizeScale * (0.75 + 1.18 * p.light ** 2 + 0.55 * depth + highlight);
      const alpha = (point.z < 0 ? 0.25 : 0.72 + depth * 0.27) *
        (0.58 + p.light * 0.48 + wave * 0.08) + highlight + energy * 0.1;
      const level = alpha < 0.21 ? 0 : alpha < 0.4 ? 1 : alpha < 0.62 ? 2 : alpha < 0.8 ? 3 : alpha < 0.94 ? 4 : 5;
      const color = highlight > 0.52 || p.light > 0.94 ? 4 : p.light < 0.25 ? 3
        : x + y * 0.45 + wave * 0.16 > 0.34 ? 2 : x + y * 0.3 < -0.23 ? 0 : 1;
      const batch = batches[level * 5 + color];
      batch.points[batch.end++] = x * r - size / 2;
      batch.points[batch.end++] = y * r - size / 2;
      batch.points[batch.end++] = size;
    }
    for (let i = 0; i < batches.length; i++) {
      const { points, end } = batches[i];
      if (!end) continue;
      ctx.globalAlpha = alphaLevels[Math.floor(i / 5)];
      ctx.fillStyle = palette[i % 5];
      ctx.beginPath();
      for (let j = 0; j < end; j += 3) ctx.rect(points[j], points[j + 1], points[j + 2], points[j + 2]);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function draw(ms: number) {
    if (!radius) return;
    if (image && loaded && !sampled) {
      palette = sample(image, seed);
      sampled = true;
    }
    const previous = progress;
    if (still || canvas.dataset.fallback) {
      progress = reveal() ? 1 : 0;
      age = 2;
      energy = engaged() ? 1 : 0;
    } else {
      time += ms / 1000;
      age += ms / 1000;
      rotation += speed * ms / 1000;
      energy = engaged() ? Math.min(1, energy + ms / 145) : Math.max(0, energy - ms / 390);
      delay = Math.max(0, delay - ms);
      if (!reveal()) progress = Math.max(0, progress - ms / 450);
      else if (!delay) progress = Math.min(1, progress + ms / 510);
    }
    const amount = ease(progress);
    if (image && progress !== previous) {
      image.style.opacity = String(amount);
      image.style.clipPath = 'circle(' + (8 + 64 * amount) + '% at center)';
      image.style.transform = 'scale(' + (1.06 - 0.06 * amount) + ')';
      canvas.style.opacity = String(1 - amount);
    }
    if (progress === 1 || canvas.dataset.fallback) return;
    try {
      if (!glow) prepare();
      if (context) paint(context, amount);
    } catch { fallback(); }
  }

  const observer = observePreview(canvas, {
    draw, resize,
    suspend() {
      // Keep the rotation and points, release the backing surface on scroll.
      if (!context || canvas.width === 1) return;
      canvas.style.transform = '';
      canvas.width = canvas.height = 1;
      glow = undefined;
      hover = false;
    },
    moving: () => !still && !!radius && !canvas.dataset.fallback && (!reveal() || progress < 1),
    interacting: () => progress > 0 || energy > 0 || engaged() || age < 1
  });

  function pulse() {
    age = 0;
    rippleX = pointerX;
    rippleY = pointerY;
    if (progress === 0) delay = 145;
    observer.invalidate();
  }

  function locate(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left - rect.width / 2) / (radius || 1);
    const y = (event.clientY - rect.top - rect.height / 2) / (radius || 1);
    const length = Math.max(1, Math.sqrt(x * x + y * y) / 0.92);
    pointerX = x / length;
    pointerY = y / length;
  }

  const primary = canvas.closest('article')?.querySelector<HTMLButtonElement>('.profile-experience-card-button');
  const events = new AbortController();
  const options = { signal: events.signal };
  primary?.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    hover = true;
    locate(event);
    pulse();
  }, options);
  primary?.addEventListener('pointermove', event => {
    if (hover && !still && progress < 1) locate(event);
  }, options);
  const leave = () => { hover = false; observer.invalidate(); };
  primary?.addEventListener('pointerleave', leave, options);
  primary?.addEventListener('pointercancel', leave, options);
  primary?.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') { locate(event); pulse(); }
  }, options);
  primary?.addEventListener('focus', () => {
    if (!primary.matches(':focus-visible')) return;
    focus = true;
    pointerX = pointerY = 0;
    pulse();
  }, options);
  primary?.addEventListener('blur', () => { focus = false; observer.invalidate(); }, options);
  if (image) {
    const ready = () => { loaded = true; observer.invalidate(); };
    image.addEventListener('load', ready, options);
    image.addEventListener('error', () => {
      loaded = false;
      pinned = false;
      palette = previewPalette(seed);
      observer.invalidate();
    }, options);
    if (image.complete && image.naturalWidth) ready();
  }
  return {
    update(active: boolean, paused: boolean, toggled: boolean) {
      if (toggled && !pinned) pulse();
      pinned = toggled;
      still = paused;
      observer.activate(active);
    },
    dispose: () => {
      events.abort();
      observer.dispose();
    }
  };
}
