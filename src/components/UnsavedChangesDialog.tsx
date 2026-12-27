import { useId, useLayoutEffect, type KeyboardEvent } from 'react';
import { usePanelPresence } from './usePanelPresence';

type Props = {
  open: boolean;
  projectName: string;
  guest: boolean;
  neverSaved: boolean;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
};

export default function UnsavedChangesDialog({
  open, projectName, guest, neverSaved, saving, error, onCancel, onDiscard, onSave
}: Props) {
  const panel = usePanelPresence(open, onCancel);
  const title = useId();
  const description = useId();

  useLayoutEffect(() => {
    if (!open) return;
    const editor = document.querySelector<HTMLElement>('.app-shell');
    if (!editor) return;
    editor.inert = true;
    return () => { editor.inert = false; };
  }, [open]);

  // The submit button becomes disabled during a write. Keep the keyboard
  // inside the dialog with a way to cancel the pending navigation.
  useLayoutEffect(() => {
    if (open && saving) panel.rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [open, saving, panel.rootRef]);

  if (!panel.present) return null;
  const trapFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };
  return (
    <div ref={panel.rootRef} role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={description}
      className={`auth-modal-backdrop panel-motion home-confirm${panel.closing ? ' panel-is-exiting' : ''}`}
      onKeyDown={trapFocus} onClick={event => { if (event.target === event.currentTarget) onCancel(); }}>
      <div className="auth-modal-card">
        <h2 id={title}>Save your changes?</h2>
        <div id={description} className="auth-modal-copy">
          {projectName.trim()
            ? <>You have unsaved changes to <strong>{projectName}</strong>. Would you like to save your experience before returning home?</>
            : 'You have unsaved changes to your experience. Would you like to save before returning home?'}
          {neverSaved && <p>Discarding will abandon this unsaved experience.</p>}
        </div>
        {saving && <p role="status">Saving your experience…</p>}
        {error && !saving && <p role="alert" className="auth-modal-status auth-modal-status-error">{error}</p>}
        <div className="home-confirm-actions">
          <button type="button" className="ui-button ui-button-secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="ui-button home-discard" disabled={saving} onClick={onDiscard}>Discard changes</button>
          <button type="button" className="ui-button ui-button-primary" disabled={saving} onClick={onSave}>
            {guest ? 'Sign in to save' : 'Save & return home'}
          </button>
        </div>
      </div>
    </div>
  );
}
