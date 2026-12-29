import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { cleanDrafts } from '../utils/noteWriter';
import { createGuestSession, getMe, logoutUser } from '../utils/api';

const AuthContext = createContext(null);
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('studysync-session') : null;

// Share a single migration request across StrictMode mounts. Never persist its result.
let bootstrap;
function loadSession() {
  if (bootstrap) return bootstrap;
  let legacy;
  try {
    legacy = localStorage.getItem('studysync_token');
    if (!legacy) legacy = JSON.parse(localStorage.getItem('studysync_user') || 'null')?.token;
  } catch (_) { /* Storage may be blocked. */ }
  try {
    localStorage.removeItem('studysync_user');
    localStorage.removeItem('studysync_token');
  } catch (_) { /* Authentication does not require local storage. */ }
  bootstrap = getMe(legacy).finally(() => { bootstrap = null; });
  return bootstrap;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);

  const end = useCallback(() => {
    cleanDrafts(true);
    setUser(null);
  }, []);

  useEffect(() => {
    let active = true;
    cleanDrafts();
    loadSession().then(res => {
      if (active) setUser(res.data);
    }).catch(err => {
      if (!active) return;
      if (err.status === 401) end();
      else setUnavailable(true);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [end]);

  useEffect(() => {
    if (!user) return;
    const timer = setTimeout(end, Math.max(0, user.expiresAt - Date.now()));
    const receive = event => {
      if (event.data?.ended === user.id) end();
      if (event.data?.started && event.data.started !== user.id) window.location.reload();
    };
    channel?.addEventListener('message', receive);
    window.addEventListener('session-ended', end);
    return () => {
      clearTimeout(timer);
      channel?.removeEventListener('message', receive);
      window.removeEventListener('session-ended', end);
    };
  }, [user, end]);

  const loginNickname = async nickname => {
    setError('');
    try {
      await createGuestSession(nickname);
      const { data } = await getMe();
      setUser(data);
      channel?.postMessage({ started: data.id });
      return data;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  const logout = useCallback(async () => {
    try { await logoutUser(); }
    catch (err) {
      if (err.status !== 401) {
        setError('Logout not confirmed. Please retry when online.');
        return false;
      }
    }
    channel?.postMessage({ ended: user?.id });
    end();
    return true;
  }, [user, end]);

  if (unavailable) return (
    <div role="alert">Session verification unavailable. <button onClick={() => window.location.reload()}>Retry</button></div>
  );
  return (
    <AuthContext.Provider value={{
      user, loading, error, loginNickname, logout,
      clearError: () => setError(''), isAuthenticated: Boolean(user?.id)
    }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within an AuthProvider');
  return value;
}
