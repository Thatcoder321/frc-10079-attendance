import { createHash, timingSafeEqual } from 'node:crypto';

interface VercelRequestLike {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

const UNLOCK_SESSION_DURATION_MS = 3 * 60 * 1000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 8;

const FAILED_ATTEMPTS_BY_IP = new Map<string, number[]>();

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

function pruneIpFailures(ip: string, now: number): number[] {
  for (const [key, timestamps] of FAILED_ATTEMPTS_BY_IP.entries()) {
    const recent = timestamps.filter((ts) => now - ts <= RATE_LIMIT_WINDOW_MS);
    if (recent.length === 0) {
      FAILED_ATTEMPTS_BY_IP.delete(key);
    } else {
      FAILED_ATTEMPTS_BY_IP.set(key, recent);
    }
  }
  return FAILED_ATTEMPTS_BY_IP.get(ip) ?? [];
}

function recordFailedAttempt(ip: string, now: number): void {
  const existing = pruneIpFailures(ip, now);
  existing.push(now);
  FAILED_ATTEMPTS_BY_IP.set(ip, existing);
}

function parseBody(rawBody: unknown): { username?: unknown; password?: unknown } {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as { username?: unknown; password?: unknown })
        : {};
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as { username?: unknown; password?: unknown };
  }
  return {};
}

function safeDigestEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest();
  const digestB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  const expectedUsername = process.env.UNLOCK_USERNAME?.trim() ?? '';
  const expectedPassword = process.env.UNLOCK_PASSWORD?.trim() ?? '';
  if (!expectedUsername || !expectedPassword) {
    res.status(503).json({
      ok: false,
      error:
        'Quick Device Unlock is not configured on the server yet. Add UNLOCK_USERNAME and UNLOCK_PASSWORD in Vercel Environment Variables.',
    });
    return;
  }

  const now = Date.now();
  const clientIp = getClientIp(req);
  const recentFailures = pruneIpFailures(clientIp, now);
  if (recentFailures.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    res.status(429).json({
      ok: false,
      error: 'Too many failed attempts. Please wait a few minutes and try again.',
    });
    return;
  }

  const body = parseBody(req.body);
  if (typeof body.username !== 'string' || typeof body.password !== 'string') {
    res.status(400).json({ ok: false, error: 'Username and password are required.' });
    return;
  }

  const username = body.username.trim();
  const password = body.password;
  if (!username || !password) {
    res.status(400).json({ ok: false, error: 'Username and password are required.' });
    return;
  }

  const usernameMatches = safeDigestEqual(
    username.toLowerCase(),
    expectedUsername.toLowerCase()
  );
  const passwordMatches = safeDigestEqual(password, expectedPassword);

  if (!usernameMatches || !passwordMatches) {
    recordFailedAttempt(clientIp, now);
    res.status(401).json({ ok: false, error: 'Invalid unlock username or password.' });
    return;
  }

  FAILED_ATTEMPTS_BY_IP.delete(clientIp);
  res.status(200).json({
    ok: true,
    username,
    expiresInMs: UNLOCK_SESSION_DURATION_MS,
  });
}
