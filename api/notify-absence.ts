import { timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';

interface AbsenceEmailPayload {
  type?: 'individual' | 'digest';
  absenceId?: string;
  date?: string;
  memberName?: string;
  subteam?: string;
  reason?: string;
  note?: string;
}

interface VercelRequestLike {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}

interface VercelResponseLike {
  status: (code: number) => VercelResponseLike;
  json: (body: unknown) => void;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface DateRangeOverride {
  startDate: string;
  endDate: string;
  label?: string;
}

interface WeekdayTimeOverride {
  startTime?: string;
  endTime?: string;
  forceSignOutTime?: string;
  label?: string;
}

interface SchedulePhase {
  effectiveFrom: string;
  meetingDays: number[];
  weekdayTimes?: Record<string, WeekdayTimeOverride>;
}

interface DateScheduleOverride {
  date: string;
  isMeeting: boolean;
  startTime?: string;
  endTime?: string;
  forceSignOutTime?: string;
  label?: string;
}

interface MeetingScheduleDoc {
  meetingDays: number[];
  openAllDayOverride: boolean;
  noSchoolRanges: DateRangeOverride[];
  schedulePhases: SchedulePhase[];
  dateOverrides: DateScheduleOverride[];
}

interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

interface EmailSettingsDoc {
  mode: 'digest' | 'individual';
  testMode: boolean;
  testModeOnlyMe: boolean;
}

interface AbsenceDoc {
  id: string;
  date: string;
  memberName: string;
  reportType: 'absence' | 'tardy';
  expectedArrivalTime: string;
  reason: string;
  note: string;
  createdAt: number;
}

const DEFAULT_RECIPIENTS = ['kfinney@nsd.org', 'cdevidal@nsd.org', 'nethul2011@gmail.com'];
const TEST_ONLY_RECIPIENT = 'nethul2011@gmail.com';
const DEFAULT_MEETING_DAYS = [1, 4]; // Monday, Thursday before winter break
const DEFAULT_NO_SCHOOL_RANGES: DateRangeOverride[] = [
  {
    startDate: '2026-12-19',
    endDate: '2027-01-03',
    label: 'Winter Break (No School)',
  },
];
const DEFAULT_SCHEDULE_PHASES: SchedulePhase[] = [
  {
    effectiveFrom: '2027-01-04',
    meetingDays: [1, 2, 3, 5],
    weekdayTimes: {
      '3': { startTime: '14:00' },
    },
  },
];
const DEFAULT_DATE_OVERRIDES: DateScheduleOverride[] = [
  {
    date: '2027-01-09',
    isMeeting: true,
    startTime: '09:00',
    endTime: '17:00',
    forceSignOutTime: '17:30',
    label: 'FRC Kickoff',
  },
  {
    date: '2027-01-18',
    isMeeting: false,
    label: 'No School',
  },
  {
    date: '2027-01-25',
    isMeeting: false,
    label: 'No School',
  },
];

const ABSENCE_ID_PATTERN = /^[A-Za-z0-9_-]{6,160}$/;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_PATTERN = /^\d{1,2}:\d{2}$/;
const DEFAULT_TARDY_REASON = 'No reason provided';
const ABSENCE_FRESHNESS_PAST_MS = 5 * 60 * 1000;
const ABSENCE_FRESHNESS_FUTURE_MS = 60 * 1000;
const NOTIFIED_ABSENCE_TTL_MS = 15 * 60 * 1000;
const MEMBER_DATE_TTL_MS = 10 * 60 * 1000;
const INDIVIDUAL_RATE_WINDOW_MS = 5 * 60 * 1000;
const INDIVIDUAL_RATE_MAX = 12;

const NOTIFIED_ABSENCE_IDS = new Map<string, number>();
const RECENT_MEMBER_DATE_NOTIFIES = new Map<string, number>();
const RECENT_INDIVIDUAL_TIMESTAMPS: number[] = [];

function pruneIndividualGuards(now: number): void {
  for (const [key, expiresAt] of NOTIFIED_ABSENCE_IDS.entries()) {
    if (expiresAt <= now) NOTIFIED_ABSENCE_IDS.delete(key);
  }
  for (const [key, expiresAt] of RECENT_MEMBER_DATE_NOTIFIES.entries()) {
    if (expiresAt <= now) RECENT_MEMBER_DATE_NOTIFIES.delete(key);
  }
  while (
    RECENT_INDIVIDUAL_TIMESTAMPS.length > 0 &&
    now - RECENT_INDIVIDUAL_TIMESTAMPS[0] > INDIVIDUAL_RATE_WINDOW_MS
  ) {
    RECENT_INDIVIDUAL_TIMESTAMPS.shift();
  }
}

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

function extractBearerToken(req: VercelRequestLike): string {
  const authHeader = getHeader(req, 'authorization');
  if (!authHeader) return '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function verifyCronAuth(
  req: VercelRequestLike
): { ok: true } | { ok: false; status: number; error: string } {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  if (!secret) {
    return {
      ok: false,
      status: 401,
      error: 'CRON_SECRET is not configured on the server.',
    };
  }
  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized cron request.' };
  }
  const expectedBuf = Buffer.from(secret, 'utf8');
  const providedBuf = Buffer.from(token, 'utf8');
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { ok: false, status: 401, error: 'Unauthorized cron request.' };
  }
  return { ok: true };
}

