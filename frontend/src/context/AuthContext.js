/**
 * StudySync — AuthContext.js
 * Signed guest-session state manager
 */

import React, { createContext, useState, useEffect, useContext } from 'react';
import { createGuestSession, getMe, logoutUser, getStoredToken } from '../utils/api';

const AuthContext = createContext(null);

function clearLocalSession() {
  localStorage.removeItem('studysync_user');
  localStorage.removeItem('studysync_token');
}

export function AuthProvider({ children }) {
  const [user, setUser]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');

  useEffect(() => {
    let cancelled = false;
    async function checkSession() {
      const token = getStoredToken();
      if (!token) {
        clearLocalSession();
        if (!cancelled) {
          setUser(null);
          setLoading(false);
        }
        return;
      }

      try {
        const res = await getMe();
        if (!cancelled && res?.success && res?.data) {
          const verifiedUser = { ...res.data, token };
          localStorage.setItem('studysync_user', JSON.stringify(verifiedUser));
          setUser(verifiedUser);
        }
      } catch (err) {
        if (!cancelled) {
          if (err.status === 401) {
            clearLocalSession();
            setUser(null);
          } else {
            // Preserve local session if backend is temporarily unreachable
            try {
              const saved = JSON.parse(localStorage.getItem('studysync_user') || 'null');
              setUser(saved && saved.token ? saved : null);
            } catch (_) {
              setUser(null);
            }
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    checkSession();
    return () => { cancelled = true; };
  }, []);

  const loginNickname = async (nickname) => {
    setError('');
    try {
      const res = await createGuestSession(nickname);
      const token = res?.data?.token;
      const profile = res?.data?.user;
      if (!token || !profile) {
        throw new Error('Invalid session response from server');
      }
      const sessionUser = { ...profile, token };
      localStorage.setItem('studysync_token', token);
      localStorage.setItem('studysync_user', JSON.stringify(sessionUser));
      setUser(sessionUser);
      return sessionUser;
    } catch (err) {
      setError(err.message);
      throw err;
    }
  };

  const login = async (emailOrUsername) => {
    return loginNickname(emailOrUsername);
  };

  const register = async (username) => {
    return loginNickname(username);
  };

  const logout = async () => {
    try {
      await logoutUser();
    } catch (_) {}
    clearLocalSession();
    setUser(null);
  };

  const clearError = () => setError('');

  const value = {
    user,
    loading,
    error,
    login,
    register,
    loginNickname,
    logout,
    clearError,
    isAuthenticated: !!user?.token
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
