import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDownIcon } from './icons';

type TextMetrics = {
  fullHeight: number;
  lineHeight: number;
  expandedLimit: number;
};

export default function CollapsibleLearningGoal({ description }: { description?: string | null }) {
  const text = description?.trim() ? description : '';
  const descriptionId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLParagraphElement | null>(null);
  const [metrics, setMetrics] = useState<TextMetrics | null>(null);
  const [hasScrollRange, setHasScrollRange] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(true);

  // A transition can resize the viewport without changing the text metrics.
  // Only update React state when the actual scroll range crosses zero.
  const lastScrollable = useRef(false);
  const checkScrollRange = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const scrollable = viewport.scrollHeight > viewport.clientHeight;
    if (scrollable !== lastScrollable.current) {
      lastScrollable.current = scrollable;
      setHasScrollRange(scrollable);
    }
  }, []);

  useLayoutEffect(() => {
    setExpanded(false);
    setClamped(true);
  }, [text]);

  useLayoutEffect(() => {
    const measurement = measureRef.current;
    if (!measurement || !text) return;
    const goalViewport = viewportRef.current;
    if (!goalViewport) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      const lineHeight = Number.parseFloat(window.getComputedStyle(measurement).lineHeight);
      const fullHeight = measurement.getBoundingClientRect().height;
      const viewportHeight = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
      if (!Number.isFinite(lineHeight) || lineHeight <= 0 || fullHeight <= 0) return;
      // The enclosing layout can shrink the text area further to accommodate controls.
      const expandedLimit = Math.max(lineHeight * 3, viewportHeight * 0.35);
      setMetrics((previous) => previous &&
        Math.abs(previous.fullHeight - fullHeight) < 0.25 &&
        Math.abs(previous.lineHeight - lineHeight) < 0.25 &&
        Math.abs(previous.expandedLimit - expandedLimit) < 0.25
        ? previous : { fullHeight, lineHeight, expandedLimit });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
      if (entries.some(entry => entry.target === measurement)) measure();
      checkScrollRange();
    });
    observer?.observe(measurement);
    observer?.observe(goalViewport);
    goalViewport.addEventListener('transitionend', checkScrollRange);
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    document.fonts?.addEventListener('loadingdone', measure);
    void document.fonts?.ready.then(measure);
    return () => {
      active = false;
      observer?.disconnect();
      goalViewport.removeEventListener('transitionend', checkScrollRange);
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
      document.fonts?.removeEventListener('loadingdone', measure);
    };
  }, [text, checkScrollRange]);

  const overflows = Boolean(metrics && metrics.fullHeight > metrics.lineHeight * 2 + 0.75);
  useLayoutEffect(() => {
    if (!expanded && viewportRef.current) viewportRef.current.scrollTop = 0;
    checkScrollRange();
  }, [expanded, metrics, checkScrollRange]);
  useEffect(() => {
    if (metrics && !overflows && expanded) {
      setExpanded(false);
      setClamped(true);
    }
  }, [expanded, metrics, overflows]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    let cancelled = false;
    const finish = async () => {
      while (!cancelled) {
        const animations = viewport.getAnimations?.().filter((animation) =>
          animation.playState === 'running' || animation.pending
        ) ?? [];
        if (!animations.length) break;
        await Promise.allSettled(animations.map((animation) => animation.finished));
      }
      if (!cancelled) setClamped(!expanded);
    };
    void finish();
    return () => { cancelled = true; };
  }, [expanded]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const stopViewerGesture = (event: Event) => event.stopPropagation();
    root.addEventListener('pointerdown', stopViewerGesture, { passive: true });
    root.addEventListener('touchstart', stopViewerGesture, { passive: true });
    root.addEventListener('wheel', stopViewerGesture, { passive: true });
    return () => {
      root.removeEventListener('pointerdown', stopViewerGesture);
      root.removeEventListener('touchstart', stopViewerGesture);
      root.removeEventListener('wheel', stopViewerGesture);
    };
  }, [text]);

  if (!text) return null;

  const collapsedHeight = metrics ? Math.min(metrics.fullHeight, metrics.lineHeight * 2) : undefined;
  const expandedHeight = metrics
    ? Math.min(metrics.fullHeight, metrics.expandedLimit)
    : undefined;
  const height = expanded && overflows ? expandedHeight : collapsedHeight;
  const isScrollable = expanded && overflows && hasScrollRange;

  return (
    <div ref={rootRef} className="presentation-learning-card">
      <p className="presentation-learning-kicker">Learning Goal</p>
      <div
        id={descriptionId}
        ref={viewportRef}
        className={`learning-goal-viewport${expanded && overflows ? ' is-expanded' : ''}`}
        style={height === undefined ? undefined : { height }}
        role={isScrollable ? 'region' : undefined}
        tabIndex={isScrollable ? 0 : undefined}
        aria-label={isScrollable ? 'Learning goal description' : undefined}
      >
        <p className={`presentation-description learning-goal-description${clamped && !expanded ? ' is-clamped' : ''}`}>
          {text}
        </p>
        <p ref={measureRef} className="presentation-description learning-goal-description learning-goal-measure" aria-hidden="true">
          {text}
        </p>
      </div>
      {overflows ? (
        <button
          type="button"
          className="learning-goal-toggle"
          aria-expanded={expanded}
          aria-controls={descriptionId}
          onClick={(event) => {
            event.stopPropagation();
            setClamped(false);
            setExpanded((current) => !current);
          }}
        >
          {expanded ? 'Show less' : 'Read more'}
          <ChevronDownIcon className={`learning-goal-chevron${expanded ? ' is-expanded' : ''}`} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
