import { useEffect, useMemo, useState } from 'react';
import { AbsenceExcuseButton } from './AbsenceExcuseButton';
import { CompetitionEligibilityCard } from './CompetitionEligibilityCard';
import { PreWebsiteHoursDetails } from './PreWebsiteHoursDetails';
import { RosterPickerDialog } from './RosterPickerDialog';
import {
  AbsenceStatusBadge,
  AbsenceTypeBadge,
  LateArrivalBadge,
  StatusBadge,
} from './StatusBadge';
import { PRE_WEBSITE_RANGE_LABEL } from '../data/preWebsiteAttendance';
import {
  cancelAbsence,
  deleteAttendanceRecord,
  formatMethodLabel,
  normalizeAttendanceRecord,
  resetMemberDeviceLock,
  subscribeAllAttendance,
  subscribeAttendanceForMember,
} from '../lib/attendanceService';
import {
  formatAbsenceReasonText,
  formatDisplayDate,
  formatDuration,
  formatPickerDateLabel,
  formatShortDate,
  formatTime,
  formatTimeHHMM,
  getAbsenceReportLabel,
  getLateSelfCheckOutAt,
  getSelfCheckOutAfterCapAt,
  getMeetingWindow,
  isAttendanceLate,
  isTardyRecord,
  isUnacknowledgedForceSignOut,
} from '../lib/dateUtils';
import {
  computeCompetitionEligibility,
  computeTimedAttendanceTotals,
  formatMinutesLabel,
} from '../lib/memberStats';
import type {
  AbsenceRecord,
  AttendanceRecord,
  MeetingSchedule,
  TeamMember,
} from '../types/attendance';

interface MemberSummarySectionProps {
  members: TeamMember[];
  absences: AbsenceRecord[];
  schedule: MeetingSchedule;
  todayKey: string;
  nowMs: number;
  adminEmail?: string;
  expanded: boolean;
  onToggleExpanded: () => void;
  selectedMemberKey: string;
  selectedMemberFallbackName?: string;
  onSelectMember: (memberKey: string, memberName: string) => void;
  onJumpToDate: (dateKey: string) => void;
  onEditRecord: (record: AttendanceRecord) => void;
}

type MemberAbsenceFilter = 'all' | 'past' | 'upcoming';

