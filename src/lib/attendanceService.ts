import {
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_TARDY_REASON,
  DEFAULT_MEETING_SCHEDULE,
  LATE_CHECKOUT_RECORD_THRESHOLD_MS,
  formatDisplayDate,
  formatMeetingDays,
  formatShortDate,
  formatTimeHHMM,
  generateQrToken,
  generateSixDigitPin,
  getActiveWeekdaySetForDate,
  getLocalDateKey,
  getMeetingDayConfig,
  getMeetingSessionState,
  getMeetingWindow,
  getNextMeetingDateKey,
  isForceSignOutFlagDate,
  isMeetingDay,
  isTardyRecord,
  minutesToHHMM,
  normalizeMeetingDays,
  parseAbsenceClassification,
  parseDateKey,
  shiftDateKey,
  slugifyMemberKey,
  timeToMinutes,
} from './dateUtils';
import { auth, db, googleProvider, isFirebaseConfigured } from './firebase';
import type {
  ParsedPastAttendance,
  ParsedPastMeetingCount,
} from './pastAttendanceCsv';
import type {
  AbsenceEmailMode,
  AbsenceRecord,
  AbsenceReportType,
  AdminUser,
  AttendanceRecord,
  AttendanceStatus,
  DailyCode,
  DateRangeOverride,
  DateScheduleOverride,
  EmailNotificationSettings,
  MeetingSchedule,
  SchedulePhase,
  TeamMember,
  VerificationMethod,
  WeekdayTimeOverride,
} from '../types/attendance';

// ============================================================================
// Local Demo Mode Storage & Event Bus (used when Firebase .env is not set)
// ============================================================================
const DEMO_STORAGE_KEY = 'frc10079_attendance_demo_v1';
const DEMO_EVENT = 'frc10079:demo-update';
const VERIFIED_SESSION_KEY = 'frc10079_verified_session_v1';

interface DemoStore {
  members: TeamMember[];
  dailyCodes: Record<string, DailyCode>;
  attendance: Record<string, AttendanceRecord>; // key: `${date}_${memberKey}`
  absences: AbsenceRecord[];
  schedule?: MeetingSchedule;
  emailSettings?: EmailNotificationSettings;
  demoAdmin: AdminUser | null;
}

function createSeedDemoStore(): DemoStore {
  const today = getLocalDateKey();
  const nextMeeting = getNextMeetingDateKey();
  const now = Date.now();
  const hourAgo = now - 75 * 60 * 1000;
  const ninetyMinAgo = now - 90 * 60 * 1000;
  const twoHoursAgo = now - 120 * 60 * 1000;

  const members: TeamMember[] = [
    { id: 'bob-stone', name: 'Bob Stone', subteam: 'Mechanical', createdAt: now - 86400000 },
    { id: 'lucas-patel', name: 'Lucas Patel', subteam: 'Controls & Java', createdAt: now - 86400000 },
    { id: 'jordan-rivera', name: 'Jordan Rivera', subteam: 'CAD & Prototyping', createdAt: now - 86400000 },
    { id: 'avery-kim', name: 'Avery Kim', subteam: 'Electrical', createdAt: now - 86400000 },
    { id: 'noah-williams', name: 'Noah Williams', subteam: 'Drive Team', createdAt: now - 86400000 },
    { id: 'sofia-alvarez', name: 'Sofia Alvarez', subteam: 'Strategy & Scouting', createdAt: now - 86400000 },
  ];

  const dailyCodes: Record<string, DailyCode> = {
    [today]: {
      date: today,
      pin: generateSixDigitPin(),
      qrToken: generateQrToken(),
      createdAt: now,
      rotatedAt: now,
      rotatedBy: 'System (Daily Reset)',
    },
  };

  const attendance: Record<string, AttendanceRecord> = {
    [`${today}_bob-stone`]: {
      id: `${today}_bob-stone`,
      date: today,
      memberKey: 'bob-stone',
      memberName: 'Bob Stone',
      subteam: 'Mechanical',
      status: 'in',
      enteredAt: hourAgo,
      leftAt: null,
      method: 'QR',
      updatedAt: hourAgo,
    },
    [`${today}_lucas-patel`]: {
      id: `${today}_lucas-patel`,
      date: today,
      memberKey: 'lucas-patel',
      memberName: 'Lucas Patel',
      subteam: 'Controls & Java',
      status: 'in',
      enteredAt: ninetyMinAgo,
      leftAt: null,
      method: 'PIN',
      updatedAt: ninetyMinAgo,
    },
    [`${today}_jordan-rivera`]: {
      id: `${today}_jordan-rivera`,
      date: today,
      memberKey: 'jordan-rivera',
      memberName: 'Jordan Rivera',
      subteam: 'CAD & Prototyping',
      status: 'left',
      enteredAt: twoHoursAgo,
      leftAt: now - 25 * 60 * 1000,
      method: 'QR',
      updatedAt: now - 25 * 60 * 1000,
    },
  };

  // Seed two recent scheduled meetings prior to today so stats & history views show multi-day totals in Demo Mode
  const priorMeetings: string[] = [];
  let cursor = today;
  for (let i = 0; i < 21 && priorMeetings.length < 2; i++) {
    cursor = shiftDateKey(cursor, -1);
    if (isMeetingDay(cursor)) {
      priorMeetings.push(cursor);
    }
  }
  const pastSeeds: Array<{
    date: string;
    memberKey: string;
    memberName: string;
    subteam: string;
    inOffsetMins: number;
    outOffsetMins: number;
    method: VerificationMethod;
  }> = [
    ...(priorMeetings[0]
      ? [
          {
            date: priorMeetings[0],
            memberKey: 'bob-stone',
            memberName: 'Bob Stone',
            subteam: 'Mechanical',
            inOffsetMins: 3,
            outOffsetMins: 130,
            method: 'QR' as const,
          },
          {
            date: priorMeetings[0],
            memberKey: 'lucas-patel',
            memberName: 'Lucas Patel',
            subteam: 'Controls & Java',
            inOffsetMins: 10,
            outOffsetMins: 120,
            method: 'PIN' as const,
          },
          {
            date: priorMeetings[0],
            memberKey: 'jordan-rivera',
            memberName: 'Jordan Rivera',
            subteam: 'CAD & Prototyping',
            inOffsetMins: 0,
            outOffsetMins: 135,
            method: 'QR' as const,
          },
          {
            date: priorMeetings[0],
            memberKey: 'avery-kim',
            memberName: 'Avery Kim',
            subteam: 'Electrical',
            inOffsetMins: 15,
            outOffsetMins: 110,
            method: 'PIN' as const,
          },
        ]
      : []),
    ...(priorMeetings[1]
      ? [
          {
            date: priorMeetings[1],
            memberKey: 'bob-stone',
            memberName: 'Bob Stone',
            subteam: 'Mechanical',
            inOffsetMins: 5,
            outOffsetMins: 125,
            method: 'PIN' as const,
          },
          {
            date: priorMeetings[1],
            memberKey: 'jordan-rivera',
            memberName: 'Jordan Rivera',
            subteam: 'CAD & Prototyping',
            inOffsetMins: 8,
            outOffsetMins: 135,
            method: 'QR' as const,
          },
          {
            date: priorMeetings[1],
            memberKey: 'sofia-alvarez',
            memberName: 'Sofia Alvarez',
            subteam: 'Strategy & Scouting',
            inOffsetMins: 12,
            outOffsetMins: 105,
            method: 'QR' as const,
          },
        ]
      : []),
  ];

  for (const item of pastSeeds) {
    const win = getMeetingWindow(item.date);
    const enteredAt = win.startMs + item.inOffsetMins * 60 * 1000;
    const leftAt = Math.min(win.endMs, win.startMs + item.outOffsetMins * 60 * 1000);
    const docId = `${item.date}_${item.memberKey}`;
    attendance[docId] = {
      id: docId,
      date: item.date,
      memberKey: item.memberKey,
      memberName: item.memberName,
      subteam: item.subteam,
      status: 'left',
      enteredAt,
      leftAt,
      method: item.method,
      updatedAt: leftAt,
    };
  }

  const absences: AbsenceRecord[] = [
    {
      id: 'seed-abs-1',
      date: today,
      memberKey: 'noah-williams',
      memberName: 'Noah Williams',
      subteam: 'Drive Team',
      reason: 'Unexcused: Working on homework or other projects in lieu of attending assigned meeting',
      note: 'AP Physics lab after school',
      createdAt: now - 3600000,
    },
    {
      id: 'seed-abs-2',
      date: nextMeeting,
      memberKey: 'bob-stone',
      memberName: 'Bob Stone',
      subteam: 'Mechanical',
      reason: 'Excused: Family commitments (pre-arranged family travel or obligations)',
      note: 'Family dinner out of town',
      createdAt: now - 1800000,
    },
  ];

  return {
    members,
    dailyCodes,
    attendance,
    absences,
    demoAdmin: null,
  };
}

