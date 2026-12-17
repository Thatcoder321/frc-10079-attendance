import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CompetitionEligibilityCard } from '../components/CompetitionEligibilityCard';
import { PreWebsiteHoursDetails } from '../components/PreWebsiteHoursDetails';
import {
  AbsenceStatusBadge,
  AbsenceTypeBadge,
  LateArrivalBadge,
  StatusBadge,
} from '../components/StatusBadge';
import { TopNav } from '../components/TopNav';
import { useSchedule } from '../context/ScheduleContext';
import { PRE_WEBSITE_RANGE_LABEL } from '../data/preWebsiteAttendance';
import {
  cancelAbsence,
  formatMethodLabel,
  subscribeAbsencesForMember,
  subscribeAllAttendance,
  subscribeMembers,
} from '../lib/attendanceService';
import {
  DEFAULT_TARDY_REASON,
  formatAbsenceReasonText,
  formatDisplayDate,
  formatMeetingScheduleLabel,
  formatPickerDateLabel,
  formatShortDate,
  formatTime,
  formatTimeHHMM,
  getAbsenceReportLabel,
  getLateSelfCheckOutAt,
  getSelfCheckOutAfterCapAt,
  isAttendanceLate,
  isTardyRecord,
  isUnacknowledgedForceSignOut,
  useCurrentDateKey,
} from '../lib/dateUtils';
import {
  computeMemberAttendanceOverview,
  formatMinutesLabel,
  type MeetingTimelineEntry,
} from '../lib/memberStats';
import {
  subscribeLockedDeviceMember,
  type LockedDeviceMember,
} from '../lib/memberStorage';
import { useRemoteDeviceLockSync } from '../lib/useRemoteDeviceLockSync';
import type { AbsenceRecord, AttendanceRecord, TeamMember } from '../types/attendance';

type MeetingFilter = 'all' | 'attended' | 'missed';
type AbsenceFilter = 'all' | 'upcoming' | 'past';

function renderTimelineBadge(
  entry: MeetingTimelineEntry,
  endTimeLabel: string,
  forceSignOutTimeLabel: string,
  lateCheckOutAt: number | null
) {
  if (entry.state === 'in-building') {
    return <StatusBadge status="in" arrivedLate={entry.arrivedLate} compact />;
  }
  if (entry.state === 'force-signed-out') {
    return (
      <StatusBadge
        status="left"
        forceSignedOut
        arrivedLate={entry.arrivedLate}
        compact
        endTimeLabel={endTimeLabel}
        forceSignOutTimeLabel={forceSignOutTimeLabel}
      />
    );
  }
  if (entry.state === 'attended') {
    if (lateCheckOutAt) {
      return (
        <StatusBadge
          status="left"
          lateCheckOutAt={lateCheckOutAt}
          arrivedLate={entry.arrivedLate}
          compact
          endTimeLabel={endTimeLabel}
          forceSignOutTimeLabel={forceSignOutTimeLabel}
        />
      );
    }
    if (entry.arrivedLate) {
      return (
        <span
          role="status"
          title="Signed in late after reporting an absence"
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 shrink-0"
        >
          <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
          <span className="font-label text-label-sm whitespace-nowrap">Attended · Late</span>
        </span>
      );
    }
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-700/70 dark:text-emerald-200 shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">Attended</span>
      </span>
    );
  }
  if (
    entry.state === 'excused-absence' ||
    entry.state === 'unexcused-absence' ||
    entry.state === 'reported-absence'
  ) {
    if (isTardyRecord(entry.absence)) {
      return <StatusBadge status="absent" labelOverride="Tardy Reported" />;
    }
    return <AbsenceStatusBadge reason={entry.absence?.reason ?? ''} />;
  }
  return (
    <span
      role="status"
      className="inline-flex items-center px-3 py-1 rounded-full bg-surface-canvas border border-outline text-on-surface-variant shrink-0"
    >
      <span className="font-label text-label-sm whitespace-nowrap">Missed</span>
    </span>
  );
}

