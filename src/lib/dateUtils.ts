import { useEffect, useState } from 'react';
import type {
  AbsenceRecord,
  AttendanceRecord,
  DateScheduleOverride,
  MeetingSchedule,
  SchedulePhase,
} from '../types/attendance';

export const DEFAULT_MEETING_SCHEDULE: MeetingSchedule = {
  meetingDays: [1, 4], // Off-season default: Monday (1) & Thursday (4)
  startTime: '15:15', // 3:15 PM
  endTime: '17:30', // 5:30 PM (max counted attendance time; 2h 15m duration)
  forceSignOutTime: '23:59', // 11:59 PM (flag anyone who never acknowledged signing out)
  forceSignOutPolicyVersion: 2,
  openAllDayOverride: false,
  noSchoolRanges: [
    {
      startDate: '2026-12-19',
      endDate: '2027-01-03',
      label: 'Winter Break (No School)',
    },
  ],
  schedulePhases: [
    {
      effectiveFrom: '2027-01-04',
      meetingDays: [1, 2, 3, 5], // Mon, Tue, Wed (2 PM), Fri
      weekdayTimes: {
        '3': { startTime: '14:00' }, // Wed starts at 2:00 PM; ends 2:00 PM + regular duration
      },
    },
  ],
  dateOverrides: [
    {
      date: '2027-01-09',
      isMeeting: true,
      label: 'FRC Kickoff',
      startTime: '09:00',
      endTime: '17:00',
      forceSignOutTime: '23:59',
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
  ],
};

export type MeetingSessionState = 'no-meeting' | 'before' | 'active' | 'grace' | 'ended';

const SHORT_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LONG_PLURAL_DAY_NAMES = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
] as const;

