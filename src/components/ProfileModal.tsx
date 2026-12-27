import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../context/AuthContext';
import { CloseIcon, RefreshIcon } from './icons';
import { MotionPreference } from './MotionPreference';
import PasswordForm from './PasswordForm';
import { usePanelPresence } from './usePanelPresence';

function ProfileModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { user, profile, profileLoading, updateProfile, refreshProfile, changePassword, requestPasswordReset, isConfigured } = useAuth();
  const panel = usePanelPresence(isOpen && Boolean(user), onClose);
  const [displayName, setDisplayName] = useState('');
  const [organization, setOrganization] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [bio, setBio] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [recoveryMessage, setRecoveryMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setStatus('idle');
      setMessage(null);
      setRecoveryStatus('idle');
      setRecoveryMessage(null);
      return;
    }

    setDisplayName(profile?.display_name ?? '');
    setOrganization(profile?.organization ?? '');
    setAvatarUrl(profile?.avatar_url ?? '');
    setBio(profile?.bio ?? '');
    setStatus('idle');
    setMessage(null);
  }, [isOpen, profile?.avatar_url, profile?.bio, profile?.display_name, profile?.organization]);

  if (!panel.present || !user) {
    return null;
  }

  const isSaving = status === 'loading';

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSaving) {
      return;
    }

    setStatus('loading');
    setMessage(null);

    try {
      await updateProfile({
        displayName,
        organization,
        avatarUrl,
        bio
      });
      setStatus('success');
      setMessage('Profile saved.');
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'Profile changes could not be saved right now.');
    }
  };

  return (
    <div ref={panel.rootRef} className={`auth-modal-backdrop panel-motion${panel.closing ? ' panel-is-exiting' : ''}`} role="dialog" aria-modal="true" aria-hidden={panel.closing || undefined} aria-label="Your profile" onClick={onClose}>
      <div className="auth-modal-card profile-modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="auth-modal-header">
          <div className="auth-modal-heading">
            <p className="auth-modal-kicker">Profile</p>
            <h2>Your Individual Profile</h2>
            <p className="auth-modal-copy">
              Update the basics we’ll use for future creator and project ownership features.
            </p>
          </div>
          <div className="panel-header-actions">
            <button
              type="button"
              className="panel-icon-action"
              aria-label="Refresh profile"
              title="Refresh profile"
              onClick={() => {
                setStatus('idle');
                setMessage(null);
                void refreshProfile();
              }}
              disabled={isSaving || !isConfigured}
            >
              <RefreshIcon aria-hidden="true" />
            </button>
            <button
              type="button"
              className="panel-icon-action"
              aria-label="Close account panel"
              title="Close account panel"
              onClick={onClose}
            >
              <CloseIcon aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="panel-scroll-content" role="region" aria-label="Account settings" tabIndex={0}>
        {!isConfigured ? (
          <p className="auth-modal-status auth-modal-status-error">
            Authentication is not configured yet. Add the Supabase Vite environment variables to enable profiles.
          </p>
        ) : null}

        <form className="auth-modal-form" onSubmit={handleSubmit}>
          <label className="auth-modal-field">
            <span>Email</span>
            <input type="email" value={profile?.email ?? user.email ?? ''} readOnly className="auth-modal-readonly" />
          </label>

          <label className="auth-modal-field">
            <span>Display Name</span>
            <input
              type="text"
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="How should your name appear?"
              disabled={isSaving || profileLoading || !isConfigured || !profile}
            />
          </label>

          <label className="auth-modal-field">
            <span>Organization</span>
            <input
              type="text"
              value={organization}
              onChange={(event) => {
                setOrganization(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="School, studio, or team"
              disabled={isSaving || profileLoading || !isConfigured || !profile}
            />
          </label>

          <label className="auth-modal-field">
            <span>Avatar URL</span>
            <input
              type="url"
              value={avatarUrl}
              onChange={(event) => {
                setAvatarUrl(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="https://example.com/avatar.jpg"
              disabled={isSaving || profileLoading || !isConfigured || !profile}
            />
          </label>

          <label className="auth-modal-field">
            <span>Bio</span>
            <textarea
              value={bio}
              onChange={(event) => {
                setBio(event.target.value);
                if (status !== 'loading') {
                  setStatus('idle');
                  setMessage(null);
                }
              }}
              placeholder="Share what you create, teach, or explore with XR."
              rows={4}
              disabled={isSaving || profileLoading || !isConfigured || !profile}
            />
          </label>

          <div className="profile-modal-grid">
            <label className="auth-modal-field">
              <span>Profile Type</span>
              <input type="text" value={profile?.profile_type ?? 'individual'} readOnly className="auth-modal-readonly" />
            </label>

            <label className="auth-modal-field">
              <span>Role</span>
              <input type="text" value={profile?.role ?? 'creator'} readOnly className="auth-modal-readonly" />
            </label>
          </div>

          {profileLoading ? (
            <p className="auth-modal-status auth-modal-status-success" role="status" aria-live="polite">
              Loading your profile...
            </p>
          ) : null}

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

          {!profile && !profileLoading ? (
            <p className="auth-modal-status auth-modal-status-error">
              We couldn’t load your profile yet. Apply the profiles SQL in Supabase, then try again.
            </p>
          ) : null}

          <div className="auth-modal-actions">
            <button
              type="submit"
              className="ui-button ui-button-primary auth-modal-submit"
              disabled={isSaving || profileLoading || !profile || !isConfigured}
            >
              {isSaving ? 'Saving Profile...' : 'Save Profile'}
            </button>
          </div>
        </form>
        <MotionPreference />
        <details className="profile-password-section">
          <summary>Set or change password</summary>
          <p className="auth-modal-copy">Invited users can set a password here. Changing it may require signing in again on other devices.</p>
          <PasswordForm key={user.id} includeCurrentPassword onUpdate={changePassword}
            successMessage="Your password has been updated." />
          <p className="auth-modal-copy">If your account requires verification, request a recovery link instead. Opening it in another tab will not switch this editor to another account, but you may need to sign in again.</p>
          <button type="button" className="ui-button ui-button-secondary" disabled={!user.email || recoveryStatus === 'loading' || recoveryStatus === 'success'}
            onClick={async () => {
              if (!user.email) return;
              setRecoveryStatus('loading');
              setRecoveryMessage(null);
              try {
                await requestPasswordReset(user.email);
                setRecoveryStatus('success');
                setRecoveryMessage('If an account exists for this email, you will receive a password link.');
              } catch (error) {
                setRecoveryStatus('error');
                setRecoveryMessage(error instanceof Error ? error.message : 'Unable to request a password link right now.');
              }
            }}>{recoveryStatus === 'loading' ? 'Sending...' : 'Send recovery link'}</button>
          {recoveryMessage ? <p className={`auth-modal-status ${recoveryStatus === 'error' ? 'auth-modal-status-error' : 'auth-modal-status-success'}`}
            role={recoveryStatus === 'error' ? 'alert' : 'status'} aria-live="polite">{recoveryMessage}</p> : null}
        </details>
        </div>
      </div>
    </div>
  );
}

export default ProfileModal;
