import {
  formatTime,
  getMeetingSessionState,
  getMeetingWindow,
  isAttendanceLate,
  isTardyRecord,
  parseAbsenceClassification,
  timeToMinutes,
} from './dateUtils';
import type {
  AbsenceRecord,
  AttendanceRecord,
  MeetingSchedule,
  TeamMember,
} from '../types/attendance';

export function formatMinutesLabel(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return '—';
  const rounded = Math.round(minutes);
  if (rounded < 1) return '< 1m';
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return hours === 0 ? `${mins}m` : `${hours}h ${String(mins).padStart(2, '0')}m`;
}

export function getRecordDurationMinutes(
  record: AttendanceRecord,
  schedule: MeetingSchedule,
  nowMs: number = Date.now()
): number | null {
  if (record.enteredAt !== null && record.leftAt !== null) {
    return Math.max(0, Math.floor((record.leftAt - record.enteredAt) / 60000));
  }
  if (record.status === 'in' && record.enteredAt !== null) {
    const cappedEnd = Math.min(nowMs, getMeetingWindow(record.date, schedule).endMs);
    return Math.max(0, Math.floor((cappedEnd - record.enteredAt) / 60000));
  }
  if (typeof record.durationMinutes === 'number' && record.durationMinutes >= 0) {
    return Math.round(record.durationMinutes);
  }
  return null;
}

export function formatMinutesOfDay(minutesFromMidnight: number | null): string {
  if (minutesFromMidnight === null || !Number.isFinite(minutesFromMidnight)) return '—';
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(minutesFromMidnight)));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  const d = new Date(2026, 0, 1, hours, mins, 0, 0);
  return formatTime(d.getTime());
}

