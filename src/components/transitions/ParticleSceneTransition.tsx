import { useEffect, useRef } from 'react';
import { particleTransitionConfig as config } from './particleTransitionConfig';
import { createParticleRenderer } from './particleRenderer';
import { samplePanorama } from './panoramaSampler';
import type { TransitionRenderer, TransitionView } from './transitionTypes';
import './ParticleSceneTransition.css';

export type ParticleSceneTransitionProps = {
  panoramaUrl: string;
  viewerReady: boolean;
  viewerFailed: boolean;
  canDisplay: boolean;
  getView: () => TransitionView | null;
  onComplete: () => void;
};

const fallbackView: TransitionView = { yaw: 0, pitch: 0, hfov: 100, compatible: true };
const clamp = (value: number) => Math.max(0, Math.min(1, value));

export default function ParticleSceneTransition({
  panoramaUrl, viewerReady, viewerFailed, canDisplay, getView, onComplete
}: ParticleSceneTransitionProps) {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const currentRef = useRef({ viewerReady, viewerFailed, canDisplay, getView, onComplete });
  const updateActivityRef = useRef<(() => void) | null>(null);
  const controlsRef = useRef<{ skip: () => void; pointer: (x: number, y: number) => void;
    drag: (dx: number, dy: number) => void; ripple: (x: number, y: number) => void;
    seek: (delta: number) => void; complete: () => void } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number; startX: number; startY: number }>());
  const pinchDistanceRef = useRef<number | null>(null);

  useEffect(() => {
    currentRef.current = { viewerReady, viewerFailed, canDisplay, getView, onComplete };
    if (viewerFailed) controlsRef.current?.skip();
    updateActivityRef.current?.();
  }, [viewerReady, viewerFailed, canDisplay, getView, onComplete]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    let disposed = false;
    let finished = false;
    let renderer: TransitionRenderer | null = null;
    let frameId: number | null = null;
    let lastTime = 0;
    let elapsed = 0;
    let progress = 0;
    let manualProgress: number | null = null;
    let userYaw = 0;
    let userPitch = 0;
    let slowFrames = 0;
    let releaseViewerWait: (() => void) | null = null;
    const abort = new AbortController();
    const timeout = window.setTimeout(() => finish(), config.preparationTimeoutMs);

    const finish = () => {
      if (disposed || finished) return;
      finished = true;
      abort.abort();
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      frameId = null;
      currentRef.current.onComplete();
    };
    const tick = (now: number) => {
      frameId = null;
      if (disposed || finished || !renderer || document.hidden || !currentRef.current.canDisplay) return;
      const frameMs = lastTime ? Math.min(100, now - lastTime) : 0;
      lastTime = now;
      elapsed += frameMs / 1000;
      if (frameMs > 38) slowFrames += 1; else slowFrames = Math.max(0, slowFrames - 1);
      if (slowFrames > 25) { renderer.reduceQuality(); slowFrames = 0; }
      const view = currentRef.current.getView() ?? fallbackView;
      if (currentRef.current.viewerFailed || (currentRef.current.viewerReady && !view.compatible)) { finish(); return; }
      progress = manualProgress ?? Math.min(1, progress + frameMs / config.durationMs);
      if (!currentRef.current.viewerReady) progress = Math.min(progress, 0.9);
      if (import.meta.env.DEV) surface.dataset.progress = progress.toFixed(3);
      try {
        renderer.render(progress, elapsed, view);
      } catch {
        finish(); return;
      }
      if (progress >= 1 && currentRef.current.viewerReady) { finish(); return; }
      frameId = window.requestAnimationFrame(tick);
    };
    const updateActivity = () => {
      if (currentRef.current.viewerReady && releaseViewerWait) {
        const release = releaseViewerWait;
        releaseViewerWait = null;
        release();
      }
      if (disposed || finished || !renderer) return;
      if (document.hidden || !currentRef.current.canDisplay) {
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        frameId = null;
        lastTime = 0;
      } else if (frameId === null) {
        lastTime = 0;
        frameId = window.requestAnimationFrame(tick);
      }
    };
    controlsRef.current = {
      skip: finish,
      pointer: (x, y) => renderer?.setPointer(x, y),
      drag: (dx, dy) => { userYaw += dx * 0.005; userPitch = Math.max(-0.5, Math.min(0.5, userPitch + dy * 0.005)); renderer?.setRotation(userYaw, userPitch); },
      ripple: (x, y) => renderer?.ripple(x, y),
      seek: (delta) => { manualProgress = clamp((manualProgress ?? progress) + delta); },
      complete: () => { manualProgress = 1; }
    };
    updateActivityRef.current = updateActivity;
    const handleVisibility = () => updateActivity();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finish();
      if (config.mode === 'interactive' && (event.key === 'Enter' || event.key === ' ') &&
        !(event.target instanceof HTMLElement && event.target.closest('button, input, textarea, select, a'))) {
        event.preventDefault();
        manualProgress = 1;
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('keydown', handleKey);
    const root = surface.parentElement;
    const handleWheel = (event: WheelEvent) => {
      if (config.mode !== 'interactive') return;
      event.preventDefault();
      controlsRef.current?.seek(-event.deltaY / 1500);
    };
    if (config.mode === 'interactive') root?.addEventListener('wheel', handleWheel, { passive: false });

    const waitForViewer = () => new Promise<void>((resolve, reject) => {
      if (currentRef.current.viewerReady) { resolve(); return; }
      if (abort.signal.aborted || currentRef.current.viewerFailed) { reject(new Error('Viewer unavailable.')); return; }
      const onAbort = () => reject(new DOMException('Cancelled', 'AbortError'));
      abort.signal.addEventListener('abort', onAbort, { once: true });
      releaseViewerWait = () => { abort.signal.removeEventListener('abort', onAbort); resolve(); };
    });

    void samplePanorama(panoramaUrl, abort.signal, waitForViewer).then((sample) => {
      if (disposed || finished) { sample.canvas.width = 1; sample.canvas.height = 1; return; }
      try {
        renderer = createParticleRenderer(surface, sample, finish);
        window.clearTimeout(timeout);
        if (currentRef.current.viewerFailed) finish(); else updateActivity();
      } catch {
        sample.canvas.width = 1; sample.canvas.height = 1;
        finish();
      }
    }).catch(() => finish());

    return () => {
      disposed = true;
      abort.abort();
      window.clearTimeout(timeout);
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keydown', handleKey);
      root?.removeEventListener('wheel', handleWheel);
      updateActivityRef.current = null;
      controlsRef.current = null;
      pointersRef.current.clear();
      renderer?.dispose();
    };
  }, [panoramaUrl]);

  const coordinates = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: 1 - ((event.clientY - rect.top) / rect.height) * 2 };
  };

  return (
    <div
      className={`particle-scene-transition${config.mode === 'interactive' ? ' particle-scene-transition-interactive' : ''}`}
      onPointerDown={(event) => {
        if (config.mode !== 'interactive' || event.target instanceof HTMLButtonElement) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY });
        if (pointersRef.current.size === 2) {
          const [a, b] = [...pointersRef.current.values()];
          pinchDistanceRef.current = Math.hypot(a.x - b.x, a.y - b.y);
        }
      }}
      onPointerMove={(event) => {
        const point = coordinates(event);
        controlsRef.current?.pointer(point.x, point.y);
        const previous = pointersRef.current.get(event.pointerId);
        if (config.mode !== 'interactive' || !previous) return;
        pointersRef.current.set(event.pointerId, { ...previous, x: event.clientX, y: event.clientY });
        if (pointersRef.current.size === 2) {
          const [a, b] = [...pointersRef.current.values()];
          const distance = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchDistanceRef.current !== null) controlsRef.current?.seek((distance - pinchDistanceRef.current) / 500);
          pinchDistanceRef.current = distance;
        } else controlsRef.current?.drag(event.clientX - previous.x, event.clientY - previous.y);
      }}
      onPointerLeave={() => controlsRef.current?.pointer(10, 10)}
      onPointerUp={(event) => {
        const previous = pointersRef.current.get(event.pointerId);
        if (config.mode === 'interactive' && previous && Math.hypot(event.clientX - previous.startX, event.clientY - previous.startY) < 5) {
          const point = coordinates(event); controlsRef.current?.ripple(point.x, point.y);
        }
        pointersRef.current.delete(event.pointerId); pinchDistanceRef.current = null;
      }}
      onPointerCancel={(event) => { pointersRef.current.delete(event.pointerId); pinchDistanceRef.current = null; }}
    >
      <div className="particle-scene-transition-surface" ref={surfaceRef} aria-hidden="true" />
      {config.allowSkip ? <button type="button" className="particle-scene-transition-skip" onClick={() => controlsRef.current?.skip()}>
        Skip animation
      </button> : null}
    </div>
  );
}
