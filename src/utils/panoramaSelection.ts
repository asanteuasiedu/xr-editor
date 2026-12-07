export type PanoramaPoint = { yaw: number; pitch: number };
export type SelectionPolygon = { points: PanoramaPoint[] };
export type ScreenPoint = { x: number; y: number };
export type SelectionTool = 'navigate' | 'brush' | 'rectangle' | 'polygon';

export function normalizeYaw(yaw: number): number {
  return ((yaw + 180) % 360 + 360) % 360 - 180;
}

export function unwrapPanoramaPoints(points: PanoramaPoint[]): PanoramaPoint[] | null {
  if (points.length < 3) return null;
  const result = [{ ...points[0] }];
  for (const point of points.slice(1)) {
    const previousYaw = result[result.length - 1].yaw;
    const yaw = previousYaw + normalizeYaw(point.yaw - previousYaw);
    result.push({ yaw, pitch: point.pitch });
  }
  // A closed outline winding around a pole cannot be flattened as one simple polygon.
  const closingYaw = result[result.length - 1].yaw + normalizeYaw(result[0].yaw - result[result.length - 1].yaw);
  return Math.abs(closingYaw - result[0].yaw) > 180 ? null : result;
}

export function panoramaToPixel(point: PanoramaPoint, width: number, height: number): ScreenPoint {
  return {
    x: ((point.yaw + 180) / 360) * width,
    y: ((90 - Math.max(-90, Math.min(90, point.pitch))) / 180) * height
  };
}

export function pixelToPanorama(point: ScreenPoint, width: number, height: number): PanoramaPoint {
  return {
    yaw: (Math.max(0, Math.min(width, point.x)) / width) * 360 - 180,
    pitch: 90 - (Math.max(0, Math.min(height, point.y)) / height) * 180
  };
}

// Matches Pannellum's mouseEventToCoords inverse projection for its default equirectangular pose.
export function viewPixelToPanorama(
  x: number, y: number, width: number, height: number, yaw: number, pitch: number, hfov: number
): PanoramaPoint {
  const normalizedX = (x / width) * 2 - 1;
  const normalizedY = (1 - (y / height) * 2) * height / width;
  const focal = 1 / Math.tan(hfov * Math.PI / 360);
  const sinPitch = Math.sin(pitch * Math.PI / 180);
  const cosPitch = Math.cos(pitch * Math.PI / 180);
  const a = focal * cosPitch - normalizedY * sinPitch;
  return {
    yaw: normalizeYaw(Math.atan2(normalizedX, a) * 180 / Math.PI + yaw),
    pitch: Math.atan2(normalizedY * cosPitch + focal * sinPitch, Math.hypot(normalizedX, a)) * 180 / Math.PI
  };
}

export function projectSelectionToView(
  mask: Uint8ClampedArray, maskWidth: number, maskHeight: number,
  output: Uint8ClampedArray, width: number, height: number,
  yaw: number, pitch: number, hfov: number
): void {
  const focal = 1 / Math.tan(hfov * Math.PI / 360);
  const sinPitch = Math.sin(pitch * Math.PI / 180);
  const cosPitch = Math.cos(pitch * Math.PI / 180);
  const yawRadians = yaw * Math.PI / 180;
  const fullTurn = Math.PI * 2;
  for (let y = 0; y < height; y += 1) {
    const normalizedY = (1 - ((y + 0.5) / height) * 2) * height / width;
    const a = focal * cosPitch - normalizedY * sinPitch;
    const vertical = normalizedY * cosPitch + focal * sinPitch;
    for (let x = 0; x < width; x += 1) {
      const normalizedX = ((x + 0.5) / width) * 2 - 1;
      const longitude = Math.atan2(normalizedX, a) + yawRadians;
      const wrapped = ((longitude + Math.PI) % fullTurn + fullTurn) % fullTurn;
      const latitude = Math.atan2(vertical, Math.hypot(normalizedX, a));
      const sourceX = Math.max(0, Math.min(maskWidth - 1, Math.floor(wrapped / fullTurn * maskWidth)));
      const sourceY = Math.max(0, Math.min(maskHeight - 1, Math.floor((0.5 - latitude / Math.PI) * maskHeight)));
      const index = (y * width + x) * 4;
      output[index] = 166;
      output[index + 1] = 101;
      output[index + 2] = 255;
      output[index + 3] = Math.round(mask[(sourceY * maskWidth + sourceX) * 4 + 3] * 0.52);
    }
  }
}

