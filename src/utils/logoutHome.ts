const LOGOUT_HOME_KEY = 'xr-editor.logout-home.v1';

export function shouldShowLogoutHome(): boolean {
  try { return window.sessionStorage.getItem(LOGOUT_HOME_KEY) === '1'; } catch { return false; }
}

export function setLogoutHomePending(pending: boolean): void {
  try {
    if (pending) window.sessionStorage.setItem(LOGOUT_HOME_KEY, '1');
    else window.sessionStorage.removeItem(LOGOUT_HOME_KEY);
  } catch {
    // The current tab still resets safely when session storage is unavailable.
  }
}
