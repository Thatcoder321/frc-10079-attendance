import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinInput, type PinValidationStatus } from '../components/PinInput';
import { QrScanner } from '../components/QrScanner';
import { RosterPickerDialog } from '../components/RosterPickerDialog';
import { StatusBadge } from '../components/StatusBadge';
import { TopNav } from '../components/TopNav';
import {
  autoForceSignOutExpired,
  extractQrToken,
  normalizeAttendanceRecord,
  submitCheckIn,
  submitCheckOut,
  subscribeAbsencesForMember,
  subscribeAttendanceForDate,
  subscribeMembers,
  verifyDailyPin,
} from '../lib/attendanceService';
import { useSchedule } from '../context/ScheduleContext';
import {
  formatDisplayDate,
  formatDuration,
  formatMeetingDayWindowLabel,
  formatMeetingScheduleLabel,
  formatTime,
  formatTimeHHMM,
  getLateSelfCheckOutAt,
  getSelfCheckOutAfterCapAt,
  getMeetingDayConfig,
  getMeetingSessionState,
  getMeetingWindow,
  getNextMeetingDateKey,
  getTimeUntilMidnight,
  isAttendanceLate,
  isTardyRecord,
  isUnacknowledgedForceSignOut,
  useCurrentDateKey,
} from '../lib/dateUtils';
import { isFirebaseConfigured } from '../lib/firebase';
import {
  lockDeviceMember,
  saveSelectedMember,
  subscribeLockedDeviceMember,
  type LockedDeviceMember,
} from '../lib/memberStorage';
import { useRemoteDeviceLockSync } from '../lib/useRemoteDeviceLockSync';
import type { AbsenceRecord, AttendanceRecord, AttendanceStatus, TeamMember } from '../types/attendance';

