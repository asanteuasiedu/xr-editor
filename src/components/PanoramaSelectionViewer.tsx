import { useEffect, useRef, useState } from 'react';
import 'pannellum/build/pannellum.js';
import 'pannellum/build/pannellum.css';
import { usePanoramaSelection } from '../hooks/usePanoramaSelection';
import {
  drawSelectionMask, projectSelectionToView,
  type PanoramaPoint, type SelectionPolygon, type SelectionTool
} from '../utils/panoramaSelection';

export type PanoramaCamera = { yaw: number; pitch: number; hfov: number };
type Props = {
  imageUrl: string;
  polygons: SelectionPolygon[];
  tool: SelectionTool;
  brushSize: number;
  initialCamera: PanoramaCamera;
  onCameraChange: (camera: PanoramaCamera) => void;
  onCommit: (polygons: SelectionPolygon[]) => void;
  onWarning: (message: string | null) => void;
};

export default function PanoramaSelectionViewer({
  imageUrl, polygons, tool, brushSize, initialCamera, onCameraChange, onCommit, onWarning
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<ReturnType<typeof window.pannellum.viewer> | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const maskPixelsRef = useRef<Uint8ClampedArray | null>(null);
  const maskVersionRef = useRef(0);
  const cameraCallbackRef = useRef(onCameraChange);
  const initialCameraRef = useRef(initialCamera);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  cameraCallbackRef.current = onCameraChange;

  const { draft, handlers } = usePanoramaSelection(
    tool,
    brushSize,
    (point, bounds): PanoramaPoint | null => {
      const viewer = viewerRef.current;
      if (!viewer?.mouseEventToCoords || !ready) return null;
      const event = new MouseEvent('mousedown', { clientX: bounds.left + point.x, clientY: bounds.top + point.y });
      const coords = viewer.mouseEventToCoords(event);
      return coords && Number.isFinite(coords[0]) && Number.isFinite(coords[1])
        ? { yaw: coords[1], pitch: coords[0] } : null;
    },
    true,
    onCommit,
    onWarning
  );

  useEffect(() => {
    if (!containerRef.current || !window.pannellum?.viewer) {
      setError('The 360 viewer is unavailable. Use Panorama Map instead.');
      return;
    }
    let viewer: ReturnType<typeof window.pannellum.viewer>;
    try {
      viewer = window.pannellum.viewer(containerRef.current, {
        type: 'equirectangular', panorama: imageUrl, autoLoad: true, compass: false,
        showZoomCtrl: false, showFullscreenCtrl: false, hotSpots: [], ...initialCameraRef.current
      });
    } catch {
      setError('The 360 viewer could not start. Use Panorama Map instead.');
      return;
    }
    viewerRef.current = viewer;
    viewer.on('load', () => setReady(true));
    viewer.on('error', () => {
      setReady(false);
      setError('The 360 image could not be loaded. Use Panorama Map instead.');
    });
    return () => {
      cameraCallbackRef.current({ yaw: viewer.getYaw(), pitch: viewer.getPitch(), hfov: viewer.getHfov() });
      viewer.destroy();
      viewerRef.current = null;
    };
  }, [imageUrl]);

  useEffect(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    drawSelectionMask(context, canvas.width, canvas.height, [...polygons, ...draft]);
    maskPixelsRef.current = context.getImageData(0, 0, canvas.width, canvas.height).data;
    maskVersionRef.current += 1;
  }, [polygons, draft]);

  useEffect(() => {
    let frame = 0;
    let lastDraw = 0;
    let lastSignature = '';
    const draw = (now: number) => {
      frame = window.requestAnimationFrame(draw);
      const viewer = viewerRef.current;
      const canvas = overlayRef.current;
      const pixels = maskPixelsRef.current;
      if (!ready || !viewer || !canvas || !pixels || now - lastDraw < 40) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const width = Math.min(320, Math.max(1, Math.round(rect.width)));
      const height = Math.max(1, Math.round(width * rect.height / rect.width));
      const yaw = viewer.getYaw();
      const pitch = viewer.getPitch();
      const hfov = viewer.getHfov();
      const signature = `${width}:${height}:${yaw.toFixed(2)}:${pitch.toFixed(2)}:${hfov.toFixed(2)}:${maskVersionRef.current}`;
      if (signature === lastSignature) return;
      lastSignature = signature;
      lastDraw = now;
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return;
      const image = context.createImageData(width, height);
      projectSelectionToView(pixels, 1024, 512, image.data, width, height, yaw, pitch, hfov);
      context.putImageData(image, 0, 0);
    };
    frame = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  const zoom = (amount: number) => {
    const viewer = viewerRef.current;
    if (viewer && ready) viewer.setHfov(Math.max(30, Math.min(120, viewer.getHfov() + amount)), false);
  };

  return (
    <div className="improve-viewer-shell">
      <div className="improve-pannellum" ref={containerRef} aria-label="360 panorama selection viewer" />
      <canvas className="improve-viewer-overlay" ref={overlayRef} aria-hidden="true" />
      {ready && tool !== 'navigate' ? (
        <div className="improve-drawing-surface" role="img" aria-label={`360 panorama, ${tool} selection`} {...handlers} />
      ) : null}
      <div className="improve-viewer-zoom" aria-label="Panorama zoom">
        <button type="button" className="panel-icon-action" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(-15)} disabled={!ready}>+</button>
        <button type="button" className="panel-icon-action" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(15)} disabled={!ready}>-</button>
      </div>
      {!ready && !error ? <p className="improve-viewer-status" role="status">Loading panorama...</p> : null}
      {error ? <p className="improve-viewer-status" role="alert">{error}</p> : null}
    </div>
  );
}
