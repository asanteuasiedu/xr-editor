import { useState, type FormEvent } from 'react';
import { validateNewPassword } from '../lib/passwordUtils';

type PasswordFormProps = {
  onUpdate: (password: string, currentPassword?: string) => Promise<void>;
  includeCurrentPassword?: boolean;
  successMessage: string;
  onSuccess?: () => void;
};

function PasswordForm({ onUpdate, includeCurrentPassword = false, successMessage, onSuccess }: PasswordFormProps) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (status === 'loading') return;
    const validationError = validateNewPassword(password, confirmation);
    if (validationError) {
      setStatus('error');
      setMessage(validationError);
      return;
    }

    setStatus('loading');
    setMessage(null);
    try {
      await onUpdate(password, currentPassword || undefined);
      setPassword('');
      setConfirmation('');
      setCurrentPassword('');
      setStatus('success');
      setMessage(successMessage);
      onSuccess?.();
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Unable to update your password right now.');
    }
  };

  return (
    <form className="auth-modal-form" onSubmit={handleSubmit}>
      {includeCurrentPassword ? (
        <label className="auth-modal-field">
          <span>Current password (if you have one)</span>
          <input type="password" autoComplete="current-password" value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)} disabled={status === 'loading'} />
        </label>
      ) : null}
      <label className="auth-modal-field">
        <span>New password</span>
        <input type="password" autoComplete="new-password" minLength={8} required value={password}
          onChange={(event) => setPassword(event.target.value)} disabled={status === 'loading'} />
      </label>
      <label className="auth-modal-field">
        <span>Confirm new password</span>
        <input type="password" autoComplete="new-password" required value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)} disabled={status === 'loading'} />
      </label>
      <p className="auth-modal-copy">Use at least 8 characters. Your account may require a stronger password.</p>
      {message ? (
        <p className={`auth-modal-status ${status === 'error' ? 'auth-modal-status-error' : 'auth-modal-status-success'}`}
          role={status === 'error' ? 'alert' : 'status'} aria-live="polite">{message}</p>
      ) : null}
      <button type="submit" className="ui-button ui-button-primary auth-modal-submit" disabled={status === 'loading'}>
        {status === 'loading' ? 'Updating password...' : 'Update password'}
      </button>
    </form>
  );
}

export default PasswordForm;
