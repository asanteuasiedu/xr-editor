import { featuredExternalExperiences } from '../data/featuredExternalExperiences';
import { CATALOG_PREVIEWS } from './sceneLibrary';

// Only emit known local derivatives. A stored thumbnail_url can be a panorama,
// a legacy data URL, or a remote image whose dimensions we cannot verify.
const previews = new Map(CATALOG_PREVIEWS);
for (const preview of CATALOG_PREVIEWS.values()) previews.set(preview, preview);
for (const { thumbnailUrl } of featuredExternalExperiences) {
  if (thumbnailUrl?.startsWith('/explore-previews/featured/')) previews.set(thumbnailUrl, thumbnailUrl);
}

export function resolveExplorePreviewUrl(
  source: string | null | undefined,
  origin = typeof location === 'undefined' ? 'https://local.invalid' : location.origin
): string | null {
  if (!source || source.length > 2048 || /^\s*data:/i.test(source)) return null;
  try {
    const url = new URL(source, origin);
    if (url.origin !== origin) return null;
    return previews.get(decodeURIComponent(url.pathname)) ?? null;
  } catch {
    return null;
  }
}