export function parseTimeHHMM(
  hhmm: string | undefined,
  fallbackH: number,
  fallbackM: number
): { hours: number; minutes: number } {
  if (!hhmm || !/^\d{1,2}:\d{2}$/.test(hhmm.trim())) {
    return { hours: fallbackH, minutes: fallbackM };
  }
  const [hStr, mStr] = hhmm.trim().split(':');
  const hours = Number(hStr);
  const minutes = Number(mStr);
  if (
    Number.isNaN(hours) ||
    Number.isNaN(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return { hours: fallbackH, minutes: fallbackM };
  }
  return { hours, minutes };
}

export function timeToMinutes(hhmm: string): number {
  const { hours, minutes } = parseTimeHHMM(hhmm, 0, 0);
  return hours * 60 + minutes;
}

export function minutesToHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTimeHHMM(hhmm: string): string {
  const { hours, minutes } = parseTimeHHMM(hhmm, 15, 15);
  const d = new Date(2026, 0, 1, hours, minutes, 0, 0);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function normalizeMeetingDays(days: number[] | undefined): number[] {
  const valid = Array.from(
    new Set((days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);
  return valid.length > 0 ? valid : [...DEFAULT_MEETING_SCHEDULE.meetingDays];
}

export function formatMeetingDays(days: number[] | undefined, long: boolean = false): string {
  const clean = normalizeMeetingDays(days);
  const labels = clean.map((d) => (long ? LONG_PLURAL_DAY_NAMES[d] : SHORT_DAY_NAMES[d]));
  if (labels.length === 1) return labels[0];
  if (labels.length === 2) return long ? `${labels[0]} and ${labels[1]}` : `${labels[0]} & ${labels[1]}`;
  return `${labels.slice(0, -1).join(', ')}${long ? ', and ' : ' & '}${labels[labels.length - 1]}`;
}

export interface MeetingDayConfig {
  isMeeting: boolean;
  startTime: string;
  endTime: string;
  forceSignOutTime: string;
  label?: string;
}

export function getActiveSchedulePhase(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): SchedulePhase | null {
  const phases = schedule.schedulePhases ?? [];
  let matched: SchedulePhase | null = null;
  for (const phase of phases) {
    if (!phase.effectiveFrom || dateKey < phase.effectiveFrom) continue;
    if (!matched || phase.effectiveFrom > matched.effectiveFrom) {
      matched = phase;
    }
  }
  return matched;
}

export function getActiveWeekdaySetForDate(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): Set<number> {
  const phase = getActiveSchedulePhase(dateKey, schedule);
  return new Set(normalizeMeetingDays(phase ? phase.meetingDays : schedule.meetingDays));
}

export function getMeetingDayConfig(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): MeetingDayConfig {
  const baseStartMin = timeToMinutes(schedule.startTime);
  const baseEndMin = timeToMinutes(schedule.endTime);
  const baseForceMin = Math.max(baseEndMin, timeToMinutes(schedule.forceSignOutTime));
  const regularDurationMin = Math.max(1, baseEndMin - baseStartMin);
  const graceDurationMin = Math.max(0, baseForceMin - baseEndMin);

  const resolveTimes = (override?: {
    startTime?: string;
    endTime?: string;
    forceSignOutTime?: string;
  }) => {
    const startTime = override?.startTime ?? schedule.startTime;
    const startMin = timeToMinutes(startTime);
    const endTime =
      override?.endTime ??
      (override?.startTime ? minutesToHHMM(startMin + regularDurationMin) : schedule.endTime);
    const endMin = timeToMinutes(endTime);
    const forceSignOutTime =
      override?.forceSignOutTime ??
      (override?.startTime || override?.endTime
        ? baseForceMin >= 23 * 60 + 59
          ? schedule.forceSignOutTime
          : minutesToHHMM(endMin + graceDurationMin)
        : schedule.forceSignOutTime);
    return { startTime, endTime, forceSignOutTime };
  };

  const weekday = parseDateKey(dateKey).getDay();
  const activePhase = getActiveSchedulePhase(dateKey, schedule);
  const weekdayOverride = activePhase?.weekdayTimes?.[String(weekday)];

  const exactOverride: DateScheduleOverride | undefined = schedule.dateOverrides?.find(
    (entry) => entry.date === dateKey
  );
  if (exactOverride) {
    if (!exactOverride.isMeeting) {
      return {
        isMeeting: false,
        ...resolveTimes(),
        label: exactOverride.label,
      };
    }
    const mergedTimes = {
      startTime: exactOverride.startTime ?? weekdayOverride?.startTime,
      endTime: exactOverride.endTime ?? weekdayOverride?.endTime,
      forceSignOutTime: exactOverride.forceSignOutTime ?? weekdayOverride?.forceSignOutTime,
    };
    return {
      isMeeting: true,
      ...resolveTimes(mergedTimes),
      label: exactOverride.label,
    };
  }

  const blockedRange = schedule.noSchoolRanges?.find(
    (range) => range.startDate <= dateKey && dateKey <= range.endDate
  );
  if (blockedRange) {
    return {
      isMeeting: false,
      ...resolveTimes(),
      label: blockedRange.label,
    };
  }

  const activeDays = getActiveWeekdaySetForDate(dateKey, schedule);
  return {
    isMeeting: activeDays.has(weekday),
    ...resolveTimes(weekdayOverride),
  };
}

export function formatMeetingDayWindowLabel(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): string {
  const cfg = getMeetingDayConfig(dateKey, schedule);
  const timeRange = `${formatTimeHHMM(cfg.startTime)} – ${formatTimeHHMM(cfg.endTime)}`;
  return cfg.label && cfg.isMeeting ? `${cfg.label} · ${timeRange}` : timeRange;
}

export function formatMeetingScheduleLabel(
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE,
  referenceDateKey: string = getLocalDateKey()
): string {
  const activeDays = Array.from(getActiveWeekdaySetForDate(referenceDateKey, schedule)).sort(
    (a, b) => a - b
  );
  const activePhase = getActiveSchedulePhase(referenceDateKey, schedule);
  const regularDays: number[] = [];
  const customParts: string[] = [];
  const baseDurationMin = Math.max(
    1,
    timeToMinutes(schedule.endTime) - timeToMinutes(schedule.startTime)
  );

  for (const day of activeDays) {
    const weekdayOverride = activePhase?.weekdayTimes?.[String(day)];
    if (weekdayOverride) {
      const endHHMM =
        weekdayOverride.endTime ??
        minutesToHHMM(timeToMinutes(weekdayOverride.startTime) + baseDurationMin);
      customParts.push(
        `${SHORT_DAY_NAMES[day]} (${formatTimeHHMM(weekdayOverride.startTime)} – ${formatTimeHHMM(endHHMM)})`
      );
    } else {
      regularDays.push(day);
    }
  }

  if (customParts.length === 0) {
    return `${formatMeetingDays(activeDays)} · ${formatTimeHHMM(schedule.startTime)} – ${formatTimeHHMM(schedule.endTime)}`;
  }

  const parts: string[] = [];
  if (regularDays.length > 0) {
    parts.push(
      `${formatMeetingDays(regularDays)} (${formatTimeHHMM(schedule.startTime)} – ${formatTimeHHMM(schedule.endTime)})`
    );
  }
  parts.push(...customParts);
  return parts.join(' · ');
}

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function isMeetingDay(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): boolean {
  return getMeetingDayConfig(dateKey, schedule).isMeeting;
}

export function getMeetingWindow(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): {
  startMs: number;
  endMs: number;
  forceSignOutMs: number;
} {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (schedule.openAllDayOverride) {
    const start = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
    const end = new Date(y, (m || 1) - 1, d || 1, 23, 59, 0, 0);
    const forceSignOut = new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
    return {
      startMs: start.getTime(),
      endMs: end.getTime(),
      forceSignOutMs: forceSignOut.getTime(),
    };
  }

  const config = getMeetingDayConfig(dateKey, schedule);
  const startParsed = parseTimeHHMM(config.startTime, 15, 15);
  const endParsed = parseTimeHHMM(config.endTime, 17, 30);
  const forceParsed = parseTimeHHMM(config.forceSignOutTime, 18, 0);

  const start = new Date(y, (m || 1) - 1, d || 1, startParsed.hours, startParsed.minutes, 0, 0);
  const end = new Date(y, (m || 1) - 1, d || 1, endParsed.hours, endParsed.minutes, 0, 0);
  const forceSignOut = new Date(
    y,
    (m || 1) - 1,
    d || 1,
    forceParsed.hours,
    forceParsed.minutes,
    0,
    0
  );
  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    forceSignOutMs: Math.max(end.getTime(), forceSignOut.getTime()),
  };
}

export function getMeetingSessionState(
  dateKey: string,
  now: Date = new Date(),
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): MeetingSessionState {
  if (!schedule.openAllDayOverride && !isMeetingDay(dateKey, schedule)) {
    return 'no-meeting';
  }
  const { startMs, endMs, forceSignOutMs } = getMeetingWindow(dateKey, schedule);
  const nowMs = now.getTime();
  if (nowMs < startMs) return 'before';
  if (nowMs <= endMs) return 'active';
  if (nowMs < forceSignOutMs) return 'grace';
  return 'ended';
}

export function formatDisplayDate(dateKey: string): string {
  const date = parseDateKey(dateKey);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
}

export function formatShortDate(dateKey: string): string {
  const todayKey = getLocalDateKey();
  const date = parseDateKey(dateKey);
  if (dateKey === todayKey) {
    const monthDay = date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
    return `Today, ${monthDay}`;
  }
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export function formatPickerDateLabel(dateKey: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey.trim())) {
    return 'Select date';
  }
  const todayKey = getLocalDateKey();
  const date = parseDateKey(dateKey);
  const formatted = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return dateKey === todayKey ? `Today · ${formatted}` : formatted;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateKey.trim())
    ? parseDateKey(dateKey)
    : new Date();
  date.setDate(date.getDate() + deltaDays);
  return getLocalDateKey(date);
}

/** Returns the next scheduled meeting day strictly after `fromDate`. */
export function getNextMeetingDateKey(
  fromDate: Date = new Date(),
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): string {
  const cursor = new Date(fromDate);
  for (let i = 1; i <= 90; i++) {
    cursor.setDate(cursor.getDate() + 1);
    const key = getLocalDateKey(cursor);
    if (isMeetingDay(key, schedule)) {
      return key;
    }
  }
  cursor.setDate(fromDate.getDate() + 1);
  return getLocalDateKey(cursor);
}

/** Returns today if today is a meeting day and not yet past force sign-out; otherwise the next meeting day. */
export function getUpcomingMeetingDateKey(
  fromDate: Date = new Date(),
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): string {
  const todayKey = getLocalDateKey(fromDate);
  if (isMeetingDay(todayKey, schedule)) {
    const state = getMeetingSessionState(todayKey, fromDate, schedule);
    if (state === 'before' || state === 'active' || state === 'grace') {
      return todayKey;
    }
  }
  return getNextMeetingDateKey(fromDate, schedule);
}

/** Returns the next meeting day strictly after `dateKey`. */
export function getFollowingMeetingDateKey(
  dateKey: string,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): string {
  return getNextMeetingDateKey(parseDateKey(dateKey), schedule);
}

export function formatTime(ms: number | null): string {
  if (!ms) return '—';
  const d = new Date(ms);
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatMsToTimeInput(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export function dateKeyAndTimeToMs(dateKey: string, hhmm: string): number | null {
  const dateMatch = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!dateMatch || !timeMatch) return null;

  const y = Number(dateMatch[1]);
  const m = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);
  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);

  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31 ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }

  return new Date(y, m - 1, d, hours, minutes, 0, 0).getTime();
}

