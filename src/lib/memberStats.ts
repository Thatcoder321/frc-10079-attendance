import {
  getPreWebsiteTotals,
  type PreWebsiteSession,
} from '../data/preWebsiteAttendance';
import {
  formatTime,
  getLateSelfCheckOutAt,
  getMeetingSessionState,
  getMeetingWindow,
  isAttendanceLate,
  isForceSignOutFlagDate,
  isTardyRecord,
  isUnacknowledgedForceSignOut,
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

// Keep in sync with COMPETITION_WINDOW_* in api/sync-sheets.ts.
export const COMPETITION_WINDOW_START = '2026-12-01';
export const COMPETITION_WINDOW_END = '2027-02-13';
export const COMPETITION_WINDOW_TOTAL_MEETINGS = 24;
export const COMPETITION_MIN_ATTENDANCE_RATE = 0.5;
export const COMPETITION_REQUIRED_MEETINGS = Math.ceil(
  COMPETITION_WINDOW_TOTAL_MEETINGS * COMPETITION_MIN_ATTENDANCE_RATE
);

export interface CompetitionEligibilityProgress {
  windowStart: string;
  windowEnd: string;
  totalMeetings: number;
  requiredMeetings: number;
  requiredPercent: number;
  attendedCount: number;
  onSiteAttendedCount: number;
  excusedAbsenceCount: number;
  heldMeetingsCount: number;
  remainingMeetingsCount: number;
  seasonPercent: number;
  pacePercent: number | null;
  progressTowardCutPercent: number;
  meetingsNeededForCut: number;
  maxPossibleAttended: number;
  maxPossiblePercent: number;
  requirementMet: boolean;
  canStillMakeCut: boolean;
  windowEnded: boolean;
}

export interface MemberAttendanceOverview {
  heldDatedMeetingsCount: number;
  attendedDatedCount: number;
  missedDatedCount: number;
  attendanceRatePercent: number | null;
  websiteMeetingsCount: number;
  pastMeetingsCount: number;
  totalMeetings: number;
  onSiteMinutes: number;
  onSiteTimedMeetingsCount: number;
  preWebsiteMinutes: number;
  preWebsiteTimedMeetingsCount: number;
  preWebsiteSessions: PreWebsiteSession[];
  totalMinutes: number;
  timedMeetingsCount: number;
  averageMinutes: number | null;
  scheduledDurationMinutes: number | null;
  longestSession: { minutes: number; date: string } | null;
  averageCheckInLabel: string;
  forceSignedOutCount: number;
  lateCheckOutCount: number;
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
  missedWithAbsenceCount: number;
  competition: CompetitionEligibilityProgress;
  timeline: MeetingTimelineEntry[];
}

export function computeCompetitionEligibility(input: {
  memberKey: string;
  allAttendanceRecords: AttendanceRecord[];
  memberAbsences: AbsenceRecord[];
  schedule: MeetingSchedule;
  todayKey: string;
  nowMs: number;
}): CompetitionEligibilityProgress {
  const {
    memberKey,
    allAttendanceRecords,
    memberAbsences,
    schedule,
    todayKey,
    nowMs,
  } = input;
  const windowTeamDateSet = new Set<string>();
  const memberOnSiteDateSet = new Set<string>();

  for (const raw of allAttendanceRecords) {
    if (!raw.date || (raw.status !== 'in' && raw.status !== 'left')) continue;
    if (raw.date < COMPETITION_WINDOW_START || raw.date > COMPETITION_WINDOW_END) continue;
    if (raw.date <= todayKey) {
      windowTeamDateSet.add(raw.date);
      if (raw.memberKey === memberKey) {
        memberOnSiteDateSet.add(raw.date);
      }
    }
  }

  // Excused absences count as 1 meeting toward the 24-meeting goal (no hours added),
  // capped to held meeting dates in the competition window and never double-counted with attendance.
  const memberExcusedDateSet = new Set<string>();
  for (const absence of memberAbsences) {
    if (!absence.date || (absence.memberKey && absence.memberKey !== memberKey)) continue;
    if (absence.date < COMPETITION_WINDOW_START || absence.date > COMPETITION_WINDOW_END) continue;
    if (absence.date > todayKey) continue;
    if (isTardyRecord(absence)) continue;
    const { classification } = parseAbsenceClassification(absence.reason);
    if (classification !== 'excused') continue;
    if (windowTeamDateSet.has(absence.date) && !memberOnSiteDateSet.has(absence.date)) {
      memberExcusedDateSet.add(absence.date);
    }
  }

  const onSiteAttendedCount = memberOnSiteDateSet.size;
  const excusedAbsenceCount = memberExcusedDateSet.size;
  const attendedCount = onSiteAttendedCount + excusedAbsenceCount;

  const todayInWindow =
    todayKey >= COMPETITION_WINDOW_START && todayKey <= COMPETITION_WINDOW_END;
  const todayHasTeamLog = todayInWindow && windowTeamDateSet.has(todayKey);
  const todayCreditedByMember =
    todayInWindow &&
    (memberOnSiteDateSet.has(todayKey) || memberExcusedDateSet.has(todayKey));
  const todaySessionState = todayInWindow
    ? getMeetingSessionState(todayKey, new Date(nowMs), schedule)
    : null;
  const todayMeetingEnded = todaySessionState === 'grace' || todaySessionState === 'ended';

  const excludeTodayAsElapsed = todayHasTeamLog && !todayCreditedByMember && !todayMeetingEnded;
  const elapsedCount = excludeTodayAsElapsed
    ? Math.max(0, windowTeamDateSet.size - 1)
    : windowTeamDateSet.size;

  const windowEnded = todayKey > COMPETITION_WINDOW_END;
  const heldMeetingsCount = windowEnded
    ? COMPETITION_WINDOW_TOTAL_MEETINGS
    : Math.min(COMPETITION_WINDOW_TOTAL_MEETINGS, elapsedCount);
  const remainingMeetingsCount = windowEnded
    ? 0
    : Math.max(0, COMPETITION_WINDOW_TOTAL_MEETINGS - heldMeetingsCount);

  const seasonPercent = Math.min(
    100,
    Math.round((attendedCount / COMPETITION_WINDOW_TOTAL_MEETINGS) * 100)
  );
  const pacePercent =
    heldMeetingsCount > 0
      ? Math.min(100, Math.round((attendedCount / heldMeetingsCount) * 100))
      : null;
  const progressTowardCutPercent = Math.min(
    100,
    Math.round((attendedCount / COMPETITION_REQUIRED_MEETINGS) * 100)
  );
  const meetingsNeededForCut = Math.max(0, COMPETITION_REQUIRED_MEETINGS - attendedCount);
  const maxPossibleAttended = Math.max(
    attendedCount,
    Math.min(COMPETITION_WINDOW_TOTAL_MEETINGS, attendedCount + remainingMeetingsCount)
  );
  const maxPossiblePercent = Math.min(
    100,
    Math.round((maxPossibleAttended / COMPETITION_WINDOW_TOTAL_MEETINGS) * 100)
  );

  return {
    windowStart: COMPETITION_WINDOW_START,
    windowEnd: COMPETITION_WINDOW_END,
    totalMeetings: COMPETITION_WINDOW_TOTAL_MEETINGS,
    requiredMeetings: COMPETITION_REQUIRED_MEETINGS,
    requiredPercent: Math.round(COMPETITION_MIN_ATTENDANCE_RATE * 100),
    attendedCount,
    onSiteAttendedCount,
    excusedAbsenceCount,
    heldMeetingsCount,
    remainingMeetingsCount,
    seasonPercent,
    pacePercent,
    progressTowardCutPercent,
    meetingsNeededForCut,
    maxPossibleAttended,
    maxPossiblePercent,
    requirementMet: attendedCount >= COMPETITION_REQUIRED_MEETINGS,
    canStillMakeCut: maxPossibleAttended >= COMPETITION_REQUIRED_MEETINGS,
    windowEnded,
  };
}

export interface TimedAttendanceTotals {
  onSiteMinutes: number;
  onSiteTimedMeetingsCount: number;
  preWebsiteMinutes: number;
  preWebsiteTimedMeetingsCount: number;
  preWebsiteSessions: PreWebsiteSession[];
  totalMinutes: number;
  timedMeetingsCount: number;
  averageMinutes: number | null;
  forceSignedOutCount: number;
  lateCheckOutCount: number;
  longestSession: { minutes: number; date: string } | null;
  averageCheckInLabel: string;
}

/**
 * Aggregates on-site website attendance durations with transcribed pre-website
 * paper sign-in hours for a member, avoiding double-counting if any pre-website
 * date already exists in Firestore attendance records.
 */
export function computeTimedAttendanceTotals(input: {
  memberKey: string;
  attendedRecords: AttendanceRecord[];
  schedule: MeetingSchedule;
  nowMs: number;
}): TimedAttendanceTotals {
  const { memberKey, attendedRecords, schedule, nowMs } = input;
  const attendedDates = new Set<string>();
  let onSiteMinutes = 0;
  let onSiteTimedMeetingsCount = 0;
  let forceSignedOutCount = 0;
  let lateCheckOutCount = 0;
  let longestSession: { minutes: number; date: string } | null = null;
  let checkInMinutesSum = 0;
  let checkInMinutesCount = 0;

  for (const rec of attendedRecords) {
    attendedDates.add(rec.date);
    if (isUnacknowledgedForceSignOut(rec)) {
      forceSignedOutCount++;
    } else if (getLateSelfCheckOutAt(rec, schedule)) {
      lateCheckOutCount++;
    }
    const mins = getRecordDurationMinutes(rec, schedule, nowMs);
    if (mins !== null) {
      onSiteMinutes += mins;
      onSiteTimedMeetingsCount++;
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

  const preWebsite = getPreWebsiteTotals(memberKey);
  const preWebsiteSessions = preWebsite.sessions.filter(
    (session) => !attendedDates.has(session.date)
  );
  let preWebsiteMinutes = 0;
  for (const session of preWebsiteSessions) {
    preWebsiteMinutes += session.minutes;
    if (!longestSession || session.minutes > longestSession.minutes) {
      longestSession = { minutes: session.minutes, date: session.date };
    }
  }

  const preWebsiteTimedMeetingsCount = preWebsiteSessions.length;
  const totalMinutes = onSiteMinutes + preWebsiteMinutes;
  const timedMeetingsCount = onSiteTimedMeetingsCount + preWebsiteTimedMeetingsCount;
  const averageMinutes =
    timedMeetingsCount > 0 ? Math.round(totalMinutes / timedMeetingsCount) : null;
  const averageCheckInLabel =
    checkInMinutesCount > 0
      ? formatMinutesOfDay(checkInMinutesSum / checkInMinutesCount)
      : '—';

  return {
    onSiteMinutes,
    onSiteTimedMeetingsCount,
    preWebsiteMinutes,
    preWebsiteTimedMeetingsCount,
    preWebsiteSessions,
    totalMinutes,
    timedMeetingsCount,
    averageMinutes,
    forceSignedOutCount,
    lateCheckOutCount,
    longestSession,
    averageCheckInLabel,
  };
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

  const {
    onSiteMinutes,
    onSiteTimedMeetingsCount,
    preWebsiteMinutes,
    preWebsiteTimedMeetingsCount,
    preWebsiteSessions,
    totalMinutes,
    timedMeetingsCount,
    averageMinutes,
    forceSignedOutCount,
    lateCheckOutCount,
    longestSession,
    averageCheckInLabel,
  } = computeTimedAttendanceTotals({
    memberKey,
    attendedRecords,
    schedule,
    nowMs,
  });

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

  const scheduledDurationMinutes = schedule.openAllDayOverride
    ? null
    : Math.max(0, timeToMinutes(schedule.endTime) - timeToMinutes(schedule.startTime));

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
  const todayStreakSessionState = getMeetingSessionState(todayKey, new Date(nowMs), schedule);
  if (
    teamMeetingDates.length > 0 &&
    teamMeetingDates[0] === todayKey &&
    !attendedByDate.has(todayKey) &&
    todayStreakSessionState !== 'grace' &&
    todayStreakSessionState !== 'ended'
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

  for (const absence of memberAbsences) {
    if (absence.date < todayKey) {
      pastAbsencesCount++;
    } else {
      upcomingAbsencesCount++;
    }
    if (isTardyRecord(absence)) {
      tardiesCount++;
    } else {
      absencesOnlyCount++;
      const { classification } = parseAbsenceClassification(absence.reason);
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
      } else if (isUnacknowledgedForceSignOut(record)) {
        state = 'force-signed-out';
      } else {
        state = 'attended';
      }
    } else if (absence) {
      missedWithAbsenceCount++;
      if (isTardyRecord(absence)) {
        state = 'reported-absence';
      } else {
        const { classification } = parseAbsenceClassification(absence.reason);
        if (classification === 'excused') state = 'excused-absence';
        else if (classification === 'unexcused') state = 'unexcused-absence';
        else state = 'reported-absence';
      }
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

  const competition = computeCompetitionEligibility({
    memberKey,
    allAttendanceRecords,
    memberAbsences,
    schedule,
    todayKey,
    nowMs,
  });

  return {
    heldDatedMeetingsCount,
    attendedDatedCount,
    missedDatedCount,
    attendanceRatePercent,
    websiteMeetingsCount,
    pastMeetingsCount,
    totalMeetings,
    onSiteMinutes,
    onSiteTimedMeetingsCount,
    preWebsiteMinutes,
    preWebsiteTimedMeetingsCount,
    preWebsiteSessions,
    totalMinutes,
    timedMeetingsCount,
    averageMinutes,
    scheduledDurationMinutes,
    longestSession,
    averageCheckInLabel,
    forceSignedOutCount,
    lateCheckOutCount,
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
    missedWithAbsenceCount,
    competition,
    timeline,
  };
}
