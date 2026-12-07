import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import {
  brushBoundary, rectangleBoundary, screenPolygonBoundary, unwrapPanoramaPoints,
  type PanoramaPoint, type ScreenPoint, type SelectionPolygon, type SelectionTool
} from '../utils/panoramaSelection';

type Mapper = (point: ScreenPoint, bounds: DOMRect) => PanoramaPoint | null;
type Gesture = {
  pointerId: number;
  start: ScreenPoint;
  last: ScreenPoint;
  path: ScreenPoint[];
  polygons: SelectionPolygon[];
};

export function usePanoramaSelection(
  tool: SelectionTool,
  brushSize: number,
  mapPoint: Mapper,
  unwrap: boolean,
  onCommit: (polygons: SelectionPolygon[]) => void,
  onWarning: (message: string | null) => void
) {
  const gestureRef = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<SelectionPolygon[]>([]);

  const pointIn = (event: PointerEvent<HTMLElement>, bounds: DOMRect): ScreenPoint => ({
    x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
    y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top))
  });

  const polygonFrom = (screenPoints: ScreenPoint[], bounds: DOMRect): SelectionPolygon | null => {
    if (screenPoints.length < 3) return null;
    const points = screenPoints.map((point) => mapPoint(point, bounds));
    if (points.some((point) => point === null)) return null;
    const mapped = points as PanoramaPoint[];
    const result = unwrap ? unwrapPanoramaPoints(mapped) : mapped;
    if (!result || result.length < 3) {
      onWarning('This selection crosses a pole. Use Panorama Map to select that area.');
      return null;
    }
    const area = result.reduce((sum, point, index) => {
      const next = result[(index + 1) % result.length];
      return sum + point.yaw * next.pitch - next.yaw * point.pitch;
    }, 0);
    return Math.abs(area) > 0.000001 ? { points: result } : null;
  };

  const addBrushDabs = (gesture: Gesture, target: ScreenPoint, bounds: DOMRect) => {
    const distance = Math.hypot(target.x - gesture.last.x, target.y - gesture.last.y);
    const steps = Math.max(1, Math.ceil(distance / Math.max(2, brushSize / 4)));
    for (let index = 1; index <= steps; index += 1) {
      const center = {
        x: gesture.last.x + (target.x - gesture.last.x) * index / steps,
        y: gesture.last.y + (target.y - gesture.last.y) * index / steps
      };
      const polygon = polygonFrom(brushBoundary(center, brushSize / 2, bounds.width, bounds.height), bounds);
      if (polygon) gesture.polygons.push(polygon);
    }
    gesture.last = target;
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (tool === 'navigate' || gestureRef.current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const point = pointIn(event, bounds);
    const gesture: Gesture = { pointerId: event.pointerId, start: point, last: point, path: [point], polygons: [] };
    gestureRef.current = gesture;
    event.currentTarget.setPointerCapture(event.pointerId);
    onWarning(null);
    if (tool === 'brush') {
      addBrushDabs(gesture, point, bounds);
      setDraft([...gesture.polygons]);
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = pointIn(event, bounds);
    if (tool === 'brush') {
      addBrushDabs(gesture, point, bounds);
    } else if (tool === 'rectangle') {
      gesture.last = point;
      const polygon = polygonFrom(rectangleBoundary(gesture.start, point), bounds);
      gesture.polygons = polygon ? [polygon] : [];
    } else if (tool === 'polygon') {
      if (Math.hypot(point.x - gesture.last.x, point.y - gesture.last.y) >= 3) {
        gesture.path.push(point);
        gesture.last = point;
      }
      const polygon = polygonFrom(screenPolygonBoundary(gesture.path), bounds);
      gesture.polygons = polygon ? [polygon] : [];
    }
    setDraft([...gesture.polygons]);
  };

  const finish = (event: PointerEvent<HTMLElement>, commit: boolean) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (commit) onPointerMove(event);
    gestureRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (commit && gesture.polygons.length) onCommit(gesture.polygons);
    setDraft([]);
  };

  return {
    draft,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, true),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, false)
    }
  };
}
