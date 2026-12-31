import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { UserProfile, UserSettings } from '../api/types';
import { API_BASE_URL, USE_MOCKS, api, setAccessToken, setOnUnauthorized } from '../api/client';
import { DEFAULT_MEAL_TIMES } from './reminders';

interface AuthContextValue {
  user: UserProfile | null;
  settings: UserSettings;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateSettingsState: (next: UserSettings) => void;
}

const DEFAULT_SETTINGS: UserSettings = {
  timezone: 'Asia/Kolkata',
  meal_times: DEFAULT_MEAL_TIMES,
  push_show_names: false,
  lab_stale_months: 6,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);

  const loadSession = useCallback(async () => {
    try {
      if (USE_MOCKS) {
        // In mock mode, start logged out until user signs in or clicks Demo Login
        setLoading(false);
        return;
      }
      // Attempt silent refresh using HttpOnly cookie on initial load
      const res = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        setUser(null);
        setLoading(false);
        return;
      }
      const { access_token } = (await res.json()) as { access_token: string };
      setAccessToken(access_token);
      const [me, userSettings] = await Promise.all([api.getMe(), api.getSettings()]);
      setUser(me);
      setSettings(userSettings);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setAccessToken(null);
    });
    return () => setOnUnauthorized(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await api.login(email, password);
    const me = await api.getMe();
    setUser(me);
    try {
      const s = await api.getSettings();
      setSettings(s);
    } catch {
      setSettings(DEFAULT_SETTINGS);
    }
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await api.getMe();
    setUser(me);
  }, []);

  const updateSettingsState = useCallback((next: UserSettings) => {
    setSettings(next);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, settings, loading, login, logout, refreshUser, updateSettingsState }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
