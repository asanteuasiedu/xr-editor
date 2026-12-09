import type { SupabaseClient } from '@supabase/supabase-js';

export async function updatePasswordForSession(
  sharedClient: SupabaseClient,
  createEphemeralClient: () => SupabaseClient,
  expectedUserId: string,
  password: string,
  currentPassword?: string
): Promise<void> {
  const { data, error } = await sharedClient.auth.getSession();
  const session = data.session;
  if (error || !session || !session.expires_at) {
    throw error ?? new Error('session expired');
  }
  if (session.expires_at <= Date.now() / 1000 + 90) throw new Error('session_expiring');

  // Bind this operation to the verified token snapshot, not a later shared-account switch.
  const client = createEphemeralClient();
  const { data: verified, error: verificationError } = await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token
  });
  if (verificationError || verified.user?.id !== expectedUserId || !verified.session?.expires_at ||
    verified.session.expires_at <= Date.now() / 1000 + 15) {
    throw verificationError ?? new Error('session expired');
  }
  const { error: updateError } = await client.auth.updateUser({
    password,
    ...(currentPassword ? { current_password: currentPassword } : {})
  });
  if (updateError) throw updateError;
}
