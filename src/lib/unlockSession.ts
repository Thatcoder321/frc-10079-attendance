import { isFirebaseConfigured } from './firebase';

export const UNLOCK_SESSION_STORAGE_KEY = 'frc10079_quick_unlock_session_v1';
const UNLOCK_SESSION_EVENT = 'frc10079:quick-unlock-change';
export const UNLOCK_SESSION_DURATION_MS = 3 * 60 * 1000;

export interface UnlockOnlySession {
  username: string;
  expiresAt: number;
  isDemo: boolean;
}

export function loadUnlockSession(): UnlockOnlySession | null {
  try {
    const raw = sessionStorage.getItem(UNLOCK_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UnlockOnlySession>;
    const username = typeof parsed.username === 'string' ? parsed.username.trim() : '';
    const expiresAt = typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0;
    const isDemo = Boolean(parsed.isDemo);

    if (!username || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      sessionStorage.removeItem(UNLOCK_SESSION_STORAGE_KEY);
      return null;
    }

    return { username, expiresAt, isDemo };
  } catch {
    return null;
  }
}

export function clearUnlockSession(): void {
  try {
    sessionStorage.removeItem(UNLOCK_SESSION_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(UNLOCK_SESSION_EVENT));
  } catch {
    // Ignore storage / private mode errors
  }
}

export function subscribeUnlockSession(
  cb: (session: UnlockOnlySession | null) => void
): () => void {
  let expiryTimer: number | null = null;

  const scheduleExpiry = (session: UnlockOnlySession | null) => {
    if (expiryTimer !== null) {
      window.clearTimeout(expiryTimer);
      expiryTimer = null;
    }
    if (session) {
      const remaining = Math.max(0, session.expiresAt - Date.now());
      expiryTimer = window.setTimeout(() => {
        clearUnlockSession();
      }, remaining);
    }
  };

  const emit = () => {
    const current = loadUnlockSession();
    scheduleExpiry(current);
    cb(current);
  };

  emit();

  const onLocal = () => emit();
  window.addEventListener(UNLOCK_SESSION_EVENT, onLocal);

  return () => {
    if (expiryTimer !== null) {
      window.clearTimeout(expiryTimer);
    }
    window.removeEventListener(UNLOCK_SESSION_EVENT, onLocal);
  };
}

export async function signInQuickUnlock(
  username: string,
  password: string
): Promise<UnlockOnlySession> {
  const cleanUsername = username.trim();
  if (!cleanUsername || !password) {
    throw new Error('Please enter both username and password.');
  }

  if (!isFirebaseConfigured) {
    if (cleanUsername.toLowerCase() !== 'unlock' || password !== '10079') {
      throw new Error(
        'Invalid demo credentials. In Local Demo Mode use username "unlock" and password "10079".'
      );
    }
    const session: UnlockOnlySession = {
      username: cleanUsername,
      expiresAt: Date.now() + UNLOCK_SESSION_DURATION_MS,
      isDemo: true,
    };
    sessionStorage.setItem(UNLOCK_SESSION_STORAGE_KEY, JSON.stringify(session));
    window.dispatchEvent(new CustomEvent(UNLOCK_SESSION_EVENT));
    return session;
  }

  const response = await fetch('/api/verify-unlock-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: cleanUsername,
      password,
    }),
  });

  const data = (await response.json().catch(() => null)) as
    | { ok?: boolean; username?: string; expiresInMs?: number; error?: string }
    | null;

  if (!response.ok || !data?.ok) {
    throw new Error(data?.error || 'Invalid unlock username or password.');
  }

  const durationMs = Math.min(
    typeof data.expiresInMs === 'number' && data.expiresInMs > 0
      ? data.expiresInMs
      : UNLOCK_SESSION_DURATION_MS,
    UNLOCK_SESSION_DURATION_MS
  );

  const session: UnlockOnlySession = {
    username: data.username?.trim() || cleanUsername,
    expiresAt: Date.now() + durationMs,
    isDemo: false,
  };
  sessionStorage.setItem(UNLOCK_SESSION_STORAGE_KEY, JSON.stringify(session));
  window.dispatchEvent(new CustomEvent(UNLOCK_SESSION_EVENT));
  return session;
}
