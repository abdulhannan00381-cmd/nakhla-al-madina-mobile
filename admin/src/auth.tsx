import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, clearSession, getRefreshToken, hasRefreshToken, onSessionEnded, refreshSession, setSession } from './api';

export type Action = 'view' | 'create' | 'edit' | 'delete' | 'export';
export interface Me {
  id: number;
  email: string;
  name: string;
  role: { id: number; name: string; isSuperAdmin: boolean };
  permissions: Record<string, Action[]>;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  themePref: string;
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  can: (module: string, action?: Action) => boolean;
  login: (email: string, password: string, totp?: string) => Promise<'ok' | 'totp'>;
  logout: () => Promise<void>;
  setMe: (m: Me) => void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    onSessionEnded(() => setMe(null));
    (async () => {
      if (hasRefreshToken() && (await refreshSession())) {
        try {
          setMe(await api.get<Me>('/profile'));
        } catch {
          clearSession();
        }
      }
      setLoading(false);
    })();
  }, []);

  const login = useCallback(async (email: string, password: string, totp?: string) => {
    const r = await api.post<{ totpRequired?: boolean; accessToken: string; refreshToken: string; user: Me }>('/auth/login', { email, password, totp: totp || undefined });
    if (r.totpRequired) return 'totp';
    setSession(r.accessToken, r.refreshToken);
    setMe(r.user);
    return 'ok';
  }, []);

  const logout = useCallback(async () => {
    const rt = getRefreshToken();
    try {
      if (rt) await api.post('/auth/logout', { refreshToken: rt });
    } finally {
      clearSession();
      setMe(null);
    }
  }, []);

  const can = useCallback((module: string, action: Action = 'view') => !!me && (me.role.isSuperAdmin || (me.permissions[module] ?? []).includes(action)), [me]);

  const value = useMemo(() => ({ me, loading, can, login, logout, setMe }), [me, loading, can, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside provider');
  return c;
}
