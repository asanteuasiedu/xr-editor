const CLOUD_PROJECT_LINK_PREFIX = 'xr-editor.cloud-project-link.v1';

export type CloudProjectLink = {
  userId: string;
  localProjectId: string;
  cloudProjectId: string;
  confirmed: boolean;
};

function getLinkKey(userId: string, localProjectId: string) {
  return `${CLOUD_PROJECT_LINK_PREFIX}:${encodeURIComponent(userId)}:${encodeURIComponent(localProjectId)}`;
}

export function readCloudProjectLink(userId: string, localProjectId: string): CloudProjectLink | null {
  if (typeof window === 'undefined') {
    return null;
  }

  let latest: (CloudProjectLink & { updatedAt?: number }) | null = null;
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    try {
      const raw = window[storageName].getItem(getLinkKey(userId, localProjectId));
      if (!raw) continue;
      const value: unknown = JSON.parse(raw);
      if (value && typeof value === 'object') {
        const link = value as Partial<CloudProjectLink> & { updatedAt?: number };
        if (
          link.userId === userId && link.localProjectId === localProjectId &&
          typeof link.cloudProjectId === 'string' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(link.cloudProjectId) &&
          typeof link.confirmed === 'boolean'
        ) {
          if (!latest || (link.updatedAt ?? 0) > (latest.updatedAt ?? 0)) {
            latest = link as CloudProjectLink & { updatedAt?: number };
          }
        }
      }
    } catch {
      // Storage may be unavailable or full; the editor still works without it.
    }
  }
  return latest;
}

export function writeCloudProjectLink(link: CloudProjectLink): void {
  if (typeof window === 'undefined') return;
  const previous = readCloudProjectLink(link.userId, link.localProjectId) as (CloudProjectLink & { updatedAt?: number }) | null;
  const value = JSON.stringify({ ...link, updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1) });
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    try {
      window[storageName].setItem(getLinkKey(link.userId, link.localProjectId), value);
    } catch {
      // Keep the other storage option available when one is disabled or full.
    }
  }
}

export function clearCloudProjectLink(userId: string, localProjectId: string, cloudProjectId: string): void {
  if (typeof window === 'undefined') return;
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    try {
      const key = getLinkKey(userId, localProjectId);
      const raw = window[storageName].getItem(key);
      const link = raw ? JSON.parse(raw) as Partial<CloudProjectLink> : null;
      if (link?.userId === userId && link.cloudProjectId === cloudProjectId) {
        window[storageName].removeItem(key);
      }
    } catch {
      // Do not affect the local project draft if link storage is unavailable.
    }
  }
}

export function createCloudProjectId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('A secure connection is required to create a saved project.');
  }
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
