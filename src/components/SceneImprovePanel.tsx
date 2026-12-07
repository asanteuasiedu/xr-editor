import { useEffect, useRef, useState } from 'react';
import { CloseIcon } from './icons';
import PanoramaSelectionMap from './PanoramaSelectionMap';
import PanoramaSelectionViewer, { type PanoramaCamera } from './PanoramaSelectionViewer';
import { createSelectionMask, estimateSelectedPercentage, type SelectionPolygon, type SelectionTool } from '../utils/panoramaSelection';
import type { ImprovePreview } from '../lib/sceneImproveService';
import type { SceneImprovementSelection } from '../types/sceneImprovement';

type Props = {
  imageUrl: string;
  sceneName: string;
  hasInsightZones: boolean;
  onRequestImprovement: (selection: SceneImprovementSelection, signal: AbortSignal) => Promise<ImprovePreview>;
  onAcceptImprovement: (selection: SceneImprovementSelection, preview: ImprovePreview) => Promise<void>;
  onClose: () => void;
};
type ImageSize = { width: number; height: number };
type Review = { mask: Blob; maskUrl: string; percentage: number; prompt: string; selection: SelectionPolygon[] };

export default function SceneImprovePanel({ imageUrl, sceneName, hasInsightZones, onRequestImprovement, onAcceptImprovement, onClose }: Props) {
  const [size, setSize] = useState<ImageSize | null>(null);
  const [tool, setTool] = useState<SelectionTool>('navigate');
  const [brushSize, setBrushSize] = useState(36);
  const [view, setView] = useState<'viewer' | 'map'>('viewer');
  const [polygons, setPolygons] = useState<SelectionPolygon[]>([]);
  const [prompt, setPrompt] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImprovePreview | null>(null);
  const [editStatus, setEditStatus] = useState<'idle' | 'generating' | 'accepting'>('idle');
  const editStatusRef = useRef(editStatus);
  const abortRef = useRef<AbortController | null>(null);
  const cameraRef = useRef<PanoramaCamera>({ yaw: 0, pitch: 0, hfov: 100 });
  const dialogRef = useRef<HTMLElement | null>(null);
  const requestIdRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  editStatusRef.current = editStatus;

  const closePanel = () => {
    if (editStatusRef.current === 'accepting') return;
    requestIdRef.current += 1;
    abortRef.current?.abort();
    onClose();
  };

  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth && image.naturalHeight) setSize({ width: image.naturalWidth, height: image.naturalHeight });
      else setMessage('The panorama image has no usable dimensions.');
    };
    image.onerror = () => setMessage('The panorama image could not be loaded for selection.');
    image.src = imageUrl;
    return () => { image.onload = null; image.onerror = null; };
  }, [imageUrl]);

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (editStatusRef.current !== 'accepting') {
          requestIdRef.current += 1;
          abortRef.current?.abort();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not(:disabled), textarea:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
      ));
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      requestIdRef.current += 1;
      abortRef.current?.abort();
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus();
    };
  }, []);

  useEffect(() => () => { if (review) URL.revokeObjectURL(review.maskUrl); }, [review]);

  const addSelection = (next: SelectionPolygon[]) => {
    setPolygons((current) => [...current, ...next]);
    setMessage(null);
  };
  const clearSelection = () => {
    requestIdRef.current += 1;
    setPolygons([]);
    setReview(null);
    setPreview(null);
    setPreparing(false);
    setMessage(null);
  };

  const selectionForReview = (): SceneImprovementSelection | null => review && size ? {
    mask: review.mask, prompt: review.prompt, width: size.width, height: size.height, areaPercentage: review.percentage
  } : null;

  const generateImprovement = async () => {
    const selection = selectionForReview();
    if (!selection || editStatusRef.current !== 'idle') return;
    const id = ++requestIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    editStatusRef.current = 'generating';
    setEditStatus('generating');
    setMessage(null);
    try {
      const result = await onRequestImprovement(selection, controller.signal);
      if (id === requestIdRef.current) setPreview(result);
    } catch (error) {
      if (id === requestIdRef.current && !(error instanceof Error && error.name === 'AbortError')) {
        setMessage(error instanceof Error ? error.message : 'Could not improve the scene. No changes were applied.');
      }
    } finally {
      if (id === requestIdRef.current) { abortRef.current = null; editStatusRef.current = 'idle'; setEditStatus('idle'); }
    }
  };

  const acceptImprovement = async () => {
    const selection = selectionForReview();
    if (!selection || !preview || editStatusRef.current !== 'idle') return;
    editStatusRef.current = 'accepting';
    setEditStatus('accepting');
    setMessage(null);
    try {
      await onAcceptImprovement(selection, preview);
      onClose();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the revision. The panorama is unchanged.');
    } finally {
      editStatusRef.current = 'idle';
      setEditStatus('idle');
    }
  };
  const prepareReview = async () => {
    if (!size || !polygons.length || !prompt.trim() || preparing) return;
    const requestId = ++requestIdRef.current;
    setPreparing(true);
    setMessage(null);
    try {
      const percentage = estimateSelectedPercentage(polygons);
      const blob = await createSelectionMask(size.width, size.height, polygons);
      if (requestId !== requestIdRef.current) return;
      setReview({ mask: blob, maskUrl: URL.createObjectURL(blob), percentage, prompt: prompt.trim(), selection: polygons });
    } catch (error) {
      if (requestId === requestIdRef.current) {
        setMessage(error instanceof Error ? error.message : 'Could not prepare the selection mask.');
      }
    } finally {
      if (requestId === requestIdRef.current) setPreparing(false);
    }
  };

  return (
    <div className="improve-backdrop">
      <section className="improve-panel" role="dialog" aria-modal="true" aria-labelledby="improve-title"
        tabIndex={-1} ref={dialogRef}>
        <header className="improve-header">
          <div>
            <p className="improve-kicker">Scene refinement</p>
            <h2 id="improve-title">{preview ? 'Compare your edit' : review ? 'Review selection' : 'Improve a specific area'}</h2>
            <p>{sceneName} - Your panorama stays unchanged.</p>
          </div>
          <button type="button" className="panel-icon-action" aria-label="Close refinement" title="Close refinement" onClick={closePanel} disabled={editStatus === 'accepting'}>
            <CloseIcon aria-hidden="true" />
          </button>
        </header>
        {review && size ? (
          <div className="improve-review">
            {preview ? (
              <div className="improve-comparison">
                <figure><figcaption>Before</figcaption><img src={imageUrl} alt="Original panorama before editing" /></figure>
                <figure><figcaption>After</figcaption><img src={preview.imageDataUrl} alt="Proposed panorama after editing" /></figure>
              </div>
            ) : (
              <PanoramaSelectionMap imageUrl={imageUrl} width={size.width} height={size.height}
                polygons={review.selection} tool="navigate" brushSize={brushSize} readOnly
                onCommit={() => {}} onWarning={() => {}} />
            )}
            <div className="improve-review-details">
              <div><span>Requested change</span><p>{review.prompt}</p></div>
              <div><span>Estimated image area</span><p>{review.percentage < 0.1 ? '<0.1' : review.percentage.toFixed(1)}% of panorama pixels</p></div>
              <div><span>Mask</span><p>{size.width} x {size.height} {review.mask.type === 'image/png' ? 'PNG' : 'image'} - selected pixels opaque</p></div>
            </div>
            <p className="improve-phase-note">The project is saved before editing. The panorama, mask and prompt are sent to OpenAI only when you request an edit.</p>
            {hasInsightZones ? <p className="improve-phase-note">Insight Zone coordinates and content stay unchanged. Check whether the edited area affects their visual landmarks.</p> : null}
            {preview?.warnings.map((warning, index) => <p key={index} className="improve-message" role="status">{warning}</p>)}
            {message ? <p className="improve-message" role="alert">{message}</p> : null}
            {editStatus !== 'idle' ? <p className="improve-phase-note" role="status">{editStatus === 'generating' ? 'Saving the project and generating an edit preview...' : 'Saving the accepted revision...'}</p> : null}
            <div className="improve-footer-actions">
              {preview ? <button type="button" className="ui-button ui-button-primary" onClick={() => { void acceptImprovement(); }} disabled={editStatus !== 'idle'}>
                {editStatus === 'accepting' ? 'Saving...' : 'Accept Revision'}
              </button> : null}
              <button type="button" className={preview ? 'ui-button ui-button-secondary' : 'ui-button ui-button-primary'}
                onClick={() => { void generateImprovement(); }} disabled={editStatus !== 'idle'}>
                {editStatus === 'generating' ? 'Generating...' : preview ? 'Try Again' : 'Improve Selection'}
              </button>
              {preview ? <button type="button" className="ui-button ui-button-secondary" disabled={editStatus !== 'idle'}
                onClick={() => { setPreview(null); setMessage(null); }}>Discard</button> : null}
              <a className="ui-button ui-button-secondary" href={review.maskUrl} download="scene-selection-mask.png">Download PNG mask</a>
              <button type="button" className="ui-button ui-button-secondary" disabled={editStatus !== 'idle'} onClick={() => { setReview(null); setPreview(null); setMessage(null); }}>Back to Selection</button>
              <button type="button" className="ui-button ui-button-secondary" disabled={editStatus !== 'idle'} onClick={clearSelection}>Clear Selection</button>
              <button type="button" className="ui-button ui-button-secondary" disabled={editStatus === 'accepting'} onClick={closePanel}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="improve-workspace">
            <div className="improve-canvas-column">
              <div className="improve-view-tabs" aria-label="Panorama view">
                <button type="button" aria-pressed={view === 'viewer'} onClick={() => setView('viewer')} disabled={preparing}>360 View</button>
                <button type="button" aria-pressed={view === 'map'} onClick={() => setView('map')} disabled={preparing}>Panorama Map</button>
              </div>
              {size ? view === 'viewer' ? (
                <PanoramaSelectionViewer imageUrl={imageUrl} polygons={polygons} tool={preparing ? 'navigate' : tool}
                  brushSize={brushSize} initialCamera={cameraRef.current} onCameraChange={(camera) => { cameraRef.current = camera; }}
                  onCommit={addSelection} onWarning={setMessage} />
              ) : (
                <PanoramaSelectionMap imageUrl={imageUrl} width={size.width} height={size.height}
                  polygons={polygons} tool={preparing ? 'navigate' : tool} brushSize={brushSize}
                  onCommit={addSelection} onWarning={setMessage} />
              ) : <div className="improve-image-placeholder" role="status">{message || 'Loading panorama...'}</div>}
              <p className="improve-hint">{tool === 'navigate'
                ? 'Navigate to look around and zoom. Choose a selection tool to mark an area.'
                : tool === 'polygon'
                  ? 'Drag to trace an area; release to close the outline.'
                  : `Drag on the ${view === 'viewer' ? '360 view' : 'panorama map'} to select an area.`}</p>
            </div>
            <aside className="improve-controls" aria-label="Selection tools">
              <div className="improve-control-group">
                <span className="improve-control-label">Selection tool</span>
                <div className="improve-tool-grid">
                  {([['navigate', 'Navigate'], ['brush', 'Brush'], ['rectangle', 'Rectangle'], ['polygon', 'Lasso']] as const).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={tool === value} onClick={() => setTool(value)} disabled={preparing}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="improve-control-group" htmlFor="improve-brush-size">
                <span className="improve-control-label">Brush size <strong>{brushSize}px</strong></span>
                <input id="improve-brush-size" type="range" min="12" max="120" step="2" value={brushSize}
                  onChange={(event) => setBrushSize(Number(event.target.value))} disabled={preparing || tool !== 'brush'} />
              </label>
              <label className="improve-control-group" htmlFor="improve-prompt">
                <span className="improve-control-label">What would you like to change in this area?</span>
                <textarea id="improve-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} disabled={preparing}
                  placeholder="Replace this wooden market stall with a colorful textile stand while keeping the surrounding architecture unchanged." />
              </label>
              {message ? <p className="improve-message" role="alert">{message}</p> : null}
              <p className="improve-phase-note">Review your selection before requesting an AI edit. The panorama is not changed until you accept and save.</p>
              <div className="improve-footer-actions">
                <button type="button" className="ui-button ui-button-primary" onClick={() => { void prepareReview(); }}
                  disabled={!size || !polygons.length || !prompt.trim() || preparing}>
                  {preparing ? 'Preparing mask...' : 'Review Selection'}
                </button>
                <button type="button" className="ui-button ui-button-secondary" onClick={clearSelection} disabled={!polygons.length || preparing}>Clear Selection</button>
                <button type="button" className="ui-button ui-button-secondary" onClick={closePanel}>Cancel</button>
              </div>
            </aside>
          </div>
        )}
      </section>
    </div>
  );
}