function normalizeRecordForStats(
  record: AttendanceRecord,
  nowMs: number,
  schedule: MeetingSchedule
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

export type MeetingTimelineState =
  | 'in-building'
  | 'attended'
  | 'force-signed-out'
  | 'excused-absence'
  | 'unexcused-absence'
  | 'reported-absence'
  | 'missed';

export interface MeetingTimelineEntry {
  date: string;
  meetingNumber: number;
  attended: boolean;
  arrivedLate: boolean;
  state: MeetingTimelineState;
  record: AttendanceRecord | null;
  durationMinutes: number | null;
  absence: AbsenceRecord | null;
}

export interface MemberAttendanceOverview {
  heldDatedMeetingsCount: number;
  attendedDatedCount: number;
  missedDatedCount: number;
  attendanceRatePercent: number | null;
  websiteMeetingsCount: number;
  pastMeetingsCount: number;
  totalMeetings: number;
  totalMinutes: number;
  timedMeetingsCount: number;
  averageMinutes: number | null;
  scheduledDurationMinutes: number | null;
  longestSession: { minutes: number; date: string } | null;
  averageCheckInLabel: string;
  forceSignedOutCount: number;
  lateCount: number;
  lastAttendedDate: string;
  todayRecord: AttendanceRecord | null;
  todayDurationMinutes: number | null;
  currentStreak: number;
  bestStreak: number;
  pastAbsencesCount: number;
  upcomingAbsencesCount: number;
  absencesOnlyCount: number;
  tardiesCount: number;
  excusedAbsencesCount: number;
  unexcusedAbsencesCount: number;
  excusedTardiesCount: number;
  unexcusedTardiesCount: number;
  missedWithAbsenceCount: number;
  timeline: MeetingTimelineEntry[];
}

export function computeMemberAttendanceOverview(input: {
  memberKey: string;
  rosterMember: TeamMember | null;
  allAttendanceRecords: AttendanceRecord[];
  memberAbsences: AbsenceRecord[];
  schedule: MeetingSchedule;
  todayKey: string;
  nowMs: number;
}): MemberAttendanceOverview {
  const {
    memberKey,
    rosterMember,
    allAttendanceRecords,
    memberAbsences,
    schedule,
    todayKey,
    nowMs,
  } = input;

  const teamMeetingDateSet = new Set<string>();
  const attendedByDate = new Map<string, AttendanceRecord>();

  for (const raw of allAttendanceRecords) {
    if (!raw.date || (raw.status !== 'in' && raw.status !== 'left')) continue;
    if (raw.date <= todayKey) {
      teamMeetingDateSet.add(raw.date);
    }
    if (raw.memberKey === memberKey) {
      const normalized = normalizeRecordForStats(raw, nowMs, schedule);
      attendedByDate.set(normalized.date, normalized);
      if (normalized.date <= todayKey) {
        teamMeetingDateSet.add(normalized.date);
      }
    }
  }

  const teamMeetingDates = Array.from(teamMeetingDateSet).sort((a, b) => b.localeCompare(a));

  const absencesByDate = new Map<string, AbsenceRecord>();
  const sortedAbsencesAsc = [...memberAbsences].sort((a, b) => a.createdAt - b.createdAt);
  for (const absence of sortedAbsencesAsc) {
    if (absence.date) {
      absencesByDate.set(absence.date, absence);
    }
  }

  const attendedRecords = Array.from(attendedByDate.values()).sort((a, b) =>
    b.date.localeCompare(a.date)
  );

  let totalMinutes = 0;
  let timedMeetingsCount = 0;
  let forceSignedOutCount = 0;
  let longestSession: { minutes: number; date: string } | null = null;
  let checkInMinutesSum = 0;
  let checkInMinutesCount = 0;

  for (const rec of attendedRecords) {
    if (rec.status === 'left' && rec.forceSignedOut) {
      forceSignedOutCount++;
    }
    const mins = getRecordDurationMinutes(rec, schedule, nowMs);
    if (mins !== null) {
      totalMinutes += mins;
      timedMeetingsCount++;
      if (!longestSession || mins > longestSession.minutes) {
        longestSession = { minutes: mins, date: rec.date };
      }
    }
    if (rec.enteredAt !== null) {
      const enteredDate = new Date(rec.enteredAt);
      checkInMinutesSum += enteredDate.getHours() * 60 + enteredDate.getMinutes();
      checkInMinutesCount++;
    }
  }

  const attendedDatedCount = teamMeetingDates.filter((d) => attendedByDate.has(d)).length;
  const heldDatedMeetingsCount = teamMeetingDates.length;
  const missedDatedCount = Math.max(0, heldDatedMeetingsCount - attendedDatedCount);
  const attendanceRatePercent =
    heldDatedMeetingsCount > 0
      ? Math.round((attendedDatedCount / heldDatedMeetingsCount) * 100)
      : null;

  const pastMeetingsCount = Math.max(0, Math.round(rosterMember?.pastMeetingsCount ?? 0));
  const websiteMeetingsCount = attendedByDate.size;
  const totalMeetings = websiteMeetingsCount + pastMeetingsCount;
  const averageMinutes =
    timedMeetingsCount > 0 ? Math.round(totalMinutes / timedMeetingsCount) : null;

  const scheduledDurationMinutes = schedule.openAllDayOverride
    ? null
    : Math.max(0, timeToMinutes(schedule.endTime) - timeToMinutes(schedule.startTime));

  const averageCheckInLabel =
    checkInMinutesCount > 0
      ? formatMinutesOfDay(checkInMinutesSum / checkInMinutesCount)
      : '—';

  const todayRecord = attendedByDate.get(todayKey) ?? null;
  const todayDurationMinutes = todayRecord
    ? getRecordDurationMinutes(todayRecord, schedule, nowMs)
    : null;

  // Streaks across team meeting dates
  let bestStreak = 0;
  let running = 0;
  for (let i = teamMeetingDates.length - 1; i >= 0; i--) {
    if (attendedByDate.has(teamMeetingDates[i])) {
      running++;
      if (running > bestStreak) bestStreak = running;
    } else {
      running = 0;
    }
  }

  let currentStreak = 0;
  let streakStartIdx = 0;
  if (
    teamMeetingDates.length > 0 &&
    teamMeetingDates[0] === todayKey &&
    !attendedByDate.has(todayKey) &&
    getMeetingSessionState(todayKey, new Date(nowMs), schedule) !== 'ended'
  ) {
    streakStartIdx = 1;
  }
  for (let i = streakStartIdx; i < teamMeetingDates.length; i++) {
    if (attendedByDate.has(teamMeetingDates[i])) {
      currentStreak++;
    } else {
      break;
    }
  }

  let pastAbsencesCount = 0;
  let upcomingAbsencesCount = 0;
  let absencesOnlyCount = 0;
  let tardiesCount = 0;
  let excusedAbsencesCount = 0;
  let unexcusedAbsencesCount = 0;
  let excusedTardiesCount = 0;
  let unexcusedTardiesCount = 0;

  for (const absence of memberAbsences) {
    if (absence.date < todayKey) {
      pastAbsencesCount++;
    } else {
      upcomingAbsencesCount++;
    }
    const { classification } = parseAbsenceClassification(absence.reason);
    if (isTardyRecord(absence)) {
      tardiesCount++;
      if (classification === 'excused') excusedTardiesCount++;
      else if (classification === 'unexcused') unexcusedTardiesCount++;
    } else {
      absencesOnlyCount++;
      if (classification === 'excused') excusedAbsencesCount++;
      else if (classification === 'unexcused') unexcusedAbsencesCount++;
    }
  }

  let missedWithAbsenceCount = 0;
  let lateCount = 0;
  const timeline: MeetingTimelineEntry[] = teamMeetingDates.map((date, idx) => {
    const record = attendedByDate.get(date) ?? null;
    const absence = absencesByDate.get(date) ?? null;
    const durationMinutes = record ? getRecordDurationMinutes(record, schedule, nowMs) : null;
    const arrivedLate = isAttendanceLate(record, absence);
    if (arrivedLate) {
      lateCount++;
    }

    let state: MeetingTimelineState;
    if (record) {
      if (record.status === 'in') {
        state = 'in-building';
      } else if (record.forceSignedOut) {
        state = 'force-signed-out';
      } else {
        state = 'attended';
      }
    } else if (absence) {
      missedWithAbsenceCount++;
      const { classification } = parseAbsenceClassification(absence.reason);
      if (classification === 'excused') state = 'excused-absence';
      else if (classification === 'unexcused') state = 'unexcused-absence';
      else state = 'reported-absence';
    } else {
      state = 'missed';
    }

    return {
      date,
      meetingNumber: teamMeetingDates.length - idx,
      attended: Boolean(record),
      arrivedLate,
      state,
      record,
      durationMinutes,
      absence,
    };
  });

  return {
    heldDatedMeetingsCount,
    attendedDatedCount,
    missedDatedCount,
    attendanceRatePercent,
    websiteMeetingsCount,
    pastMeetingsCount,
    totalMeetings,
    totalMinutes,
    timedMeetingsCount,
    averageMinutes,
    scheduledDurationMinutes,
    longestSession,
    averageCheckInLabel,
    forceSignedOutCount,
    lateCount,
    lastAttendedDate: attendedRecords[0]?.date ?? '',
    todayRecord,
    todayDurationMinutes,
    currentStreak,
    bestStreak,
    pastAbsencesCount,
    upcomingAbsencesCount,
    absencesOnlyCount,
    tardiesCount,
    excusedAbsencesCount,
    unexcusedAbsencesCount,
    excusedTardiesCount,
    unexcusedTardiesCount,
    missedWithAbsenceCount,
    timeline,
  };
}
