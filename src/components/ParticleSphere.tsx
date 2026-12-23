import { memo, useEffect, useRef } from 'react';

type ParticleSphereProps = {
  paused: boolean;
  suspended: boolean;
};

type Particle = [theta: number, latitude: number, radius: number, brightness: number];
type Wave = [x: number, y: number, z: number, startedAt: number];

const FULL_TURN = Math.PI * 2;

function ParticleSphere({ paused, suspended }: ParticleSphereProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activityRef = useRef({ paused, suspended });
  const updateActivityRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activityRef.current = { paused, suspended };
    updateActivityRef.current?.();
  }, [paused, suspended]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let context: CanvasRenderingContext2D | null;
    try {
      context = canvas.getContext('2d');
    } catch {
      return;
    }
    if (!context) return;
    const drawing = context;

    let width = 0;
    let height = 0;
    let sphereRadius = 0;
    let rotation = 0;
    let tilt = 0.28;
    let pointerX: number | null = null;
    let pointerY = 0;
    let downX = 0;
    let downY = 0;
    let dragged = false;
    let hoverX = 0;
    let hoverY = 0;
    let targetX = 0;
    let targetY = 0;
    let hover = 0;
    let inside = false;
    let waves: Wave[] = [];
    let clock = 0;
    let particles: Particle[] = [];
    let frameId: number | null = null;
    let lastFrame = 0;
    let disposed = false;

    const canAnimate = () => !disposed && !document.hidden && !activityRef.current.paused && !activityRef.current.suspended;

    const createParticles = (count: number) => {
      particles = Array.from({ length: count }, (_, index) => {
        const theta = Math.random() * FULL_TURN;
        const latitude = Math.asin(Math.random() * 2 - 1);
        const brightness = Math.random();
        const radius = index < count * 0.875
          ? 1 + 0.016 * Math.random() + 0.05 * Math.sin(6 * latitude + 3 * theta) * Math.cos(latitude)
          : 1 + Math.random() ** 3 * 0.65;
        return [theta, latitude, radius, brightness];
      });
    };

    const draw = () => {
      if (!width || !height || !sphereRadius || activityRef.current.suspended || document.hidden) return;
      drawing.clearRect(-width / 2, -height / 2, width, height);
      drawing.globalCompositeOperation = 'lighter';
      const glow = drawing.createRadialGradient(0, 0, 0, 0, 0, sphereRadius * 1.28);
      glow.addColorStop(0, '#25124a33');
      glow.addColorStop(0.65, '#5522bd44');
      glow.addColorStop(0.77, '#7343ff52');
      glow.addColorStop(1, '#321b8100');
      drawing.fillStyle = glow;
      drawing.fillRect(-width / 2, -height / 2, width, height);

      for (const direction of [-1, 1]) {
        const orbitHeight = sphereRadius * (direction === 1 ? 0.35 : 0.77);
        drawing.beginPath();
        drawing.ellipse(0, 0, sphereRadius * 1.27, orbitHeight, -0.46 * direction, 0, FULL_TURN);
        drawing.strokeStyle = '#ab95ff50';
        drawing.lineWidth = 0.75;
        drawing.stroke();
        const angle = rotation * direction * 2 + 0.5;
        drawing.save();
        drawing.rotate(-0.46 * direction);
        drawing.shadowBlur = 14;
        drawing.shadowColor = '#98eeff';
        drawing.fillStyle = 'white';
        drawing.beginPath();
        drawing.arc(sphereRadius * 1.27 * Math.cos(angle), orbitHeight * Math.sin(angle), 3, 0, FULL_TURN);
        drawing.fill();
        drawing.restore();
      }

      const cosTilt = Math.cos(tilt);
      const sinTilt = Math.sin(tilt);
      for (const [theta, latitude, radius, brightness] of particles) {
        const curvedLatitude = latitude + 0.07 * Math.sin(theta * 4 + latitude * 5 + rotation) * Math.cos(latitude);
        const ringRadius = Math.cos(curvedLatitude) * radius;
        let x = ringRadius * Math.cos(theta + rotation);
        const depth = ringRadius * Math.sin(theta + rotation);
        const vertical = radius * Math.sin(curvedLatitude);
        let y = vertical * cosTilt - depth * sinTilt;
        const z = vertical * sinTilt + depth * cosTilt;
        let size = brightness * brightness * 1.55 + 0.45;
        const dx = x - hoverX;
        const dy = y - hoverY;
        const distanceSquared = dx * dx + dy * dy;
        let light = 0;
        let bulge = 0;

        if (hover > 0.002 && distanceSquared < 0.4 && z > -0.05) {
          const strength = hover * Math.exp(-distanceSquared * 14);
          const distance = Math.sqrt(distanceSquared);
          const push = strength * (0.86 + 0.25 * Math.cos(distance * 21 - clock * 5));
          x += dx * push;
          y += dy * push;
          light = strength * 1.8;
        }

        for (const [waveX, waveY, waveZ, startedAt] of waves) {
          const age = clock - startedAt;
          const distance = Math.acos(Math.min(1, Math.max(-1, (x * waveX + y * waveY + z * waveZ) / radius)));
          const delta = distance - age * 2.1;
          if (Math.abs(delta) > 0.88) continue;
          const envelope = Math.exp(-delta * delta * 7 - age * 1.45);
          const wave = envelope * Math.cos(delta * 16);
          bulge += wave * 0.21;
          light += Math.max(0, wave) * 2.3;
          const flow = envelope * Math.sin(delta * 16) * 0.34;
          x += (x - waveX) * flow;
          y += (y - waveY) * flow;
        }

        x *= 1 + bulge;
        y *= 1 + bulge;
        size *= 1 + Math.min(1.6, light);
        drawing.globalAlpha = (z < 0 ? 0.19 : 0.85) * Math.min(1, 0.35 + brightness * 0.65 + light);
        drawing.fillStyle = light > 0.57 ? '#d2ffff'
          : light > 0.24 ? '#76deff'
            : x + y * 0.55 + 0.24 * Math.sin(6 * latitude + theta * 3) > 0.46 ? '#58dbff'
              : x + y * 0.3 < -0.32 ? '#bb72ff'
                : brightness > 0.84 ? '#faf1ff' : '#897bff';
        drawing.fillRect(x * sphereRadius, y * sphereRadius, size, size);
      }
      drawing.globalAlpha = 1;
    };

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      sphereRadius = Math.min(width, height) * 0.389;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      drawing.setTransform(ratio, 0, 0, ratio, width * ratio / 2, height * ratio / 2);
      const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
      const count = lowPower || window.innerWidth <= 640 ? 4500 : window.innerWidth <= 980 ? 8000 : 16000;
      if (particles.length !== count) createParticles(count);
      draw();
    };

    const frame = (now: number) => {
      frameId = null;
      if (!canAnimate()) return;
      const delta = Math.min(0.05, (now - lastFrame) / 1000);
      if (delta >= 0.016) {
        lastFrame = now;
        clock += delta;
        if (pointerX === null) rotation += 0.1 * delta;
        hoverX += (targetX - hoverX) * 0.26;
        hoverY += (targetY - hoverY) * 0.26;
        hover += ((inside ? 1 : 0) - hover) * 0.16;
        waves = waves.filter((wave) => clock - wave[3] < 1.92);
        draw();
      }
      frameId = window.requestAnimationFrame(frame);
    };

    const updateActivity = () => {
      if (canAnimate()) {
        if (frameId === null) {
          lastFrame = performance.now();
          frameId = window.requestAnimationFrame(frame);
        }
      } else {
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        frameId = null;
        draw();
      }
    };

    const pulse = (x: number, y: number) => {
      const length = Math.max(1, Math.hypot(x, y));
      waves.push([x / length, y / length, Math.sqrt(Math.max(0, 1 - (x * x + y * y) / (length * length))), clock]);
      if (waves.length > 6) waves.shift();
      if (!canAnimate()) draw();
    };

    const locate = (event: PointerEvent) => {
      if (!sphereRadius) return;
      const rect = canvas.getBoundingClientRect();
      targetX = (event.clientX - rect.left - width / 2) / sphereRadius;
      targetY = (event.clientY - rect.top - height / 2) / sphereRadius;
      if (hover < 0.01) {
        hoverX = targetX;
        hoverY = targetY;
      }
      inside = Math.hypot(targetX, targetY) < 1.13 && !dragged;
      if (!canAnimate()) {
        hoverX = targetX;
        hoverY = targetY;
        hover = inside ? 1 : 0;
        draw();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) return;
      dragged = false;
      locate(event);
      canvas.setPointerCapture(event.pointerId);
      pointerX = downX = event.clientX;
      pointerY = downY = event.clientY;
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      if (pointerX !== null && sphereRadius) {
        dragged ||= Math.hypot(event.clientX - downX, event.clientY - downY) > 5;
        if (dragged) {
          rotation -= (event.clientX - pointerX) / sphereRadius;
          tilt -= (event.clientY - pointerY) / sphereRadius;
          pointerX = event.clientX;
          pointerY = event.clientY;
        }
      }
      locate(event);
    };
    const onPointerLeave = () => {
      inside = false;
      if (!canAnimate()) { hover = 0; draw(); }
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!event.isPrimary || pointerX === null) return;
      locate(event);
      if (inside && !dragged) pulse(targetX, targetY);
      pointerX = null;
      dragged = false;
      if (event.pointerType !== 'mouse') inside = false;
    };
    const onPointerCancel = () => {
      pointerX = null;
      dragged = false;
      inside = false;
      if (!canAnimate()) { hover = 0; draw(); }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        pulse(0, 0);
      } else if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        rotation += event.key === 'ArrowLeft' ? 0.15 : event.key === 'ArrowRight' ? -0.15 : 0;
        tilt += event.key === 'ArrowUp' ? 0.15 : event.key === 'ArrowDown' ? -0.15 : 0;
        draw();
      }
    };

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(canvas);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', updateActivity);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerCancel);
    canvas.addEventListener('lostpointercapture', onPointerCancel);
    canvas.addEventListener('keydown', onKeyDown);
    updateActivityRef.current = updateActivity;
    resize();
    updateActivity();

    return () => {
      disposed = true;
      updateActivityRef.current = null;
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', updateActivity);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
      canvas.removeEventListener('lostpointercapture', onPointerCancel);
      canvas.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <div className="particle-sphere">
      <canvas
        ref={canvasRef}
        className="particle-sphere-canvas"
        tabIndex={0}
        aria-label="Interactive particle sphere. Hover to stir, click or tap to ripple, drag or use arrow keys to rotate, and press Space or Enter to pulse."
      />
    </div>
  );
}

export default memo(ParticleSphere);