function readDemoStore(): DemoStore {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) {
      const seed = createSeedDemoStore();
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    return JSON.parse(raw) as DemoStore;
  } catch {
    return createSeedDemoStore();
  }
}

function writeDemoStore(store: DemoStore): void {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(store));
  window.dispatchEvent(new CustomEvent(DEMO_EVENT));
}

function subscribeDemo(listener: () => void): () => void {
  const onLocal = () => listener();
  const onStorage = (e: StorageEvent) => {
    if (e.key === DEMO_STORAGE_KEY) listener();
  };
  window.addEventListener(DEMO_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(DEMO_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
  };
}

// ============================================================================
// Device Verification Cache (lets checked-in members check out smoothly)
// ============================================================================
interface VerifiedSession {
  date: string;
  method: 'QR' | 'PIN';
  code: string;
}

export function getCachedVerification(dateKey: string): VerifiedSession | null {
  try {
    const raw = sessionStorage.getItem(VERIFIED_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VerifiedSession;
    return parsed.date === dateKey ? parsed : null;
  } catch {
    return null;
  }
}

function cacheVerification(session: VerifiedSession): void {
  try {
    sessionStorage.setItem(VERIFIED_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

// ============================================================================
// Auth Helpers
// ============================================================================
async function verifyFirebaseAdmin(user: User): Promise<AdminUser> {
  if (!db || !user.email) {
    throw new Error('Signed-in account does not have an email address.');
  }
  const emailLower = user.email.trim().toLowerCase();
  const adminSnap = await getDoc(doc(db, 'admins', emailLower));
  if (!adminSnap.exists()) {
    if (auth) await signOut(auth);
    throw new Error(
      `Access denied: ${user.email} is not registered in the admins collection.`
    );
  }
  const data = adminSnap.data();
  return {
    uid: user.uid,
    email: user.email,
    displayName:
      (typeof data.displayName === 'string' && data.displayName) ||
      user.displayName ||
      user.email.split('@')[0],
    isDemo: false,
  };
}

export function subscribeAuth(cb: (admin: AdminUser | null, loading: boolean) => void): () => void {
  if (!isFirebaseConfigured || !auth) {
    const emit = () => cb(readDemoStore().demoAdmin, false);
    emit();
    return subscribeDemo(emit);
  }

  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      cb(null, false);
      return;
    }
    try {
      const verified = await verifyFirebaseAdmin(user);
      cb(verified, false);
    } catch {
      cb(null, false);
    }
  });
}

function mapAuthErrorMessage(err: unknown, fallback: string): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. If you haven’t set a password yet, switch to "First-Time Setup" above or use "Forgot password?" below.';
    case 'auth/email-already-in-use':
      return 'An account already exists for this email. Use "Sign In" or "Forgot password?" instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This admin account has been disabled. Contact a team lead.';
    default:
      return err instanceof Error ? err.message : fallback;
  }
}

export async function signInWithEmail(email: string, password: string): Promise<AdminUser> {
  if (!isFirebaseConfigured || !auth) {
    const store = readDemoStore();
    const admin: AdminUser = {
      uid: 'demo-admin',
      email: email.trim() || 'mentor@team10079.org',
      displayName: (email.split('@')[0] || 'Coach Rivera').replace(/[._-]+/g, ' '),
      isDemo: true,
    };
    store.demoAdmin = admin;
    writeDemoStore(store);
    return admin;
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    return await verifyFirebaseAdmin(cred.user);
  } catch (err: unknown) {
    throw new Error(mapAuthErrorMessage(err, 'Sign-in failed. Check your credentials.'));
  }
}

