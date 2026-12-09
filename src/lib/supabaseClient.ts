import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const authConfigurationError =
  'Authentication is not configured yet. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to continue.';

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false
      }
    })
  : null;

export function createEphemeralAuthClient(): SupabaseClient {
  if (!isSupabaseConfigured) throw new Error(authConfigurationError);
  const randomBytes = crypto.getRandomValues(new Uint8Array(16));
  const suffix = Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      storageKey: `udeesa-password-update-${suffix}`,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });
}
