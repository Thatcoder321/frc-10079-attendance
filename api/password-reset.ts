interface VercelRequestLike {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

const RESET_COOLDOWN_MS = 5 * 60 * 1000;
const IP_WINDOW_MS = 5 * 60 * 1000;
const IP_MAX_REQUESTS = 2;

const EMAIL_NEXT_ALLOWED_AT = new Map<string, number>();
const IP_REQUEST_TIMESTAMPS = new Map<string, number[]>();

function getHeader(req: VercelRequestLike, name: string): string {
  const headers = req.headers;
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      if (Array.isArray(v)) return (v[0] ?? '').trim();
      return typeof v === 'string' ? v.trim() : '';
    }
  }
  return '';
}

function getClientIp(req: VercelRequestLike): string {
  const forwarded = getHeader(req, 'x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = getHeader(req, 'x-real-ip');
  return realIp || 'unknown';
}

function parseBody(rawBody: unknown): { email?: unknown } {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as { email?: unknown })
        : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as { email?: unknown };
  }
  return {};
}

function canonicalizeEmailForCooldown(email: string): string {
  const lower = email.trim().toLowerCase();
  const atIdx = lower.indexOf('@');
  if (atIdx <= 0) return lower;
  const local = lower.slice(0, atIdx);
  const domain = lower.slice(atIdx + 1);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    const plusIdx = local.indexOf('+');
    const stripped = plusIdx === -1 ? local : local.slice(0, plusIdx);
    return `${stripped}@gmail.com`;
  }
  return lower;
}

function formatWaitLabel(remainingMs: number): string {
  const totalSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${secs}s`;
}

function pruneMaps(now: number): void {
  for (const [key, expiresAt] of EMAIL_NEXT_ALLOWED_AT.entries()) {
    if (expiresAt <= now) {
      EMAIL_NEXT_ALLOWED_AT.delete(key);
    }
  }
  for (const [ip, timestamps] of IP_REQUEST_TIMESTAMPS.entries()) {
    const recent = timestamps.filter((ts) => now - ts < IP_WINDOW_MS);
    if (recent.length === 0) {
      IP_REQUEST_TIMESTAMPS.delete(ip);
    } else {
      IP_REQUEST_TIMESTAMPS.set(ip, recent);
    }
  }
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const body = parseBody(req.body);
  const cleanEmail = typeof body.email === 'string' ? body.email.trim() : '';
  if (!cleanEmail || cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ ok: false, error: 'Please enter a valid admin email address.' });
    return;
  }

  const now = Date.now();
  pruneMaps(now);

  const emailKey = canonicalizeEmailForCooldown(cleanEmail);
  const clientIp = getClientIp(req);

  const emailExpiresAt = EMAIL_NEXT_ALLOWED_AT.get(emailKey) ?? 0;
  const emailRemainingMs = Math.max(0, emailExpiresAt - now);

  const ipTimestamps = IP_REQUEST_TIMESTAMPS.get(clientIp) ?? [];
  const ipRemainingMs =
    ipTimestamps.length >= IP_MAX_REQUESTS
      ? Math.max(0, ipTimestamps[0] + IP_WINDOW_MS - now)
      : 0;

  const remainingMs = Math.max(emailRemainingMs, ipRemainingMs);
  if (remainingMs > 0) {
    const retryAfterSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
    res.status(429).json({
      ok: false,
      retryAfterSeconds,
      expiresAt: now + remainingMs,
      error: `A password reset email was already requested recently. Please wait ${formatWaitLabel(remainingMs)} before trying again.`,
    });
    return;
  }

  const apiKey =
    process.env.FIREBASE_WEB_API_KEY?.trim() ||
    process.env.VITE_FIREBASE_API_KEY?.trim() ||
    '';
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      reason: 'api_key_not_configured',
      error: 'Password reset service is not configured on the server.',
    });
    return;
  }

  try {
    const firebaseRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestType: 'PASSWORD_RESET',
          email: cleanEmail,
        }),
      }
    );

    const firebaseData = (await firebaseRes.json().catch(() => null)) as
      | { error?: { message?: string } }
      | null;

    if (!firebaseRes.ok) {
      const fbCode = firebaseData?.error?.message ?? '';

      if (fbCode === 'INVALID_EMAIL') {
        res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
        return;
      }

      if (
        fbCode === 'TOO_MANY_ATTEMPTS_TRY_LATER' ||
        fbCode === 'RESET_PASSWORD_EXCEED_LIMIT'
      ) {
        const expiresAt = now + RESET_COOLDOWN_MS;
        EMAIL_NEXT_ALLOWED_AT.set(emailKey, expiresAt);
        res.status(429).json({
          ok: false,
          retryAfterSeconds: Math.ceil(RESET_COOLDOWN_MS / 1000),
          expiresAt,
          error: 'Too many reset attempts. Please wait 5 minutes and try again.',
        });
        return;
      }

      // Avoid leaking whether an email is registered on EMAIL_NOT_FOUND, while still enforcing cooldown
      if (fbCode !== 'EMAIL_NOT_FOUND') {
        res.status(502).json({
          ok: false,
          error: 'Unable to send password reset email right now. Please try again later.',
        });
        return;
      }
    }

    const expiresAt = now + RESET_COOLDOWN_MS;
    EMAIL_NEXT_ALLOWED_AT.set(emailKey, expiresAt);
    ipTimestamps.push(now);
    IP_REQUEST_TIMESTAMPS.set(clientIp, ipTimestamps);

    res.status(200).json({
      ok: true,
      cooldownMs: RESET_COOLDOWN_MS,
      expiresAt,
    });
  } catch {
    res.status(502).json({
      ok: false,
      error: 'Unable to reach the password reset service. Please try again shortly.',
    });
  }
}
