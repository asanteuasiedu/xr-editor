import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { CloseIcon } from './icons';
import { usePanelPresence } from './usePanelPresence';

type AuthModalMode = 'signIn' | 'signUp';

type AuthModalProps = {
  mode: AuthModalMode;
  isOpen: boolean;
  onClose: () => void;
  onAttempt: (email: string | null, mode: AuthModalMode) => void;
  onAuthenticated: () => void;
  onSwitchMode: (mode: AuthModalMode) => void;
};

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function AuthModal({ mode, isOpen, onClose, onSwitchMode, onAttempt, onAuthenticated }: AuthModalProps) {
  const panel = usePanelPresence(isOpen, onClose);
  const { signIn, signUp, requestPasswordReset, isConfigured } = useAuth();
  const [forgotPassword, setForgotPassword] = useState(false);
  const resetRequestRef = useRef(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      resetRequestRef.current += 1;
      setStatus('idle');
      setMessage(null);
      setPassword('');
      setForgotPassword(false);
    }
  }, [isOpen]);

  const normalizedEmail = normalizeEmail(email);
  const passwordValue = password;
  const canSubmit = Boolean(normalizedEmail && (forgotPassword || passwordValue)) && status !== 'loading' && !(forgotPassword && status === 'success');
  const modalTitle = forgotPassword ? 'Reset your password' : mode === 'signIn' ? 'Log in to Udēēsa' : 'Create your Udēēsa account';
  const submitLabel = forgotPassword ? (status === 'loading' ? 'Sending...' : 'Send password link') : status === 'loading' ? (mode === 'signIn' ? 'Logging in...' : 'Creating account...') : mode === 'signIn' ? 'Log In' : 'Create Account';
  const switchLabel = mode === 'signIn' ? 'Need an account? Sign Up' : 'Already have an account? Log In';
  const helperCopy = useMemo(() => {
    if (forgotPassword && isConfigured) return 'Enter your account email to request a password link.';
    if (isConfigured) {
      return mode === 'signIn'
        ? 'Log in to sync your future projects and profile features when they arrive.'
        : 'Create an account now so your work can be tied to a profile in future phases.';
    }

    return 'Authentication needs Supabase environment variables before sign in and sign up can work.';
  }, [forgotPassword, isConfigured, mode]);

  if (!panel.present) {
    return null;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!canSubmit) {
      return;
    }

    setStatus('loading');
    setMessage(null);
    const request = ++resetRequestRef.current;

    try {
      if (forgotPassword) {
        await requestPasswordReset(normalizedEmail);
        if (request !== resetRequestRef.current) return;
        setStatus('success');
        setMessage('If an account exists for this email, you will receive a password link.');
        return;
      }
      onAttempt(normalizedEmail, mode);
      if (mode === 'signIn') {
        await signIn(normalizedEmail, passwordValue);
        if (request !== resetRequestRef.current) return;
        setStatus('idle');
        onAuthenticated();
        return;
      }

      const result = await signUp(normalizedEmail, passwordValue);
      if (request !== resetRequestRef.current) return;

      if (result.needsEmailConfirmation) {
        onAttempt(null, mode);
        setStatus('success');
        setMessage('Account created. Check your email to confirm the account before logging in.');
        return;
      }

      setStatus('idle');
      onAuthenticated();
    } catch (error) {
      if (request !== resetRequestRef.current) return;
      onAttempt(null, mode);
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Authentication could not be completed right now.');
    }
  };

  return (
    <div ref={panel.rootRef} className={`auth-modal-backdrop panel-motion${panel.closing ? ' panel-is-exiting' : ''}`} role="dialog" aria-modal="true" aria-hidden={panel.closing || undefined} aria-label={modalTitle} onClick={onClose}>
      <div className="auth-modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="auth-modal-header">
          <div className="auth-modal-heading">
            <p className="auth-modal-kicker">Account</p>
            <h2>{modalTitle}</h2>
            <p className="auth-modal-copy">{helperCopy}</p>
          </div>
          <button
            type="button"
            className="panel-icon-action"
            aria-label="Close authentication panel"
            title="Close"
            onClick={onClose}
          >
            <CloseIcon aria-hidden="true" />
          </button>
        </div>

        <form className="auth-modal-form" onSubmit={handleSubmit}>
          <label className="auth-modal-field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="you@example.com"
              disabled={status === 'loading'}
            />
          </label>

          {!forgotPassword ? <label className="auth-modal-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="Enter your password"
              disabled={status === 'loading'}
            />
          </label> : null}

          {message ? (
            <p
              className={`auth-modal-status ${
                status === 'error' ? 'auth-modal-status-error' : 'auth-modal-status-success'
              }`}
              role="status"
              aria-live="polite"
            >
              {message}
            </p>
          ) : null}

          <div className="auth-modal-actions">
            <button type="submit" className="ui-button ui-button-primary auth-modal-submit" disabled={!canSubmit}>
              {submitLabel}
            </button>
            <button
              type="button"
              className="ui-button ui-button-secondary auth-modal-switch"
              onClick={() => {
                if (forgotPassword) setForgotPassword(false);
                else onSwitchMode(mode === 'signIn' ? 'signUp' : 'signIn');
                setStatus('idle');
                setMessage(null);
              }}
              disabled={status === 'loading'}
            >
              {forgotPassword ? 'Back to Log In' : switchLabel}
            </button>
            {mode === 'signIn' && !forgotPassword ? (
              <button type="button" className="auth-forgot-link" disabled={status === 'loading'} onClick={() => {
                setForgotPassword(true);
                setPassword('');
                setStatus('idle');
                setMessage(null);
              }}>Forgot Password?</button>
            ) : null}
          </div>
        </form>
      </div>
    </div>
  );
}

export default AuthModal;
export type { AuthModalMode };
