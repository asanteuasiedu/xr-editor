import React from 'react';
import ReactDOM from 'react-dom/client';
import PasswordCallbackPage, { type CallbackResult } from './components/PasswordCallbackPage';
import ClassroomRouteStatus from './components/ClassroomRouteStatus';
import { capturePasswordCallback, establishPasswordCallback, type PasswordCallbackRoute, type PasswordCallbackSession } from './lib/passwordCallback';
import { getClassroomSlugFromPath } from './utils/classroomLinks';
import './styles.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);
let callbackGeneration = 0;
let activeCallbackSession: PasswordCallbackSession | null = null;

function showCallback(route: PasswordCallbackRoute) {
  window.dispatchEvent(new Event('udeesa:before-auth-callback'));
  activeCallbackSession?.clear();
  activeCallbackSession = null;
  const generation = ++callbackGeneration;
  const result: Promise<CallbackResult> = establishPasswordCallback(route).then(
    (session) => {
      if (generation !== callbackGeneration) {
        session.clear();
        return { ok: false, reason: 'callback_unavailable' };
      }
      activeCallbackSession = session;
      return { ok: true, session };
    },
    (error: unknown) => {
      const reason = error instanceof Error ? error.message : '';
      return { ok: false, reason: ['callback_storage', 'callback_configuration', 'callback_timeout', 'callback_network'].includes(reason) ? reason : 'callback_unavailable' };
    }
  );
  root.render(<React.StrictMode><PasswordCallbackPage result={result} /></React.StrictMode>);
}

window.addEventListener('hashchange', () => {
  if (!window.location.hash) return;
  const route = capturePasswordCallback();
  if (route) showCallback(route);
});

window.addEventListener('popstate', () => {
  const route = capturePasswordCallback();
  if (route) showCallback(route);
  else if (callbackGeneration) {
    callbackGeneration += 1;
    activeCallbackSession?.clear();
    window.location.reload();
  }
});

const callbackRoute = capturePasswordCallback();
if (callbackRoute) {
  showCallback(callbackRoute);
} else {
  // Do not initialize the shared auth client until callback URLs have been ruled out.
  if (getClassroomSlugFromPath()) root.render(<ClassroomRouteStatus />);
  void Promise.all([import('./App'), import('./context/AuthContext')]).then(([app, auth]) => {
    if (callbackGeneration) return;
    const App = app.default;
    const { AuthProvider } = auth;
    root.render(<React.StrictMode><AuthProvider><App /></AuthProvider></React.StrictMode>);
  });
}
