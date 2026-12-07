import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Scene } from '../types/project';
import type { SceneImprovementSelection } from '../types/sceneImprovement';
import type { ImprovePreview } from '../lib/sceneImproveService';
import { PaintbrushIcon, RefreshIcon, UndoIcon } from './icons';
import SceneImprovePanel from './SceneImprovePanel';

export type GeneratedRevisionPreview = {
  imageDataUrl: string;
  revisedPrompt?: string;
  model?: string;
};

type Props = {
  scene: Scene;
  isProjectChangePending: boolean;
  hasPreviousRevision: boolean;
  previousRevisionReady: boolean;
  previousRevisionError: string | null;
  onRetryPreviousRevision: () => void;
  onGeneratePreview: (prompt: string) => Promise<GeneratedRevisionPreview>;
  onAccept: (scene: Scene, prompt: string, preview: GeneratedRevisionPreview) => Promise<void>;
  onBack: () => void;
  onRequestImprovement: (scene: Scene, selection: SceneImprovementSelection, signal: AbortSignal) => Promise<ImprovePreview>;
  onAcceptImprovement: (scene: Scene, selection: SceneImprovementSelection, preview: ImprovePreview) => Promise<void>;
};

export default function SceneRevisionControls({
  scene, isProjectChangePending, hasPreviousRevision, previousRevisionReady, previousRevisionError,
  onRetryPreviousRevision, onGeneratePreview, onAccept, onBack, onRequestImprovement, onAcceptImprovement
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [preview, setPreview] = useState<GeneratedRevisionPreview | null>(null);
  const [previewPrompt, setPreviewPrompt] = useState('');
  const [sourceScene, setSourceScene] = useState<Scene | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [improveSource, setImproveSource] = useState<Scene | null>(null);
  const revisionIndex = scene.imageRevisions?.findIndex((revision) => revision.id === scene.currentRevisionId) ?? -1;

  useEffect(() => {
    if (improveSource && improveSource.panoramaUrl !== scene.panoramaUrl) setImproveSource(null);
  }, [improveSource, scene.panoramaUrl]);

  const openRegenerate = () => {
    setPrompt(scene.originalGenerationPrompt ?? scene.generationPrompt ?? '');
    setPreview(null);
    setMessage(null);
    setIsOpen(true);
  };

  const generatePreview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextPrompt = prompt.trim();
    if (!nextPrompt || busy || isProjectChangePending) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await onGeneratePreview(nextPrompt);
      setPreview(result);
      setPreviewPrompt(nextPrompt);
      setSourceScene(scene);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not generate the scene. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const acceptPreview = async () => {
    if (!preview || !sourceScene || busy || isProjectChangePending) return;
    setBusy(true);
    setMessage(null);
    try {
      await onAccept(sourceScene, previewPrompt, preview);
      setPreview(null);
      setIsOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save this revision. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="generate-scene-card scene-revisions">
      <div className="generate-scene-heading">
        <strong>Scene Revisions</strong>
        {revisionIndex >= 0 ? <p className="helper-note">Revision {revisionIndex + 1} of {scene.imageRevisions?.length}</p> : null}
      </div>
      <div className="scene-revision-actions">
        <button type="button" className="profile-icon-action" aria-label="Regenerate scene" title="Regenerate scene"
          onClick={openRegenerate} disabled={busy || isProjectChangePending}>
          <RefreshIcon aria-hidden="true" />
        </button>
        <button type="button" className="profile-icon-action" aria-label="Improve scene"
          title="Improve scene" onClick={() => setImproveSource(scene)}
          disabled={busy || isProjectChangePending || !scene.panoramaUrl.trim() || Boolean(preview)}>
          <PaintbrushIcon aria-hidden="true" />
        </button>
        <button type="button" className="profile-icon-action" aria-label="Back to previous image revision"
          title={hasPreviousRevision && !previousRevisionReady ? 'Loading previous image' : 'Back to previous image revision'}
          onClick={onBack} disabled={busy || isProjectChangePending || !hasPreviousRevision || !previousRevisionReady}>
          <UndoIcon aria-hidden="true" />
        </button>
      </div>
      {previousRevisionError ? (
        <div className="scene-revision-refinement">
          <p className="generate-scene-status generate-scene-status-error" role="alert">{previousRevisionError}</p>
          <button type="button" className="ui-button ui-button-secondary mini-button"
            onClick={onRetryPreviousRevision} disabled={busy || isProjectChangePending}>Retry previous image</button>
        </div>
      ) : null}
      {isOpen ? (
        <div className="scene-revision-refinement">
          <form className="generate-scene-form" onSubmit={generatePreview}>
            <label className="editor-field compact-field">
              <span>Original prompt</span>
              <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)}
                placeholder="Describe a 360 learning environment..." disabled={busy || Boolean(preview)} />
            </label>
            {!preview ? <button className="ui-button ui-button-primary mini-button" type="submit"
              disabled={!prompt.trim() || busy || isProjectChangePending}>
              {busy ? 'Generating...' : 'Generate Preview'}
            </button> : null}
          </form>
          {preview ? (
            <div className="scene-revision-preview">
              <img src={preview.imageDataUrl} alt="Preview of the regenerated panorama" />
              <p className="helper-note">Insight Zones will be preserved, but their locations may need review.</p>
              <div className="scene-revision-actions">
                <button type="button" className="ui-button ui-button-primary mini-button" onClick={() => { void acceptPreview(); }}
                  disabled={busy || isProjectChangePending}>{busy ? 'Saving revision...' : 'Accept'}</button>
                <button type="button" className="ui-button ui-button-secondary mini-button"
                  onClick={() => { setPreview(null); setMessage(null); }} disabled={busy || isProjectChangePending}>Discard</button>
              </div>
            </div>
          ) : null}
          {message ? <p className="generate-scene-status generate-scene-status-error" role="alert">{message}</p> : null}
          {!preview ? <button type="button" className="ui-button ui-button-secondary mini-button"
            onClick={() => setIsOpen(false)} disabled={busy || isProjectChangePending}>Cancel</button> : null}
        </div>
      ) : null}
      {improveSource && improveSource.panoramaUrl === scene.panoramaUrl ? createPortal(
        <SceneImprovePanel imageUrl={improveSource.panoramaUrl} sceneName={improveSource.name}
          hasInsightZones={improveSource.hotspots.length > 0}
          onRequestImprovement={(selection, signal) => onRequestImprovement(improveSource, selection, signal)}
          onAcceptImprovement={(selection, result) => onAcceptImprovement(improveSource, selection, result)}
          onClose={() => setImproveSource(null)} />,
        document.body
      ) : null}
    </div>
  );
}