function getTimelineDetailsText(
  entry: MeetingTimelineEntry,
  endLabel: string,
  forceLabel: string,
  lateCheckOutAt: number | null,
  actualCheckOutAfterCapAt: number | null = null
): string {
  if (entry.record) {
    const rec = entry.record;
    const baseMethod = rec.imported ? 'Imported (Past)' : formatMethodLabel(rec.method);
    const notes: string[] = [];
    if (baseMethod !== '—') notes.push(baseMethod);
    if (isUnacknowledgedForceSignOut(rec)) {
      notes.push(`Did not sign out — forced at ${forceLabel} (capped at ${endLabel})`);
    }
    if (lateCheckOutAt) {
      notes.push(`Signed out late at ${formatTime(lateCheckOutAt)} (capped at ${endLabel})`);
    } else if (actualCheckOutAfterCapAt) {
      notes.push(`Signed out at ${formatTime(actualCheckOutAfterCapAt)} (capped at ${endLabel})`);
    }
    if (entry.arrivedLate) {
      notes.push(
        isTardyRecord(entry.absence)
          ? 'Signed in late (reported tardy)'
          : 'Signed in late (had absence)'
      );
    }
    if (rec.enteredAt === null && rec.durationMinutes === null) {
      notes.push('Marked present');
    }
    return notes.join(' · ') || '—';
  }

  if (entry.absence) {
    const reasonText = formatAbsenceReasonText(entry.absence);
    if (isTardyRecord(entry.absence)) {
      const parts = [getAbsenceReportLabel(entry.absence)];
      if (reasonText && reasonText !== DEFAULT_TARDY_REASON) {
        parts.push(reasonText);
      }
      return parts.join(' · ');
    }
    return reasonText;
  }

  return 'No check-in or absence logged';
}