export async function setupAdminPassword(email: string, password: string): Promise<AdminUser> {
  const cleanEmail = email.trim();
  const emailLower = cleanEmail.toLowerCase();
  if (!cleanEmail) {
    throw new Error('Please enter your admin email address.');
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  if (!isFirebaseConfigured || !auth || !db) {
    const store = readDemoStore();
    const admin: AdminUser = {
      uid: 'demo-admin',
      email: cleanEmail,
      displayName: (cleanEmail.split('@')[0] || 'Admin').replace(/[._-]+/g, ' '),
      isDemo: true,
    };
    store.demoAdmin = admin;
    writeDemoStore(store);
    return admin;
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    try {
      const adminSnap = await getDoc(doc(db, 'admins', emailLower));
      if (!adminSnap.exists()) {
        try {
          await deleteUser(cred.user);
        } catch {
          await signOut(auth);
        }
        throw new Error(
          `Access denied: ${cleanEmail} is not registered in the admins collection.`
        );
      }
      return await verifyFirebaseAdmin(cred.user);
    } catch (innerErr: unknown) {
      if (auth.currentUser && auth.currentUser.uid === cred.user.uid) {
        const snapCheck = await getDoc(doc(db, 'admins', emailLower)).catch(() => null);
        if (!snapCheck || !snapCheck.exists()) {
          await deleteUser(cred.user).catch(() => signOut(auth!));
        }
      }
      throw innerErr;
    }
  } catch (err: unknown) {
    throw new Error(mapAuthErrorMessage(err, 'Unable to set up admin password.'));
  }
}

export const PASSWORD_RESET_COOLDOWN_MS = 5 * 60 * 1000;
const PASSWORD_RESET_COOLDOWN_KEY = 'frc10079_password_reset_cooldown_v1';
const PASSWORD_RESET_MAX_BURST = 2;

interface PasswordResetCooldownStore {
  byEmail: Record<string, number>;
  recentTimestamps: number[];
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

function readPasswordResetCooldownStore(now: number = Date.now()): PasswordResetCooldownStore {
  try {
    const raw = localStorage.getItem(PASSWORD_RESET_COOLDOWN_KEY);
    if (!raw) return { byEmail: {}, recentTimestamps: [] };
    const parsed = JSON.parse(raw) as Partial<PasswordResetCooldownStore>;
    const cleanByEmail: Record<string, number> = {};
    if (parsed.byEmail && typeof parsed.byEmail === 'object') {
      for (const [k, exp] of Object.entries(parsed.byEmail)) {
        if (typeof exp === 'number' && Number.isFinite(exp) && exp > now) {
          cleanByEmail[k] = exp;
        }
      }
    }
    const recentTimestamps = Array.isArray(parsed.recentTimestamps)
      ? parsed.recentTimestamps
          .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && now - ts < PASSWORD_RESET_COOLDOWN_MS)
          .sort((a, b) => a - b)
      : [];
    return { byEmail: cleanByEmail, recentTimestamps };
  } catch {
    return { byEmail: {}, recentTimestamps: [] };
  }
}

function writePasswordResetCooldownStore(store: PasswordResetCooldownStore): void {
  try {
    localStorage.setItem(PASSWORD_RESET_COOLDOWN_KEY, JSON.stringify(store));
  } catch {
    // ignore storage restrictions
  }
}

function recordPasswordResetCooldown(
  email: string,
  expiresAt: number = Date.now() + PASSWORD_RESET_COOLDOWN_MS,
  recordBurstTimestamp: boolean = true
): void {
  const now = Date.now();
  const store = readPasswordResetCooldownStore(now);
  const key = canonicalizeEmailForCooldown(email);
  if (key) {
    store.byEmail[key] = Math.max(store.byEmail[key] ?? 0, expiresAt);
  }
  if (recordBurstTimestamp) {
    store.recentTimestamps.push(now);
  }
  writePasswordResetCooldownStore(store);
}

export function formatPasswordResetWait(remainingMs: number): string {
  const totalSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs}s`;
  if (secs === 0) return `${mins}m`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function getPasswordResetCooldownRemainingMs(
  email: string,
  now: number = Date.now()
): number {
  const store = readPasswordResetCooldownStore(now);
  const key = canonicalizeEmailForCooldown(email);
  const emailRemaining = key ? Math.max(0, (store.byEmail[key] ?? 0) - now) : 0;
  const burstRemaining =
    store.recentTimestamps.length >= PASSWORD_RESET_MAX_BURST
      ? Math.max(0, store.recentTimestamps[0] + PASSWORD_RESET_COOLDOWN_MS - now)
      : 0;
  return Math.max(emailRemaining, burstRemaining);
}

export async function sendAdminPasswordReset(
  email: string
): Promise<{ cooldownMs: number; expiresAt: number }> {
  const cleanEmail = email.trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid admin email address.');
  }

  const now = Date.now();
  const remainingMs = getPasswordResetCooldownRemainingMs(cleanEmail, now);
  if (remainingMs > 0) {
    throw new Error(
      `A password reset email was already requested recently. Please wait ${formatPasswordResetWait(remainingMs)} before trying again.`
    );
  }

  if (!isFirebaseConfigured || !auth) {
    const expiresAt = now + PASSWORD_RESET_COOLDOWN_MS;
    recordPasswordResetCooldown(cleanEmail, expiresAt);
    return { cooldownMs: PASSWORD_RESET_COOLDOWN_MS, expiresAt };
  }

  try {
    const response = await fetch('/api/password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail }),
    });
    const data = (await response.json().catch(() => null)) as
      | {
          ok?: boolean;
          cooldownMs?: number;
          expiresAt?: number;
          retryAfterSeconds?: number;
          reason?: string;
          error?: string;
        }
      | null;

    if (response.status === 429) {
      const expiresAt =
        typeof data?.expiresAt === 'number'
          ? data.expiresAt
          : Date.now() +
            (typeof data?.retryAfterSeconds === 'number'
              ? data.retryAfterSeconds * 1000
              : PASSWORD_RESET_COOLDOWN_MS);
      recordPasswordResetCooldown(cleanEmail, expiresAt, false);
      throw new Error(
        data?.error ||
          `Please wait ${formatPasswordResetWait(Math.max(1000, expiresAt - Date.now()))} before requesting another reset email.`
      );
    }

    if (response.ok && data?.ok) {
      const expiresAt =
        typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + PASSWORD_RESET_COOLDOWN_MS;
      recordPasswordResetCooldown(cleanEmail, expiresAt);
      return {
        cooldownMs: data.cooldownMs ?? PASSWORD_RESET_COOLDOWN_MS,
        expiresAt,
      };
    }

    const shouldFallbackToClientSdk =
      response.status === 404 ||
      response.status === 405 ||
      (response.status === 503 && data?.reason === 'api_key_not_configured');

    if (!shouldFallbackToClientSdk) {
      throw new Error(data?.error || 'Unable to send password reset email.');
    }
  } catch (err: unknown) {
    // Re-throw real server errors / cooldown blocks; only fall back if /api route is absent
    if (
      err instanceof Error &&
      !err.message.toLowerCase().includes('failed to fetch') &&
      !err.message.toLowerCase().includes('networkerror')
    ) {
      throw err;
    }
  }

  try {
    await sendPasswordResetEmail(auth, cleanEmail);
    const expiresAt = Date.now() + PASSWORD_RESET_COOLDOWN_MS;
    recordPasswordResetCooldown(cleanEmail, expiresAt);
    return { cooldownMs: PASSWORD_RESET_COOLDOWN_MS, expiresAt };
  } catch (err: unknown) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'auth/too-many-requests') {
      recordPasswordResetCooldown(cleanEmail, Date.now() + PASSWORD_RESET_COOLDOWN_MS, false);
    }
    throw new Error(mapAuthErrorMessage(err, 'Unable to send password reset email.'));
  }
}

export async function signInWithGoogle(): Promise<AdminUser> {
  if (!isFirebaseConfigured || !auth || !googleProvider) {
    const store = readDemoStore();
    const admin: AdminUser = {
      uid: 'demo-google-admin',
      email: 'coach@team10079.org',
      displayName: 'Coach Rivera',
      isDemo: true,
    };
    store.demoAdmin = admin;
    writeDemoStore(store);
    return admin;
  }

  const cred = await signInWithPopup(auth, googleProvider);
  return verifyFirebaseAdmin(cred.user);
}

export async function signInDemoAdmin(): Promise<AdminUser> {
  const store = readDemoStore();
  const admin: AdminUser = {
    uid: 'demo-admin',
    email: 'mentor@team10079.org',
    displayName: 'Coach Rivera',
    isDemo: true,
  };
  store.demoAdmin = admin;
  writeDemoStore(store);
  return admin;
}

export async function signOutAdmin(): Promise<void> {
  if (!isFirebaseConfigured || !auth) {
    const store = readDemoStore();
    store.demoAdmin = null;
    writeDemoStore(store);
    return;
  }
  await signOut(auth);
}

// ============================================================================
// Daily QR & 6-Digit PIN (Auto-resets every day)
// ============================================================================
export async function ensureDailyCode(dateKey: string, adminEmail: string): Promise<DailyCode> {
  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    if (store.dailyCodes[dateKey]) {
      return store.dailyCodes[dateKey];
    }
    const now = Date.now();
    const created: DailyCode = {
      date: dateKey,
      pin: generateSixDigitPin(),
      qrToken: generateQrToken(),
      createdAt: now,
      rotatedAt: now,
      rotatedBy: adminEmail,
    };
    store.dailyCodes[dateKey] = created;
    writeDemoStore(store);
    return created;
  }

  const ref = doc(db, 'dailyCodes', dateKey);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    return existing.data() as DailyCode;
  }

  const now = Date.now();
  const created: DailyCode = {
    date: dateKey,
    pin: generateSixDigitPin(),
    qrToken: generateQrToken(),
    createdAt: now,
    rotatedAt: now,
    rotatedBy: adminEmail,
  };
  await setDoc(ref, created);
  return created;
}

export async function rotateDailyCode(dateKey: string, adminEmail: string): Promise<DailyCode> {
  const now = Date.now();
  const nextCode: DailyCode = {
    date: dateKey,
    pin: generateSixDigitPin(),
    qrToken: generateQrToken(),
    createdAt: now,
    rotatedAt: now,
    rotatedBy: adminEmail,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    const prev = store.dailyCodes[dateKey];
    store.dailyCodes[dateKey] = {
      ...nextCode,
      createdAt: prev?.createdAt ?? now,
    };
    writeDemoStore(store);
    return store.dailyCodes[dateKey];
  }

  await setDoc(doc(db, 'dailyCodes', dateKey), nextCode);
  return nextCode;
}

export function subscribeDailyCode(
  dateKey: string,
  cb: (code: DailyCode | null) => void
): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => cb(readDemoStore().dailyCodes[dateKey] ?? null);
    emit();
    return subscribeDemo(emit);
  }

  return onSnapshot(doc(db, 'dailyCodes', dateKey), (snap) => {
    cb(snap.exists() ? (snap.data() as DailyCode) : null);
  });
}

// ============================================================================
// Team Roster
// ============================================================================
export function subscribeMembers(cb: (members: TeamMember[]) => void): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const list = [...readDemoStore().members].sort((a, b) => a.name.localeCompare(b.name));
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  const q = query(collection(db, 'members'), orderBy('name', 'asc'));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<TeamMember, 'id'>),
    }));
    cb(list);
  });
}

export async function addMember(name: string, subteam: string = ''): Promise<void> {
  const cleanName = name.trim().replace(/\s+/g, ' ');
  const cleanSubteam = subteam.trim();
  if (!cleanName) throw new Error('Member name is required.');
  const id = slugifyMemberKey(cleanName);
  const member: TeamMember = {
    id,
    name: cleanName,
    subteam: cleanSubteam,
    createdAt: Date.now(),
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    const idx = store.members.findIndex((m) => m.id === id);
    if (idx >= 0) {
      store.members[idx] = member;
    } else {
      store.members.push(member);
    }
    writeDemoStore(store);
    return;
  }

  await setDoc(doc(db, 'members', id), {
    name: member.name,
    subteam: member.subteam,
    createdAt: member.createdAt,
  });
}

export async function resetMemberDeviceLock(
  member: Pick<TeamMember, 'id' | 'deviceLockResetBefore'>
): Promise<number> {
  const memberId = member.id.trim();
  if (!memberId) {
    throw new Error('Member ID is required to reset a device lock.');
  }
  const previousReset =
    typeof member.deviceLockResetBefore === 'number' &&
    Number.isFinite(member.deviceLockResetBefore)
      ? member.deviceLockResetBefore
      : 0;
  const resetBefore = Math.max(Date.now(), previousReset + 1000);

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    const idx = store.members.findIndex((m) => m.id === memberId);
    if (idx < 0) {
      throw new Error('Member not found on roster.');
    }
    store.members[idx] = {
      ...store.members[idx],
      deviceLockResetBefore: resetBefore,
    };
    writeDemoStore(store);
    return resetBefore;
  }

  await updateDoc(doc(db, 'members', memberId), {
    deviceLockResetBefore: resetBefore,
  });
  return resetBefore;
}

export async function removeMember(memberId: string): Promise<void> {
  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.members = store.members.filter((m) => m.id !== memberId);
    writeDemoStore(store);
    return;
  }
  await deleteDoc(doc(db, 'members', memberId));
}

// ============================================================================
// Site-Wide Meeting Schedule Settings
// ============================================================================
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_PATTERN = /^\d{1,2}:\d{2}$/;

function sanitizeNoSchoolRanges(raw?: DateRangeOverride[]): DateRangeOverride[] {
  if (!Array.isArray(raw)) return [];
  const clean: DateRangeOverride[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const startDate = typeof item.startDate === 'string' ? item.startDate.trim() : '';
    const endDate = typeof item.endDate === 'string' ? item.endDate.trim() : '';
    if (!DATE_KEY_PATTERN.test(startDate) || !DATE_KEY_PATTERN.test(endDate) || startDate > endDate) {
      continue;
    }
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : '';
    clean.push(label ? { startDate, endDate, label } : { startDate, endDate });
  }
  return clean;
}

function sanitizeSchedulePhases(raw?: SchedulePhase[]): SchedulePhase[] {
  if (!Array.isArray(raw)) return [];
  const clean: SchedulePhase[] = [];
  for (const phase of raw) {
    if (!phase || typeof phase !== 'object') continue;
    const effectiveFrom = typeof phase.effectiveFrom === 'string' ? phase.effectiveFrom.trim() : '';
    if (!DATE_KEY_PATTERN.test(effectiveFrom)) continue;
    const meetingDays = normalizeMeetingDays(phase.meetingDays);
    const weekdayTimes: Record<string, WeekdayTimeOverride> = {};
    if (phase.weekdayTimes && typeof phase.weekdayTimes === 'object') {
      for (const [k, wt] of Object.entries(phase.weekdayTimes)) {
        const dayNum = Number(k);
        if (!Number.isInteger(dayNum) || dayNum < 0 || dayNum > 6 || !wt) continue;
        if (typeof wt.startTime !== 'string' || !HHMM_PATTERN.test(wt.startTime)) continue;
        const entry: WeekdayTimeOverride = { startTime: wt.startTime.trim() };
        if (typeof wt.endTime === 'string' && HHMM_PATTERN.test(wt.endTime)) {
          entry.endTime = wt.endTime.trim();
        }
        if (typeof wt.forceSignOutTime === 'string' && HHMM_PATTERN.test(wt.forceSignOutTime)) {
          entry.forceSignOutTime = wt.forceSignOutTime.trim();
        }
        weekdayTimes[String(dayNum)] = entry;
      }
    }
    clean.push(
      Object.keys(weekdayTimes).length > 0
        ? { effectiveFrom, meetingDays, weekdayTimes }
        : { effectiveFrom, meetingDays }
    );
  }
  return clean.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
}

function sanitizeDateOverrides(raw?: DateScheduleOverride[]): DateScheduleOverride[] {
  if (!Array.isArray(raw)) return [];
  const clean: DateScheduleOverride[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const date = typeof item.date === 'string' ? item.date.trim() : '';
    if (!DATE_KEY_PATTERN.test(date)) continue;
    const entry: DateScheduleOverride = {
      date,
      isMeeting: Boolean(item.isMeeting),
    };
    if (typeof item.label === 'string' && item.label.trim()) {
      entry.label = item.label.trim();
    }
    if (entry.isMeeting) {
      if (typeof item.startTime === 'string' && HHMM_PATTERN.test(item.startTime)) {
        entry.startTime = item.startTime.trim();
      }
      if (typeof item.endTime === 'string' && HHMM_PATTERN.test(item.endTime)) {
        entry.endTime = item.endTime.trim();
      }
      if (typeof item.forceSignOutTime === 'string' && HHMM_PATTERN.test(item.forceSignOutTime)) {
        entry.forceSignOutTime = item.forceSignOutTime.trim();
      }
    }
    clean.push(entry);
  }
  return clean.sort((a, b) => a.date.localeCompare(b.date));
}

function normalizeSchedule(raw?: Partial<MeetingSchedule> | null): MeetingSchedule {
  if (!raw) return { ...DEFAULT_MEETING_SCHEDULE };
  const hasCalendarRules =
    raw.noSchoolRanges !== undefined ||
    raw.schedulePhases !== undefined ||
    raw.dateOverrides !== undefined;

  const policyVersion =
    typeof raw.forceSignOutPolicyVersion === 'number' ? raw.forceSignOutPolicyVersion : 1;
  const rawForce =
    typeof raw.forceSignOutTime === 'string' && HHMM_PATTERN.test(raw.forceSignOutTime)
      ? raw.forceSignOutTime
      : DEFAULT_MEETING_SCHEDULE.forceSignOutTime;
  const forceSignOutTime =
    policyVersion < 2 && rawForce === '18:00'
      ? DEFAULT_MEETING_SCHEDULE.forceSignOutTime
      : rawForce;

  const rawDateOverrides = hasCalendarRules
    ? sanitizeDateOverrides(raw.dateOverrides)
    : [...(DEFAULT_MEETING_SCHEDULE.dateOverrides ?? [])];
  const dateOverrides =
    policyVersion < 2
      ? rawDateOverrides.map((entry) =>
          entry.date === '2027-01-09' && entry.forceSignOutTime === '17:30'
            ? { ...entry, forceSignOutTime: '23:59' }
            : entry
        )
      : rawDateOverrides;

  return {
    meetingDays: normalizeMeetingDays(raw.meetingDays),
    startTime:
      typeof raw.startTime === 'string' && HHMM_PATTERN.test(raw.startTime)
        ? raw.startTime
        : DEFAULT_MEETING_SCHEDULE.startTime,
    endTime:
      typeof raw.endTime === 'string' && HHMM_PATTERN.test(raw.endTime)
        ? raw.endTime
        : DEFAULT_MEETING_SCHEDULE.endTime,
    forceSignOutTime,
    forceSignOutPolicyVersion: 2,
    openAllDayOverride: Boolean(raw.openAllDayOverride),
    noSchoolRanges: hasCalendarRules
      ? sanitizeNoSchoolRanges(raw.noSchoolRanges)
      : [...(DEFAULT_MEETING_SCHEDULE.noSchoolRanges ?? [])],
    schedulePhases: hasCalendarRules
      ? sanitizeSchedulePhases(raw.schedulePhases)
      : [...(DEFAULT_MEETING_SCHEDULE.schedulePhases ?? [])],
    dateOverrides,
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export function subscribeSchedule(cb: (schedule: MeetingSchedule) => void): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => cb(normalizeSchedule(readDemoStore().schedule));
    emit();
    return subscribeDemo(emit);
  }

  return onSnapshot(
    doc(db, 'settings', 'schedule'),
    (snap) => {
      cb(snap.exists() ? normalizeSchedule(snap.data() as Partial<MeetingSchedule>) : { ...DEFAULT_MEETING_SCHEDULE });
    },
    () => {
      cb({ ...DEFAULT_MEETING_SCHEDULE });
    }
  );
}

export async function saveSchedule(
  input: MeetingSchedule,
  adminEmail: string
): Promise<MeetingSchedule> {
  const days = Array.from(
    new Set((input.meetingDays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);

  if (days.length === 0) {
    throw new Error('Select at least one meeting day.');
  }

  const startMin = timeToMinutes(input.startTime);
  const endMin = timeToMinutes(input.endTime);
  const forceMin = timeToMinutes(input.forceSignOutTime);

  if (startMin >= endMin) {
    throw new Error('Meeting end time must be after check-in start time.');
  }
  if (forceMin < endMin) {
    throw new Error('Auto force sign-out time cannot be earlier than the meeting end time.');
  }

  const nextSchedule: MeetingSchedule = {
    meetingDays: days,
    startTime: input.startTime,
    endTime: input.endTime,
    forceSignOutTime: input.forceSignOutTime,
    forceSignOutPolicyVersion: input.forceSignOutPolicyVersion ?? 2,
    openAllDayOverride: Boolean(input.openAllDayOverride),
    noSchoolRanges: sanitizeNoSchoolRanges(
      input.noSchoolRanges ?? DEFAULT_MEETING_SCHEDULE.noSchoolRanges
    ),
    schedulePhases: sanitizeSchedulePhases(
      input.schedulePhases ?? DEFAULT_MEETING_SCHEDULE.schedulePhases
    ),
    dateOverrides: sanitizeDateOverrides(
      input.dateOverrides ?? DEFAULT_MEETING_SCHEDULE.dateOverrides
    ),
    updatedAt: Date.now(),
    updatedBy: adminEmail,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.schedule = nextSchedule;
    writeDemoStore(store);
    return nextSchedule;
  }

  await setDoc(doc(db, 'settings', 'schedule'), nextSchedule);
  return nextSchedule;
}

// ============================================================================
// Email Notification Settings & Mass Absence Digest
// ============================================================================
export const DEFAULT_EMAIL_SETTINGS: EmailNotificationSettings = {
  mode: 'digest',
  testMode: false,
  testModeOnlyMe: true,
};

function normalizeEmailSettings(
  raw?: Partial<EmailNotificationSettings> | null
): EmailNotificationSettings {
  if (!raw) return { ...DEFAULT_EMAIL_SETTINGS };
  const mode: AbsenceEmailMode = raw.mode === 'individual' ? 'individual' : 'digest';
  return {
    mode,
    testMode: Boolean(raw.testMode),
    testModeOnlyMe: raw.testModeOnlyMe === undefined ? true : Boolean(raw.testModeOnlyMe),
    updatedAt: raw.updatedAt,
    updatedBy: raw.updatedBy,
  };
}

export function subscribeEmailSettings(
  cb: (settings: EmailNotificationSettings) => void
): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => cb(normalizeEmailSettings(readDemoStore().emailSettings));
    emit();
    return subscribeDemo(emit);
  }

  return onSnapshot(
    doc(db, 'settings', 'emailNotifications'),
    (snap) => {
      cb(
        snap.exists()
          ? normalizeEmailSettings(snap.data() as Partial<EmailNotificationSettings>)
          : { ...DEFAULT_EMAIL_SETTINGS }
      );
    },
    () => {
      cb({ ...DEFAULT_EMAIL_SETTINGS });
    }
  );
}

export async function saveEmailSettings(
  input: Pick<EmailNotificationSettings, 'mode' | 'testMode' | 'testModeOnlyMe'>,
  adminEmail: string
): Promise<EmailNotificationSettings> {
  const nextSettings: EmailNotificationSettings = {
    mode: input.mode === 'individual' ? 'individual' : 'digest',
    testMode: Boolean(input.testMode),
    testModeOnlyMe: Boolean(input.testModeOnlyMe),
    updatedAt: Date.now(),
    updatedBy: adminEmail,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.emailSettings = nextSettings;
    writeDemoStore(store);
    return nextSettings;
  }

  await setDoc(doc(db, 'settings', 'emailNotifications'), nextSettings);
  return nextSettings;
}

export interface AbsenceDigestResult {
  sent: boolean;
  mode?: string;
  date?: string;
  count?: number;
  recipients?: string[];
  testMode?: boolean;
  reason?: string;
  error?: string;
}

export async function sendAbsenceDigestEmail(dateKey: string): Promise<AbsenceDigestResult> {
  if (!isFirebaseConfigured) {
    return {
      sent: false,
      reason: 'demo_mode',
      error: 'Connect Firebase and Vercel SMTP credentials to send live emails.',
    };
  }

  const currentUser = auth?.currentUser;
  if (!currentUser) {
    return {
      sent: false,
      reason: 'unauthenticated',
      error: 'You must be signed in as an admin to send mass absence emails.',
    };
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch('/api/notify-absence', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      type: 'digest',
      date: dateKey,
    }),
  });

  const data = (await response.json().catch(() => null)) as AbsenceDigestResult | null;
  if (!response.ok) {
    return {
      sent: false,
      error: data?.error || `Failed to send mass email (${response.status}).`,
    };
  }
  return data ?? { sent: false, reason: 'unknown' };
}

// ============================================================================
// Attendance (Entering & Leaving Building + Auto Force Sign-Out)
// ============================================================================
export function normalizeAttendanceRecord(
  record: AttendanceRecord,
  nowMs: number = Date.now(),
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): AttendanceRecord {
  if (record.status !== 'in') {
    if (record.forceSignedOut && !isForceSignOutFlagDate(record.date)) {
      return {
        ...record,
        forceSignedOut: false,
      };
    }
    return record;
  }
  const { endMs, forceSignOutMs } = getMeetingWindow(record.date, schedule);
  if (nowMs >= forceSignOutMs) {
    return {
      ...record,
      status: 'left',
      leftAt: endMs,
      forceSignedOut: isForceSignOutFlagDate(record.date),
    };
  }
  return record;
}

export async function autoForceSignOutExpired(
  dateKey: string,
  rawRecords: AttendanceRecord[],
  nowMs: number = Date.now(),
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): Promise<number> {
  const { endMs, forceSignOutMs } = getMeetingWindow(dateKey, schedule);
  if (nowMs < forceSignOutMs) return 0;

  const expired = rawRecords.filter((r) => r.status === 'in' && r.date === dateKey);
  if (expired.length === 0) return 0;

  const updatedAt = Date.now();
  const shouldFlagForced = isForceSignOutFlagDate(dateKey);

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    let changed = false;
    for (const rec of expired) {
      const current = store.attendance[rec.id];
      if (current && current.status === 'in') {
        store.attendance[rec.id] = {
          ...current,
          status: 'left',
          leftAt: endMs,
          forceSignedOut: shouldFlagForced,
          updatedAt,
        };
        changed = true;
      }
    }
    if (changed) writeDemoStore(store);
    return expired.length;
  }

  const batch = writeBatch(db);
  for (const rec of expired) {
    batch.set(
      doc(db, 'attendance', rec.id),
      {
        status: 'left',
        leftAt: endMs,
        forceSignedOut: shouldFlagForced,
        updatedAt,
      },
      { merge: true }
    );
  }
  await batch.commit();
  triggerSheetsSyncInBackground();
  return expired.length;
}

export function subscribeAttendanceForDate(
  dateKey: string,
  cb: (records: AttendanceRecord[]) => void
): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const store = readDemoStore();
      const list = Object.values(store.attendance)
        .filter((r) => r.date === dateKey)
        .sort((a, b) => b.updatedAt - a.updatedAt);
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  const q = query(collection(db, 'attendance'), where('date', '==', dateKey));
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AttendanceRecord, 'id'>),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    cb(list);
  });
}

export function subscribeAttendanceForMember(
  memberKey: string,
  cb: (records: AttendanceRecord[]) => void
): () => void {
  const cleanKey = memberKey.trim();
  if (!cleanKey) {
    cb([]);
    return () => {};
  }

  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const list = Object.values(readDemoStore().attendance)
        .filter((r) => r.memberKey === cleanKey)
        .sort((a, b) => b.date.localeCompare(a.date));
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  const q = query(collection(db, 'attendance'), where('memberKey', '==', cleanKey));
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AttendanceRecord, 'id'>),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
    cb(list);
  });
}

export function subscribeAllAttendance(cb: (records: AttendanceRecord[]) => void): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const list = Object.values(readDemoStore().attendance).sort((a, b) =>
        b.date.localeCompare(a.date)
      );
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  return onSnapshot(collection(db, 'attendance'), (snap) => {
    const list = snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AttendanceRecord, 'id'>),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
    cb(list);
  });
}

function validateDemoCode(
  store: DemoStore,
  dateKey: string,
  method: 'QR' | 'PIN',
  code: string
): void {
  const daily = store.dailyCodes[dateKey];
  if (!daily) {
    throw new Error('No active check-in code has been generated for today yet. Ask an admin to open the Admin Console.');
  }
  const normalized = code.trim();
  if (method === 'PIN') {
    if (normalized !== daily.pin) {
      throw new Error('Incorrect 6-digit daily PIN for today. Check the check-in display at the entrance.');
    }
  } else {
    if (normalized !== daily.qrToken) {
      throw new Error('This QR code is expired or invalid for today. Please scan the current check-in QR code.');
    }
  }
}

export async function verifyDailyPin(
  dateKey: string,
  pin: string,
  memberKey: string = 'pin-check'
): Promise<boolean> {
  const cleanPin = pin.replace(/\D/g, '').slice(0, 6);
  if (cleanPin.length !== 6) return false;

  const cached = getCachedVerification(dateKey);
  if (cached && cached.method === 'PIN' && cached.code === cleanPin) {
    return true;
  }

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    const daily = store.dailyCodes[dateKey];
    return Boolean(daily && cleanPin === daily.pin);
  }

  const now = Date.now();
  const safeMemberKey = memberKey.trim() || 'pin-check';
  const proofId = `${dateKey}_${safeMemberKey}_pincheck_${now}_${generateQrToken().slice(0, 8)}`;

  try {
    await setDoc(doc(db, 'checkInProofs', proofId), {
      date: dateKey,
      memberKey: safeMemberKey,
      method: 'PIN',
      code: cleanPin,
      createdAt: now,
    });
    return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (
      message.includes('permission-denied') ||
      message.includes('Missing or insufficient permissions')
    ) {
      return false;
    }
    throw err;
  }
}

async function hasMemberAbsenceBefore(
  memberKey: string,
  dateKey: string,
  referenceMs: number
): Promise<boolean> {
  if (!isFirebaseConfigured || !db) {
    return readDemoStore().absences.some(
      (a) => a.date === dateKey && a.memberKey === memberKey && a.createdAt <= referenceMs
    );
  }

  const absenceSnap = await getDocs(
    query(collection(db, 'absences'), where('memberKey', '==', memberKey))
  );
  return absenceSnap.docs.some((d) => {
    const data = d.data() as { date?: string; createdAt?: number };
    return (
      data.date === dateKey &&
      (typeof data.createdAt !== 'number' || data.createdAt <= referenceMs)
    );
  });
}

export interface CheckActionInput {
  dateKey: string;
  memberName: string;
  subteam: string;
  method: 'QR' | 'PIN';
  code: string;
  schedule?: MeetingSchedule;
}

function formatNoMeetingMessage(dateKey: string, schedule: MeetingSchedule): string {
  const dayConfig = getMeetingDayConfig(dateKey, schedule);
  const nextMeeting = formatDisplayDate(getNextMeetingDateKey(parseDateKey(dateKey), schedule));
  if (dayConfig.label) {
    return `No meeting scheduled on ${formatShortDate(dateKey)} (${dayConfig.label}). Next meeting: ${nextMeeting}.`;
  }
  const activeDays = Array.from(getActiveWeekdaySetForDate(dateKey, schedule)).sort((a, b) => a - b);
  const daysLong = formatMeetingDays(activeDays, true);
  return `No meeting scheduled on ${formatShortDate(dateKey)}. Regular meetings are on ${daysLong} (next: ${nextMeeting}).`;
}

export async function submitCheckIn(input: CheckActionInput): Promise<AttendanceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const sessionState = getMeetingSessionState(input.dateKey, new Date(Date.now()), schedule);
  const dayConfig = getMeetingDayConfig(input.dateKey, schedule);
  const startLabel = formatTimeHHMM(dayConfig.startTime);
  const endLabel = formatTimeHHMM(dayConfig.endTime);

  if (sessionState === 'no-meeting') {
    throw new Error(formatNoMeetingMessage(input.dateKey, schedule));
  }
  if (sessionState === 'before') {
    throw new Error(`Check-in opens at ${startLabel} for ${formatShortDate(input.dateKey)}.`);
  }
  if (sessionState === 'grace' || sessionState === 'ended') {
    throw new Error(`Today’s meeting ended at ${endLabel}. Check-in is closed.`);
  }

  const cleanName = input.memberName.trim();
  if (!cleanName) throw new Error('Please select or enter your name.');
  const cleanCode = input.code.trim();
  if (!cleanCode) {
    throw new Error(
      input.method === 'QR'
        ? 'Scan today’s check-in QR code before checking in.'
        : 'Enter today’s 6-digit daily PIN before checking in.'
    );
  }

  const memberKey = slugifyMemberKey(cleanName);
  const docId = `${input.dateKey}_${memberKey}`;
  const now = Date.now();

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    validateDemoCode(store, input.dateKey, input.method, cleanCode);

    const existing = store.attendance[docId];
    const hadPriorAbsence = await hasMemberAbsenceBefore(memberKey, input.dateKey, now);
    const record: AttendanceRecord = {
      id: docId,
      date: input.dateKey,
      memberKey,
      memberName: cleanName,
      subteam: input.subteam || existing?.subteam || 'Member',
      status: 'in',
      enteredAt: existing?.enteredAt && existing.status === 'in' ? existing.enteredAt : now,
      leftAt: null,
      method: input.method,
      forceSignedOut: false,
      arrivedLate: Boolean(existing?.arrivedLate || hadPriorAbsence),
      updatedAt: now,
    };
    store.attendance[docId] = record;
    writeDemoStore(store);
    cacheVerification({ date: input.dateKey, method: input.method, code: cleanCode });
    return record;
  }

  const [existingSnap, hadPriorAbsence] = await Promise.all([
    getDoc(doc(db, 'attendance', docId)),
    hasMemberAbsenceBefore(memberKey, input.dateKey, now),
  ]);
  const existingData = existingSnap.exists() ? (existingSnap.data() as AttendanceRecord) : null;
  const proofId = `${input.dateKey}_${memberKey}_${now}_${generateQrToken().slice(0, 8)}`;

  const recordData: Omit<AttendanceRecord, 'id'> & { proofId: string } = {
    date: input.dateKey,
    memberKey,
    memberName: cleanName,
    subteam: input.subteam || existingData?.subteam || 'Member',
    status: 'in',
    enteredAt: existingData?.enteredAt && existingData.status === 'in' ? existingData.enteredAt : now,
    leftAt: null,
    method: input.method,
    forceSignedOut: false,
    ...(existingData?.arrivedLate || hadPriorAbsence ? { arrivedLate: true } : {}),
    updatedAt: now,
    proofId,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'checkInProofs', proofId), {
      date: input.dateKey,
      memberKey,
      method: input.method,
      code: cleanCode,
      createdAt: now,
    });
    batch.set(doc(db, 'attendance', docId), recordData);
    await batch.commit();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('permission-denied') || message.includes('Missing or insufficient permissions')) {
      throw new Error('Invalid QR code or 6-digit PIN for today’s meeting.');
    }
    throw err;
  }

  cacheVerification({ date: input.dateKey, method: input.method, code: cleanCode });
  triggerSheetsSyncInBackground();
  return { id: docId, ...recordData };
}

export async function submitCheckOut(input: {
  dateKey: string;
  memberName: string;
  subteam: string;
  schedule?: MeetingSchedule;
}): Promise<AttendanceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const sessionState = getMeetingSessionState(input.dateKey, new Date(Date.now()), schedule);
  const dayConfig = getMeetingDayConfig(input.dateKey, schedule);
  const startLabel = formatTimeHHMM(dayConfig.startTime);
  const forceLabel = formatTimeHHMM(dayConfig.forceSignOutTime);

  if (sessionState === 'no-meeting') {
    throw new Error(formatNoMeetingMessage(input.dateKey, schedule));
  }
  if (sessionState === 'before') {
    throw new Error(`Check-out is only available after the meeting starts at ${startLabel}.`);
  }
  if (sessionState === 'ended') {
    throw new Error(
      `Check-out closed at ${forceLabel}. Anyone still signed in was automatically force signed out.`
    );
  }

  const cleanName = input.memberName.trim();
  if (!cleanName) throw new Error('Please select or enter your name.');

  const memberKey = slugifyMemberKey(cleanName);
  const docId = `${input.dateKey}_${memberKey}`;
  const now = Date.now();
  const { endMs } = getMeetingWindow(input.dateKey, schedule);
  const leftAt = Math.min(now, endMs);
  const actualLeftAt = now >= endMs + LATE_CHECKOUT_RECORD_THRESHOLD_MS ? now : null;

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    const existing = store.attendance[docId];
    if (!existing || existing.status !== 'in') {
      throw new Error('You need to check in first before checking out.');
    }

    const record: AttendanceRecord = {
      ...existing,
      status: 'left',
      leftAt,
      actualLeftAt,
      forceSignedOut: false,
      updatedAt: now,
    };
    store.attendance[docId] = record;
    writeDemoStore(store);
    return record;
  }

  const existingSnap = await getDoc(doc(db, 'attendance', docId));
  const existingData = existingSnap.exists()
    ? (existingSnap.data() as AttendanceRecord & { proofId?: string })
    : null;

  if (!existingData || existingData.status !== 'in') {
    throw new Error('You need to check in first before checking out.');
  }

  const recordData: Omit<AttendanceRecord, 'id'> & { proofId?: string } = {
    date: existingData.date || input.dateKey,
    memberKey: existingData.memberKey || memberKey,
    memberName: existingData.memberName || cleanName,
    subteam: existingData.subteam || input.subteam || 'Member',
    status: 'left',
    enteredAt: existingData.enteredAt ?? leftAt,
    leftAt,
    ...(actualLeftAt !== null ? { actualLeftAt } : { actualLeftAt: null }),
    method: existingData.method ?? 'PIN',
    forceSignedOut: false,
    ...(existingData.arrivedLate ? { arrivedLate: true } : {}),
    updatedAt: now,
    ...(typeof existingData.proofId === 'string' && existingData.proofId
      ? { proofId: existingData.proofId }
      : {}),
  };

  await setDoc(doc(db, 'attendance', docId), recordData);
  triggerSheetsSyncInBackground();
  return { id: docId, ...recordData };
}

export async function adminCheckOutMember(
  dateKey: string,
  record: AttendanceRecord,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): Promise<void> {
  const now = Date.now();
  const { endMs } = getMeetingWindow(dateKey, schedule);
  const leftAt = Math.min(now, endMs);
  const docId = `${dateKey}_${record.memberKey}`;

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    if (store.attendance[docId]) {
      store.attendance[docId] = {
        ...store.attendance[docId],
        status: 'left',
        leftAt,
        actualLeftAt: null,
        forceSignedOut: false,
        updatedAt: now,
      };
      writeDemoStore(store);
    }
    return;
  }

  await setDoc(
    doc(db, 'attendance', docId),
    {
      ...record,
      status: 'left',
      leftAt,
      actualLeftAt: null,
      forceSignedOut: false,
      updatedAt: now,
    },
    { merge: true }
  );
  triggerSheetsSyncInBackground();
}

export async function adminUpdateAttendanceTimes(input: {
  record: AttendanceRecord;
  enteredAt: number;
  leftAt: number | null;
}): Promise<AttendanceRecord> {
  if (!Number.isFinite(input.enteredAt) || input.enteredAt <= 0) {
    throw new Error('Please enter a valid Time In.');
  }
  if (input.leftAt !== null && (!Number.isFinite(input.leftAt) || input.leftAt < input.enteredAt)) {
    throw new Error('Time Out cannot be earlier than Time In.');
  }

  const now = Date.now();
  const status: AttendanceStatus = input.leftAt !== null ? 'left' : 'in';
  const durationMinutes =
    input.leftAt !== null
      ? Math.max(0, Math.floor((input.leftAt - input.enteredAt) / 60000))
      : null;

  const updatedRecord: AttendanceRecord = {
    ...input.record,
    status,
    enteredAt: input.enteredAt,
    leftAt: input.leftAt,
    actualLeftAt: null,
    durationMinutes,
    forceSignedOut: false,
    method: input.record.method ?? 'Admin',
    updatedAt: now,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.attendance[input.record.id] = updatedRecord;
    writeDemoStore(store);
    return updatedRecord;
  }

  await setDoc(
    doc(db, 'attendance', input.record.id),
    {
      date: updatedRecord.date,
      memberKey: updatedRecord.memberKey,
      memberName: updatedRecord.memberName,
      subteam: updatedRecord.subteam,
      status: updatedRecord.status,
      enteredAt: updatedRecord.enteredAt,
      leftAt: updatedRecord.leftAt,
      actualLeftAt: null,
      durationMinutes: updatedRecord.durationMinutes,
      method: updatedRecord.method,
      forceSignedOut: false,
      updatedAt: now,
    },
    { merge: true }
  );
  triggerSheetsSyncInBackground();
  return updatedRecord;
}

export async function adminAddAttendanceEntry(input: {
  dateKey: string;
  member: TeamMember;
  enteredAt: number;
  leftAt: number | null;
}): Promise<AttendanceRecord> {
  const dateKey = input.dateKey.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error('Please select a valid meeting date.');
  }

  const memberKey = input.member.id.trim();
  const memberName = input.member.name.trim();
  if (!memberKey || !memberName) {
    throw new Error('Please select a team member from the roster.');
  }

  if (!Number.isFinite(input.enteredAt) || input.enteredAt <= 0) {
    throw new Error('Please enter a valid Time In.');
  }
  if (input.leftAt !== null && (!Number.isFinite(input.leftAt) || input.leftAt < input.enteredAt)) {
    throw new Error('Time Out cannot be earlier than Time In.');
  }

  const docId = `${dateKey}_${memberKey}`;
  const now = Date.now();
  const status: AttendanceStatus = input.leftAt !== null ? 'left' : 'in';
  const durationMinutes =
    input.leftAt !== null
      ? Math.max(0, Math.floor((input.leftAt - input.enteredAt) / 60000))
      : null;

  const hadPriorAbsence = await hasMemberAbsenceBefore(memberKey, dateKey, input.enteredAt);
  const record: AttendanceRecord = {
    id: docId,
    date: dateKey,
    memberKey,
    memberName,
    subteam: input.member.subteam || 'Member',
    status,
    enteredAt: input.enteredAt,
    leftAt: input.leftAt,
    durationMinutes,
    method: 'Admin',
    forceSignedOut: false,
    ...(hadPriorAbsence ? { arrivedLate: true } : {}),
    imported: false,
    updatedAt: now,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.attendance[docId] = record;
    writeDemoStore(store);
    return record;
  }

  await setDoc(doc(db, 'attendance', docId), {
    date: record.date,
    memberKey: record.memberKey,
    memberName: record.memberName,
    subteam: record.subteam,
    status: record.status,
    enteredAt: record.enteredAt,
    leftAt: record.leftAt,
    durationMinutes: record.durationMinutes,
    method: 'Admin',
    forceSignedOut: false,
    ...(hadPriorAbsence ? { arrivedLate: true } : {}),
    imported: false,
    updatedAt: now,
  });
  triggerSheetsSyncInBackground();
  return record;
}

export async function deleteAttendanceRecord(recordId: string): Promise<void> {
  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    if (store.attendance[recordId]) {
      delete store.attendance[recordId];
      writeDemoStore(store);
    }
    return;
  }
  await deleteDoc(doc(db, 'attendance', recordId));
  triggerSheetsSyncInBackground();
}

// ============================================================================
// Google Sheets Sync & Past Attendance Import
// ============================================================================
export interface SheetsSyncResult {
  synced: boolean;
  summaryRows?: number;
  logRows?: number;
  updatedAt?: number;
  reason?: string;
  error?: string;
}

export async function syncGoogleSheets(): Promise<SheetsSyncResult> {
  if (!isFirebaseConfigured) {
    return { synced: false, reason: 'demo_mode' };
  }

  const response = await fetch('/api/sync-sheets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  const data = (await response.json().catch(() => null)) as SheetsSyncResult | null;
  if (!response.ok) {
    return {
      synced: false,
      error: data?.error || `Sync failed (${response.status})`,
    };
  }
  return data ?? { synced: false, reason: 'unknown' };
}

function triggerSheetsSyncInBackground(): void {
  if (!isFirebaseConfigured) return;
  void syncGoogleSheets().catch(() => {
    // Firestore save succeeded; Sheets sync failures must not interrupt check-in/out.
  });
}

export async function importPastAttendanceRecords(
  records: ParsedPastAttendance[],
  options: { overwriteExisting?: boolean } = {}
): Promise<{ importedCount: number; skippedCount: number }> {
  const overwriteExisting = options.overwriteExisting === true;
  const now = Date.now();

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    let importedCount = 0;
    let skippedCount = 0;
    for (const rec of records) {
      const docId = `${rec.date}_${rec.memberKey}`;
      const existing = store.attendance[docId];
      if (existing && !existing.imported && !overwriteExisting) {
        skippedCount++;
        continue;
      }
      store.attendance[docId] = {
        id: docId,
        date: rec.date,
        memberKey: rec.memberKey,
        memberName: rec.memberName,
        subteam: existing?.subteam || 'Member',
        status: 'left',
        enteredAt: rec.enteredAt ?? null,
        leftAt: rec.leftAt ?? null,
        durationMinutes: rec.durationMinutes ?? null,
        method: 'Admin',
        forceSignedOut: false,
        imported: true,
        updatedAt: now,
      };
      importedCount++;
    }
    writeDemoStore(store);
    return { importedCount, skippedCount };
  }

  const existingSnap = await getDocs(collection(db, 'attendance'));
  const existingNonImported = new Set<string>();
  if (!overwriteExisting) {
    for (const d of existingSnap.docs) {
      const data = d.data() as { imported?: boolean };
      if (!data.imported) {
        existingNonImported.add(d.id);
      }
    }
  }

  const toWrite: Array<{ docId: string; rec: ParsedPastAttendance }> = [];
  let skippedCount = 0;

  for (const rec of records) {
    const docId = `${rec.date}_${rec.memberKey}`;
    if (existingNonImported.has(docId)) {
      skippedCount++;
      continue;
    }
    toWrite.push({ docId, rec });
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < toWrite.length; i += CHUNK_SIZE) {
    const chunk = toWrite.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const { docId, rec } of chunk) {
      batch.set(doc(db, 'attendance', docId), {
        date: rec.date,
        memberKey: rec.memberKey,
        memberName: rec.memberName,
        subteam: 'Member',
        status: 'left',
        enteredAt: rec.enteredAt ?? null,
        leftAt: rec.leftAt ?? null,
        durationMinutes: rec.durationMinutes ?? null,
        method: 'Admin',
        forceSignedOut: false,
        imported: true,
        updatedAt: now,
      });
    }
    await batch.commit();
  }

  return {
    importedCount: toWrite.length,
    skippedCount,
  };
}

export async function importPastMeetingCounts(
  counts: ParsedPastMeetingCount[]
): Promise<{ importedCount: number }> {
  const now = Date.now();

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    for (const item of counts) {
      const existing = store.members.find((m) => m.id === item.memberKey);
      if (existing) {
        existing.fullName = item.fullName;
        existing.pastMeetingsCount = item.pastMeetingsCount;
      } else {
        store.members.push({
          id: item.memberKey,
          name: item.memberName,
          subteam: '',
          fullName: item.fullName,
          pastMeetingsCount: item.pastMeetingsCount,
          createdAt: now,
        });
      }
    }
    writeDemoStore(store);
    return { importedCount: counts.length };
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < counts.length; i += CHUNK_SIZE) {
    const chunk = counts.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.set(
        doc(db, 'members', item.memberKey),
        {
          name: item.memberName,
          fullName: item.fullName,
          pastMeetingsCount: item.pastMeetingsCount,
          subteam: '',
          createdAt: now,
        },
        { merge: true }
      );
    }
    await batch.commit();
  }

  return { importedCount: counts.length };
}

// ============================================================================
// Absences
// ============================================================================
export function subscribeAbsences(cb: (absences: AbsenceRecord[]) => void): () => void {
  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const list = [...readDemoStore().absences].sort((a, b) => a.date.localeCompare(b.date));
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  const q = query(collection(db, 'absences'), orderBy('date', 'asc'));
  return onSnapshot(q, (snap) => {
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AbsenceRecord, 'id'>),
    }));
    cb(list);
  });
}

export function subscribeAbsencesForMember(
  memberKey: string,
  cb: (absences: AbsenceRecord[]) => void
): () => void {
  const cleanKey = memberKey.trim();
  if (!cleanKey) {
    cb([]);
    return () => {};
  }

  if (!isFirebaseConfigured || !db) {
    const emit = () => {
      const list = readDemoStore()
        .absences.filter((a) => a.memberKey === cleanKey)
        .sort((a, b) => a.date.localeCompare(b.date));
      cb(list);
    };
    emit();
    return subscribeDemo(emit);
  }

  const q = query(collection(db, 'absences'), where('memberKey', '==', cleanKey));
  return onSnapshot(q, (snap) => {
    const list = snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AbsenceRecord, 'id'>),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    cb(list);
  });
}

export async function submitAbsence(input: {
  date: string;
  memberKey?: string;
  memberName: string;
  subteam: string;
  reason: string;
  note: string;
  reportType?: AbsenceReportType;
  expectedArrivalTime?: string;
  schedule?: MeetingSchedule;
  allowAnyDate?: boolean;
}): Promise<AbsenceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const cleanName = input.memberName.trim();
  const reportType: AbsenceReportType = input.reportType === 'tardy' ? 'tardy' : 'absence';
  const rawArrival = reportType === 'tardy' ? (input.expectedArrivalTime?.trim() ?? '') : '';

  if (!cleanName) throw new Error('Please select or enter a member name.');
  if (!input.date) throw new Error('Please choose a meeting date.');
  if (!input.allowAnyDate && !isMeetingDay(input.date, schedule)) {
    throw new Error(formatNoMeetingMessage(input.date, schedule));
  }

  let normalizedArrivalTime: string | undefined;
  if (rawArrival) {
    if (!/^\d{1,2}:\d{2}$/.test(rawArrival)) {
      throw new Error('Please choose a valid expected arrival time.');
    }
    const arrMins = timeToMinutes(rawArrival);
    normalizedArrivalTime = minutesToHHMM(arrMins);

    if (!input.allowAnyDate && !schedule.openAllDayOverride) {
      const dayConfig = getMeetingDayConfig(input.date, schedule);
      if (dayConfig.isMeeting) {
        const startMins = timeToMinutes(dayConfig.startTime);
        const endMins = timeToMinutes(dayConfig.endTime);
        if (arrMins <= startMins) {
          throw new Error(
            `Expected arrival time for a tardy must be after the meeting starts (${formatTimeHHMM(dayConfig.startTime)}).`
          );
        }
        if (arrMins >= endMins) {
          throw new Error(
            `Expected arrival time must be before the meeting ends (${formatTimeHHMM(dayConfig.endTime)}). Submit an absence instead if you will miss the entire meeting.`
          );
        }
      }
    }
  }

  const memberKey = input.memberKey?.trim() || slugifyMemberKey(cleanName);
  const now = Date.now();
  const id = `${input.date}_${memberKey}_${now}`;
  const trimmedReason = input.reason.trim();
  const resolvedReason =
    trimmedReason || (reportType === 'tardy' ? DEFAULT_TARDY_REASON : 'Other');

  const absence: AbsenceRecord = {
    id,
    date: input.date,
    memberKey,
    memberName: cleanName,
    subteam: input.subteam || 'Member',
    reportType,
    ...(normalizedArrivalTime ? { expectedArrivalTime: normalizedArrivalTime } : {}),
    reason: resolvedReason,
    note: input.note.trim(),
    createdAt: now,
  };

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.absences.unshift(absence);
    writeDemoStore(store);
    return absence;
  }

  await setDoc(doc(db, 'absences', id), {
    date: absence.date,
    memberKey: absence.memberKey,
    memberName: absence.memberName,
    subteam: absence.subteam,
    reportType: absence.reportType,
    ...(absence.expectedArrivalTime
      ? { expectedArrivalTime: absence.expectedArrivalTime }
      : {}),
    reason: absence.reason,
    note: absence.note,
    createdAt: absence.createdAt,
  });

  return absence;
}

export async function cancelAbsence(absenceId: string): Promise<void> {
  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.absences = store.absences.filter((a) => a.id !== absenceId);
    writeDemoStore(store);
    return;
  }
  await deleteDoc(doc(db, 'absences', absenceId));
}

export async function excuseAbsence(absence: AbsenceRecord, adminEmail: string): Promise<void> {
  if (isTardyRecord(absence)) return;
  const { classification, cleanReason } = parseAbsenceClassification(absence.reason);
  if (classification === 'excused') return;

  const nextReason = cleanReason
    ? `Excused: ${cleanReason}`
    : 'Excused: At coach’s discretion';
  const now = Date.now();
  const by = adminEmail.trim() || 'Admin';

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.absences = store.absences.map((a) =>
      a.id === absence.id
        ? {
            ...a,
            reason: nextReason,
            previousReason: absence.reason,
            excusedAt: now,
            excusedBy: by,
          }
        : a
    );
    writeDemoStore(store);
    return;
  }

  await updateDoc(doc(db, 'absences', absence.id), {
    reason: nextReason,
    previousReason: absence.reason,
    excusedAt: now,
    excusedBy: by,
  });
}

export async function revertAbsenceExcuse(absence: AbsenceRecord): Promise<void> {
  if (!absence.previousReason) return;

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    store.absences = store.absences.map((a) => {
      if (a.id !== absence.id) return a;
      const { previousReason, excusedAt: _at, excusedBy: _by, ...rest } = a;
      return { ...rest, reason: previousReason ?? a.reason };
    });
    writeDemoStore(store);
    return;
  }

  await updateDoc(doc(db, 'absences', absence.id), {
    reason: absence.previousReason,
    previousReason: deleteField(),
    excusedAt: deleteField(),
    excusedBy: deleteField(),
  });
}

export function extractQrToken(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const param = url.searchParams.get('qr');
    if (param) return param.trim();
  } catch {
    // not a URL
  }
  if (trimmed.startsWith('FRC10079:')) {
    return trimmed.slice('FRC10079:'.length).trim();
  }
  return trimmed;
}

export function formatMethodLabel(method: VerificationMethod | null): string {
  if (method === 'QR') return 'QR';
  if (method === 'PIN') return 'PIN';
  if (method === 'Admin') return 'Admin';
  return '—';
}
