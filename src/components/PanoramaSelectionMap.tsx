import { useEffect, useRef } from 'react';
import { usePanoramaSelection } from '../hooks/usePanoramaSelection';
import { drawSelectionMask, pixelToPanorama, type SelectionPolygon, type SelectionTool } from '../utils/panoramaSelection';

type Props = {
  imageUrl: string;
  width: number;
  height: number;
  polygons: SelectionPolygon[];
  tool: SelectionTool;
  brushSize: number;
  readOnly?: boolean;
  onCommit: (polygons: SelectionPolygon[]) => void;
  onWarning: (message: string | null) => void;
};

export default function PanoramaSelectionMap({
  imageUrl, width, height, polygons, tool, brushSize, readOnly = false, onCommit, onWarning
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { draft, handlers } = usePanoramaSelection(
    tool, brushSize, (point, bounds) => pixelToPanorama(point, bounds.width, bounds.height), false, onCommit, onWarning
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = 1024;
    canvas.height = Math.max(1, Math.round(1024 * height / width));
    const context = canvas.getContext('2d');
    if (!context) return;
    drawSelectionMask(context, canvas.width, canvas.height, [...polygons, ...draft]);
    context.globalCompositeOperation = 'source-in';
    context.fillStyle = 'rgba(166, 101, 255, 0.52)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = 'source-over';
  }, [polygons, draft, width, height]);

  return (
    <div className="improve-map" style={{ aspectRatio: `${width} / ${height}` }}>
      <img src={imageUrl} alt="Unwrapped panorama" draggable={false} />
      <canvas ref={canvasRef} className="improve-map-overlay" aria-hidden="true" />
      {!readOnly && tool !== 'navigate' ? (
        <div className="improve-drawing-surface" role="img" aria-label={`Panorama map, ${tool} selection`}
          {...handlers} />
      ) : null}
    </div>
  );
}
