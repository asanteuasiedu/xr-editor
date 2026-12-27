import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { resolveExplorePreviewUrl } from '../utils/explorePreview';
import { useReducedMotion } from './MotionPreference';
import { mountPreview } from './particlePreviewRenderer';
import './ExperienceParticlePreview.css';

const motion = createContext({ active: false, reduced: false });

export function PreviewPanel({ active, children }: { active: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return <motion.Provider value={{ active, reduced }}>{children}</motion.Provider>;
}

type Props = { id: string; title: string } & (
  | { kind: 'saved'; thumbnail?: never }
  | { kind: 'featured' | 'community'; thumbnail?: string | null }
);

export default function ExperienceParticlePreview({ id, title, kind, thumbnail }: Props) {
  const url = resolveExplorePreviewUrl(thumbnail);
  return <PreviewSurface key={url ?? ''} id={id} title={title} kind={kind} url={url} />;
}

function PreviewSurface({ id, title, kind, url }: Pick<Props, 'id' | 'title' | 'kind'> & { url: string | null }) {
  const { active, reduced } = useContext(motion);
  const canvas = useRef<HTMLCanvasElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const renderer = useRef<ReturnType<typeof mountPreview>>();
  const [failed, setFailed] = useState(false);
  const [toggled, setToggled] = useState(false);
  const showImage = url && !failed;

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    renderer.current = mountPreview(element, id, image.current);
    return () => renderer.current?.dispose();
  }, [id]);

  useLayoutEffect(() => {
    renderer.current?.update(active, reduced, toggled);
  }, [id, active, reduced, toggled]);

  const fallbackClass = kind === 'featured' ? 'external-experience-fallback' : 'profile-experience-placeholder';
  return (
    <>
      <span className={'particle-preview' + (showImage ? '' : ' ' + fallbackClass)}>
        {showImage && <img ref={image} src={url} loading="lazy" decoding="async"
          alt={kind === 'featured' ? title + ' thumbnail' : title} onError={() => setFailed(true)} />}
        <canvas className="particle-preview-sphere" ref={canvas} aria-hidden="true" width="1" height="1" />
      </span>
      {showImage && kind !== 'saved' && (
        <button type="button" className="particle-preview-toggle" aria-pressed={toggled}
          aria-label={'Preview image for ' + title} onClick={() => setToggled(value => !value)}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" /><circle cx="12" cy="12" r="3" />
          </svg>
        </button>
      )}
    </>
  );
}
