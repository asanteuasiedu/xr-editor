import { useSyncExternalStore } from 'react';

// Reuse the Update 04 browser preference, including for guests and restored sessions.
const key = 'udeesa.preview-motion-paused';
const system = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null;
let paused = false;
try { paused = localStorage.getItem(key) === 'true'; } catch { /* Storage is optional. */ }

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach(listener => listener());
}
function onStorage(event: StorageEvent) {
  if (event.key !== key && event.key !== null) return;
  paused = event.newValue === 'true';
  notify();
}
function subscribe(listener: () => void) {
  if (!listeners.size) {
    window.addEventListener('storage', onStorage);
    system?.addEventListener('change', notify);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener('storage', onStorage);
      system?.removeEventListener('change', notify);
    }
  };
}
function snapshot() {
  return system?.matches ? 'system' : paused ? 'manual' : 'full';
}
export function useReducedMotion() {
  return useSyncExternalStore(subscribe, snapshot) !== 'full';
}

export function MotionPreference() {
  const mode = useSyncExternalStore(subscribe, snapshot);
  return (
    <label className="motion-preference">
      <input type="checkbox" checked={mode !== 'full'} disabled={mode === 'system'}
        onChange={event => {
          paused = event.currentTarget.checked;
          try { localStorage.setItem(key, String(paused)); } catch { /* Keep the in-memory choice. */ }
          notify();
        }} />
      <span>Reduce decorative motion
        <small>{mode === 'system' ? 'Enabled by your device settings.' : 'Applies to particle effects in this browser.'}</small>
      </span>
    </label>
  );
}
