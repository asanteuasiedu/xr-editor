import type { ChangeEvent, FormEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import AuthControls from './AuthControls';
import { MotionPreference, useReducedMotion } from './MotionPreference';
import ParticleSphere from './ParticleSphere';
import { CatalogIcon, SparklesIcon, UploadIcon } from './icons';
import './CreationOnboarding.css';

type CreationOnboardingProps = {
  isAuthenticated: boolean;
  isReturningHome: boolean;
  isExiting: boolean;
  isObscured: boolean;
  onExitComplete: () => void;
  onGenerate: (prompt: string) => Promise<void>;
  onOpenCatalog: () => void;
  onUploadImage: (file: File) => Promise<void>;
  onOpenExplore: () => void;
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onOpenProfile: () => void;
};

type CreationOnboardingStatus = 'idle' | 'loading' | 'error';

function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function CreationOnboarding({
  isAuthenticated,
  isReturningHome,
  isExiting,
  isObscured,
  onExitComplete,
  onGenerate,
  onOpenCatalog,
  onUploadImage,
  onOpenExplore,
  onOpenSignIn,
  onOpenSignUp,
  onOpenProfile
}: CreationOnboardingProps) {
  const screenRef = useRef<HTMLDivElement | null>(null);
  const accessibilityRef = useRef<HTMLDetailsElement>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [prompt, setPrompt] = useState('');
  const [status, setStatus] = useState<CreationOnboardingStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const animationPaused = useReducedMotion();

  const trimmedPrompt = prompt.trim();
  const isBusy = status === 'loading';

  useEffect(() => {
    if (isReturningHome && !isExiting) screenRef.current?.querySelector<HTMLElement>('.home-logo')?.focus({ preventScroll: true });
  }, [isReturningHome, isExiting]);

  useEffect(() => {
    if (screenRef.current) screenRef.current.inert = isExiting;
    if (!isExiting) return;
    if (prefersReducedMotion()) {
      onExitComplete();
      return;
    }
    const timeout = window.setTimeout(onExitComplete, 500);
    return () => window.clearTimeout(timeout);
  }, [isExiting, onExitComplete]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trimmedPrompt || isBusy || isExiting) return;

    setStatus('loading');
    setMessage('Generating your 360 scene...');
    try {
      await onGenerate(trimmedPrompt);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error
        ? error.message
        : 'Could not generate the scene right now. Try another prompt or try again shortly.');
    }
  };

  const handleUploadSelection = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || isBusy || isExiting) return;

    setStatus('loading');
    setMessage('Uploading your 360 image...');
    try {
      await onUploadImage(file);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Could not load that 360 image right now. Try another file.');
    }
  };

  return (
    <div
      ref={screenRef}
      className={`welcome-screen${isExiting ? ' welcome-screen-exiting' : ''}${isReturningHome ? ' welcome-screen-returning' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Start creating with Udēēsa"
      aria-hidden={isExiting || undefined}
      onPointerDown={event => {
        const menu = accessibilityRef.current;
        if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
      }}
    >
      <header className="welcome-header">
        <div className="welcome-brand">
          <button type="button" className="home-logo" aria-label="Udēēsa home" aria-current="page" title="Home"
            onClick={() => screenRef.current?.scrollTo({ top: 0 })}>
            <img src="/branding/udeesa-logo.png" alt="" className="welcome-brand-logo" />
          </button>
          <span className="welcome-brand-name">UDĒĒSA</span>
          <span className="welcome-brand-divider" aria-hidden="true" />
          <span className="welcome-brand-product">XR Editor</span>
        </div>
        <AuthControls
          variant="onboarding"
          onOpenExplore={onOpenExplore}
          onOpenSignIn={onOpenSignIn}
          onOpenSignUp={onOpenSignUp}
          onOpenProfile={onOpenProfile}
        />
      </header>

      <main className="welcome-main">
        <ParticleSphere paused={animationPaused} suspended={isExiting || isObscured} />
        <section className="welcome-content" aria-labelledby="welcome-title">
          <p className="welcome-eyebrow">Set the scene</p>
          <h1 id="welcome-title">Start Creating<br />with <span>Udēēsa</span></h1>
          <p className="welcome-description">
            Generate spatial learning environments from a prompt, upload your own 360° image, or choose a starting location from the catalog.
          </p>

          <form className="welcome-prompt" onSubmit={handleSubmit}>
            <label className="sr-only" htmlFor="creation-onboarding-prompt">Describe your learning environment</label>
            <textarea
              id="creation-onboarding-prompt"
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="Describe your learning environment"
              disabled={isBusy}
              rows={3}
            />
            <input ref={uploadInputRef} type="file" accept="image/*" className="sr-only" onChange={handleUploadSelection} />
            <div className="welcome-actions">
              <button
                type="button"
                className="welcome-action"
                aria-label="Select a location from our catalog"
                title="Select a location from our catalog"
                onClick={() => {
                  if (status !== 'loading') { setStatus('idle'); setMessage(null); }
                  onOpenCatalog();
                }}
                disabled={isBusy}
              >
                <CatalogIcon aria-hidden="true" />
                <span>Catalog</span>
              </button>
              <button
                type="button"
                className="welcome-action"
                aria-label="Upload a 360 image"
                title="Upload a 360 image"
                onClick={() => {
                  if (isBusy) return;
                  setStatus('idle');
                  setMessage(null);
                  uploadInputRef.current?.click();
                }}
                disabled={isBusy}
              >
                <UploadIcon aria-hidden="true" />
                <span>Upload</span>
              </button>
              <button
                type="submit"
                className="welcome-action welcome-action-primary"
                aria-label="Generate"
                title="Generate"
                disabled={!trimmedPrompt || isBusy}
              >
                <SparklesIcon aria-hidden="true" />
                <span>{isBusy ? 'Working...' : 'Generate'}</span>
              </button>
            </div>
          </form>

          {message ? (
            <p className={`welcome-status${status === 'error' ? ' welcome-status-error' : ''}`} role="status" aria-live="polite">
              {message}
            </p>
          ) : null}
        </section>
      </main>

      <footer className="welcome-footer">
        <p>
          {isAuthenticated ? 'Create a scene or open your saved experiences from Profile.' : (
            <>Generate or select a scene to preview your experience.{' '}
              <button type="button" className="welcome-sign-in" onClick={onOpenSignIn}>Sign in</button> to edit and save.</>
          )}
        </p>
        <span className="welcome-interaction-hint" aria-hidden="true">Hover to stir · Click to ripple · Drag to rotate</span>
        <details ref={accessibilityRef} className="welcome-accessibility"
          onBlur={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={event => {
            if (event.key !== 'Escape' || !event.currentTarget.open) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.open = false;
            event.currentTarget.querySelector('summary')?.focus();
          }}>
          <summary>Accessibility</summary>
          <MotionPreference />
        </details>
      </footer>
    </div>
  );
}

export default CreationOnboarding;