export function screenPolygonBoundary(corners: ScreenPoint[], step = 8): ScreenPoint[] {
  if (corners.length < 3) return [];
  return corners.flatMap((corner, index) => {
    const next = corners[(index + 1) % corners.length];
    const count = Math.max(1, Math.ceil(Math.hypot(next.x - corner.x, next.y - corner.y) / step));
    return Array.from({ length: count }, (_, i) => ({
      x: corner.x + (next.x - corner.x) * i / count,
      y: corner.y + (next.y - corner.y) * i / count
    }));
  });
}

export function rectangleBoundary(start: ScreenPoint, end: ScreenPoint, step = 8): ScreenPoint[] {
  return screenPolygonBoundary([start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }], step);
}

export function brushBoundary(center: ScreenPoint, radius: number, width: number, height: number): ScreenPoint[] {
  return Array.from({ length: 24 }, (_, index) => {
    const angle = index * Math.PI * 2 / 24;
    return {
      x: Math.max(0, Math.min(width, center.x + Math.cos(angle) * radius)),
      y: Math.max(0, Math.min(height, center.y + Math.sin(angle) * radius))
    };
  });
}

export function wrappedPolygonPaths(polygon: SelectionPolygon, width: number, height: number): ScreenPoint[][] {
  if (polygon.points.length < 3) return [];
  const points = polygon.points.map((point) => panoramaToPixel(point, width, height));
  const minX = Math.min(...points.map((point) => point.x));
  const maxX = Math.max(...points.map((point) => point.x));
  const first = Math.ceil(-maxX / width);
  const last = Math.floor((width - minX) / width);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) =>
    points.map((point) => ({ x: point.x + (first + index) * width, y: point.y }))
  );
}

export function drawSelectionMask(
  context: CanvasRenderingContext2D, width: number, height: number, polygons: SelectionPolygon[]
): void {
  context.clearRect(0, 0, width, height);
  context.fillStyle = '#fff';
  for (const polygon of polygons) {
    for (const points of wrappedPolygonPaths(polygon, width, height)) {
      context.beginPath();
      context.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) context.lineTo(point.x, point.y);
      context.closePath();
      context.fill();
    }
  }
}

export function estimateSelectedPercentage(polygons: SelectionPolygon[]): number {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 360;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Mask preview is not available in this browser.');
  drawSelectionMask(context, canvas.width, canvas.height, polygons);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let selected = 0;
  for (let index = 3; index < pixels.length; index += 4) selected += pixels[index] / 255;
  return selected / (canvas.width * canvas.height) * 100;
}

export function createSelectionMask(width: number, height: number, polygons: SelectionPolygon[]): Promise<Blob> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || !polygons.length) {
    return Promise.reject(new Error('A loaded image and a non-empty selection are required.'));
  }
  if (width * height > 64 * 1024 * 1024) {
    return Promise.reject(new Error('This image is too large to create a full-size mask in this browser.'));
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context || canvas.width !== width || canvas.height !== height) {
    return Promise.reject(new Error('This image is too large to create a full-size mask in this browser.'));
  }
  try {
    drawSelectionMask(context, width, height, polygons);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob
        ? resolve(blob)
        : reject(new Error('Could not create a full-size PNG mask for this image.')), 'image/png');
    });
  } catch {
    return Promise.reject(new Error('Could not create a full-size PNG mask for this image.'));
  }
}