export function MemberSummarySection({
  members,
  absences,
  schedule,
  todayKey,
  nowMs,
  adminEmail = 'Admin',
  expanded,
  onToggleExpanded,
  selectedMemberKey,
  selectedMemberFallbackName,
  onSelectMember,
  onJumpToDate,
  onEditRecord,
}: MemberSummarySectionProps) {
  const [rawRecords, setRawRecords] = useState<AttendanceRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [allAttendanceLoaded, setAllAttendanceLoaded] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [meetingsExpanded, setMeetingsExpanded] = useState(true);
  const [absencesExpanded, setAbsencesExpanded] = useState(true);
  const [meetingSearch, setMeetingSearch] = useState('');
  const [absenceFilter, setAbsenceFilter] = useState<MemberAbsenceFilter>('all');
  const [absenceSearch, setAbsenceSearch] = useState('');
  const [resettingLock, setResettingLock] = useState(false);
  const [lockResetBanner, setLockResetBanner] = useState('');

  useEffect(() => {
    setMeetingSearch('');
    setAbsenceSearch('');
    setAbsenceFilter('all');
    setLockResetBanner('');

    if (!selectedMemberKey) {
      setRawRecords([]);
      setLoadingRecords(false);
      return;
    }

    setLoadingRecords(true);
    let firstEmit = true;
    const unsub = subscribeAttendanceForMember(selectedMemberKey, (list) => {
      setRawRecords(list);
      if (firstEmit) {
        firstEmit = false;
        setLoadingRecords(false);
      }
    });
    return unsub;
  }, [selectedMemberKey]);

  useEffect(() => {
    if (!expanded) {
      return;
    }
    setAllAttendanceLoaded(false);
    const unsub = subscribeAllAttendance((list) => {
      setAllAttendance(list);
      setAllAttendanceLoaded(true);
    });
    return unsub;
  }, [expanded]);

  const endLabel = formatTimeHHMM(schedule.endTime);
  const forceLabel = formatTimeHHMM(schedule.forceSignOutTime);

  const rosterMember = useMemo(
    () => members.find((m) => m.id === selectedMemberKey) ?? null,
    [members, selectedMemberKey]
  );

  const memberAbsences = useMemo(
    () =>
      absences
        .filter((a) => a.memberKey === selectedMemberKey)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [absences, selectedMemberKey]
  );

  const attendedRecords = useMemo(() => {
    return rawRecords
      .map((r) => normalizeAttendanceRecord(r, nowMs, schedule))
      .filter((r) => r.status === 'in' || r.status === 'left')
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [nowMs, rawRecords, schedule]);

  const absencesByDate = useMemo(() => {
    const map = new Map<string, AbsenceRecord>();
    const asc = [...memberAbsences].sort((a, b) => a.createdAt - b.createdAt);
    for (const a of asc) {
      if (!map.has(a.date)) map.set(a.date, a);
    }
    return map;
  }, [memberAbsences]);

  const attendedByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const rec of attendedRecords) {
      map.set(rec.date, rec);
    }
    return map;
  }, [attendedRecords]);

  const displayName =
    rosterMember?.name ||
    selectedMemberFallbackName ||
    attendedRecords[0]?.memberName ||
    memberAbsences[0]?.memberName ||
    '';

  const competitionEligibility = useMemo(() => {
    if (!selectedMemberKey || !allAttendanceLoaded) return null;
    return computeCompetitionEligibility({
      memberKey: selectedMemberKey,
      allAttendanceRecords: allAttendance,
      memberAbsences,
      schedule,
      todayKey,
      nowMs,
    });
  }, [allAttendance, allAttendanceLoaded, memberAbsences, nowMs, schedule, selectedMemberKey, todayKey]);

  const fullName =
    rosterMember?.fullName && rosterMember.fullName !== displayName
      ? rosterMember.fullName
      : '';

  const summaryStats = useMemo(() => {
    const uniqueDates = new Set<string>();
    for (const rec of attendedRecords) {
      uniqueDates.add(rec.date);
    }

    const timedTotals = computeTimedAttendanceTotals({
      memberKey: selectedMemberKey,
      attendedRecords,
      schedule,
      nowMs,
    });

    const pastMeetingsCount = Math.max(0, Math.round(rosterMember?.pastMeetingsCount ?? 0));
    const websiteMeetingsCount = uniqueDates.size;
    const totalMeetings = websiteMeetingsCount + pastMeetingsCount;
    const pastAbsencesCount = memberAbsences.filter((a) => a.date < todayKey).length;
    const upcomingAbsencesCount = memberAbsences.length - pastAbsencesCount;
    const tardiesCount = memberAbsences.filter((a) => isTardyRecord(a)).length;
    const absencesOnlyCount = memberAbsences.length - tardiesCount;

    return {
      websiteMeetingsCount,
      pastMeetingsCount,
      totalMeetings,
      ...timedTotals,
      lastAttendedDate: attendedRecords[0]?.date ?? '',
      pastAbsencesCount,
      upcomingAbsencesCount,
      absencesOnlyCount,
      tardiesCount,
    };
  }, [
    attendedRecords,
    memberAbsences,
    nowMs,
    rosterMember?.pastMeetingsCount,
    schedule,
    selectedMemberKey,
    todayKey,
  ]);

  const filteredMeetings = useMemo(() => {
    const q = meetingSearch.trim().toLowerCase();
    if (!q) return attendedRecords;

    return attendedRecords.filter((rec) => {
      const methodLabel = rec.imported ? 'Imported (Past)' : formatMethodLabel(rec.method);
      const statusLabel =
        rec.status === 'in'
          ? 'In Building'
          : isUnacknowledgedForceSignOut(rec)
            ? 'Force Signed Out'
            : 'Left';
      const isLate = isAttendanceLate(rec, absencesByDate.get(rec.date));
      const searchable = [
        rec.date,
        formatShortDate(rec.date),
        formatDisplayDate(rec.date),
        formatPickerDateLabel(rec.date),
        methodLabel,
        statusLabel,
        isLate ? 'late signed in late' : '',
      ]
        .join(' ')
        .toLowerCase();
      return searchable.includes(q);
    });
  }, [absencesByDate, attendedRecords, meetingSearch]);

  const filteredAbsences = useMemo(() => {
    const q = absenceSearch.trim().toLowerCase();
    return memberAbsences.filter((item) => {
      const timeFilterOk =
        absenceFilter === 'all'
          ? true
          : absenceFilter === 'past'
            ? item.date < todayKey
            : item.date >= todayKey;
      if (!timeFilterOk) return false;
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
  }, [absenceFilter, absenceSearch, memberAbsences, todayKey]);

  return (
    <section
      id="member-summary-section"
      aria-labelledby="member-summary-heading"
      className="bg-surface border border-outline rounded-lg overflow-hidden flex flex-col"
    >
      {/* Top Toolbar */}
      <div
        className={`p-gutter-md sm:p-gutter-lg flex flex-col md:flex-row md:items-center md:justify-between gap-gutter-md ${
          expanded ? 'border-b border-outline' : ''
        }`}
      >
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggleExpanded}
          className="flex items-start gap-gutter-sm text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
        >
          <span
            className="material-symbols-outlined text-[22px] text-on-surface-variant group-hover:text-on-surface mt-0.5 shrink-0 transition-transform duration-state-change"
            aria-hidden="true"
          >
            {expanded ? 'expand_less' : 'expand_more'}
          </span>
          <div className="flex flex-col gap-gutter-xs">
            <h2 id="member-summary-heading" className="font-title text-title-lg text-on-surface">
              Individual Member Summary
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              View average meeting duration, searchable attendance history, and all past &amp; upcoming absences for any member.
            </p>
          </div>
        </button>

        <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="inline-flex items-center justify-between gap-gutter-sm px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change min-w-[200px]"
          >
            <span className="inline-flex items-center gap-gutter-xs min-w-0">
              <span className="material-symbols-outlined text-[18px] text-primary shrink-0" aria-hidden="true">
                person_search
              </span>
              <span className="truncate">
                {displayName || 'Select a team member'}
              </span>
            </span>
            <span className="font-label text-label-sm text-on-primary-container shrink-0">
              Change
            </span>
          </button>

          <button
            type="button"
            aria-expanded={expanded}
            onClick={onToggleExpanded}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-sm transition-colors duration-state-change"
          >
            <span>{expanded ? 'Collapse' : 'Expand'}</span>
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              {expanded ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        </div>
      </div>

      {expanded && (!selectedMemberKey ? (
        <div className="p-gutter-xl text-center">
          <p className="font-body text-body-md text-on-surface-variant">
            Select a team member above (or click any member name in the Attendance Log) to view their full summary.
          </p>
        </div>
      ) : (
        <div className="p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
          {/* Selected Member Identity Strip */}
          <div className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-md border-b border-outline">
            <div className="flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <h3 className="font-title text-title-lg text-on-surface">{displayName}</h3>
                {fullName && (
                  <span className="font-body text-body-sm text-on-surface-variant">
                    ({fullName})
                  </span>
                )}
                {rosterMember?.subteam && (
                  <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-label text-label-sm text-on-surface-variant">
                    {rosterMember.subteam}
                  </span>
                )}
                {summaryStats.forceSignedOutCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-700/70 dark:text-rose-200 font-label text-label-sm">
                    <span className="material-symbols-outlined text-[14px] text-rose-700 dark:text-rose-400" aria-hidden="true">
                      warning
                    </span>
                    <span>
                      {summaryStats.forceSignedOutCount}{' '}
                      {summaryStats.forceSignedOutCount === 1
                        ? 'unacknowledged force sign-out'
                        : 'unacknowledged force sign-outs'}
                    </span>
                  </span>
                )}
                {summaryStats.lateCheckOutCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 font-label text-label-sm">
                    <span className="material-symbols-outlined text-[14px] text-amber-700 dark:text-amber-400" aria-hidden="true">
                      schedule
                    </span>
                    <span>
                      {summaryStats.lateCheckOutCount}{' '}
                      {summaryStats.lateCheckOutCount === 1
                        ? `late check-out past ${endLabel}`
                        : `late check-outs past ${endLabel}`}
                    </span>
                  </span>
                )}
              </div>
              <p className="font-body text-body-sm text-on-surface-variant">
                {summaryStats.lastAttendedDate
                  ? `Last attended ${formatDisplayDate(summaryStats.lastAttendedDate)}`
                  : 'No website check-ins recorded yet'}
              </p>
            </div>

            {rosterMember && (
              <button
                type="button"
                disabled={resettingLock}
                onClick={async () => {
                  if (
                    !window.confirm(
                      `Clear the device name lock for ${displayName}? Any device locked to ${displayName} before right now will be unlocked the next time it opens the site.`
                    )
                  ) {
                    return;
                  }
                  setResettingLock(true);
                  setLockResetBanner('');
                  try {
                    await resetMemberDeviceLock(rosterMember);
                    setLockResetBanner(
                      `Remote device lock cleared for ${displayName}. Any device previously locked to ${displayName} will unlock on its next load.`
                    );
                  } finally {
                    setResettingLock(false);
                  }
                }}
                title={`Remotely clear any device locked to ${displayName}`}
                className="inline-flex items-center gap-gutter-xs px-3 py-1.5 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-sm transition-colors duration-state-change shrink-0 disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  lock_open
                </span>
                <span>{resettingLock ? 'Clearing Lock...' : 'Clear Device Lock'}</span>
              </button>
            )}
          </div>

          {lockResetBanner && (
            <div
              role="status"
              className="rounded-md bg-primary-container/60 border border-primary/30 px-gutter-md py-2.5 flex items-center justify-between gap-gutter-md text-on-primary-container"
            >
              <div className="flex items-center gap-gutter-xs min-w-0">
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  lock_open
                </span>
                <p className="font-body text-body-sm">{lockResetBanner}</p>
              </div>
              <button
                type="button"
                onClick={() => setLockResetBanner('')}
                aria-label="Dismiss lock reset notice"
                className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-surface-hover shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
          )}

          {/* 4 Summary Metric Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
            <article className="bg-surface-canvas border border-outline rounded-md p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Meetings Attended
              </span>
              <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                {summaryStats.totalMeetings}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {summaryStats.pastMeetingsCount > 0
                  ? `${summaryStats.websiteMeetingsCount} on site + ${summaryStats.pastMeetingsCount} prior (Sept 10 – Nov 20)`
                  : `${summaryStats.websiteMeetingsCount} logged on site`}
              </span>
            </article>

            <article className="bg-surface-canvas border border-outline rounded-md p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Average Time / Meeting
              </span>
              <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                {formatMinutesLabel(summaryStats.averageMinutes)}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {summaryStats.timedMeetingsCount > 0
                  ? `Across ${summaryStats.timedMeetingsCount} timed ${
                      summaryStats.timedMeetingsCount === 1 ? 'meeting' : 'meetings'
                    }`
                  : 'No timed meetings yet'}
              </span>
            </article>

            <article className="bg-surface-canvas border border-outline rounded-md p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Total Time Attended
              </span>
              <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                {summaryStats.timedMeetingsCount > 0
                  ? formatMinutesLabel(summaryStats.totalMinutes)
                  : '0m'}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {summaryStats.timedMeetingsCount > 0
                  ? `${(summaryStats.totalMinutes / 60).toFixed(2)} hrs total`
                  : '0.00 hrs total'}
              </span>
              {summaryStats.preWebsiteMinutes > 0 && (
                <span className="font-body text-body-sm text-on-surface-variant">
                  {formatMinutesLabel(summaryStats.onSiteMinutes)} on site +{' '}
                  {formatMinutesLabel(summaryStats.preWebsiteMinutes)} prior ({PRE_WEBSITE_RANGE_LABEL})
                </span>
              )}
            </article>

            <article className="bg-surface-canvas border border-outline rounded-md p-gutter-md flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Absences &amp; Tardies
              </span>
              <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                {memberAbsences.length}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                {memberAbsences.length === 0
                  ? 'None reported'
                  : `${summaryStats.absencesOnlyCount} ${
                      summaryStats.absencesOnlyCount === 1 ? 'absence' : 'absences'
                    } · ${summaryStats.tardiesCount} ${
                      summaryStats.tardiesCount === 1 ? 'tardy' : 'tardies'
                    }`}
              </span>
            </article>
          </div>

          {/* Competition Eligibility (24 meetings Dec 1 – Feb 13, 50% minimum) */}
          {competitionEligibility ? (
            <CompetitionEligibilityCard
              eligibility={competitionEligibility}
              memberName={displayName}
              viewer="admin"
              surface="canvas"
            />
          ) : (
            <div className="bg-surface-canvas border border-outline rounded-md p-gutter-md font-body text-body-sm text-on-surface-variant">
              Loading Dec 1 – Feb 13 competition attendance progress...
            </div>
          )}

          {/* Searchable Attended Meetings List */}
          <div className="border border-outline rounded-lg overflow-hidden flex flex-col">
            <div
              className={`p-gutter-md bg-surface-canvas flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm ${
                meetingsExpanded ? 'border-b border-outline' : ''
              }`}
            >
              <button
                type="button"
                aria-expanded={meetingsExpanded}
                onClick={() => setMeetingsExpanded((prev) => !prev)}
                className="flex items-center gap-gutter-xs text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
              >
                <span
                  className="material-symbols-outlined text-[20px] text-on-surface-variant group-hover:text-on-surface shrink-0"
                  aria-hidden="true"
                >
                  {meetingsExpanded ? 'expand_less' : 'expand_more'}
                </span>
                <h4 className="font-title text-title-md text-on-surface">
                  Attended Meetings
                </h4>
                <span className="px-2 py-0.5 rounded-full bg-surface border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  {filteredMeetings.length}
                  {meetingSearch.trim() ? ` / ${attendedRecords.length}` : ''}
                </span>
              </button>

              {meetingsExpanded && (
                <search className="relative flex items-center w-full sm:w-72">
                  <span
                    className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                    aria-hidden="true"
                  >
                    search
                  </span>
                  <input
                    type="search"
                    value={meetingSearch}
                    onChange={(e) => setMeetingSearch(e.target.value)}
                    placeholder="Search date (e.g. Nov 30, Dec, Mon)..."
                    aria-label="Search member meeting dates"
                    className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                  />
                </search>
              )}
            </div>

            {meetingsExpanded && (loadingRecords ? (
              <p className="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
                Loading attendance history...
              </p>
            ) : filteredMeetings.length === 0 ? (
              <div className="p-gutter-lg text-center flex flex-col items-center gap-gutter-xs">
                <p className="font-body text-body-sm text-on-surface-variant">
                  {attendedRecords.length === 0
                    ? `No website meeting check-ins recorded for ${displayName} yet.`
                    : `No attended meetings match "${meetingSearch.trim()}".`}
                </p>
                {meetingSearch.trim() && (
                  <button
                    type="button"
                    onClick={() => setMeetingSearch('')}
                    className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-surface-canvas border-b border-outline z-10">
                    <tr>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Date</span>
                      </th>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Status</span>
                      </th>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Time In</span>
                      </th>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Time Out</span>
                      </th>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Duration</span>
                      </th>
                      <th scope="col" className="py-2.5 px-gutter-md">
                        <span className="font-label text-label-sm text-on-surface-variant">Method</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline">
                    {filteredMeetings.map((rec) => {
                      const isForced = isUnacknowledgedForceSignOut(rec);
                      const lateCheckOutAt = getLateSelfCheckOutAt(rec, schedule);
                      const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(rec, schedule);
                      const matchingNotice = absencesByDate.get(rec.date);
                      const isLate = isAttendanceLate(rec, matchingNotice);
                      const baseMethod = rec.imported
                        ? 'Imported (Past)'
                        : formatMethodLabel(rec.method);
                      const notes = [baseMethod];
                      if (isForced) {
                        notes.push(`Did not sign out — forced at ${forceLabel} (capped at ${endLabel})`);
                      }
                      if (lateCheckOutAt) {
                        notes.push(
                          `Signed out late at ${formatTime(lateCheckOutAt)} (capped at ${endLabel})`
                        );
                      } else if (actualCheckOutAfterCapAt) {
                        notes.push(
                          `Signed out at ${formatTime(actualCheckOutAfterCapAt)} (capped at ${endLabel})`
                        );
                      }
                      if (isLate) {
                        notes.push(
                          isTardyRecord(matchingNotice)
                            ? 'Signed in late (reported tardy)'
                            : 'Signed in late (had absence)'
                        );
                      }
                      const methodText = notes.join(' · ');
                      const cappedEnd = Math.min(
                        nowMs,
                        getMeetingWindow(rec.date, schedule).endMs
                      );

                      return (
                        <tr
                          key={rec.id}
                          className="hover:bg-surface-canvas transition-colors duration-state-change"
                        >
                          <td className="py-3 px-gutter-md">
                            <button
                              type="button"
                              onClick={() => onJumpToDate(rec.date)}
                              title="View this meeting in the Attendance Log above"
                              className="font-mono text-mono-sm tabular-nums text-on-surface hover:text-on-primary-container hover:underline underline-offset-4 text-left"
                            >
                              {formatShortDate(rec.date)}
                              <span className="block text-[11px] text-on-surface-variant">
                                {rec.date}
                              </span>
                            </button>
                          </td>
                          <td className="py-3 px-gutter-md">
                            <StatusBadge
                              status={rec.status}
                              forceSignedOut={isForced}
                              lateCheckOutAt={lateCheckOutAt}
                              arrivedLate={isLate}
                              endTimeLabel={endLabel}
                              forceSignOutTimeLabel={forceLabel}
                              compact
                            />
                          </td>
                          <td className="py-3 px-gutter-md font-mono text-mono-sm tabular-nums text-on-surface">
                            {formatTime(rec.enteredAt)}
                          </td>
                          <td className="py-3 px-gutter-md font-mono text-mono-sm tabular-nums text-on-surface">
                            {formatTime(rec.leftAt)}
                            {isForced && (
                              <span className="block font-body text-[11px] text-rose-700 dark:text-rose-300">
                                Forced {forceLabel} (no sign-out)
                              </span>
                            )}
                            {!isForced && lateCheckOutAt && (
                              <span className="block font-body text-[11px] text-amber-800 dark:text-amber-300">
                                Clicked out {formatTime(lateCheckOutAt)}
                              </span>
                            )}
                            {!isForced && !lateCheckOutAt && actualCheckOutAfterCapAt && (
                              <span className="block font-body text-[11px] text-on-surface-variant">
                                Clicked out {formatTime(actualCheckOutAfterCapAt)}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-gutter-md font-mono text-mono-sm tabular-nums text-on-surface">
                            {rec.enteredAt
                              ? formatDuration(rec.enteredAt, rec.leftAt, cappedEnd)
                              : formatMinutesLabel(rec.durationMinutes ?? null)}
                          </td>
                          <td className="py-3 px-gutter-md">
                            <div className="flex items-center justify-between gap-gutter-sm">
                              <span className="font-body text-body-sm text-on-surface-variant">
                                {methodText}
                              </span>
                              <div className="flex items-center gap-gutter-xs shrink-0">
                                <button
                                  type="button"
                                  aria-label={`Edit ${rec.date} times for ${rec.memberName}`}
                                  onClick={() => onEditRecord(rec)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm"
                                >
                                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                    edit
                                  </span>
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${rec.date} record for ${rec.memberName}`}
                                  onClick={() => {
                                    if (
                                      !window.confirm(
                                        `Delete ${formatShortDate(rec.date)} attendance record for ${rec.memberName}?`
                                      )
                                    ) {
                                      return;
                                    }
                                    deleteAttendanceRecord(rec.id);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm"
                                >
                                  <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                                    delete
                                  </span>
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          {/* Member Absences (Past & Upcoming) */}
          <div className="border border-outline rounded-lg overflow-hidden flex flex-col">
            <div
              className={`p-gutter-md bg-surface-canvas flex flex-col lg:flex-row lg:items-center lg:justify-between gap-gutter-sm ${
                absencesExpanded ? 'border-b border-outline' : ''
              }`}
            >
              <button
                type="button"
                aria-expanded={absencesExpanded}
                onClick={() => setAbsencesExpanded((prev) => !prev)}
                className="flex items-center gap-gutter-xs text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
              >
                <span
                  className="material-symbols-outlined text-[20px] text-on-surface-variant group-hover:text-on-surface shrink-0"
                  aria-hidden="true"
                >
                  {absencesExpanded ? 'expand_less' : 'expand_more'}
                </span>
                <h4 className="font-title text-title-md text-on-surface">
                  Member Absences &amp; Tardies (Past &amp; Upcoming)
                </h4>
                <span className="px-2 py-0.5 rounded-full bg-surface border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                  {filteredAbsences.length}
                  {absenceFilter !== 'all' || absenceSearch.trim()
                    ? ` / ${memberAbsences.length}`
                    : ''}
                </span>
              </button>

              {absencesExpanded && (
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <div
                    role="group"
                    aria-label="Filter member absences"
                    className="flex items-center gap-1"
                  >
                    {(
                      [
                        { key: 'all', label: 'All' },
                        { key: 'past', label: 'Past' },
                        { key: 'upcoming', label: 'Upcoming' },
                      ] as const
                    ).map((tab) => {
                      const active = absenceFilter === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setAbsenceFilter(tab.key)}
                          className={
                            active
                              ? 'px-2.5 py-1 rounded-full bg-primary text-on-primary font-label text-label-sm transition-colors duration-state-change'
                              : 'px-2.5 py-1 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change'
                          }
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                  </div>

                  <search className="relative flex items-center w-full sm:w-64">
                    <span
                      className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                      aria-hidden="true"
                    >
                      search
                    </span>
                    <input
                      type="search"
                      value={absenceSearch}
                      onChange={(e) => setAbsenceSearch(e.target.value)}
                      placeholder="Search date, type, or reason..."
                      aria-label="Search member absences and tardies"
                      className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                    />
                  </search>
                </div>
              )}
            </div>

            {absencesExpanded && (filteredAbsences.length === 0 ? (
              <p className="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
                {memberAbsences.length === 0
                  ? `No absences or tardies reported for ${displayName}.`
                  : 'No absences or tardies match this filter.'}
              </p>
            ) : (
              <ul className="divide-y divide-outline max-h-72 overflow-y-auto">
                {filteredAbsences.map((item) => {
                  const isPast = item.date < todayKey;
                  const isToday = item.date === todayKey;
                  const reasonText = formatAbsenceReasonText(item);
                  const lateAttendance = attendedByDate.get(item.date);
                  const isTardy = isTardyRecord(item);
                  const noticeWord = isTardy ? 'tardy' : 'absence';
                  return (
                    <li
                      key={item.id}
                      className="px-gutter-md py-3 flex flex-wrap items-center justify-between gap-gutter-sm hover:bg-surface-canvas transition-colors duration-state-change"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-gutter-xs">
                          <button
                            type="button"
                            onClick={() => onJumpToDate(item.date)}
                            title="View this date in the Attendance Log above"
                            className="font-mono text-mono-sm tabular-nums text-on-surface hover:text-on-primary-container hover:underline underline-offset-4"
                          >
                            {formatShortDate(item.date)} ({item.date})
                          </button>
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
                          {!isTardy && item.excusedAt ? ' (Excused by admin)' : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-gutter-xs shrink-0">
                        <AbsenceExcuseButton absence={item} adminEmail={adminEmail} />
                        <button
                          type="button"
                          aria-label={`Delete ${noticeWord} on ${item.date} for ${item.memberName}`}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Delete ${noticeWord} notice on ${formatShortDate(item.date)} for ${item.memberName}?`
                              )
                            ) {
                              return;
                            }
                            cancelAbsence(item.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm shrink-0"
                        >
                          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                            delete
                          </span>
                          <span>Delete</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ))}
          </div>

          <PreWebsiteHoursDetails
            sessions={summaryStats.preWebsiteSessions}
            totalMinutes={summaryStats.preWebsiteMinutes}
            variant="embedded"
          />
        </div>
      ))}

      <RosterPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        members={members}
        selectedMemberId={selectedMemberKey}
        allowManual={false}
        title="Select Member for Summary"
        onSelectMember={(member) => {
          onSelectMember(member.id, member.name);
        }}
      />
    </section>
  );
}
