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
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_MEETING_SCHEDULE,
  formatMeetingDays,
  formatTimeHHMM,
  generateQrToken,
  generateSixDigitPin,
  getLocalDateKey,
  getMeetingSessionState,
  getMeetingWindow,
  getNextMeetingDateKey,
  isMeetingDay,
  normalizeMeetingDays,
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
  AdminUser,
  AttendanceRecord,
  AttendanceStatus,
  DailyCode,
  EmailNotificationSettings,
  MeetingSchedule,
  TeamMember,
  VerificationMethod,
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

  const absences: AbsenceRecord[] = [
    {
      id: 'seed-abs-1',
      date: today,
      memberKey: 'noah-williams',
      memberName: 'Noah Williams',
      subteam: 'Drive Team',
      reason: 'Academics / Exam',
      note: 'AP Physics lab after school',
      createdAt: now - 3600000,
    },
    {
      id: 'seed-abs-2',
      date: nextMeeting,
      memberKey: 'bob-stone',
      memberName: 'Bob Stone',
      subteam: 'Mechanical',
      reason: 'Family',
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

export async function sendAdminPasswordReset(email: string): Promise<void> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    throw new Error('Please enter your admin email address.');
  }

  if (!isFirebaseConfigured || !auth) {
    return;
  }

  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err: unknown) {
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
function normalizeSchedule(raw?: Partial<MeetingSchedule> | null): MeetingSchedule {
  if (!raw) return { ...DEFAULT_MEETING_SCHEDULE };
  return {
    meetingDays: normalizeMeetingDays(raw.meetingDays),
    startTime:
      typeof raw.startTime === 'string' && /^\d{1,2}:\d{2}$/.test(raw.startTime)
        ? raw.startTime
        : DEFAULT_MEETING_SCHEDULE.startTime,
    endTime:
      typeof raw.endTime === 'string' && /^\d{1,2}:\d{2}$/.test(raw.endTime)
        ? raw.endTime
        : DEFAULT_MEETING_SCHEDULE.endTime,
    forceSignOutTime:
      typeof raw.forceSignOutTime === 'string' && /^\d{1,2}:\d{2}$/.test(raw.forceSignOutTime)
        ? raw.forceSignOutTime
        : DEFAULT_MEETING_SCHEDULE.forceSignOutTime,
    openAllDayOverride: Boolean(raw.openAllDayOverride),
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
    openAllDayOverride: Boolean(input.openAllDayOverride),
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
    return record;
  }
  const { endMs, forceSignOutMs } = getMeetingWindow(record.date, schedule);
  if (nowMs >= forceSignOutMs) {
    return {
      ...record,
      status: 'left',
      leftAt: endMs,
      forceSignedOut: true,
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
          forceSignedOut: true,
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
        forceSignedOut: true,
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

export interface CheckActionInput {
  dateKey: string;
  memberName: string;
  subteam: string;
  method: 'QR' | 'PIN';
  code: string;
  schedule?: MeetingSchedule;
}

export async function submitCheckIn(input: CheckActionInput): Promise<AttendanceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const sessionState = getMeetingSessionState(input.dateKey, new Date(), schedule);
  const daysLong = formatMeetingDays(schedule.meetingDays, true);
  const startLabel = formatTimeHHMM(schedule.startTime);
  const endLabel = formatTimeHHMM(schedule.endTime);

  if (sessionState === 'no-meeting') {
    throw new Error(`Meetings are only held on ${daysLong} (${startLabel} – ${endLabel}).`);
  }
  if (sessionState === 'before') {
    throw new Error(`Check-in opens at ${startLabel} on ${daysLong}.`);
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
      updatedAt: now,
    };
    store.attendance[docId] = record;
    writeDemoStore(store);
    cacheVerification({ date: input.dateKey, method: input.method, code: cleanCode });
    return record;
  }

  const existingSnap = await getDoc(doc(db, 'attendance', docId));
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
  method?: 'QR' | 'PIN';
  code?: string;
  schedule?: MeetingSchedule;
}): Promise<AttendanceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const sessionState = getMeetingSessionState(input.dateKey, new Date(), schedule);
  const daysLong = formatMeetingDays(schedule.meetingDays, true);
  const startLabel = formatTimeHHMM(schedule.startTime);
  const endLabel = formatTimeHHMM(schedule.endTime);
  const forceLabel = formatTimeHHMM(schedule.forceSignOutTime);

  if (sessionState === 'no-meeting') {
    throw new Error(`Meetings are only held on ${daysLong} (${startLabel} – ${endLabel}).`);
  }
  if (sessionState === 'before') {
    throw new Error(`Check-out is only available after the meeting starts at ${startLabel}.`);
  }
  if (sessionState === 'ended') {
    throw new Error(
      `Check-out closed at ${forceLabel} — anyone still signed in was automatically force signed out.`
    );
  }

  const cleanName = input.memberName.trim();
  if (!cleanName) throw new Error('Please select or enter your name.');

  const cached = getCachedVerification(input.dateKey);
  const method = input.code?.trim() ? input.method || 'PIN' : cached?.method;
  const code = input.code?.trim() || cached?.code;

  if (!method || !code) {
    throw new Error('Scan today’s QR code or enter the 6-digit daily PIN to confirm check-out.');
  }

  const memberKey = slugifyMemberKey(cleanName);
  const docId = `${input.dateKey}_${memberKey}`;
  const now = Date.now();
  const { endMs } = getMeetingWindow(input.dateKey, schedule);
  const leftAt = Math.min(now, endMs);

  if (!isFirebaseConfigured || !db) {
    const store = readDemoStore();
    validateDemoCode(store, input.dateKey, method, code);

    const existing = store.attendance[docId];
    const record: AttendanceRecord = {
      id: docId,
      date: input.dateKey,
      memberKey,
      memberName: cleanName,
      subteam: input.subteam || existing?.subteam || 'Member',
      status: 'left',
      enteredAt: existing?.enteredAt ?? leftAt,
      leftAt,
      method,
      forceSignedOut: false,
      updatedAt: now,
    };
    store.attendance[docId] = record;
    writeDemoStore(store);
    cacheVerification({ date: input.dateKey, method, code });
    return record;
  }

  const existingSnap = await getDoc(doc(db, 'attendance', docId));
  const existingData = existingSnap.exists() ? (existingSnap.data() as AttendanceRecord) : null;
  const proofId = `${input.dateKey}_${memberKey}_${now}_${generateQrToken().slice(0, 8)}`;

  const recordData: Omit<AttendanceRecord, 'id'> & { proofId: string } = {
    date: input.dateKey,
    memberKey,
    memberName: cleanName,
    subteam: input.subteam || existingData?.subteam || 'Member',
    status: 'left',
    enteredAt: existingData?.enteredAt ?? leftAt,
    leftAt,
    method: existingData?.method ?? method,
    forceSignedOut: false,
    updatedAt: now,
    proofId,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'checkInProofs', proofId), {
      date: input.dateKey,
      memberKey,
      method,
      code,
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

  cacheVerification({ date: input.dateKey, method, code });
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
  schedule?: MeetingSchedule;
  allowAnyDate?: boolean;
}): Promise<AbsenceRecord> {
  const schedule = input.schedule ?? DEFAULT_MEETING_SCHEDULE;
  const cleanName = input.memberName.trim();
  if (!cleanName) throw new Error('Please select or enter a member name.');
  if (!input.date) throw new Error('Please choose a meeting date.');
  if (!input.allowAnyDate && !isMeetingDay(input.date, schedule)) {
    const daysLong = formatMeetingDays(schedule.meetingDays, true);
    throw new Error(`Meetings are only held on ${daysLong}. Please choose a scheduled meeting day.`);
  }

  const memberKey = input.memberKey?.trim() || slugifyMemberKey(cleanName);
  const now = Date.now();
  const id = `${input.date}_${memberKey}_${now}`;

  const absence: AbsenceRecord = {
    id,
    date: input.date,
    memberKey,
    memberName: cleanName,
    subteam: input.subteam || 'Member',
    reason: input.reason || 'Other',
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
