import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { authConfigurationError, createEphemeralAuthClient, isSupabaseConfigured, supabase } from '../lib/supabaseClient';
import { getPasswordErrorMessage, getPasswordResetErrorMessage } from '../lib/passwordUtils';
import { updatePasswordForSession } from '../lib/passwordSession';
import type { UserProfile } from '../types/profile';
import {
  ensureUserProfile,
  updateUserProfile as persistUserProfileUpdate
} from '../lib/profileService';

type SignUpResult = {
  needsEmailConfirmation: boolean;
};

type AuthContextValue = {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  profileLoading: boolean;
  isConfigured: boolean;
  getCurrentUserId: () => string | null;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  signIn: (email: string, password: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  changePassword: (password: string, currentPassword?: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (params: {
    displayName?: string | null;
    organization?: string | null;
    avatarUrl?: string | null;
    bio?: string | null;
    role?: UserProfile['role'];
  }) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function getFriendlyAuthErrorMessage(error: unknown) {
  const fallback = 'Authentication could not be completed right now. Please try again.';

  if (!(error instanceof Error)) {
    return fallback;
  }

  const message = error.message.trim();
  const normalized = message.toLowerCase();

  if (!message) {
    return fallback;
  }

  if (normalized.includes('auth session missing') || normalized.includes('authentication is not configured')) {
    return authConfigurationError;
  }

  if (normalized.includes('invalid login credentials')) {
    return 'That email or password does not match our records.';
  }

  if (normalized.includes('email not confirmed')) {
    return 'Check your email and confirm your account before logging in.';
  }

  if (normalized.includes('user already registered') || normalized.includes('already been registered')) {
    return 'An account with that email already exists. Try logging in instead.';
  }

  if (normalized.includes('password should be at least')) {
    return 'Use a password with at least 6 characters.';
  }

  if (normalized.includes('invalid email')) {
    return 'Enter a valid email address.';
  }

  if (normalized.includes('signup is disabled')) {
    return 'Sign up is unavailable right now. Please try again shortly.';
  }

  return fallback;
}

function requireSupabaseClient() {
  if (!supabase) {
    throw new Error(authConfigurationError);
  }

  return supabase;
}

function getFriendlyProfileErrorMessage(error: unknown) {
  if (error instanceof Error) {
    const normalized = error.message.trim().toLowerCase();

    if (
      normalized.includes('relation \"profiles\" does not exist') ||
      normalized.includes('could not find the table') ||
      normalized.includes('permission denied')
    ) {
      return 'Profile storage is not ready yet. Apply the Supabase profiles SQL and try again.';
    }

    if (
      normalized.includes('row-level security') ||
      normalized.includes('new row violates row-level security policy')
    ) {
      return 'Profile permissions are not configured correctly in Supabase yet.';
    }

    return error.message;
  }

  return 'Profile changes could not be completed right now.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const currentUserIdRef = useRef<string | null>(null);
  const authUserIdRef = useRef<string | null>(null);
  const getCurrentUserId = useCallback(() => authUserIdRef.current, []);

  useLayoutEffect(() => {
    currentUserIdRef.current = user?.id ?? null;
  }, [user?.id]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }

    let isMounted = true;
    let hasAuthEvent = false;

    void supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!isMounted || hasAuthEvent) {
          return;
        }

        if (error) {
          console.error('[auth] could not load initial session');
        }

        const nextSession = data.session ?? null;
        authUserIdRef.current = nextSession?.user.id ?? null;
        setSession(nextSession);
        setUser(nextSession?.user ?? null);
        setLoading(false);
      })
      .catch(() => {
        if (!isMounted || hasAuthEvent) {
          return;
        }

        console.error('[auth] unexpected initial session failure');
        authUserIdRef.current = null;
        setSession(null);
        setUser(null);
        setLoading(false);
      });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!isMounted) {
        return;
      }

      hasAuthEvent = true;
      authUserIdRef.current = nextSession?.user.id ?? null;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      setLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!isSupabaseConfigured || !user?.id) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    const email = user.email?.trim().toLowerCase();

    if (!email) {
      console.warn('[auth] signed-in user is missing an email, skipping automatic profile creation');
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    setProfileLoading(true);

    try {
      const ensuredProfile = await ensureUserProfile({
        userId: user.id,
        email
      });
      if (currentUserIdRef.current === user.id) setProfile(ensuredProfile);
    } catch {
      console.error('[auth] could not fetch or create profile');
      if (currentUserIdRef.current === user.id) setProfile(null);
    } finally {
      if (currentUserIdRef.current === user.id) setProfileLoading(false);
    }
  }, [user?.email, user?.id]);

  useEffect(() => {
    if (!user) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    void refreshProfile();
  }, [refreshProfile, user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      profile: profile?.user_id === user?.id ? profile : null,
      loading,
      profileLoading,
      isConfigured: isSupabaseConfigured,
      getCurrentUserId,
      async signUp(email: string, password: string) {
        try {
          const client = requireSupabaseClient();
          const { data, error } = await client.auth.signUp({ email, password });

          if (error) {
            throw error;
          }

          return {
            needsEmailConfirmation: !data.session
          };
        } catch (error) {
          throw new Error(getFriendlyAuthErrorMessage(error));
        }
      },
      async signIn(email: string, password: string) {
        try {
          const client = requireSupabaseClient();
          const { error } = await client.auth.signInWithPassword({ email, password });

          if (error) {
            throw error;
          }
        } catch (error) {
          throw new Error(getFriendlyAuthErrorMessage(error));
        }
      },
      async requestPasswordReset(email: string) {
        if (!supabase) throw new Error(authConfigurationError);
        try {
          const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: `${window.location.origin}/`
          });
          if (error) throw error;
        } catch (error) {
          throw new Error(getPasswordResetErrorMessage(error));
        }
      },
      async changePassword(password: string, currentPassword?: string) {
        if (!user?.id) throw new Error('Log in to update your password.');
        try {
          await updatePasswordForSession(requireSupabaseClient(), createEphemeralAuthClient, user.id, password, currentPassword);
        } catch (error) {
          throw new Error(getPasswordErrorMessage(error));
        }
      },
      async signOut() {
        try {
          const client = requireSupabaseClient();
          const { error } = await client.auth.signOut();

          if (error) {
            throw error;
          }
        } catch (error) {
          throw new Error(getFriendlyAuthErrorMessage(error));
        }
      },
      async refreshProfile() {
        await refreshProfile();
      },
      async updateProfile({ displayName, organization, avatarUrl, bio, role }) {
        if (!user?.id) {
          throw new Error('Sign in to update your profile.');
        }

        setProfileLoading(true);

        try {
          const nextProfile = await persistUserProfileUpdate({
            userId: user.id,
            displayName,
            organization,
            avatarUrl,
            bio,
            role
          });
          if (currentUserIdRef.current === user.id) setProfile(nextProfile);
        } catch (error) {
          throw new Error(getFriendlyProfileErrorMessage(error));
        } finally {
          if (currentUserIdRef.current === user.id) setProfileLoading(false);
        }
      }
    }),
    [getCurrentUserId, loading, profile, profileLoading, refreshProfile, session, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }

  return context;
}