async function verifyAdminAuth(
  req: VercelRequestLike,
  projectId: string
): Promise<{ ok: true; email: string } | { ok: false; status: number; error: string }> {
  const token = extractBearerToken(req);
  if (!token) {
    return { ok: false, status: 401, error: 'Admin authentication required.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  let claims: { aud?: unknown; iss?: unknown; exp?: unknown; email?: unknown };
  try {
    const decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
    claims = JSON.parse(decoded) as {
      aud?: unknown;
      iss?: unknown;
      exp?: unknown;
      email?: unknown;
    };
  } catch {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  if (
    claims.aud !== projectId ||
    claims.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof claims.exp !== 'number' ||
    claims.exp * 1000 <= Date.now() ||
    typeof claims.email !== 'string'
  ) {
    return { ok: false, status: 401, error: 'Invalid or expired admin token.' };
  }

  const emailLower = claims.email.trim().toLowerCase();
  if (!emailLower.includes('@') || emailLower.includes('/') || emailLower.includes('..')) {
    return { ok: false, status: 401, error: 'Invalid admin token email.' };
  }

  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/admins/${encodeURIComponent(emailLower)}`;
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (response.status === 404) {
      return {
        ok: false,
        status: 403,
        error: 'Access denied: account is not a registered admin.',
      };
    }
    if (!response.ok) {
      return { ok: false, status: 401, error: 'Admin authentication required.' };
    }
    return { ok: true, email: emailLower };
  } catch {
    return { ok: false, status: 503, error: 'Unable to verify admin authentication.' };
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimeHHMM(hhmm: string): string {
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return hhmm;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return hhmm;
  }
  const period = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${period}`;
}

function normalizeArrivalTime(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!TIME_HHMM_PATTERN.test(trimmed)) return '';
  const [hStr, mStr] = trimmed.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (h < 0 || h > 23 || m < 0 || m > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatNoticeTypeLabel(item: Pick<AbsenceDoc, 'reportType' | 'expectedArrivalTime'>): string {
  if (item.reportType !== 'tardy') return 'Absence';
  return item.expectedArrivalTime
    ? `Tardy (Est. ${formatTimeHHMM(item.expectedArrivalTime)})`
    : 'Tardy';
}

function getAllConfiguredRecipients(): string[] {
  const configured = process.env.ABSENCE_NOTIFY_EMAILS;
  if (!configured?.trim()) {
    return DEFAULT_RECIPIENTS;
  }
  const parsed = configured
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_RECIPIENTS;
}

function resolveRecipients(settings: EmailSettingsDoc): string[] {
  if (settings.testMode && settings.testModeOnlyMe) {
    return [TEST_ONLY_RECIPIENT];
  }
  return getAllConfiguredRecipients();
}

function parsePayload(rawBody: unknown): AbsenceEmailPayload {
  if (!rawBody) return {};
  if (typeof rawBody === 'string') {
    try {
      return JSON.parse(rawBody) as AbsenceEmailPayload;
    } catch {
      return {};
    }
  }
  if (typeof rawBody === 'object') {
    return rawBody as AbsenceEmailPayload;
  }
  return {};
}

function getTodayInTimeZone(timeZone: string): { dateKey: string; weekday: number } {
  const now = new Date();
  const dateParts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = dateParts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = dateParts.find((p) => p.type === 'month')?.value ?? '01';
  const day = dateParts.find((p) => p.type === 'day')?.value ?? '01';
  const dateKey = `${year}-${month}-${day}`;
  const weekday = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return { dateKey, weekday };
}

function getWeekdayForDateKey(dateKey: string): number {
  return new Date(`${dateKey}T12:00:00Z`).getUTCDay();
}

function formatReadableDate(dateKey: string): string {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function getProjectId(): string {
  return (
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim() ||
    'docs10079'
  );
}

async function fetchFirestoreDoc(
  projectId: string,
  docPath: string
): Promise<FirestoreDocument | null> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}`;
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Firestore read failed for ${docPath} (${response.status})`);
  }
  return (await response.json()) as FirestoreDocument;
}

async function fetchEmailSettings(projectId: string): Promise<EmailSettingsDoc> {
  try {
    const doc = await fetchFirestoreDoc(projectId, 'settings/emailNotifications');
    const fields = doc?.fields ?? {};
    const mode = fields.mode?.stringValue === 'individual' ? 'individual' : 'digest';
    const testMode = fields.testMode?.booleanValue === true;
    const testModeOnlyMe =
      fields.testModeOnlyMe?.booleanValue === undefined
        ? true
        : fields.testModeOnlyMe.booleanValue === true;
    return { mode, testMode, testModeOnlyMe };
  } catch {
    return { mode: 'digest', testMode: false, testModeOnlyMe: true };
  }
}

function parseDaysArray(value?: FirestoreValue): number[] {
  return (value?.arrayValue?.values ?? [])
    .map((v) => Number(v.integerValue))
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

function isMeetingDayForDate(dateKey: string, schedule: MeetingScheduleDoc): boolean {
  if (schedule.openAllDayOverride) return true;

  const exactOverride = schedule.dateOverrides.find((o) => o.date === dateKey);
  if (exactOverride) {
    return exactOverride.isMeeting;
  }

  const inNoSchoolBreak = schedule.noSchoolRanges.some(
    (range) => range.startDate <= dateKey && dateKey <= range.endDate
  );
  if (inNoSchoolBreak) {
    return false;
  }

  const matchingPhases = schedule.schedulePhases
    .filter((phase) => phase.effectiveFrom <= dateKey)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const activePhase =
    matchingPhases.length > 0 ? matchingPhases[matchingPhases.length - 1] : null;
  const activeDays =
    activePhase && activePhase.meetingDays.length > 0
      ? activePhase.meetingDays
      : schedule.meetingDays;

  const weekday = getWeekdayForDateKey(dateKey);
  return activeDays.includes(weekday);
}

async function fetchMeetingSchedule(projectId: string): Promise<MeetingScheduleDoc> {
  const fallback: MeetingScheduleDoc = {
    meetingDays: DEFAULT_MEETING_DAYS,
    openAllDayOverride: false,
    noSchoolRanges: DEFAULT_NO_SCHOOL_RANGES,
    schedulePhases: DEFAULT_SCHEDULE_PHASES,
    dateOverrides: DEFAULT_DATE_OVERRIDES,
  };

  try {
    const doc = await fetchFirestoreDoc(projectId, 'settings/schedule');
    const fields = doc?.fields ?? {};
    const rawDays = parseDaysArray(fields.meetingDays);
    const openAllDayOverride = fields.openAllDayOverride?.booleanValue === true;

    const noSchoolRanges: DateRangeOverride[] =
      fields.noSchoolRanges?.arrayValue !== undefined
        ? (fields.noSchoolRanges.arrayValue.values ?? [])
            .map((item) => {
              const f = item.mapValue?.fields ?? {};
              const startDate = f.startDate?.stringValue ?? '';
              const endDate = f.endDate?.stringValue ?? '';
              const label = f.label?.stringValue;
              if (!DATE_KEY_PATTERN.test(startDate) || !DATE_KEY_PATTERN.test(endDate)) {
                return null;
              }
              return { startDate, endDate, ...(label ? { label } : {}) };
            })
            .filter((r): r is DateRangeOverride => r !== null)
        : DEFAULT_NO_SCHOOL_RANGES;

    const schedulePhases: SchedulePhase[] =
      fields.schedulePhases?.arrayValue !== undefined
        ? (fields.schedulePhases.arrayValue.values ?? [])
            .map((item) => {
              const f = item.mapValue?.fields ?? {};
              const effectiveFrom = f.effectiveFrom?.stringValue ?? '';
              const phaseDays = parseDaysArray(f.meetingDays);
              if (!DATE_KEY_PATTERN.test(effectiveFrom) || phaseDays.length === 0) {
                return null;
              }
              return {
                effectiveFrom,
                meetingDays: phaseDays,
              };
            })
            .filter((p): p is SchedulePhase => p !== null)
        : DEFAULT_SCHEDULE_PHASES;

    const dateOverrides: DateScheduleOverride[] =
      fields.dateOverrides?.arrayValue !== undefined
        ? (fields.dateOverrides.arrayValue.values ?? [])
            .map((item) => {
              const f = item.mapValue?.fields ?? {};
              const date = f.date?.stringValue ?? '';
              if (!DATE_KEY_PATTERN.test(date)) {
                return null;
              }
              return {
                date,
                isMeeting: f.isMeeting?.booleanValue === true,
                ...(f.label?.stringValue ? { label: f.label.stringValue } : {}),
              };
            })
            .filter((o): o is DateScheduleOverride => o !== null)
        : DEFAULT_DATE_OVERRIDES;

    return {
      meetingDays: rawDays.length > 0 ? rawDays : DEFAULT_MEETING_DAYS,
      openAllDayOverride,
      noSchoolRanges,
      schedulePhases,
      dateOverrides,
    };
  } catch {
    return fallback;
  }
}

async function fetchAbsencesForDate(projectId: string, targetDate: string): Promise<AbsenceDoc[]> {
  const allDocs: FirestoreDocument[] = [];
  let pageToken = '';

  do {
    const url = new URL(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/absences`
    );
    url.searchParams.set('pageSize', '300');
    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const response = await fetch(url.toString());
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Firestore absences read failed (${response.status}): ${detail}`);
    }

    const data = (await response.json()) as {
      documents?: FirestoreDocument[];
      nextPageToken?: string;
    };
    if (Array.isArray(data.documents)) {
      allDocs.push(...data.documents);
    }
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);

  return allDocs
    .map((doc) => {
      const f = doc.fields ?? {};
      const reportType: 'absence' | 'tardy' =
        f.reportType?.stringValue?.trim() === 'tardy' ? 'tardy' : 'absence';
      const expectedArrivalTime =
        reportType === 'tardy' ? normalizeArrivalTime(f.expectedArrivalTime?.stringValue) : '';
      const defaultReason = reportType === 'tardy' ? DEFAULT_TARDY_REASON : 'Other';
      return {
        id: doc.name.split('/').pop() ?? doc.name,
        date: f.date?.stringValue?.trim() ?? '',
        memberName: f.memberName?.stringValue?.trim() ?? '',
        reportType,
        expectedArrivalTime,
        reason: f.reason?.stringValue?.trim() || defaultReason,
        note: f.note?.stringValue?.trim() ?? '',
        createdAt: Number(f.createdAt?.integerValue ?? '0') || 0,
      };
    })
    .filter((item) => item.date === targetDate && Boolean(item.memberName))
    .sort((a, b) => a.memberName.localeCompare(b.memberName));
}

async function sendEmail(params: {
  recipients: string[];
  subject: string;
  text: string;
  html: string;
}): Promise<{ sent: true; provider: 'smtp' | 'resend' } | { sent: false; reason: 'email_not_configured' }> {
  const smtpHost = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
  const smtpUser = process.env.SMTP_USER?.trim() ?? '';
  const rawSmtpPass = process.env.SMTP_PASS?.trim() ?? '';
  const smtpPass =
    smtpHost.toLowerCase() === 'smtp.gmail.com' ? rawSmtpPass.replace(/\s+/g, '') : rawSmtpPass;

  if (smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT || '465');
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(port) && port > 0 ? port : 465,
      secure: port === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    await transporter.sendMail({
      from: `FRC Team 10079 Attendance <${smtpUser}>`,
      to: params.recipients.join(', '),
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    return { sent: true, provider: 'smtp' };
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';
  if (resendApiKey) {
    const from = process.env.RESEND_FROM?.trim() || 'Team 10079 Attendance <onboarding@resend.dev>';
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: params.recipients,
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Resend delivery failed: ${detail}`);
    }

    return { sent: true, provider: 'resend' };
  }

  return { sent: false, reason: 'email_not_configured' };
}

function buildDigestContent(
  targetDate: string,
  absences: AbsenceDoc[],
  testMode: boolean
): { subject: string; text: string; html: string } {
  const readableDate = formatReadableDate(targetDate);
  const prefix = testMode ? '[TEST] ' : '';
  const tardyCount = absences.filter((a) => a.reportType === 'tardy').length;
  const absenceCount = absences.length - tardyCount;

  let subjectTitle = 'Absences';
  let countLabel = `${absenceCount} ${absenceCount === 1 ? 'student' : 'students'} absent`;
  if (tardyCount > 0 && absenceCount > 0) {
    subjectTitle = 'Absences & Tardies';
    countLabel = `${absenceCount} absent, ${tardyCount} tardy`;
  } else if (tardyCount > 0) {
    subjectTitle = 'Tardies';
    countLabel = `${tardyCount} ${tardyCount === 1 ? 'student' : 'students'} tardy`;
  }

  const subject = `${prefix}Team 10079 ${subjectTitle} (${targetDate}) · ${countLabel}`;

  const textLines = [
    `${prefix}FRC Team 10079: Meeting Absence & Tardy Summary`,
    `Meeting Date: ${readableDate} (${targetDate})`,
    `Summary: ${countLabel}`,
    '',
    ...(absences.length > 0
      ? absences.map(
          (item, i) =>
            `${i + 1}. ${item.memberName} [${formatNoticeTypeLabel(item)}]: ${item.reason}${item.note ? ` (${item.note})` : ''}`
        )
      : ['No absences or tardies reported for this date (sent in Email Test Mode).']),
  ];

  const rowsHtml =
    absences.length > 0
      ? absences
          .map(
            (item) => `
          <tr>
            <td style="padding: 10px 12px; border-bottom: 1px solid #E5E7EB; font-weight: 600; color: #0A0A0A;">${escapeHtml(item.memberName)}</td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #E5E7EB; color: ${
              item.reportType === 'tardy' ? '#92400E' : '#374151'
            }; font-weight: 600;">${escapeHtml(formatNoticeTypeLabel(item))}</td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #E5E7EB; color: ${
              item.reportType === 'tardy' && item.reason === DEFAULT_TARDY_REASON
                ? '#5F6368'
                : '#0A0A0A'
            };">${escapeHtml(item.reason)}</td>
            <td style="padding: 10px 12px; border-bottom: 1px solid #E5E7EB; color: #5F6368;">${item.note ? escapeHtml(item.note) : '—'}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="4" style="padding: 14px 12px; color: #5F6368;">No absences or tardies reported for this date (Email Test Mode verification).</td></tr>`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0A0A0A; max-width: 680px; margin: 0 auto; padding: 24px; border: 1px solid #D9DCE0; border-radius: 12px; background: #FFFFFF;">
      <p style="margin: 0 0 6px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1A73E8;">
        ${testMode ? 'TEST MODE · ' : ''}FRC Team 10079 · Mass Notice Summary
      </p>
      <h2 style="margin: 0 0 4px; font-size: 20px; color: #0A0A0A;">${escapeHtml(readableDate)}</h2>
      <p style="margin: 0 0 18px; font-size: 14px; color: #5F6368;">${escapeHtml(countLabel)}</p>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; border: 1px solid #D9DCE0; border-radius: 8px; overflow: hidden;">
        <thead>
          <tr style="background: #F7F9FC; text-align: left;">
            <th style="padding: 10px 12px; border-bottom: 1px solid #D9DCE0; font-size: 12px; color: #5F6368;">Member</th>
            <th style="padding: 10px 12px; border-bottom: 1px solid #D9DCE0; font-size: 12px; color: #5F6368;">Type</th>
            <th style="padding: 10px 12px; border-bottom: 1px solid #D9DCE0; font-size: 12px; color: #5F6368;">Reason</th>
            <th style="padding: 10px 12px; border-bottom: 1px solid #D9DCE0; font-size: 12px; color: #5F6368;">Notes</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>
  `.trim();

  return { subject, text: textLines.join('\n'), html };
}

function isCronRequest(req: VercelRequestLike): boolean {
  const qVal = req.query?.cron;
  if (qVal === '1' || qVal === 'true') return true;
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return parsed.searchParams.get('cron') === '1';
    } catch {
      return false;
    }
  }
  return false;
}

