import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { subscribeAuth } from '../lib/attendanceService';
import type { AdminUser } from '../types/attendance';

interface AuthContextValue {
  admin: AdminUser | null;
  loading: boolean;
}

const AuthContext = createContext<AuthContextValue>({
  admin: null,
  loading: true,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsub = subscribeAuth((user, isLoading) => {
      setAdmin(user);
      setLoading(isLoading);
    });
    return unsub;
  }, []);

  return <AuthContext.Provider value={{ admin, loading }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