export function MemberStatsPage() {
  const todayKey = useCurrentDateKey();
  const { schedule } = useSchedule();

  const [lockedMember, setLockedMember] = useState<LockedDeviceMember | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [memberAbsences, setMemberAbsences] = useState<AbsenceRecord[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [historyExpanded, setHistoryExpanded] = useState(true);
  const [meetingFilter, setMeetingFilter] = useState<MeetingFilter>('all');
  const [meetingSearch, setMeetingSearch] = useState('');

  const [absencesExpanded, setAbsencesExpanded] = useState(true);
  const [absenceFilter, setAbsenceFilter] = useState<AbsenceFilter>('all');
  const [absenceSearch, setAbsenceSearch] = useState('');

  useEffect(() => {
    return subscribeLockedDeviceMember(setLockedMember);
  }, []);

  useEffect(() => {
    return subscribeMembers(setMembers);
  }, []);

  useRemoteDeviceLockSync(lockedMember, members);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setMeetingSearch('');
    setAbsenceSearch('');
    setMeetingFilter('all');
    setAbsenceFilter('all');

    if (!lockedMember?.memberId) {
      setAllAttendance([]);
      setMemberAbsences([]);
      setLoadingAttendance(false);
      return;
    }

    setLoadingAttendance(true);
    let firstAttEmit = true;
    const unsubAtt = subscribeAllAttendance((records) => {
      setAllAttendance(records);
      if (firstAttEmit) {
        firstAttEmit = false;
        setLoadingAttendance(false);
      }
    });
    const unsubAbs = subscribeAbsencesForMember(lockedMember.memberId, setMemberAbsences);

    return () => {
      unsubAtt();
      unsubAbs();
    };
  }, [lockedMember?.memberId]);

  const rosterMember = useMemo(
    () => (lockedMember ? members.find((m) => m.id === lockedMember.memberId) ?? null : null),
    [lockedMember, members]
  );

  const lockedMemberMissingFromRoster = Boolean(
    lockedMember && members.length > 0 && !rosterMember
  );

  const displayName = rosterMember?.name || lockedMember?.memberName || '';
  const fullName =
    rosterMember?.fullName && rosterMember.fullName !== displayName ? rosterMember.fullName : '';

  useEffect(() => {
    document.title = displayName
      ? `${displayName} · My Stats | FRC Team 10079`
      : 'My Stats | FRC Team 10079';
    return () => {
      document.title = 'FRC Team 10079 · Attendance';
    };
  }, [displayName]);

  const overview = useMemo(() => {
    if (!lockedMember?.memberId) return null;
    return computeMemberAttendanceOverview({
      memberKey: lockedMember.memberId,
      rosterMember,
      allAttendanceRecords: allAttendance,
      memberAbsences,
      schedule,
      todayKey,
      nowMs,
    });
  }, [allAttendance, lockedMember?.memberId, memberAbsences, nowMs, rosterMember, schedule, todayKey]);

  const endLabel = formatTimeHHMM(schedule.endTime);
  const forceLabel = formatTimeHHMM(schedule.forceSignOutTime);
  const scheduleLabel = formatMeetingScheduleLabel(schedule);

  const filteredTimeline = useMemo(() => {
    if (!overview) return [];
    const q = meetingSearch.trim().toLowerCase();

    return overview.timeline.filter((entry) => {
      if (meetingFilter === 'attended' && !entry.attended) return false;
      if (meetingFilter === 'missed' && entry.attended) return false;
      if (!q) return true;

      const statusWords =
        (entry.state === 'in-building'
          ? 'in building attended'
          : entry.state === 'force-signed-out'
            ? 'attended force signed out'
            : entry.state === 'attended'
              ? 'attended present'
              : entry.state === 'excused-absence'
                ? 'absent excused'
                : entry.state === 'unexcused-absence'
                  ? 'absent unexcused'
                  : entry.state === 'reported-absence'
                    ? 'absent reported'
                    : 'missed absent') +
        (entry.arrivedLate ? ' late' : '') +
        (isTardyRecord(entry.absence) ? ' tardy' : '');

      const lateCheckOutAt = getLateSelfCheckOutAt(entry.record, schedule);
      const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(entry.record, schedule);
      const searchable = [
        `#${entry.meetingNumber}`,
        entry.date,
        formatShortDate(entry.date),
        formatDisplayDate(entry.date),
        formatPickerDateLabel(entry.date),
        statusWords,
        getTimelineDetailsText(
          entry,
          endLabel,
          forceLabel,
          lateCheckOutAt,
          actualCheckOutAfterCapAt
        ),
      ]
        .join(' ')
        .toLowerCase();

      return searchable.includes(q);
    });
  }, [endLabel, forceLabel, meetingFilter, meetingSearch, overview, schedule]);

  const sortedMemberAbsences = useMemo(
    () => [...memberAbsences].sort((a, b) => b.date.localeCompare(a.date)),
    [memberAbsences]
  );

  const filteredAbsences = useMemo(() => {
    const q = absenceSearch.trim().toLowerCase();
    return sortedMemberAbsences.filter((item) => {
      if (absenceFilter === 'upcoming' && item.date < todayKey) return false;
      if (absenceFilter === 'past' && item.date >= todayKey) return false;
      if (!q) return true;

      const searchable = [
        item.date,
        formatShortDate(item.date),
        formatDisplayDate(item.date),
        formatPickerDateLabel(item.date),
        getAbsenceReportLabel(item),
        item.reason,
        item.note,
      ]
        .join(' ')
        .toLowerCase();

      return searchable.includes(q);
    });
  }, [absenceFilter, absenceSearch, sortedMemberAbsences, todayKey]);

  return (
    <div className="min-h-screen flex flex-col bg-surface-canvas">
      <TopNav />

      {!lockedMember ? (
        <main className="flex-1 w-full max-w-workspace-max mx-auto px-gutter-md sm:px-gutter-lg py-gutter-xl flex items-center justify-center">
          <article className="w-full bg-surface border border-outline rounded-lg p-gutter-lg sm:p-gutter-xl flex flex-col items-center text-center gap-gutter-md">
            <span className="w-12 h-12 rounded-full bg-primary-container text-on-primary-container inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]" aria-hidden="true">
                lock
              </span>
            </span>

            <div className="flex flex-col gap-gutter-xs max-w-md">
              <h1 className="font-headline text-headline-lg text-on-surface">
                My Attendance Stats
              </h1>
              <p className="font-body text-body-md text-on-surface-variant text-pretty">
                Your personal meeting hours, attendance rate, and history unlock automatically once this device is linked to your name.
              </p>
              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                Check in at a meeting or report an absence once from this browser to link your name to this device.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
              <Link
                to="/"
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-2.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 font-label text-label-md transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  login
                </span>
                <span>Go to Check In / Out</span>
              </Link>
              <Link
                to="/absence"
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-2.5 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 font-label text-label-md transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  event_busy
                </span>
                <span>Report Absence</span>
              </Link>
            </div>
          </article>
        </main>
      ) : (
        <main className="flex-1 w-full max-w-5xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg sm:py-gutter-xl flex flex-col gap-gutter-lg">
          {/* Identity & Status Hero */}
          <section
            aria-labelledby="member-stats-heading"
            className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <h1 id="member-stats-heading" className="font-headline text-headline-lg text-on-surface">
                    {displayName}’s Stats
                  </h1>
                  {fullName && (
                    <span className="font-body text-body-md text-on-surface-variant">
                      ({fullName})
                    </span>
                  )}
                  {rosterMember?.subteam && (
                    <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-label text-label-sm text-on-surface-variant">
                      {rosterMember.subteam}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm shrink-0">
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      lock
                    </span>
                    <span>Locked to this device</span>
                  </span>
                </div>

                {overview?.todayRecord?.status === 'in' ? (
                  <p
                    className={`font-body text-body-md flex flex-wrap items-center gap-1.5 ${
                      isAttendanceLate(
                        overview.todayRecord,
                        sortedMemberAbsences.find((a) => a.date === todayKey) ?? null
                      )
                        ? 'text-amber-900 dark:text-amber-300'
                        : 'text-on-primary-container'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full inline-block ${
                        isAttendanceLate(
                          overview.todayRecord,
                          sortedMemberAbsences.find((a) => a.date === todayKey) ?? null
                        )
                          ? 'bg-amber-600 dark:bg-amber-400'
                          : 'bg-primary dark:bg-blue-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {isAttendanceLate(
                        overview.todayRecord,
                        sortedMemberAbsences.find((a) => a.date === todayKey) ?? null
                      )
                        ? 'Checked in late today (had reported absence)'
                        : 'Currently checked in today'}{' '}
                      · Entered at{' '}
                      <span className="font-mono text-mono-md tabular-nums">
                        {formatTime(overview.todayRecord.enteredAt)}
                      </span>{' '}
                      ·{' '}
                      <span className="font-mono text-mono-md tabular-nums">
                        {formatMinutesLabel(overview.todayDurationMinutes)}
                      </span>{' '}
                      attended so far
                    </span>
                  </p>
                ) : (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    {overview?.lastAttendedDate
                      ? `Last attended ${formatDisplayDate(overview.lastAttendedDate)}`
                      : 'No website check-ins logged yet'}
                    {overview && overview.forceSignedOutCount > 0
                      ? ` · ${overview.forceSignedOutCount} unacknowledged force ${
                          overview.forceSignedOutCount === 1 ? 'sign-out' : 'sign-outs'
                        }`
                      : ''}
                    {overview && overview.lateCheckOutCount > 0
                      ? ` · ${overview.lateCheckOutCount} late ${
                          overview.lateCheckOutCount === 1 ? 'check-out' : 'check-outs'
                        } past ${endLabel}`
                      : ''}
                  </p>
                )}

                <p className="font-body text-body-sm text-on-surface-variant">
                  Meetings: {scheduleLabel}. Wrong name on this device? Ask a mentor or admin to reset it in the Admin Console.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-gutter-xs shrink-0">
                <Link
                  to="/"
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 font-label text-label-md transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    login
                  </span>
                  <span>Check In / Out</span>
                </Link>
                <Link
                  to="/absence"
                  className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 font-label text-label-md transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    event_busy
                  </span>
                  <span>Report Absence</span>
                </Link>
              </div>
            </div>

            {lockedMemberMissingFromRoster && (
              <div
                role="alert"
                className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-start gap-gutter-xs"
              >
                <span className="material-symbols-outlined text-[18px] text-on-surface shrink-0 mt-0.5" aria-hidden="true">
                  warning
                </span>
                <p className="font-body text-body-sm text-on-surface">
                  {lockedMember.memberName} is no longer on the active team roster. Historical logs remain visible below, and an admin can reset this device lock if needed.
                </p>
              </div>
            )}
          </section>

          {/* 4 Key Attendance Summary Cards */}
          {overview && (
            <section
              aria-label="Attendance summary metrics"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md"
            >
              <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col gap-2">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Meetings Attended
                  </span>
                  {overview.attendanceRatePercent !== null && (
                    <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-mono text-mono-sm tabular-nums">
                      {overview.attendanceRatePercent}%
                    </span>
                  )}
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                    {overview.attendedDatedCount}
                  </span>
                  <span className="font-mono text-title-md tabular-nums text-on-surface-variant">
                    / {overview.heldDatedMeetingsCount}
                  </span>
                </div>

                {overview.heldDatedMeetingsCount > 0 && (
                  <div
                    aria-hidden="true"
                    className="w-full h-1.5 rounded-full bg-surface-canvas border border-outline overflow-hidden"
                  >
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{ width: `${overview.attendanceRatePercent ?? 0}%` }}
                    />
                  </div>
                )}

                <span className="font-body text-body-sm text-on-surface-variant">
                  {overview.pastMeetingsCount > 0
                    ? `+${overview.pastMeetingsCount} prior (Sept 10 – Nov 20) · ${overview.totalMeetings} total`
                    : `${overview.attendedDatedCount} attended · ${overview.missedDatedCount} missed`}
                </span>
              </article>

              <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Total Time Attended
                </span>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {overview.timedMeetingsCount > 0 ? formatMinutesLabel(overview.totalMinutes) : '0m'}
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  {(overview.totalMinutes / 60).toFixed(2)} hrs across {overview.timedMeetingsCount} timed{' '}
                  {overview.timedMeetingsCount === 1 ? 'meeting' : 'meetings'}
                </span>
                {overview.preWebsiteMinutes > 0 && (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    {formatMinutesLabel(overview.onSiteMinutes)} on site +{' '}
                    {formatMinutesLabel(overview.preWebsiteMinutes)} prior ({PRE_WEBSITE_RANGE_LABEL})
                  </span>
                )}
                {overview.todayRecord?.status === 'in' && (
                  <span className="font-label text-label-sm text-on-primary-container">
                    Includes today ({formatMinutesLabel(overview.todayDurationMinutes)})
                  </span>
                )}
              </article>

              <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col gap-2">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Average Time / Meeting
                </span>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {formatMinutesLabel(overview.averageMinutes)}
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  {overview.scheduledDurationMinutes !== null
                    ? `Full meeting: ${formatMinutesLabel(overview.scheduledDurationMinutes)}`
                    : `Across ${overview.timedMeetingsCount} timed meetings`}
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  {overview.longestSession
                    ? `Longest: ${formatMinutesLabel(overview.longestSession.minutes)} (${formatShortDate(overview.longestSession.date)})`
                    : 'Longest: —'}
                </span>
              </article>

              <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col gap-2">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Attendance Streak
                  </span>
                  {overview.bestStreak > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-surface-canvas border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                      Best {overview.bestStreak}
                    </span>
                  )}
                </div>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {overview.currentStreak}{' '}
                  <span className="font-body text-body-md font-normal text-on-surface-variant">
                    {overview.currentStreak === 1 ? 'meeting' : 'meetings'}
                  </span>
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  Avg check-in: {overview.averageCheckInLabel}
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  {memberAbsences.length === 0
                    ? 'No absences or tardies reported'
                    : [
                        overview.absencesOnlyCount > 0
                          ? `${overview.absencesOnlyCount} ${
                              overview.absencesOnlyCount === 1 ? 'absence' : 'absences'
                            } (${overview.excusedAbsencesCount} excused, ${overview.unexcusedAbsencesCount} unexcused)`
                          : null,
                        overview.tardiesCount > 0
                          ? `${overview.tardiesCount} ${
                              overview.tardiesCount === 1 ? 'tardy' : 'tardies'
                            }`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                </span>
              </article>
            </section>
          )}

          {/* Competition Eligibility (24 meetings Dec 1 – Feb 13, 50% minimum) */}
          {overview && (
            <CompetitionEligibilityCard
              eligibility={overview.competition}
              memberName={displayName}
              viewer="member"
              surface="card"
            />
          )}

          {/* Meeting-by-Meeting Breakdown */}
          {overview && (
            <section
              aria-labelledby="stats-meetings-heading"
              className="bg-surface border border-outline rounded-lg overflow-hidden flex flex-col"
            >
              <div
                className={`p-gutter-md sm:p-gutter-lg flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-md ${
                  historyExpanded ? 'border-b border-outline' : ''
                }`}
              >
                <div className="flex flex-col gap-gutter-xs">
                  <h2 id="stats-meetings-heading" className="font-title text-title-lg text-on-surface">
                    <button
                      type="button"
                      aria-expanded={historyExpanded}
                      onClick={() => setHistoryExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-gutter-xs text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      <span
                        className="material-symbols-outlined text-[22px] text-on-surface-variant group-hover:text-on-surface shrink-0"
                        aria-hidden="true"
                      >
                        {historyExpanded ? 'expand_less' : 'expand_more'}
                      </span>
                      <span>Team Meetings History</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {filteredTimeline.length}
                        {meetingFilter !== 'all' || meetingSearch.trim()
                          ? ` / ${overview.heldDatedMeetingsCount}`
                          : ''}
                      </span>
                    </button>
                  </h2>
                  <p className="font-body text-body-sm text-on-surface-variant pl-7">
                    Every team meeting held so far ({overview.attendedDatedCount} attended out of{' '}
                    {overview.heldDatedMeetingsCount}), with your check-in times and meeting durations.
                  </p>
                </div>

                {historyExpanded && (
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <div
                      role="group"
                      aria-label="Filter meetings by attendance"
                      className="flex flex-wrap items-center gap-1"
                    >
                      {(
                        [
                          {
                            key: 'all',
                            label: `All (${overview.heldDatedMeetingsCount})`,
                          },
                          {
                            key: 'attended',
                            label: `Attended (${overview.attendedDatedCount})`,
                          },
                          {
                            key: 'missed',
                            label: `Missed (${overview.missedDatedCount})`,
                          },
                        ] as const
                      ).map((tab) => {
                        const active = meetingFilter === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setMeetingFilter(tab.key)}
                            className={
                              active
                                ? 'px-3 py-1.5 rounded-full bg-primary text-on-primary font-label text-label-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1'
                                : 'px-3 py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1'
                            }
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    <search className="relative flex items-center w-full sm:w-64">
                      <label htmlFor="stats-meeting-search" className="sr-only">
                        Search meetings by date, status, or method
                      </label>
                      <span
                        className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                        aria-hidden="true"
                      >
                        search
                      </span>
                      <input
                        id="stats-meeting-search"
                        type="search"
                        value={meetingSearch}
                        onChange={(e) => setMeetingSearch(e.target.value)}
                        placeholder="Search date, status, method..."
                        className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                      />
                    </search>
                  </div>
                )}
              </div>

              {historyExpanded &&
                (loadingAttendance ? (
                  <p className="p-gutter-xl text-center font-body text-body-sm text-on-surface-variant">
                    Loading meeting history...
                  </p>
                ) : filteredTimeline.length === 0 ? (
                  <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-xs">
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {overview.heldDatedMeetingsCount === 0
                        ? 'No team meetings have been logged yet.'
                        : 'No meetings match the current filter or search.'}
                    </p>
                    {(meetingFilter !== 'all' || meetingSearch.trim()) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMeetingFilter('all');
                          setMeetingSearch('');
                        }}
                        className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4 px-2 py-1"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Mobile Stacked List */}
                    <ul className="sm:hidden divide-y divide-outline">
                      {filteredTimeline.map((entry) => {
                        const rec = entry.record;
                        const durationText = formatMinutesLabel(entry.durationMinutes);
                        const lateCheckOutAt = getLateSelfCheckOutAt(rec, schedule);
                        const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(rec, schedule);

                        return (
                          <li
                            key={entry.date}
                            className={`p-gutter-md flex flex-col gap-2.5 ${
                              entry.state === 'in-building'
                                ? 'bg-primary-container/25'
                                : !entry.attended
                                  ? 'bg-surface-canvas/60'
                                  : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-gutter-sm">
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-mono-sm text-on-surface-variant">
                                    #{entry.meetingNumber}
                                  </span>
                                  <span className="font-title text-title-md text-on-surface">
                                    {formatShortDate(entry.date)}
                                  </span>
                                </div>
                                <span className="font-mono text-mono-sm text-on-surface-variant">
                                  {entry.date}
                                </span>
                              </div>
                              {renderTimelineBadge(entry, endLabel, forceLabel, lateCheckOutAt)}
                            </div>

                            <div className="grid grid-cols-3 gap-gutter-sm bg-surface-canvas border border-outline rounded-md px-3 py-2">
                              <div className="flex flex-col">
                                <span className="font-label text-label-sm text-on-surface-variant">
                                  In
                                </span>
                                <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                                  {formatTime(rec?.enteredAt ?? null)}
                                </span>
                              </div>
                              <div className="flex flex-col">
                                <span className="font-label text-label-sm text-on-surface-variant">
                                  Out
                                </span>
                                <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                                  {formatTime(rec?.leftAt ?? null)}
                                </span>
                                {lateCheckOutAt && (
                                  <span className="font-body text-[11px] text-amber-800 dark:text-amber-300">
                                    Actual {formatTime(lateCheckOutAt)}
                                  </span>
                                )}
                                {!lateCheckOutAt && actualCheckOutAfterCapAt && (
                                  <span className="font-body text-[11px] text-on-surface-variant">
                                    Actual {formatTime(actualCheckOutAfterCapAt)}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-col">
                                <span className="font-label text-label-sm text-on-surface-variant">
                                  Duration
                                </span>
                                <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                                  {durationText}
                                </span>
                              </div>
                            </div>

                            <p className="font-body text-body-sm text-on-surface-variant">
                              {getTimelineDetailsText(
                                entry,
                                endLabel,
                                forceLabel,
                                lateCheckOutAt,
                                actualCheckOutAfterCapAt
                              )}
                            </p>
                          </li>
                        );
                      })}
                    </ul>

                    {/* Desktop Semantic Scrollable Table */}
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby="stats-meetings-heading"
                      className="hidden sm:block overflow-x-auto max-h-[34rem] overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      <table className="w-full text-left border-collapse">
                        <caption className="sr-only">
                          Meeting-by-meeting attendance and duration history for {displayName}
                        </caption>
                        <thead className="sticky top-0 bg-surface-canvas border-b border-outline z-10">
                          <tr>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Meeting
                              </span>
                            </th>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Attendance
                              </span>
                            </th>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Time In
                              </span>
                            </th>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Time Out
                              </span>
                            </th>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Time at Meeting
                              </span>
                            </th>
                            <th scope="col" className="py-2.5 px-gutter-md">
                              <span className="font-label text-label-sm text-on-surface-variant">
                                Details
                              </span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-outline">
                          {filteredTimeline.map((entry) => {
                            const rec = entry.record;
                            const durationText = formatMinutesLabel(entry.durationMinutes);
                            const lateCheckOutAt = getLateSelfCheckOutAt(rec, schedule);
                            const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(rec, schedule);

                            return (
                              <tr
                                key={entry.date}
                                className={
                                  entry.state === 'in-building'
                                    ? 'bg-primary-container/25 hover:bg-primary-container/35 transition-colors duration-state-change'
                                    : !entry.attended
                                      ? 'bg-surface-canvas/50 hover:bg-surface-canvas transition-colors duration-state-change'
                                      : 'hover:bg-surface-canvas transition-colors duration-state-change'
                                }
                              >
                                <th scope="row" className="py-3 px-gutter-md font-normal">
                                  <div className="flex items-baseline gap-2">
                                    <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                                      #{entry.meetingNumber}
                                    </span>
                                    <div>
                                      <span className="font-mono text-mono-md text-on-surface block">
                                        {formatShortDate(entry.date)}
                                      </span>
                                      <span className="font-mono text-[11px] text-on-surface-variant block">
                                        {entry.date}
                                      </span>
                                    </div>
                                  </div>
                                </th>
                                <td className="py-3 px-gutter-md">
                                  {renderTimelineBadge(entry, endLabel, forceLabel, lateCheckOutAt)}
                                </td>
                                <td className="py-3 px-gutter-md font-mono text-mono-sm tabular-nums text-on-surface">
                                  {formatTime(rec?.enteredAt ?? null)}
                                </td>
                                <td className="py-3 px-gutter-md font-mono text-mono-sm tabular-nums text-on-surface">
                                  {formatTime(rec?.leftAt ?? null)}
                                  {lateCheckOutAt && (
                                    <span className="block font-body text-[11px] text-amber-800 dark:text-amber-300">
                                      Clicked out {formatTime(lateCheckOutAt)}
                                    </span>
                                  )}
                                  {!lateCheckOutAt && actualCheckOutAfterCapAt && (
                                    <span className="block font-body text-[11px] text-on-surface-variant">
                                      Clicked out {formatTime(actualCheckOutAfterCapAt)}
                                    </span>
                                  )}
                                </td>
                                <td
                                  className={`py-3 px-gutter-md font-mono text-mono-sm tabular-nums ${
                                    entry.state === 'in-building'
                                      ? 'text-on-primary-container font-semibold'
                                      : entry.attended
                                        ? 'text-on-surface font-medium'
                                        : 'text-on-surface-variant'
                                  }`}
                                >
                                  {durationText}
                                </td>
                                <td className="py-3 px-gutter-md font-body text-body-sm text-on-surface-variant">
                                  {getTimelineDetailsText(
                                    entry,
                                    endLabel,
                                    forceLabel,
                                    lateCheckOutAt,
                                    actualCheckOutAfterCapAt
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                ))}
            </section>
          )}

          {/* Member Absences (Past & Upcoming) */}
          {overview && (
            <section
              aria-labelledby="stats-absences-heading"
              className="bg-surface border border-outline rounded-lg overflow-hidden flex flex-col"
            >
              <div
                className={`p-gutter-md sm:p-gutter-lg flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-md ${
                  absencesExpanded ? 'border-b border-outline' : ''
                }`}
              >
                <div className="flex flex-col gap-gutter-xs">
                  <h2 id="stats-absences-heading" className="font-title text-title-lg text-on-surface">
                    <button
                      type="button"
                      aria-expanded={absencesExpanded}
                      onClick={() => setAbsencesExpanded((prev) => !prev)}
                      className="inline-flex items-center gap-gutter-xs text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    >
                      <span
                        className="material-symbols-outlined text-[22px] text-on-surface-variant group-hover:text-on-surface shrink-0"
                        aria-hidden="true"
                      >
                        {absencesExpanded ? 'expand_less' : 'expand_more'}
                      </span>
                      <span>My Reported Absences &amp; Tardies</span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                        {filteredAbsences.length}
                        {absenceFilter !== 'all' || absenceSearch.trim()
                          ? ` / ${memberAbsences.length}`
                          : ''}
                      </span>
                    </button>
                  </h2>
                  <p className="font-body text-body-sm text-on-surface-variant pl-7">
                    Upcoming and past absence and tardy notices linked to {displayName}.
                  </p>
                </div>

                {absencesExpanded && (
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <div
                      role="group"
                      aria-label="Filter absences and tardies by time"
                      className="flex items-center gap-1"
                    >
                      {(
                        [
                          { key: 'all', label: `All (${memberAbsences.length})` },
                          { key: 'upcoming', label: `Upcoming (${overview.upcomingAbsencesCount})` },
                          { key: 'past', label: `Past (${overview.pastAbsencesCount})` },
                        ] as const
                      ).map((tab) => {
                        const active = absenceFilter === tab.key;
                        return (
                          <button
                            key={tab.key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setAbsenceFilter(tab.key)}
                            className={
                              active
                                ? 'px-3 py-1.5 rounded-full bg-primary text-on-primary font-label text-label-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1'
                                : 'px-3 py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1'
                            }
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>

                    <search className="relative flex items-center w-full sm:w-64">
                      <label htmlFor="stats-absence-search" className="sr-only">
                        Search absences and tardies by date, type, or reason
                      </label>
                      <span
                        className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                        aria-hidden="true"
                      >
                        search
                      </span>
                      <input
                        id="stats-absence-search"
                        type="search"
                        value={absenceSearch}
                        onChange={(e) => setAbsenceSearch(e.target.value)}
                        placeholder="Search date, type, or reason..."
                        className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                      />
                    </search>
                  </div>
                )}
              </div>

              {absencesExpanded &&
                (filteredAbsences.length === 0 ? (
                  <div className="p-gutter-xl text-center flex flex-col items-center gap-gutter-xs">
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {memberAbsences.length === 0
                        ? `No absences or tardies reported for ${displayName}.`
                        : 'No absences or tardies match this filter.'}
                    </p>
                    {memberAbsences.length === 0 ? (
                      <Link
                        to="/absence"
                        className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4 px-2 py-1"
                      >
                        Need to miss a meeting or arrive late? Report it here
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setAbsenceFilter('all');
                          setAbsenceSearch('');
                        }}
                        className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4 px-2 py-1"
                      >
                        Reset filters
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-outline max-h-80 overflow-y-auto">
                    {filteredAbsences.map((item) => {
                      const isPast = item.date < todayKey;
                      const isToday = item.date === todayKey;
                      const reasonText = formatAbsenceReasonText(item);
                      const noticeWord = isTardyRecord(item) ? 'tardy' : 'absence';
                      const lateAttendance =
                        overview.timeline.find((e) => e.date === item.date)?.record ?? null;
                      return (
                        <li
                          key={item.id}
                          className="px-gutter-md sm:px-gutter-lg py-3 flex flex-wrap items-center justify-between gap-gutter-sm hover:bg-surface-canvas transition-colors duration-state-change"
                        >
                          <div className="flex flex-col gap-1">
                            <div className="flex flex-wrap items-center gap-gutter-xs">
                              <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                                {formatShortDate(item.date)} ({item.date})
                              </span>
                              <AbsenceTypeBadge
                                reportType={item.reportType}
                                expectedArrivalTime={item.expectedArrivalTime}
                              />
                              <AbsenceStatusBadge reason={item.reason} reportType={item.reportType} />
                              {lateAttendance && (
                                <LateArrivalBadge enteredAt={lateAttendance.enteredAt} />
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full font-label text-label-sm ${
                                  isToday
                                    ? 'bg-primary-container text-on-primary-container'
                                    : isPast
                                      ? 'bg-surface-canvas border border-outline text-on-surface-variant'
                                      : 'bg-surface border border-outline-strong text-on-surface'
                                }`}
                              >
                                {isToday ? 'Today' : isPast ? 'Past' : 'Upcoming'}
                              </span>
                            </div>
                            <span className="font-body text-body-sm text-on-surface-variant">
                              {reasonText}
                            </span>
                          </div>

                          {!isPast && !lateAttendance && (
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  !window.confirm(
                                    `Cancel ${noticeWord} report for ${formatShortDate(item.date)}?`
                                  )
                                ) {
                                  return;
                                }
                                cancelAbsence(item.id);
                              }}
                              className="text-on-surface-variant hover:text-on-surface underline underline-offset-4 font-label text-label-sm transition-colors duration-state-change shrink-0 py-1 px-2"
                            >
                              Cancel
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ))}
            </section>
          )}

          {overview && overview.preWebsiteSessions.length > 0 && (
            <PreWebsiteHoursDetails
              sessions={overview.preWebsiteSessions}
              totalMinutes={overview.preWebsiteMinutes}
            />
          )}
        </main>
      )}
    </div>
  );
}