export default async function handler(req: VercelRequestLike, res: VercelResponseLike) {
  const projectId = getProjectId();
  const timeZone = process.env.SHEETS_TIMEZONE?.trim() || 'America/Los_Angeles';
  const smtpUser = process.env.SMTP_USER?.trim() ?? '';
  const smtpPass = process.env.SMTP_PASS?.trim() ?? '';
  const resendApiKey = process.env.RESEND_API_KEY?.trim() ?? '';

  if (req.method === 'GET') {
    const settings = await fetchEmailSettings(projectId);

    if (!isCronRequest(req)) {
      res.status(200).json({
        ok: true,
        configured: Boolean((smtpUser && smtpPass) || resendApiKey),
        provider: smtpUser && smtpPass ? 'smtp' : resendApiKey ? 'resend' : 'none',
        hasSmtpUser: Boolean(smtpUser),
        hasSmtpPass: Boolean(smtpPass),
        hasResendApiKey: Boolean(resendApiKey),
        mode: settings.mode,
        testMode: settings.testMode,
        testModeOnlyMe: settings.testModeOnlyMe,
      });
      return;
    }

    // Daily scheduled cron digest before meeting
    const cronAuth = verifyCronAuth(req);
    if (!cronAuth.ok) {
      res.status(cronAuth.status).json({ sent: false, error: cronAuth.error });
      return;
    }

    if (settings.mode !== 'digest') {
      res.status(200).json({ sent: false, skipped: true, reason: 'mode_is_individual' });
      return;
    }

    try {
      const schedule = await fetchMeetingSchedule(projectId);
      const { dateKey } = getTodayInTimeZone(timeZone);

      if (!isMeetingDayForDate(dateKey, schedule)) {
        res.status(200).json({ sent: false, skipped: true, reason: 'not_a_meeting_day', date: dateKey });
        return;
      }

      const absences = await fetchAbsencesForDate(projectId, dateKey);
      if (absences.length === 0) {
        res.status(200).json({ sent: false, skipped: true, reason: 'no_absences_for_date', date: dateKey });
        return;
      }

      const recipients = resolveRecipients(settings);
      const { subject, text, html } = buildDigestContent(dateKey, absences, settings.testMode);
      const result = await sendEmail({ recipients, subject, text, html });

      if (!result.sent) {
        console.warn('[notify-absence] cron skipped: email_not_configured');
        res.status(200).json({ sent: false, reason: 'email_not_configured' });
        return;
      }

      console.log('[notify-absence] cron digest sent', {
        date: dateKey,
        count: absences.length,
        recipientCount: recipients.length,
      });
      res.status(200).json({
        sent: true,
        mode: 'digest',
        date: dateKey,
        count: absences.length,
        recipients,
        provider: result.provider,
      });
      return;
    } catch (err: unknown) {
      console.error('[notify-absence] cron digest failed:', err);
      res.status(500).json({
        sent: false,
        error: err instanceof Error ? err.message : 'Cron digest failed',
      });
      return;
    }
  }

  if (req.method !== 'POST') {
    res.status(405).json({ sent: false, error: 'Method not allowed' });
    return;
  }

  const payload = parsePayload(req.body);
  const settings = await fetchEmailSettings(projectId);
  const recipients = resolveRecipients(settings);

  // Branch 1: Mass Absence Digest trigger (Admin "Send Mass Email Now")
  if (payload.type === 'digest') {
    const adminAuth = await verifyAdminAuth(req, projectId);
    if (!adminAuth.ok) {
      res.status(adminAuth.status).json({ sent: false, error: adminAuth.error });
      return;
    }

    try {
      const schedule = await fetchMeetingSchedule(projectId);
      const { dateKey: todayKey } = getTodayInTimeZone(timeZone);
      const targetDate = payload.date?.trim() || todayKey;

      if (!settings.testMode && !isMeetingDayForDate(targetDate, schedule)) {
        res.status(400).json({
          sent: false,
          error:
            'That date is not a scheduled meeting day. Enable Email Test Mode to send on any day.',
        });
        return;
      }

      const absences = await fetchAbsencesForDate(projectId, targetDate);
      if (absences.length === 0 && !settings.testMode) {
        res.status(200).json({
          sent: false,
          reason: 'no_absences',
          error: `No absences or tardies have been reported for ${targetDate} yet.`,
        });
        return;
      }

      const { subject, text, html } = buildDigestContent(targetDate, absences, settings.testMode);
      const result = await sendEmail({ recipients, subject, text, html });

      if (!result.sent) {
        console.warn('[notify-absence] digest skipped: email_not_configured');
        res.status(200).json({
          sent: false,
          reason: 'email_not_configured',
          error: 'Email credentials (SMTP_USER / SMTP_PASS) are not configured on Vercel yet.',
        });
        return;
      }

      console.log('[notify-absence] manual digest sent', {
        date: targetDate,
        count: absences.length,
        recipients,
        testMode: settings.testMode,
      });
      res.status(200).json({
        sent: true,
        mode: 'digest',
        date: targetDate,
        count: absences.length,
        recipients,
        testMode: settings.testMode,
        provider: result.provider,
      });
      return;
    } catch (err: unknown) {
      console.error('[notify-absence] manual digest failed:', err);
      res.status(500).json({
        sent: false,
        error: err instanceof Error ? err.message : 'Unable to send mass absence email.',
      });
      return;
    }
  }

  // Branch 2: Individual absence submission notification
  if (settings.mode !== 'individual') {
    console.log('[notify-absence] skipped individual email: digest mode active');
    res.status(200).json({
      sent: false,
      queuedForDigest: true,
      mode: 'digest',
    });
    return;
  }

  const absenceId = payload.absenceId?.trim() ?? '';
  if (!absenceId || !ABSENCE_ID_PATTERN.test(absenceId)) {
    res.status(400).json({ sent: false, error: 'Missing or invalid absenceId.' });
    return;
  }

  const now = Date.now();
  pruneIndividualGuards(now);

  if (NOTIFIED_ABSENCE_IDS.has(absenceId)) {
    res.status(200).json({ sent: false, duplicate: true });
    return;
  }

  if (RECENT_INDIVIDUAL_TIMESTAMPS.length >= INDIVIDUAL_RATE_MAX) {
    res.status(429).json({
      sent: false,
      error: 'Too many absence emails sent recently. Please try again shortly.',
    });
    return;
  }

  let absenceDoc: FirestoreDocument | null = null;
  try {
    absenceDoc = await fetchFirestoreDoc(projectId, `absences/${encodeURIComponent(absenceId)}`);
  } catch (err: unknown) {
    console.error('[notify-absence] failed reading absence record:', err);
    res.status(500).json({
      sent: false,
      error: 'Unable to verify absence record.',
    });
    return;
  }

  if (!absenceDoc) {
    res.status(404).json({ sent: false, error: 'Absence record not found.' });
    return;
  }

  const f = absenceDoc.fields ?? {};
  const memberKey = f.memberKey?.stringValue?.trim() ?? '';
  const storedMemberName = f.memberName?.stringValue?.trim() ?? '';
  const date = f.date?.stringValue?.trim() ?? '';
  const reportType: 'absence' | 'tardy' =
    f.reportType?.stringValue?.trim() === 'tardy' ? 'tardy' : 'absence';
  const expectedArrivalTime =
    reportType === 'tardy' ? normalizeArrivalTime(f.expectedArrivalTime?.stringValue) : '';
  const rawReason = f.reason?.stringValue?.trim() ?? '';
  const reason = rawReason || (reportType === 'tardy' ? DEFAULT_TARDY_REASON : '');
  const note = f.note?.stringValue?.trim() ?? '';
  const createdAt =
    Number(f.createdAt?.integerValue ?? f.createdAt?.doubleValue ?? '0') || 0;

  if (
    !memberKey ||
    memberKey.includes('/') ||
    memberKey.includes('..') ||
    !DATE_KEY_PATTERN.test(date) ||
    !reason
  ) {
    res.status(400).json({ sent: false, error: 'Stored absence record is missing required fields.' });
    return;
  }

  if (
    createdAt <= 0 ||
    now - createdAt > ABSENCE_FRESHNESS_PAST_MS ||
    createdAt - now > ABSENCE_FRESHNESS_FUTURE_MS
  ) {
    res.status(400).json({
      sent: false,
      error: 'Absence notice is not recent enough to trigger an email.',
    });
    return;
  }

  let memberDoc: FirestoreDocument | null = null;
  try {
    memberDoc = await fetchFirestoreDoc(projectId, `members/${encodeURIComponent(memberKey)}`);
  } catch (err: unknown) {
    console.error('[notify-absence] failed reading roster member:', err);
    res.status(500).json({ sent: false, error: 'Unable to verify roster membership.' });
    return;
  }

  if (!memberDoc) {
    res.status(403).json({ sent: false, error: 'Member is not on the team roster.' });
    return;
  }

  const memberName = memberDoc.fields?.name?.stringValue?.trim() || storedMemberName;
  if (!memberName) {
    res.status(400).json({ sent: false, error: 'Member name is missing on the roster.' });
    return;
  }

  const { dateKey: todayKey } = getTodayInTimeZone(timeZone);
  if (date < todayKey) {
    res.status(400).json({
      sent: false,
      error: 'Cannot send an absence email for a past date.',
    });
    return;
  }

  const schedule = await fetchMeetingSchedule(projectId);
  if (!settings.testMode && !isMeetingDayForDate(date, schedule)) {
    res.status(400).json({
      sent: false,
      error: 'That date is not a scheduled meeting day.',
    });
    return;
  }

  const memberDateKey = `${memberKey}_${date}_${reportType}`;
  if (RECENT_MEMBER_DATE_NOTIFIES.has(memberDateKey)) {
    res.status(200).json({ sent: false, duplicate: true });
    return;
  }

  const isTardy = reportType === 'tardy';
  const prefix = settings.testMode ? '[TEST] ' : '';
  const subject = isTardy
    ? `${prefix}Team 10079 Tardy: ${memberName} (${date})`
    : `${prefix}Team 10079 Absence: ${memberName} (${date})`;
  const textLines = [
    `${prefix}FRC Team 10079 ${isTardy ? 'Tardy' : 'Absence'} Notification`,
    '',
    `Member: ${memberName}`,
    `Type: ${isTardy ? 'Tardy (Arriving Late)' : 'Absence'}`,
    `Meeting Date: ${date}`,
    ...(isTardy && expectedArrivalTime
      ? [`Expected Arrival: ${formatTimeHHMM(expectedArrivalTime)}`]
      : []),
    `Reason: ${reason}`,
    ...(note ? [`Notes: ${note}`] : []),
  ];
  const textBody = textLines.join('\n');

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0A0A0A; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #D9DCE0; border-radius: 12px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${
        isTardy ? '#92400E' : '#1A73E8'
      };">
        ${settings.testMode ? 'TEST MODE · ' : ''}FRC Team 10079 · ${
          isTardy ? 'Tardy Notice' : 'Absence Notice'
        }
      </p>
      <h2 style="margin: 0 0 16px; font-size: 20px; color: #0A0A0A;">${escapeHtml(memberName)}</h2>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
        <tr>
          <td style="padding: 8px 0; color: #5F6368; width: 140px;">Notice Type</td>
          <td style="padding: 8px 0; font-weight: 600;">${
            isTardy ? 'Tardy (Arriving Late)' : 'Absence'
          }</td>
        </tr>
        <tr>
          <td style="padding: 8px 0; color: #5F6368;">Meeting Date</td>
          <td style="padding: 8px 0; font-weight: 600;">${escapeHtml(date)}</td>
        </tr>
        ${
          isTardy && expectedArrivalTime
            ? `<tr>
          <td style="padding: 8px 0; color: #5F6368;">Expected Arrival</td>
          <td style="padding: 8px 0; font-weight: 600;">${escapeHtml(formatTimeHHMM(expectedArrivalTime))}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding: 8px 0; color: #5F6368;">Reason</td>
          <td style="padding: 8px 0; ${
            isTardy && reason === DEFAULT_TARDY_REASON
              ? 'color: #5F6368; font-weight: 400;'
              : 'font-weight: 600;'
          }">${escapeHtml(reason)}</td>
        </tr>
        ${
          note
            ? `<tr>
          <td style="padding: 8px 0; color: #5F6368; vertical-align: top;">Notes</td>
          <td style="padding: 8px 0;">${escapeHtml(note)}</td>
        </tr>`
            : ''
        }
      </table>
    </div>
  `.trim();

  try {
    const result = await sendEmail({
      recipients,
      subject,
      text: textBody,
      html: htmlBody,
    });

    if (!result.sent) {
      console.warn('[notify-absence] skipped: email_not_configured');
      res.status(200).json({ sent: false, reason: 'email_not_configured' });
      return;
    }

    const sentAt = Date.now();
    NOTIFIED_ABSENCE_IDS.set(absenceId, sentAt + NOTIFIED_ABSENCE_TTL_MS);
    RECENT_MEMBER_DATE_NOTIFIES.set(memberDateKey, sentAt + MEMBER_DATE_TTL_MS);
    RECENT_INDIVIDUAL_TIMESTAMPS.push(sentAt);

    console.log('[notify-absence] sent individual email', {
      date,
      recipients,
      testMode: settings.testMode,
      provider: result.provider,
    });
    res.status(200).json({
      sent: true,
      mode: 'individual',
      recipients,
      testMode: settings.testMode,
      provider: result.provider,
    });
  } catch (err: unknown) {
    console.error('[notify-absence] individual email failed:', err);
    res.status(500).json({
      sent: false,
      error: err instanceof Error ? err.message : 'Email delivery failed',
    });
  }
}
