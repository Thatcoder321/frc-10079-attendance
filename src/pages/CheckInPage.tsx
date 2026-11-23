import { useEffect, useMemo, useState } from 'react';
import { PinInput } from '../components/PinInput';
import { QrScanner } from '../components/QrScanner';
import { StatusBadge } from '../components/StatusBadge';
import { TopNav } from '../components/TopNav';
import {
  autoForceSignOutExpired,
  extractQrToken,
  getCachedVerification,
  normalizeAttendanceRecord,
  submitCheckIn,
  submitCheckOut,
  subscribeAbsences,
  subscribeAttendanceForDate,
  subscribeMembers,
} from '../lib/attendanceService';
import {
  formatDisplayDate,
  formatDuration,
  formatTime,
  getMeetingSessionState,
  getMeetingWindow,
  getNextMeetingDateKey,
  getTimeUntilMidnight,
  MEETING_SCHEDULE_LABEL,
  slugifyMemberKey,
  TEST_OPEN_ALL_DAY,
  useCurrentDateKey,
} from '../lib/dateUtils';
import { isFirebaseConfigured } from '../lib/firebase';
import { loadSavedMember, saveSelectedMember } from '../lib/memberStorage';
import type { AbsenceRecord, AttendanceRecord, AttendanceStatus, TeamMember } from '../types/attendance';