export function formatDuration(
  enteredAt: number | null,
  leftAt: number | null,
  nowMs: number = Date.now()
): string {
  if (!enteredAt) return '—';
  const end = leftAt ?? nowMs;
  const diffMin = Math.max(0, Math.floor((end - enteredAt) / 60000));
  if (diffMin < 1) return '< 1m';
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours === 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function getTimeUntilMidnight(now: Date = new Date()): string {
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const diffMs = Math.max(0, midnight.getTime() - now.getTime());
  const totalMin = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return `${hours}h ${mins}m`;
}

export function slugifyMemberKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'guest-member';
}

export type AbsenceClassification = 'excused' | 'unexcused' | null;

export function parseAbsenceClassification(reason: string): {
  classification: AbsenceClassification;
  cleanReason: string;
} {
  const trimmed = reason.trim();
  if (/^unexcused\s*[:\-\u2014]\s*/i.test(trimmed)) {
    return {
      classification: 'unexcused',
      cleanReason: trimmed.replace(/^unexcused\s*[:\-\u2014]\s*/i, '').trim(),
    };
  }
  if (/^excused\s*[:\-\u2014]\s*/i.test(trimmed)) {
    return {
      classification: 'excused',
      cleanReason: trimmed.replace(/^excused\s*[:\-\u2014]\s*/i, '').trim(),
    };
  }
  return { classification: null, cleanReason: trimmed };
}

