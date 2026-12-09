type AuthErrorDetails = {
  code?: string;
  status?: number;
  message?: string;
};

function authErrorDetails(error: unknown): AuthErrorDetails {
  return typeof error === 'object' && error !== null ? error as AuthErrorDetails : {};
}

export function validateNewPassword(password: string, confirmation: string): string | null {
  if (password.length < 8) return 'Use a password with at least 8 characters.';
  if (password !== confirmation) return 'The passwords do not match.';
  return null;
}

export function getPasswordErrorMessage(error: unknown): string {
  const { code = '', status, message = '' } = authErrorDetails(error);
  const value = `${code} ${message}`.toLowerCase();

  if (status === 429 || value.includes('rate_limit') || value.includes('rate limit') || value.includes('too many')) {
    return 'Too many attempts. Please wait a little while and try again.';
  }
  if (value.includes('weak_password') || value.includes('password should') || value.includes('password must')) {
    return 'That password does not meet the account password requirements. Try a stronger password.';
  }
  if (value.includes('same_password') || value.includes('same password') || value.includes('different from the old')) {
    return 'Choose a password that is different from your current password.';
  }
  if (value.includes('reauthentication') || value.includes('reauthenticate') || value.includes('nonce')) {
    return 'Your session needs verification. Log in again or use Forgot Password, then retry.';
  }
  if (value.includes('current_password') || value.includes('current password')) {
    return 'The current password could not be verified. Check it or use Forgot Password.';
  }
  if (value.includes('session_expiring')) {
    return 'Your session is about to refresh. Please wait a moment and try again.';
  }
  if (value.includes('session') || value.includes('expired') || status === 401 || status === 403) {
    return 'Your session or link has expired. Request a new password link and try again.';
  }
  if (value.includes('fetch') || value.includes('network') || value.includes('timeout')) {
    return 'A network error occurred. Check your connection and try again.';
  }
  return 'Unable to update your password right now. Please try again.';
}

export function getPasswordResetErrorMessage(error: unknown): string {
  const { code = '', status, message = '' } = authErrorDetails(error);
  const value = `${code} ${message}`.toLowerCase();
  if (status === 429 || value.includes('rate_limit') || value.includes('rate limit') || value.includes('too many')) {
    return 'Too many requests. Please wait a little while before requesting another link.';
  }
  if (value.includes('fetch') || value.includes('network') || value.includes('timeout')) {
    return 'A network error occurred. Check your connection and try again.';
  }
  return 'Unable to request a password link right now. Please try again.';
}