export function CheckInPage() {
  const todayKey = useCurrentDateKey();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [rawRecords, setRawRecords] = useState<AttendanceRecord[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);

  const [selectedMemberId, setSelectedMemberId] = useState<string>(
    () => loadSavedMember()?.selectedMemberId ?? ''
  );
  const [isManualMode, setIsManualMode] = useState<boolean>(
    () => loadSavedMember()?.isManualMode ?? false
  );
  const [manualName, setManualName] = useState<string>(
    () => loadSavedMember()?.manualName ?? ''
  );

  const [verifyMode, setVerifyMode] = useState<'qr' | 'pin'>('qr');
  const [scannedToken, setScannedToken] = useState('');
  const [pinCode, setPinCode] = useState('');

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
          message: 'Check-in QR code detected. Select your name and tap Check In or Check Out.',
        });
      }
      params.delete('qr');
      const cleanSearch = params.toString();
      const nextUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    const unsubMembers = subscribeMembers((list) => {
      setMembers(list);
      if (list.length === 0) {
        setIsManualMode(true);
        return;
      }
      setSelectedMemberId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        return list[0]?.id || '';
      });
    });
    return unsubMembers;
  }, []);

  useEffect(() => {
    saveSelectedMember({ isManualMode, selectedMemberId, manualName });
  }, [isManualMode, selectedMemberId, manualName]);

  useEffect(() => {
    const unsubAttendance = subscribeAttendanceForDate(todayKey, setRawRecords);
    const unsubAbsences = subscribeAbsences(setAbsences);
    return () => {
      unsubAttendance();
      unsubAbsences();
    };
  }, [todayKey]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      setMidnightCountdown(getTimeUntilMidnight());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  // Automatically persist 5:30 PM force sign-outs in Local Demo Mode
  useEffect(() => {
    if (!isFirebaseConfigured && rawRecords.length > 0) {
      autoForceSignOutExpired(todayKey, rawRecords, nowMs).catch(() => {});
    }
  }, [todayKey, rawRecords, nowMs]);

  const records = useMemo(
    () => rawRecords.map((r) => normalizeAttendanceRecord(r, nowMs)),
    [rawRecords, nowMs]
  );

  const sessionState = useMemo(
    () => getMeetingSessionState(todayKey, new Date(nowMs)),
    [todayKey, nowMs]
  );

  const nextMeetingLabel = useMemo(
    () => formatDisplayDate(getNextMeetingDateKey(new Date(nowMs))),
    [nowMs]
  );

  const activeMember = useMemo(() => {
    if (isManualMode) {
      const clean = manualName.trim();
      return {
        name: clean || 'Guest Member',
        key: clean ? slugifyMemberKey(clean) : '',
        subteam: 'Member',
        hasName: Boolean(clean),
      };
    }
    const found = members.find((m) => m.id === selectedMemberId);
    if (!found) {
      return { name: 'Select your name', key: '', subteam: 'Member', hasName: false };
    }
    return {
      name: found.name,
      key: found.id,
      subteam: found.subteam,
      hasName: true,
    };
  }, [isManualMode, manualName, members, selectedMemberId]);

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

  const isForceSignedOut = Boolean(memberRecord?.status === 'left' && memberRecord?.forceSignedOut);
  const enteredText = formatTime(memberRecord?.enteredAt ?? null);
  const leftText = formatTime(memberRecord?.leftAt ?? null);
  const cappedNowMs = Math.min(nowMs, getMeetingWindow(todayKey).endMs);
  const durationText = formatDuration(
    memberRecord?.enteredAt ?? null,
    memberRecord?.leftAt ?? null,
    cappedNowMs
  );

  const getActiveCode = () => {
    return verifyMode === 'qr' ? scannedToken : pinCode;
  };

  const handleCheckIn = async () => {
    setFeedback(null);
    if (!activeMember.hasName) {
      setFeedback({ type: 'error', message: 'Select your name from the roster or enter it manually.' });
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
        subteam: activeMember.subteam,
        method: verifyMode === 'qr' ? 'QR' : 'PIN',
        code,
      });
      setFeedback({
        type: 'success',
        message: `${updated.memberName} checked in at ${formatTime(updated.enteredAt)}.`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to complete check-in.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckOut = async () => {
    setFeedback(null);
    if (!activeMember.hasName) {
      setFeedback({ type: 'error', message: 'Select your name before checking out.' });
      return;
    }

    const activeCode = getActiveCode();
    const cached = getCachedVerification(todayKey);

    if (!activeCode && !cached) {
      setFeedback({
        type: 'error',
        message: 'Scan today’s QR code or enter today’s 6-digit daily PIN to check out.',
      });
      return;
    }

    if (verifyMode === 'pin' && activeCode && activeCode.length !== 6 && !cached) {
      setFeedback({ type: 'error', message: 'Enter all 6 digits of today’s daily PIN.' });
      return;
    }

    setSubmitting(true);
    try {
      const updated = await submitCheckOut({
        dateKey: todayKey,
        memberName: activeMember.name,
        subteam: activeMember.subteam,
        method: verifyMode === 'qr' ? 'QR' : 'PIN',
        code: activeCode,
      });
      setFeedback({
        type: 'success',
        message: `${updated.memberName} checked out at ${formatTime(updated.leftAt)}.`,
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

  const canCheckOut =
    (sessionState === 'active' || sessionState === 'grace') && currentStatus === 'in';

  const getMemberStatusLabel = (member: TeamMember): string => {
    const rec = records.find((r) => r.memberKey === member.id);
    if (rec?.status === 'in') return `${member.name} · ${member.subteam} (In Building)`;
    if (rec?.status === 'left') {
      return rec.forceSignedOut
        ? `${member.name} · ${member.subteam} (Force Signed Out)`
        : `${member.name} · ${member.subteam} (Left Building)`;
    }
    const abs = absences.find((a) => a.date === todayKey && a.memberKey === member.id);
    if (abs) return `${member.name} · ${member.subteam} (Absence Reported)`;
    return `${member.name} · ${member.subteam} (Not Checked In)`;
  };

  const sessionPillLabel =
    sessionState === 'active'
      ? 'Live Session'
      : sessionState === 'before'
        ? 'Opens at 3:15 PM'
        : sessionState === 'grace'
          ? 'Sign-Out Window · Until 6:00 PM'
          : sessionState === 'ended'
            ? 'Force Sign-Out Complete'
            : 'No Meeting Today';

  const scheduleNotice =
    sessionState === 'no-meeting'
      ? `No meeting scheduled today. Build meetings are held Mondays & Thursdays from 3:15 PM to 5:30 PM. Next meeting: ${nextMeetingLabel}.`
      : sessionState === 'before'
        ? 'Check-in opens at 3:15 PM today (counted until 5:30 PM; auto force sign-out runs at 6:00 PM).'
        : sessionState === 'grace'
          ? 'Meeting ended at 5:30 PM. Check-in is closed, but you have until 6:00 PM to sign out (time is capped at 5:30 PM) before an automatic force sign-out.'
          : sessionState === 'ended'
            ? 'Sign-out window closed at 6:00 PM. Anyone who did not check out was automatically force signed out (time capped at 5:30 PM).'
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
                {sessionState === 'no-meeting' ? 'Off Day' : 'Build Meeting'}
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
              {TEST_OPEN_ALL_DAY
                ? `Testing Mode: Check-in open 12:00 AM – 11:59 PM · Code resets in ${midnightCountdown}`
                : `Meetings: ${MEETING_SCHEDULE_LABEL} · Auto force sign-out at 6:00 PM · Code resets in ${midnightCountdown}`}
            </p>
          </div>
        </section>

        {/* 2. Current Member Status Card */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
          <header className="flex items-start justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-title text-title-lg text-on-surface">Member Check-In &amp; Out</h2>
              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                Select your name to log when you enter or leave the building.
              </p>
            </div>
            <StatusBadge status={currentStatus} forceSignedOut={isForceSignedOut} />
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

          {/* Registered Member Dropdown + Manual Name Entry Toggle */}
          <div className="flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-gutter-sm">
              <label
                htmlFor={isManualMode ? 'manual-name-input' : 'member-select'}
                className="font-label text-label-md text-on-surface"
              >
                Team Member
              </label>
              {members.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsManualMode((prev) => !prev);
                    setFeedback(null);
                  }}
                  className="inline-flex items-center gap-gutter-xs text-on-primary-container hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                >
                  <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                    {isManualMode ? 'list' : 'edit'}
                  </span>
                  <span className="font-label text-label-sm">
                    {isManualMode ? 'Choose from roster' : 'Enter name manually'}
                  </span>
                </button>
              )}
            </div>

            {!isManualMode ? (
              <select
                id="member-select"
                aria-label="Select registered team member"
                value={selectedMemberId}
                onChange={(e) => {
                  if (e.target.value === '__manual__') {
                    setIsManualMode(true);
                    return;
                  }
                  setSelectedMemberId(e.target.value);
                  setFeedback(null);
                }}
                className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-lg text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
              >
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {getMemberStatusLabel(member)}
                  </option>
                ))}
                <option value="__manual__">+ Enter name manually...</option>
              </select>
            ) : (
              <div className="flex flex-col gap-gutter-xs">
                <input
                  id="manual-name-input"
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Type your full name (e.g., Bob Stone)"
                  autoComplete="name"
                  className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-lg text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                />
                <span className="font-body text-body-sm text-on-surface-variant">
                  Not on the roster yet? Type your name above and tap Check In.
                </span>
              </div>
            )}
          </div>

          {/* Dual Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <button
              type="button"
              disabled={submitting || sessionState !== 'active'}
              onClick={handleCheckIn}
              className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-3.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                login
              </span>
              <span className="font-label text-label-lg whitespace-nowrap">
                {submitting ? 'Saving...' : 'Check In (Entering Building)'}
              </span>
            </button>

            <button
              type="button"
              disabled={submitting || !canCheckOut}
              onClick={handleCheckOut}
              className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-md py-3.5 rounded-full bg-secondary text-on-secondary hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-strong focus-visible:ring-offset-2 transition-opacity duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[20px] shrink-0" aria-hidden="true">
                logout
              </span>
              <span className="font-label text-label-lg whitespace-nowrap">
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
                  currentStatus === 'in'
                    ? 'text-on-primary-container'
                    : currentStatus === 'none'
                      ? 'text-on-surface-variant'
                      : 'text-on-surface'
                }`}
              >
                {currentStatus === 'in'
                  ? 'In Building'
                  : currentStatus === 'left'
                    ? isForceSignedOut
                      ? 'Force Signed Out'
                      : 'Left Building'
                    : currentStatus === 'absent'
                      ? 'Absence Reported'
                      : 'Not Checked In'}
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">·</span>
              <span className="font-body text-body-sm text-on-surface-variant">Entered at</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">{enteredText}</span>
              <span className="font-body text-body-sm text-on-surface-variant">· Left:</span>
              <span className="font-mono text-mono-md tabular-nums text-on-surface">{leftText}</span>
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
              Required for check-in to confirm in-person attendance (cannot be done from home).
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
                <span className="font-label text-label-md whitespace-nowrap">Scan QR Code</span>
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
                <span className="font-label text-label-md whitespace-nowrap">Enter 6-Digit PIN</span>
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
                      message: 'QR code scanned. Tap Check In or Check Out above to record your time.',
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
                <PinInput value={pinCode} onChange={setPinCode} />
                <p className="font-body text-body-sm text-on-surface-variant text-center">
                  No phone? Enter today’s 6-digit daily PIN.
                </p>
              </div>
            )}
          </div>
        </article>

        {/* 4. Compact Today's Activity Footer Card */}
        <article className="bg-surface border border-outline rounded-lg px-gutter-md sm:px-gutter-lg py-gutter-md flex flex-col gap-gutter-sm">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-title text-title-md text-on-surface">Today’s Activity</h2>
            <span className="font-body text-body-sm text-on-surface-variant">
              {activeMember.hasName ? activeMember.name : 'No member selected'}
            </span>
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
                {leftText}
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
            <p className="font-body text-body-sm text-on-surface border-t border-outline pt-gutter-sm">
              Automatically force signed out at 6:00 PM (time capped at 5:30 PM because you did not check out).
            </p>
          )}
        </article>
      </main>
    </div>
  );
}