export function CheckInPage() {
  const todayKey = useCurrentDateKey();
  const { schedule } = useSchedule();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [rawRecords, setRawRecords] = useState<AttendanceRecord[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);

  const [lockedMember, setLockedMember] = useState<LockedDeviceMember | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [rosterPickerOpen, setRosterPickerOpen] = useState(false);

  const [verifyMode, setVerifyMode] = useState<'qr' | 'pin'>('qr');
  const [scannedToken, setScannedToken] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [pinStatus, setPinStatus] = useState<PinValidationStatus>('idle');
  const [pinCheckError, setPinCheckError] = useState('');
  const verifiedPinCacheRef = useRef<{ dateKey: string; pin: string; status: PinValidationStatus } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [midnightCountdown, setMidnightCountdown] = useState(() => getTimeUntilMidnight());

  // Check for deep-linked ?qr=<TOKEN> from scanning the entrance QR with native phone camera
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qrParam = params.get('qr');
    if (qrParam) {
      const token = extractQrToken(qrParam);
      if (token) {
        setVerifyMode('qr');
        setScannedToken(token);
        setFeedback({
          type: 'success',
          message: 'Check-in QR code detected. Select your name and tap Check In.',
        });
      }
      params.delete('qr');
      const cleanSearch = params.toString();
      const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    return subscribeLockedDeviceMember((locked) => {
      setLockedMember(locked);
      if (locked) {
        setRosterPickerOpen(false);
        setSelectedMemberId(locked.memberId);
      } else {
        setSelectedMemberId('');
      }
    });
  }, []);

  useEffect(() => {
    const unsubMembers = subscribeMembers((list) => {
      setMembers(list);
      setSelectedMemberId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        return '';
      });
    });
    return unsubMembers;
  }, []);

  const effectiveMemberId = lockedMember ? lockedMember.memberId : selectedMemberId;

  useRemoteDeviceLockSync(lockedMember, members);

  useEffect(() => {
    if (!effectiveMemberId) return;
    saveSelectedMember({ isManualMode: false, selectedMemberId: effectiveMemberId, manualName: '' });
  }, [effectiveMemberId]);

  useEffect(() => {
    return subscribeAttendanceForDate(todayKey, setRawRecords);
  }, [todayKey]);

  useEffect(() => {
    return subscribeAbsencesForMember(effectiveMemberId, setAbsences);
  }, [effectiveMemberId]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      setMidnightCountdown(getTimeUntilMidnight());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const clean = pinCode.replace(/\D/g, '').slice(0, 6);
    setPinCheckError('');

    if (clean.length < 6) {
      setPinStatus('idle');
      return;
    }

    const cachedResult = verifiedPinCacheRef.current;
    if (
      cachedResult &&
      cachedResult.dateKey === todayKey &&
      cachedResult.pin === clean &&
      cachedResult.status === 'valid'
    ) {
      setPinStatus('valid');
      return;
    }

    let cancelled = false;
    setPinStatus('checking');

    verifyDailyPin(todayKey, clean, effectiveMemberId || 'pin-check')
      .then((isValid) => {
        if (cancelled) return;
        const nextStatus: PinValidationStatus = isValid ? 'valid' : 'invalid';
        verifiedPinCacheRef.current = { dateKey: todayKey, pin: clean, status: nextStatus };
        setPinStatus(nextStatus);
      })
      .catch(() => {
        if (cancelled) return;
        setPinStatus('idle');
        setPinCheckError('Unable to verify PIN right now. Check your connection.');
      });

    return () => {
      cancelled = true;
    };
  }, [effectiveMemberId, pinCode, todayKey]);

  // Automatically persist force sign-outs in Local Demo Mode
  useEffect(() => {
    if (!isFirebaseConfigured && rawRecords.length > 0) {
      autoForceSignOutExpired(todayKey, rawRecords, nowMs, schedule).catch(() => {});
    }
  }, [todayKey, rawRecords, nowMs, schedule]);

  const records = useMemo(
    () => rawRecords.map((r) => normalizeAttendanceRecord(r, nowMs, schedule)),
    [rawRecords, nowMs, schedule]
  );

  const sessionState = useMemo(
    () => getMeetingSessionState(todayKey, new Date(nowMs), schedule),
    [todayKey, nowMs, schedule]
  );

  const nextMeetingLabel = useMemo(
    () => formatDisplayDate(getNextMeetingDateKey(new Date(nowMs), schedule)),
    [nowMs, schedule]
  );

  const selectedRosterMember = useMemo(
    () => members.find((m) => m.id === effectiveMemberId) ?? null,
    [members, effectiveMemberId]
  );

  const lockedMemberMissingFromRoster = Boolean(
    lockedMember && members.length > 0 && !selectedRosterMember
  );

  const activeMember = useMemo(() => {
    if (!selectedRosterMember) {
      return { name: 'Select your name', key: '', subteam: 'Member', hasName: false };
    }
    return {
      name: selectedRosterMember.name,
      key: selectedRosterMember.id,
      subteam: selectedRosterMember.subteam,
      hasName: true,
    };
  }, [selectedRosterMember]);

  const memberRecord = useMemo(() => {
    if (!activeMember.key) return null;
    return records.find((r) => r.memberKey === activeMember.key) ?? null;
  }, [activeMember.key, records]);

  const memberAbsenceToday = useMemo(() => {
    if (!activeMember.key) return null;
    return absences.find((a) => a.date === todayKey && a.memberKey === activeMember.key) ?? null;
  }, [absences, activeMember.key, todayKey]);

  const currentStatus: AttendanceStatus = useMemo(() => {
    if (memberRecord) return memberRecord.status;
    if (memberAbsenceToday) return 'absent';
    return 'none';
  }, [memberRecord, memberAbsenceToday]);

  const isForceSignedOut = isUnacknowledgedForceSignOut(memberRecord);
  const lateCheckOutAt = getLateSelfCheckOutAt(memberRecord, schedule);
  const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(memberRecord, schedule);
  const isTardyToday = isTardyRecord(memberAbsenceToday);
  const isLateToday = isAttendanceLate(memberRecord, memberAbsenceToday);
  const enteredText = formatTime(memberRecord?.enteredAt ?? null);
  const leftText = formatTime(memberRecord?.leftAt ?? null);
  const cappedNowMs = Math.min(nowMs, getMeetingWindow(todayKey, schedule).endMs);
  const durationText = formatDuration(
    memberRecord?.enteredAt ?? null,
    memberRecord?.leftAt ?? null,
    cappedNowMs
  );

  const todayConfig = useMemo(() => getMeetingDayConfig(todayKey, schedule), [schedule, todayKey]);
  const startLabel = formatTimeHHMM(todayConfig.startTime);
  const endLabel = formatTimeHHMM(todayConfig.endTime);
  const forceLabel = formatTimeHHMM(todayConfig.forceSignOutTime);
  const scheduleLabel = formatMeetingScheduleLabel(schedule, todayKey);

  const getActiveCode = () => {
    return verifyMode === 'qr' ? scannedToken : pinCode;
  };

  const handleCheckIn = async () => {
    setFeedback(null);
    if (!activeMember.hasName) {
      setFeedback({ type: 'error', message: 'Pick your name from the roster before checking in.' });
      return;
    }

    if (lockedMember && activeMember.key !== lockedMember.memberId) {
      setFeedback({
        type: 'error',
        message: `This device is locked to ${lockedMember.memberName}. Ask an admin to reset this device if you need to switch names.`,
      });
      return;
    }

    const code = getActiveCode();
    if (verifyMode === 'qr' && !code) {
      setFeedback({
        type: 'error',
        message: 'Scan today’s check-in QR code (or switch to 6-Digit PIN) to check in.',
      });
      return;
    }
    if (verifyMode === 'pin' && code.length !== 6) {
      setFeedback({ type: 'error', message: 'Enter all 6 digits of today’s daily PIN.' });
      return;
    }

    setSubmitting(true);
    try {
      const updated = await submitCheckIn({
        dateKey: todayKey,
        memberName: activeMember.name,
        subteam: '',
        method: verifyMode === 'qr' ? 'QR' : 'PIN',
        code,
        schedule,
      });
      lockDeviceMember({
        memberId: activeMember.key,
        memberName: activeMember.name,
        lockedBy: 'check-in',
        minLockedAt:
          typeof selectedRosterMember?.deviceLockResetBefore === 'number'
            ? selectedRosterMember.deviceLockResetBefore + 1
            : undefined,
      });
      const isLateArrival = Boolean(updated.arrivedLate || memberAbsenceToday);
      setFeedback({
        type: 'success',
        message: isLateArrival
          ? isTardyToday
            ? `${updated.memberName} marked present (tardy · late arrival) at ${formatTime(updated.enteredAt)}.`
            : `${updated.memberName} marked present (late after reported absence) at ${formatTime(updated.enteredAt)}.`
          : `${updated.memberName} checked in at ${formatTime(updated.enteredAt)}.`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to complete check-in.';
      if (verifyMode === 'pin' && message.toLowerCase().includes('pin')) {
        verifiedPinCacheRef.current = null;
        setPinStatus('invalid');
      }
      setFeedback({
        type: 'error',
        message,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckOut = async () => {
    setFeedback(null);
    if (!activeMember.hasName) {
      setFeedback({ type: 'error', message: 'Pick your name from the roster before checking out.' });
      return;
    }

    if (lockedMember && activeMember.key !== lockedMember.memberId) {
      setFeedback({
        type: 'error',
        message: `This device is locked to ${lockedMember.memberName}. Ask an admin to reset this device if you need to switch names.`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const updated = await submitCheckOut({
        dateKey: todayKey,
        memberName: activeMember.name,
        subteam: '',
        schedule,
      });
      const afterCapActual = getSelfCheckOutAfterCapAt(updated, schedule);
      setFeedback({
        type: 'success',
        message: afterCapActual
          ? `${updated.memberName} checked out at ${formatTime(afterCapActual)} (counted time capped at ${formatTime(updated.leftAt)}).`
          : `${updated.memberName} checked out at ${formatTime(updated.leftAt)}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to complete check-out.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const getRosterMemberStatus = (
    member: TeamMember
  ): { status: AttendanceStatus; forceSignedOut?: boolean; arrivedLate?: boolean } => {
    const rec = records.find((r) => r.memberKey === member.id);
    if (rec) {
      return {
        status: rec.status,
        forceSignedOut: isUnacknowledgedForceSignOut(rec),
        arrivedLate: isAttendanceLate(rec),
      };
    }
    return { status: 'none' };
  };

  const canCheckOut =
    (sessionState === 'active' || sessionState === 'grace') && currentStatus === 'in';

  const sessionPillLabel =
    sessionState === 'active'
      ? 'Live Session'
      : sessionState === 'before'
        ? `Opens at ${startLabel}`
        : sessionState === 'grace'
          ? `Sign-Out Tracking · Until ${forceLabel}`
          : sessionState === 'ended'
            ? `Day Closed · ${forceLabel}`
            : todayConfig.label || 'No Meeting Today';

  const todayWindowLabel = formatMeetingDayWindowLabel(todayKey, schedule);

  const scheduleNotice =
    sessionState === 'no-meeting'
      ? `${todayConfig.label ? `${todayConfig.label}: ` : ''}No meeting scheduled today. Regular schedule: ${scheduleLabel}. Next meeting: ${nextMeetingLabel}.`
      : sessionState === 'before'
        ? `Check-in opens at ${startLabel} today (hours cap at ${endLabel}; anyone who does not sign out is force signed out and flagged at ${forceLabel}).`
        : sessionState === 'grace'
          ? `Meeting ended at ${endLabel}. Check-in is closed, and counted hours are capped at ${endLabel}. Sign out now so you aren’t flagged at ${forceLabel} for failing to sign out.`
          : sessionState === 'ended'
            ? `Day closed at ${forceLabel}. Anyone who never signed out was automatically force signed out and flagged to admins (hours capped at ${endLabel}).`
            : null;

  return (
    <div className="min-h-screen flex flex-col bg-surface-canvas">
      <TopNav />

      <main className="flex-1 w-full max-w-workspace-max mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg sm:py-gutter-xl flex flex-col gap-gutter-md">
        {/* 1. Today's Session Header */}
        <section
          aria-labelledby="session-heading"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm px-gutter-xs"
        >
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <h1 id="session-heading" className="font-headline text-headline-lg text-on-surface">
                {formatDisplayDate(todayKey)} ·{' '}
                {sessionState === 'no-meeting'
                  ? todayConfig.label || 'Off Day'
                  : todayConfig.label || 'Build Meeting'}
              </h1>
              {sessionState === 'active' ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-primary-container text-on-primary-container"
                >
                  <span className="w-2 h-2 rounded-full bg-primary" aria-hidden="true" />
                  <span className="font-label text-label-sm">{sessionPillLabel}</span>
                </span>
              ) : (
                <span
                  role="status"
                  className="inline-flex items-center px-3 py-1 rounded-full bg-surface text-on-surface border border-outline-strong"
                >
                  <span className="font-label text-label-sm">{sessionPillLabel}</span>
                </span>
              )}
            </div>
            <p className="font-body text-body-sm text-on-surface-variant">
              {schedule.openAllDayOverride
                ? `Open All Day Override: 12:00 AM – 11:59 PM · Code resets in ${midnightCountdown}`
                : todayConfig.isMeeting
                  ? `Today: ${todayWindowLabel} · Auto force sign-out at ${forceLabel} · Code resets in ${midnightCountdown}`
                  : `${todayConfig.label ? `${todayConfig.label} · ` : ''}Regular: ${scheduleLabel} · Code resets in ${midnightCountdown}`}
            </p>
          </div>
        </section>

        {/* 2. Current Member Status Card */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
          <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-title text-title-lg text-on-surface">Member Check-In &amp; Out</h2>
              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                Select your name to log when you enter or leave the building.
              </p>
            </div>
            <StatusBadge
              status={currentStatus}
              forceSignedOut={isForceSignedOut}
              lateCheckOutAt={lateCheckOutAt}
              arrivedLate={isLateToday}
              labelOverride={currentStatus === 'absent' && isTardyToday ? 'Tardy Reported' : undefined}
              endTimeLabel={endLabel}
              forceSignOutTimeLabel={forceLabel}
            />
          </header>

          {scheduleNotice && (
            <div
              role="status"
              className="rounded-md bg-surface-canvas border border-outline px-gutter-md py-3 flex items-start gap-gutter-sm"
            >
              <span
                className="material-symbols-outlined text-[20px] text-on-surface shrink-0 mt-0.5"
                aria-hidden="true"
              >
                schedule
              </span>
              <p className="font-body text-body-sm text-on-surface">{scheduleNotice}</p>
            </div>
          )}

          {currentStatus === 'absent' && sessionState === 'active' && (
            <div
              role="status"
              className="rounded-md bg-amber-50 border border-amber-300 px-gutter-md py-3 flex items-start gap-gutter-sm text-amber-900 dark:bg-amber-950/55 dark:border-amber-700/70 dark:text-amber-200"
            >
              <span
                className="material-symbols-outlined text-[20px] text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              >
                info
              </span>
              <p className="font-body text-body-sm">
                {isTardyToday
                  ? `You reported a tardy for today${
                      memberAbsenceToday?.expectedArrivalTime
                        ? ` (expected around ${formatTimeHHMM(memberAbsenceToday.expectedArrivalTime)})`
                        : ''
                    }. Verify with QR or PIN below when you arrive to check in (late arrival).`
                  : 'You have an absence reported for today. If you still made it to the meeting, verify with QR or PIN below to be marked present (late arrival).'}
              </p>
            </div>
          )}

          {/* Roster Overlay Picker (Locked after first check-in or absence report) */}
          <div className="flex flex-col gap-gutter-sm">
            <label
              htmlFor={lockedMember ? undefined : 'open-roster-btn'}
              className="font-label text-label-md text-on-surface"
            >
              Team Member
            </label>

            {lockedMember ? (
              <div className="flex flex-col gap-gutter-xs">
                <div className="w-full px-gutter-md py-3 rounded bg-surface-canvas border border-outline flex flex-wrap items-center justify-between gap-gutter-sm">
                  <span className="font-body text-body-lg font-medium text-on-surface truncate">
                    {selectedRosterMember?.name ?? lockedMember.memberName}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm shrink-0">
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      lock
                    </span>
                    <span>Locked to this device</span>
                  </span>
                </div>
                {lockedMemberMissingFromRoster ? (
                  <p
                    role="alert"
                    className="font-body text-body-sm text-on-surface bg-surface-canvas border border-outline-strong rounded-md px-gutter-md py-2"
                  >
                    {lockedMember.memberName} is no longer on the team roster. Ask a mentor or admin to reset this device in the Admin Console before checking in.
                  </p>
                ) : (
                  <p className="font-body text-body-sm text-on-surface-variant">
                    This device is linked to {selectedRosterMember?.name ?? lockedMember.memberName} for check-in and absence reporting. Picked the wrong name? Ask a mentor or admin to reset this device in the Admin Console.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-gutter-xs">
                <button
                  id="open-roster-btn"
                  type="button"
                  onClick={() => setRosterPickerOpen(true)}
                  className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-left flex items-center justify-between gap-gutter-sm focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-colors duration-state-change"
                >
                  <span className="font-body text-body-lg text-on-surface truncate">
                    {selectedRosterMember ? selectedRosterMember.name : 'Choose your name from the roster'}
                  </span>
                  <span className="inline-flex items-center gap-1 font-label text-label-sm text-on-primary-container shrink-0">
                    <span>Pick from roster</span>
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      chevron_right
                    </span>
                  </span>
                </button>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Once you check in or report an absence, this device will stay linked to your name.
                </p>
              </div>
            )}
          </div>

          {/* Dual Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <button
              type="button"
              disabled={submitting || sessionState !== 'active' || lockedMemberMissingFromRoster}
              onClick={handleCheckIn}
              className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-3.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                login
              </span>
              <span className="font-label text-label-lg text-center">
                {submitting ? 'Saving...' : 'Check In (Entering Building)'}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting || !canCheckOut || lockedMemberMissingFromRoster}
              onClick={handleCheckOut}
              className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-3.5 rounded-full bg-secondary text-on-secondary hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-strong focus-visible:ring-offset-2 transition-opacity duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                logout
              </span>
              <span className="font-label text-label-lg text-center">
                Check Out (Leaving Building)
              </span>
            </button>
          </div>

          {/* Feedback Banner */}
          {feedback && (
            <div
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={`rounded-md px-gutter-md py-3 border flex items-center gap-gutter-sm ${
                feedback.type === 'success'
                  ? 'bg-primary-container border-primary/30 text-on-primary-container'
                  : 'bg-surface-canvas border-outline-strong text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                {feedback.type === 'success' ? 'check_circle' : 'error'}
              </span>
              <span className="font-body text-body-md">{feedback.message}</span>
            </div>
          )}

          {/* Active Status Strip */}
          <div className="bg-surface-canvas border border-outline rounded-md px-gutter-md py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-sm">
            <div className="flex flex-wrap items-center gap-gutter-xs text-on-surface">
              <span className="font-label text-label-md text-on-surface">Status:</span>
              <span
                className={`font-label text-label-md ${
                  isLateToday
                    ? 'text-amber-900 dark:text-amber-300'
                    : currentStatus === 'in'
                      ? 'text-on-primary-container'
                      : currentStatus === 'none'
                        ? 'text-on-surface-variant'
                        : 'text-on-surface'
                }`}
              >
                {currentStatus === 'in'
                  ? isLateToday
                    ? 'In Building (Late)'
                    : 'In Building'
                  : currentStatus === 'left'
                    ? isForceSignedOut
                      ? isLateToday
                        ? 'Force Signed Out (Late)'
                        : 'Force Signed Out'
                      : isLateToday
                        ? 'Left Building (Late)'
                        : 'Left Building'
                    : currentStatus === 'absent'
                      ? isTardyToday
                        ? 'Tardy Reported'
                        : 'Absence Reported'
                      : 'Not Checked In'}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">·</span>
              <span className="font-body text-body-sm text-on-surface-variant">Entered at</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">{enteredText}</span>
              <span className="font-body text-body-sm text-on-surface-variant">· Left:</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">
                {actualCheckOutAfterCapAt ? `${leftText} (clicked ${formatTime(actualCheckOutAfterCapAt)})` : leftText}
              </span>
            </div>

            {canCheckOut && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleCheckOut}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change shrink-0"
              >
                <span className="font-label text-label-md whitespace-nowrap">Check Out Now</span>
              </button>
            )}
          </div>
        </article>

        {/* 3. In-Person Verification Card */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <h2 className="font-title text-title-lg text-on-surface">In-Person Verification</h2>
              <span className="material-symbols-outlined text-[20px] text-on-surface-variant" aria-hidden="true">
                verified_user
              </span>
            </div>
            <p className="font-body text-body-sm text-on-surface-variant">
              {currentStatus === 'in'
                ? 'You’re already checked in, so no PIN or QR code is needed to check out above.'
                : 'Required for check-in to confirm in-person attendance (cannot be done from home).'}
            </p>
          </header>

          {/* Segmented Toggle: Scan QR Code vs Enter 6-Digit PIN */}
          <div className="flex flex-col gap-gutter-md">
            <div
              role="tablist"
              aria-label="Verification method"
              className="grid grid-cols-2 p-1 rounded-full bg-surface-canvas border border-outline w-full"
            >
              <button
                type="button"
                role="tab"
                id="verify-tab-qr"
                aria-selected={verifyMode === 'qr'}
                aria-controls="verify-panel-qr"
                onClick={() => {
                  setVerifyMode('qr');
                  setFeedback(null);
                }}
                className={
                  verifyMode === 'qr'
                    ? 'inline-flex items-center justify-center gap-gutter-xs sm:gap-gutter-sm py-2 px-gutter-sm sm:px-gutter-md rounded-full bg-primary text-on-primary transition-colors duration-state-change ease-state-change'
                    : 'inline-flex items-center justify-center gap-gutter-xs sm:gap-gutter-sm py-2 px-gutter-sm sm:px-gutter-md rounded-full text-on-surface hover:bg-surface transition-colors duration-state-change ease-state-change'
                }
              >
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  qr_code_scanner
                </span>
                <span className="font-label text-label-md whitespace-nowrap sm:hidden">Scan QR</span>
                <span className="font-label text-label-md whitespace-nowrap hidden sm:inline">Scan QR Code</span>
              </button>

              <button
                type="button"
                role="tab"
                id="verify-tab-pin"
                aria-selected={verifyMode === 'pin'}
                aria-controls="verify-panel-pin"
                onClick={() => {
                  setVerifyMode('pin');
                  setFeedback(null);
                }}
                className={
                  verifyMode === 'pin'
                    ? 'inline-flex items-center justify-center gap-gutter-xs sm:gap-gutter-sm py-2 px-gutter-sm sm:px-gutter-md rounded-full bg-primary text-on-primary transition-colors duration-state-change ease-state-change'
                    : 'inline-flex items-center justify-center gap-gutter-xs sm:gap-gutter-sm py-2 px-gutter-sm sm:px-gutter-md rounded-full text-on-surface hover:bg-surface transition-colors duration-state-change ease-state-change'
                }
              >
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  pin
                </span>
                <span className="font-label text-label-md whitespace-nowrap sm:hidden">6-Digit PIN</span>
                <span className="font-label text-label-md whitespace-nowrap hidden sm:inline">Enter 6-Digit PIN</span>
              </button>
            </div>

            {verifyMode === 'qr' ? (
              <div role="tabpanel" id="verify-panel-qr" aria-labelledby="verify-tab-qr">
                <QrScanner
                  scannedToken={scannedToken}
                  onScan={(token) => {
                    setScannedToken(token);
                    setFeedback({
                      type: 'success',
                      message: 'QR code scanned. Tap Check In above to record your attendance.',
                    });
                  }}
                  onReset={() => setScannedToken('')}
                  onSwitchToPin={() => setVerifyMode('pin')}
                />
              </div>
            ) : (
              <div
                role="tabpanel"
                id="verify-panel-pin"
                aria-labelledby="verify-tab-pin"
                className="flex flex-col items-center justify-center gap-gutter-md py-gutter-md"
              >
                <PinInput value={pinCode} onChange={setPinCode} status={pinStatus} />

                {pinStatus === 'valid' ? (
                  <div
                    role="status"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-700/70 dark:text-emerald-200"
                  >
                    <span className="material-symbols-outlined text-[18px] text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true">
                      check_circle
                    </span>
                    <span className="font-label text-label-md">
                      PIN is correct, tap Check In above.
                    </span>
                  </div>
                ) : pinStatus === 'invalid' ? (
                  <div
                    role="alert"
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 dark:bg-rose-950/60 dark:border-rose-700/70 dark:text-rose-200"
                  >
                    <span className="material-symbols-outlined text-[18px] text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true">
                      cancel
                    </span>
                    <span className="font-label text-label-md">
                      Incorrect 6-digit PIN for today. Check the entrance display.
                    </span>
                  </div>
                ) : pinStatus === 'checking' ? (
                  <p role="status" className="font-body text-body-sm text-on-surface-variant text-center">
                    Checking PIN...
                  </p>
                ) : pinCheckError ? (
                  <p role="alert" className="font-body text-body-sm text-on-surface text-center">
                    {pinCheckError}
                  </p>
                ) : (
                  <p className="font-body text-body-sm text-on-surface-variant text-center">
                    No phone? Enter today’s 6-digit daily PIN.
                  </p>
                )}
              </div>
            )}
          </div>
        </article>

        {/* 4. Compact Today's Activity Footer Card */}
        <article className="bg-surface border border-outline rounded-lg px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-col gap-gutter-sm">
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <h2 className="font-title text-title-md text-on-surface">Today’s Activity</h2>
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <span className="font-body text-body-sm text-on-surface-variant">
                {activeMember.hasName ? activeMember.name : 'No member selected'}
              </span>
              {isLateToday && (
                <span
                  role="status"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 font-label text-label-sm shrink-0"
                >
                  <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
                  <span>Late arrival</span>
                </span>
              )}
              {lockedMember && (
                <Link
                  to="/stats"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-canvas border border-outline hover:border-outline-strong text-on-primary-container font-label text-label-sm transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                    bar_chart
                  </span>
                  <span>View My Stats</span>
                </Link>
              )}
            </div>
          </header>

          <div className="grid grid-cols-3 gap-gutter-md pt-gutter-sm border-t border-outline">
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">Entered</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">
                {enteredText}
              </span>
            </div>
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">Left</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">
                {actualCheckOutAfterCapAt ? `${leftText} (actual ${formatTime(actualCheckOutAfterCapAt)})` : leftText}
              </span>
            </div>
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">Total Duration</span>
              <span
                className={`font-mono text-mono-md tabular-nums ${
                  currentStatus === 'in'
                    ? 'text-on-primary-container'
                    : currentStatus === 'left'
                      ? 'text-on-surface'
                      : 'text-on-surface-variant'
                }`}
              >
                {durationText}
              </span>
            </div>
          </div>

          {isForceSignedOut && (
            <p className="font-body text-body-sm text-rose-900 bg-rose-50 border border-rose-200 dark:text-rose-200 dark:bg-rose-950/55 dark:border-rose-700/70 rounded-md px-gutter-md py-2">
              Did not acknowledge sign-out — automatically force signed out at {forceLabel} (counted time capped at {endLabel}; flagged in Admin Console).
            </p>
          )}
          {!isForceSignedOut && lateCheckOutAt && (
            <p className="font-body text-body-sm text-amber-900 bg-amber-50 border border-amber-200 dark:text-amber-200 dark:bg-amber-950/55 dark:border-amber-700/70 rounded-md px-gutter-md py-2">
              Signed out at {formatTime(lateCheckOutAt)} past {endLabel}; counted attendance time was capped at {endLabel}.
            </p>
          )}
        </article>
      </main>

      <RosterPickerDialog
        open={!lockedMember && rosterPickerOpen}
        onClose={() => setRosterPickerOpen(false)}
        members={members}
        selectedMemberId={effectiveMemberId}
        allowManual={false}
        onSelectMember={(member) => {
          if (lockedMember) return;
          setSelectedMemberId(member.id);
          setFeedback(null);
        }}
        getStatus={getRosterMemberStatus}
      />
    </div>
  );
}
