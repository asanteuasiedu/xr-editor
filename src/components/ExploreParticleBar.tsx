import { useEffect, useRef, useState } from 'react';

const reducedMotion = '(prefers-reduced-motion: reduce)';

// Delay only the decoration. Results and the live announcement use the actual request state.
export default function ExploreParticleBar({ active, compact = false }: { active: boolean; compact?: boolean }) {
  const [visible, setVisible] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (!visible || active) return;
    // Only the last painted frame fades out. No animation loop runs during completion.
    if (window.matchMedia(reducedMotion).matches || document.hidden) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(false), 250);
    return () => window.clearTimeout(timer);
  }, [active, visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;
    let drawing: CanvasRenderingContext2D | null;
    try {
      drawing = canvas.getContext('2d');
    } catch {
      drawing = null;
    }
    if (!drawing) {
      canvas.dataset.fallback = 'true';
      return;
    }

    const motion = window.matchMedia(reducedMotion);
    const particles = Array.from({ length: 200 }, (_, index) => ({
      start: Math.random(),
      speed: 0.065 + Math.random() * 0.12,
      spread: (Math.random() - Math.random()) * (index % 5 ? 0.23 : 0.46),
      phase: Math.random() * 2 * Math.PI,
      size: 0.9 + Math.random() ** 2 * 1.65,
      bright: index % 17 === 0
    }));
    let width = 0;
    let height = 0;
    let count = 0;
    let frame = 0;
    let previous = 0;
    let time = 0;

    const draw = () => {
      if (document.hidden || !width || !height) return;
      drawing.clearRect(0, 0, width, height);
      drawing.globalCompositeOperation = 'lighter';
      for (let i = 0; i < count; i++) {
        const p = particles[i];
        const u = (p.start + time * p.speed) % 1;
        const wave = u * 12 - time * 2;
        const gather = (1 + Math.cos(wave)) / 2;
        const x = u * width;
        const y = height * (0.5 + 0.072 * Math.sin(wave) + 0.036 * Math.sin(18 * u - time * 1.3 + p.phase)
          + p.spread * (1 - 0.75 * gather));
        const tone = u + 0.13 * Math.sin(p.phase + time);
        // Use the welcome sphere's highlights, cyan, lavender and orbit glow.
        drawing.fillStyle = p.bright ? '#faf1ff' : tone > 0.64 ? '#58dbff'
          : tone < 0.24 ? '#7343ff' : tone < 0.49 ? '#bb72ff' : '#897bff';
        drawing.globalAlpha = Math.min(1, Math.sin(Math.PI * u) * 2.6) * (0.52 + 0.47 * gather);
        drawing.fillRect(x, y, p.size, p.size);
        if (p.bright || p.size > 1.9) {
          for (let j = 1; j <= 5; j++) {
            drawing.globalAlpha *= 0.58;
            drawing.fillRect(x - j * p.size, y, p.size, p.size);
          }
        }
      }
    };

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      drawing.setTransform(ratio, 0, 0, ratio, 0, 0);
      count = Math.min(particles.length, Math.round(width * (width < 350 ? 0.3 : 0.46)));
      draw();
    };
    const tick = (now: number) => {
      if (now - previous >= 1000 / 30) {
        time += Math.min(0.08, (now - previous) / 1000);
        previous = now;
        draw();
      }
      frame = requestAnimationFrame(tick);
    };
    const updateActivity = () => {
      cancelAnimationFrame(frame);
      if (document.hidden) return;
      resize();
      previous = performance.now();
      if (!motion.matches) frame = requestAnimationFrame(tick);
    };

    updateActivity();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(canvas);
    motion.addEventListener('change', updateActivity);
    document.addEventListener('visibilitychange', updateActivity);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      motion.removeEventListener('change', updateActivity);
      document.removeEventListener('visibilitychange', updateActivity);
    };
  }, [active, visible]);

  if (!visible) return null;
  return (
    <div className="explore-stream" data-compact={compact || undefined} data-finishing={!active || undefined} aria-hidden="true">
      <canvas ref={canvasRef} className="explore-particle-bar" aria-hidden="true" />
    </div>
  );
}
