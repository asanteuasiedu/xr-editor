// One set of observers and at most one pending frame for all open grids.
type Preview = {
  resize: (width: number, height: number) => void;
  suspend: () => void;
  draw: (elapsed: number) => void;
  moving: () => boolean;
  interacting: () => boolean;
};
type Entry = Preview & {
  visible: boolean;
  active: boolean;
  dirty: boolean;
  last: number;
};
const entries = new Map<Element, Entry>();
const visible = new Set<Entry>();
let intersections: IntersectionObserver | undefined;
let sizes: ResizeObserver | undefined;
let frame: number | undefined;

function schedule() {
  if (document.hidden || !visible.size) {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  } else if (frame === undefined) {
    frame = requestAnimationFrame(renderPreviews);
  }
}

function renderPreviews(now: number) {
  frame = undefined;
  if (document.hidden) return;
  const lowPower = navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
  const idleInterval = lowPower || visible.size > 6 ? 49 : 40;
  let again = false;
  for (const item of visible) {
    const elapsed = now - item.last;
    const interval = item.interacting() ? (lowPower ? 32 : 16) : idleInterval;
    if (item.dirty || (item.moving() && elapsed >= interval)) {
      item.dirty = false;
      item.draw(item.last ? Math.min(160, elapsed) : 0);
      item.last = now;
    }
    if (item.moving()) again = true;
  }
  if (again) schedule();
}

function update(item: Entry) {
  if (item.active && item.visible) visible.add(item);
  else {
    visible.delete(item);
    if (!item.visible) item.suspend();
  }
  item.dirty = true;
  item.last = 0;
  schedule();
}

function visibilityChanged() {
  for (const item of visible) item.last = 0;
  schedule();
}

export function observePreview(canvas: HTMLCanvasElement, preview: Preview) {
  if (typeof IntersectionObserver === 'undefined' || typeof ResizeObserver === 'undefined') {
    // Keep instant image inspection available without polling for visibility.
    canvas.dataset.fallback = 'true';
    preview.resize(canvas.width, canvas.height);
    let enabled = false;
    const invalidate = () => { if (enabled) preview.draw(0); };
    return {
      activate(active: boolean) { enabled = active; invalidate(); },
      invalidate,
      dispose() { enabled = false; }
    };
  }
  const item: Entry = { ...preview, active: false, visible: false, last: 0, dirty: true };
  if (!entries.size) {
    intersections = new IntersectionObserver(changes => {
      for (const change of changes) {
        const entry = entries.get(change.target);
        if (!entry) continue;
        entry.visible = change.isIntersecting && change.intersectionRatio > 0;
        update(entry);
      }
    }, { threshold: [0, 0.001] });
    sizes = new ResizeObserver(changes => {
      for (const change of changes) {
        const entry = entries.get(change.target);
        if (!entry) continue;
        entry.resize(change.contentRect.width, change.contentRect.height);
        update(entry);
      }
    });
    document.addEventListener('visibilitychange', visibilityChanged);
  }
  entries.set(canvas, item);
  intersections?.observe(canvas);
  sizes?.observe(canvas);
  return {
    activate(active: boolean) {
      item.active = active;
      update(item);
    },
    invalidate() {
      item.dirty = true;
      if (visible.has(item)) schedule();
    },
    dispose() {
      intersections?.unobserve(canvas);
      sizes?.unobserve(canvas);
      entries.delete(canvas);
      visible.delete(item);
      if (!entries.size) {
        intersections?.disconnect();
        sizes?.disconnect();
        intersections = undefined;
        sizes = undefined;
        document.removeEventListener('visibilitychange', visibilityChanged);
      }
      schedule();
    }
  };
}
