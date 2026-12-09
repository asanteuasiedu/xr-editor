import { useEffect, useState } from 'react';
import PasswordForm from './PasswordForm';
import type { PasswordCallbackSession } from '../lib/passwordCallback';

type CallbackResult = { ok: true; session: PasswordCallbackSession } | { ok: false; reason: string };

function PasswordCallbackPage({ result }: { result: Promise<CallbackResult> }) {
  const [callback, setCallback] = useState<CallbackResult | null>(null);
  const [complete, setComplete] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void result.then((value) => { if (mounted) setCallback(value); });
    return () => { mounted = false; };
  }, [result]);

  const session = callback?.ok ? callback.session : null;
  const errorMessage = callback && !callback.ok
    ? callback.reason === 'callback_storage'
      ? 'This browser cannot store the temporary sign-in session. Enable session storage and open a new link.'
      : callback.reason === 'callback_configuration'
        ? 'Account services are not configured. Please contact your instructor or support.'
        : callback.reason === 'callback_timeout'
          ? 'Account verification timed out. Check your connection and request a new link if needed.'
          : callback.reason === 'callback_network'
            ? 'Account verification could not reach the server. Check your connection and request a new link if needed.'
          : 'This link is invalid, has expired, or has already been used. Request a new password link or ask your instructor for a new invitation.'
    : null;

  return (
    <main className="password-callback-page">
      <section className="auth-modal-card password-callback-card" aria-labelledby="password-callback-title">
        <div className="auth-modal-heading">
          <p className="auth-modal-kicker">Udēēsa account</p>
          <h1 id="password-callback-title">{complete ? 'Password updated' : session?.kind === 'signup' ? 'Continue to editor' : 'Set your password'}</h1>
          {session && !complete && session.kind !== 'signup' ? (
            <p className="auth-modal-copy">
              {session.kind === 'invite' ? 'Finish setting up' : 'Reset the password for'} {session.user.email ?? 'your account'}.
              Other sessions for this account may need to sign in again.
            </p>
          ) : null}
          {session?.kind === 'signup' ? (
            <p className="auth-modal-copy">{session.user.email ? `Continue as ${session.user.email}? This will switch any editor tabs to this account. Save other work first.` : 'This account has no email address to display. Return to the editor and sign in instead.'}</p>
          ) : null}
        </div>
        {!callback ? <p className="auth-modal-copy" role="status">Verifying your link...</p> : null}
        {errorMessage ? <p className="auth-modal-status auth-modal-status-error" role="alert">{errorMessage}</p> : null}
        {session && session.kind !== 'signup' && !complete ? (
          <PasswordForm onUpdate={session.updatePassword} successMessage="Your password has been updated."
            onSuccess={() => { session.clear(); setComplete(true); }} />
        ) : null}
        {session?.kind === 'signup' ? (
          <button type="button" className="ui-button ui-button-primary" disabled={continuing || !session.user.email} onClick={async () => {
            setContinuing(true);
            setContinueError(null);
            try {
              await session.continueToEditor();
              session.clear();
              window.location.replace('/');
            } catch (error) {
              setContinueError(error instanceof Error ? error.message : 'Unable to continue right now.');
              setContinuing(false);
            }
          }}>{continuing ? 'Continuing...' : 'Continue to editor as this account'}</button>
        ) : null}
        {continueError ? <p className="auth-modal-status auth-modal-status-error" role="alert">{continueError}</p> : null}
        {complete ? (
          <p className="auth-modal-status auth-modal-status-success" role="status">
            Your password has been updated. Return to the editor and log in if needed. If another account is signed in, log out there before switching accounts.
          </p>
        ) : null}
        <a href="/" className="ui-button ui-button-secondary password-callback-return" onClick={() => session?.clear()}>
          {complete ? 'Continue to editor' : 'Return to editor'}
        </a>
      </section>
    </main>
  );
}

export default PasswordCallbackPage;
export type { CallbackResult };