export const DEFAULT_TARDY_REASON = 'No reason provided';

export function isTardyRecord(
  record: Pick<AbsenceRecord, 'reportType'> | null | undefined
): boolean {
  return record?.reportType === 'tardy';
}

export function formatAbsenceReasonText(
  record: Pick<AbsenceRecord, 'reportType' | 'reason' | 'note'>
): string {
  const { cleanReason } = parseAbsenceClassification(record.reason);
  const trimmedNote = record.note?.trim() ?? '';
  if (isTardyRecord(record)) {
    const hasCustomReason = Boolean(cleanReason && cleanReason !== DEFAULT_TARDY_REASON);
    if (hasCustomReason && trimmedNote) return `${cleanReason} · ${trimmedNote}`;
    if (hasCustomReason) return cleanReason;
    if (trimmedNote) return trimmedNote;
    return DEFAULT_TARDY_REASON;
  }
  const reasonText = cleanReason || 'Absence reported';
  return trimmedNote ? `${reasonText} · ${trimmedNote}` : reasonText;
}

export function getAbsenceReportLabel(
  record: Pick<AbsenceRecord, 'reportType' | 'expectedArrivalTime'> | null | undefined
): string {
  if (!isTardyRecord(record)) return 'Absence';
  if (record?.expectedArrivalTime) {
    return `Tardy · Est. ${formatTimeHHMM(record.expectedArrivalTime)}`;
  }
  return 'Tardy';
}

export function isAttendanceLate(
  record: Pick<AttendanceRecord, 'status' | 'enteredAt' | 'arrivedLate'> | null | undefined,
  matchingAbsence?: Pick<AbsenceRecord, 'createdAt' | 'reportType'> | null
): boolean {
  if (!record || (record.status !== 'in' && record.status !== 'left')) {
    return false;
  }
  if (record.arrivedLate) {
    return true;
  }
  if (matchingAbsence) {
    return (
      isTardyRecord(matchingAbsence) ||
      record.enteredAt === null ||
      matchingAbsence.createdAt <= record.enteredAt
    );
  }
  return false;
}

