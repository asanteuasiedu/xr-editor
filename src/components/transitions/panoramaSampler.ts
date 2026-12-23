import { particleTransitionConfig } from './particleTransitionConfig';
import type { PanoramaSample } from './transitionTypes';

// Pannellum does not expose its source image. force-cache reuses the browser's
// cached response when available; data and blob URLs do not require a network request.
export async function samplePanorama(url: string, signal: AbortSignal, waitForViewer?: () => Promise<void>): Promise<PanoramaSample> {
  const parsed = new URL(url, window.location.href);
  const isNetworkUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:';
  const headers = { Accept: 'image/*,*/*;q=0.9' };
  let response: Response | null = null;
  if (isNetworkUrl && parsed.origin === window.location.origin) {
    try {
      const cached = await fetch(url, { signal, mode: 'same-origin', cache: 'only-if-cached', credentials: 'same-origin', headers });
      if (cached.ok) response = cached;
    } catch {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    }
  }
  // Pannellum owns its XHR and decoded image. Wait for that request before
  // falling back to force-cache, so we do not race a duplicate download.
  if (!response) {
    if (isNetworkUrl && waitForViewer) await waitForViewer();
    response = await fetch(url, { signal, mode: 'cors', cache: 'force-cache', credentials: 'same-origin', headers });
  }
  if (!response.ok) throw new Error('Panorama sampling is unavailable.');
  const blob = await response.blob();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const canvas = document.createElement('canvas');
  canvas.width = particleTransitionConfig.samplingWidth;
  canvas.height = particleTransitionConfig.samplingHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Panorama sampling is unavailable.');
  const result = () => ({ canvas, pixels: context.getImageData(0, 0, canvas.width, canvas.height).data,
    width: canvas.width, height: canvas.height });

  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(blob, { resizeWidth: canvas.width, resizeQuality: 'high' });
    } catch {
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    }
    if (bitmap) {
      try {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        if (!bitmap.height || Math.abs(bitmap.width / bitmap.height - 2) > 0.02) {
          throw new Error('Panorama is not a complete equirectangular image.');
        }
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        return result();
      } finally {
        bitmap.close();
      }
    }
  }

  const image = new Image();
  const objectUrl = URL.createObjectURL(blob);
  const abort = () => { image.src = ''; };
  signal.addEventListener('abort', abort, { once: true });
  try {
    image.decoding = 'async';
    image.src = objectUrl;
    await image.decode();
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    // Partial panoramas need Pannellum's crop metadata rather than a 2:1 projection.
    if (!image.naturalWidth || Math.abs(image.naturalWidth / image.naturalHeight - 2) > 0.02) {
      throw new Error('Panorama is not a complete equirectangular image.');
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return result();
  } finally {
    signal.removeEventListener('abort', abort);
    image.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}
