import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authService, refreshSession, tokenStore } from '@/services/authService';

/**
 * Session state. The access token lives in memory only; the refresh token is an HttpOnly cookie the page never sees.
 * status: 'checking' (restoring a sign-in on load) | 'signedIn' | 'signedOut'
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState(() => ({ status: tokenStore.hasHint() ? 'checking' : 'signedOut', user: null }));

  useEffect(() => {
    tokenStore.subscribe((session) => setState(session?.user ? { status: 'signedIn', user: session.user } : { status: 'signedOut', user: null }));
    if (tokenStore.hasHint()) refreshSession().catch(() => setState({ status: 'signedOut', user: null }));
  }, []);

  const login = useCallback((payload) => authService.login(payload), []);
  const logout = useCallback(() => authService.logout().catch(() => {}), []);
  const setUser = useCallback((user) => setState((s) => ({ ...s, user })), []);

  const value = useMemo(() => ({
    ...state,
    isAuthenticated: state.status === 'signedIn',
    login, logout, setUser,
  }), [state, login, logout, setUser]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
