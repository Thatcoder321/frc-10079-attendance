import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { subscribeAuth } from '../lib/attendanceService';
import {
  clearUnlockSession,
  subscribeUnlockSession,
  type UnlockOnlySession,
} from '../lib/unlockSession';
import type { AdminUser } from '../types/attendance';

interface AuthContextValue {
  admin: AdminUser | null;
  unlockSession: UnlockOnlySession | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextValue>({
  admin: null,
  unlockSession: null,
  loading: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [unlockSession, setUnlockSession] = useState<UnlockOnlySession | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsubAuth = subscribeAuth((user, isLoading) => {
      if (user) {
        clearUnlockSession();
      }
      setAdmin(user);
      setLoading(isLoading);
    });
    const unsubUnlock = subscribeUnlockSession(setUnlockSession);
    return () => {
      unsubAuth();
      unsubUnlock();
    };
  }, []);

  return (
    <AuthContext.Provider value={{ admin, unlockSession, loading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
