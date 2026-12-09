export function getAuthTransition(previousUserId: string | null, currentUserId: string | null) {
  return {
    didLogin: Boolean(!previousUserId && currentUserId),
    didLogout: Boolean(previousUserId && !currentUserId),
    didSwitchUser: Boolean(previousUserId && currentUserId && previousUserId !== currentUserId)
  };
}