/**
 * Dates on or before Dec 7, 2026 predated the unacknowledged force sign-out
 * rule, so records on or before this date are never flagged as unacknowledged
 * force sign-outs.
 */
export const UNACKNOWLEDGED_FORCE_SIGNOUT_CUTOFF_DATE = '2026-12-07';

export function isForceSignOutFlagDate(dateKey: string | undefined | null): boolean {
  const trimmed = dateKey?.trim() ?? '';
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(trimmed) &&
    trimmed > UNACKNOWLEDGED_FORCE_SIGNOUT_CUTOFF_DATE
  );
}

export function isUnacknowledgedForceSignOut(
  record: Pick<AttendanceRecord, 'date' | 'status' | 'forceSignedOut'> | null | undefined
): boolean {
  return Boolean(
    record &&
      record.status === 'left' &&
      record.forceSignedOut &&
      isForceSignOutFlagDate(record.date)
  );
}

export const LATE_CHECKOUT_RECORD_THRESHOLD_MS = 60_000;
export const LATE_CHECKOUT_FLAG_THRESHOLD_MS = 10 * 60_000;

function getSelfCheckOutAfterCapAtWithThreshold(
  record:
    | Pick<AttendanceRecord, 'date' | 'status' | 'leftAt' | 'actualLeftAt' | 'forceSignedOut'>
    | null
    | undefined,
  schedule: MeetingSchedule,
  thresholdMs: number
): number | null {
  if (!record || record.status !== 'left' || record.forceSignedOut) {
    return null;
  }
  const actual = record.actualLeftAt ?? null;
  if (typeof actual !== 'number' || !Number.isFinite(actual)) {
    return null;
  }
  const { endMs } = getMeetingWindow(record.date, schedule);
  const capMs = record.leftAt ?? endMs;
  return actual >= capMs + thresholdMs ? actual : null;
}

/**
 * Returns the timestamp when a member actually tapped Check Out at least 1 minute
 * past the meeting's capped end time (`endTime`), or null otherwise.
 */
export function getSelfCheckOutAfterCapAt(
  record:
    | Pick<AttendanceRecord, 'date' | 'status' | 'leftAt' | 'actualLeftAt' | 'forceSignedOut'>
    | null
    | undefined,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): number | null {
  return getSelfCheckOutAfterCapAtWithThreshold(
    record,
    schedule,
    LATE_CHECKOUT_RECORD_THRESHOLD_MS
  );
}

/**
 * Returns the timestamp when a member actually tapped Check Out at least 10 minutes
 * past the meeting's capped end time (`endTime`), or null otherwise.
 * Only check-outs 10+ minutes late are surfaced with yellow late-checkout flags.
 */
export function getLateSelfCheckOutAt(
  record:
    | Pick<AttendanceRecord, 'date' | 'status' | 'leftAt' | 'actualLeftAt' | 'forceSignedOut'>
    | null
    | undefined,
  schedule: MeetingSchedule = DEFAULT_MEETING_SCHEDULE
): number | null {
  return getSelfCheckOutAfterCapAtWithThreshold(
    record,
    schedule,
    LATE_CHECKOUT_FLAG_THRESHOLD_MS
  );
}

export function generateSixDigitPin(): string {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  return String(array[0] % 1000000).padStart(6, '0');
}

export function formatSpacedPin(pin: string): string {
  const clean = pin.replace(/\D/g, '').padStart(6, '0').slice(0, 6);
  return `${clean.slice(0, 3)} ${clean.slice(3, 6)}`;
}

export function generateQrToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function useCurrentDateKey(): string {
  const [dateKey, setDateKey] = useState<string>(() => getLocalDateKey());

  useEffect(() => {
    const checkDate = () => {
      const latest = getLocalDateKey();
      setDateKey((prev) => (prev === latest ? prev : latest));
    };
    const interval = window.setInterval(checkDate, 15000);
    const onVisibility = () => {
      if (!document.hidden) checkDate();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return dateKey;
}
