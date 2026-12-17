import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  CheckInFullscreenDialog,
  type CheckInFullscreenHandle,
} from '../components/CheckInFullscreenDialog';
import { AddAttendanceEntryDialog } from '../components/AddAttendanceEntryDialog';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { EditAttendanceTimeDialog } from '../components/EditAttendanceTimeDialog';
import { EmailSettingsDialog } from '../components/EmailSettingsDialog';
import { ImportPastAttendanceDialog } from '../components/ImportPastAttendanceDialog';
import { MemberSummarySection } from '../components/MemberSummarySection';
import { RosterDialog } from '../components/RosterDialog';
import { ScheduleDialog } from '../components/ScheduleDialog';
import { ThemeToggle } from '../components/ThemeToggle';
import { AbsenceExcuseButton } from '../components/AbsenceExcuseButton';
import {
  AbsenceStatusBadge,
  AbsenceTypeBadge,
  LateArrivalBadge,
  StatusBadge,
} from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { useSchedule } from '../context/ScheduleContext';
import {
  DEFAULT_EMAIL_SETTINGS,
  adminCheckOutMember,
  autoForceSignOutExpired,
  cancelAbsence,
  deleteAttendanceRecord,
  ensureDailyCode,
  formatMethodLabel,
  normalizeAttendanceRecord,
  rotateDailyCode,
  signOutAdmin,
  subscribeAbsences,
  subscribeAttendanceForDate,
  subscribeDailyCode,
  subscribeEmailSettings,
  subscribeMembers,
  syncGoogleSheets,
} from '../lib/attendanceService';
import {
  formatAbsenceReasonText,
  formatDisplayDate,
  formatDuration,
  formatMeetingDayWindowLabel,
  formatMeetingScheduleLabel,
  formatShortDate,
  formatSpacedPin,
  formatTime,
  formatTimeHHMM,
  getLateSelfCheckOutAt,
  getSelfCheckOutAfterCapAt,
  getMeetingDayConfig,
  getMeetingSessionState,
  getMeetingWindow,
  getTimeUntilMidnight,
  isAttendanceLate,
  isTardyRecord,
  isUnacknowledgedForceSignOut,
  useCurrentDateKey,
} from '../lib/dateUtils';
import {
  clearLockedDeviceMember,
  subscribeLockedDeviceMember,
  type LockedDeviceMember,
} from '../lib/memberStorage';
import { useRemoteDeviceLockSync } from '../lib/useRemoteDeviceLockSync';
import { clearUnlockSession } from '../lib/unlockSession';
import type {
  AbsenceRecord,
  AttendanceRecord,
  AttendanceStatus,
  DailyCode,
  EmailNotificationSettings,
  TeamMember,
} from '../types/attendance';

type FilterStatus = 'all' | 'in' | 'left' | 'late' | 'forced';

const GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1GC94Ehfx0915WGBJtp1mDLtvIg2Y3PLklzd2dJM21p4/edit?usp=sharing';

interface MergedLogRow {
  id: string;
  memberKey: string;
  memberName: string;
  subteam: string;
  status: AttendanceStatus;
  forceSignedOut: boolean;
  lateCheckOutAt: number | null;
  actualCheckOutAfterCapAt: number | null;
  arrivedLate: boolean;
  enteredAt: number | null;
  leftAt: number | null;
  durationMinutes: number | null;
  imported: boolean;
  methodText: string;
  rawRecord: AttendanceRecord | null;
}

function formatFallbackMinutes(minutes: number | null): string {
  if (minutes === null || minutes < 0) return '—';
  const rounded = Math.round(minutes);
  if (rounded < 1) return '< 1m';
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  return hours === 0 ? `${mins}m` : `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function formatCountdownMMSS(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function AdminDashboardPage() {
  const { admin, unlockSession, loading } = useAuth();
  const { schedule } = useSchedule();
  const navigate = useNavigate();
  const todayKey = useCurrentDateKey();

  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [dailyCode, setDailyCode] = useState<DailyCode | null>(null);
  const [qrSvg, setQrSvg] = useState<string>('');
  const [rotating, setRotating] = useState(false);

  const [rawRecords, setRawRecords] = useState<AttendanceRecord[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('all');
  const [showAllAbsences, setShowAllAbsences] = useState(false);
  const [noticeTypeFilter, setNoticeTypeFilter] = useState<'all' | 'absence' | 'tardy'>('all');
  const fullscreenDialogRef = useRef<CheckInFullscreenHandle>(null);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [emailSettingsOpen, setEmailSettingsOpen] = useState(false);
  const [emailSettings, setEmailSettings] = useState<EmailNotificationSettings>(
    DEFAULT_EMAIL_SETTINGS
  );
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [sheetsBanner, setSheetsBanner] = useState<{
    type: 'success' | 'info' | 'error';
    message: string;
  } | null>(null);
  const [lockedDeviceMember, setLockedDeviceMember] = useState<LockedDeviceMember | null>(null);
  const [deviceLockBanner, setDeviceLockBanner] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [addEntryOpen, setAddEntryOpen] = useState(false);
  const [summaryMember, setSummaryMember] = useState<{ key: string; name: string } | null>(null);
  const [attendanceLogExpanded, setAttendanceLogExpanded] = useState(true);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [absencesLogExpanded, setAbsencesLogExpanded] = useState(true);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [countdown, setCountdown] = useState(() => getTimeUntilMidnight());
  const [unlockRemainingMs, setUnlockRemainingMs] = useState(() =>
    unlockSession ? Math.max(0, unlockSession.expiresAt - Date.now()) : 0
  );

  useEffect(() => {
    if (!loading && !admin && !unlockSession) {
      navigate('/admin/signin', { replace: true });
    }
  }, [admin, unlockSession, loading, navigate]);

  useEffect(() => {
    if (admin || !unlockSession) {
      setUnlockRemainingMs(0);
      return;
    }

    const updateRemaining = () => {
      const remaining = Math.max(0, unlockSession.expiresAt - Date.now());
      setUnlockRemainingMs(remaining);
      if (remaining <= 0) {
        clearUnlockSession();
        navigate('/admin/signin', { replace: true });
      }
    };

    updateRemaining();
    const id = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(id);
  }, [admin, unlockSession, navigate]);

  // Keep selectedDate synced if midnight passes while viewing Today
  useEffect(() => {
    setSelectedDate(todayKey);
  }, [todayKey]);

  // Auto-generate today's QR & 6-digit PIN if not created yet for today
  useEffect(() => {
    if (!admin) return;
    ensureDailyCode(todayKey, admin.email).catch(() => {});
    const unsubCode = subscribeDailyCode(todayKey, setDailyCode);
    return unsubCode;
  }, [admin, todayKey]);

  // Build crisp black-on-white scannable QR SVG
  useEffect(() => {
    if (!dailyCode?.qrToken) {
      setQrSvg('');
      return;
    }
    const payload = `${window.location.origin}/?qr=${encodeURIComponent(dailyCode.qrToken)}`;
    QRCode.toString(payload, {
      type: 'svg',
      margin: 1,
      color: { dark: '#0A0A0A', light: '#FFFFFF' },
    })
      .then(setQrSvg)
      .catch(() => setQrSvg(''));
  }, [dailyCode?.qrToken]);

  useEffect(() => {
    if (!admin) return;
    const unsubAtt = subscribeAttendanceForDate(selectedDate, setRawRecords);
    const unsubAbs = subscribeAbsences(setAbsences);
    const unsubMem = subscribeMembers(setMembers);
    const unsubEmail = subscribeEmailSettings(setEmailSettings);
    return () => {
      unsubAtt();
      unsubAbs();
      unsubMem();
      unsubEmail();
    };
  }, [admin, selectedDate]);

  useEffect(() => {
    return subscribeLockedDeviceMember(setLockedDeviceMember);
  }, []);

  useRemoteDeviceLockSync(lockedDeviceMember, members);

  useEffect(() => {
    if (!summaryMember && members.length > 0) {
      setSummaryMember({ key: members[0].id, name: members[0].name });
    }
  }, [members, summaryMember]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
      setCountdown(getTimeUntilMidnight());
    }, 15000);
    return () => window.clearInterval(id);
  }, []);

  const todayConfig = useMemo(() => getMeetingDayConfig(todayKey, schedule), [schedule, todayKey]);
  const selectedConfig = useMemo(
    () => getMeetingDayConfig(selectedDate, schedule),
    [schedule, selectedDate]
  );
  const todayEndLabel = formatTimeHHMM(todayConfig.endTime);
  const todayForceLabel = formatTimeHHMM(todayConfig.forceSignOutTime);
  const endLabel = formatTimeHHMM(selectedConfig.endTime);
  const forceLabel = formatTimeHHMM(selectedConfig.forceSignOutTime);
  const selectedSessionState = useMemo(
    () => getMeetingSessionState(selectedDate, new Date(nowMs), schedule),
    [nowMs, schedule, selectedDate]
  );
  const scheduleLabel = formatMeetingScheduleLabel(schedule, todayKey);

  // Persist force sign-outs to Firestore/Demo store automatically
  useEffect(() => {
    if (!admin || rawRecords.length === 0) return;
    autoForceSignOutExpired(selectedDate, rawRecords, nowMs, schedule).catch(() => {});
  }, [admin, selectedDate, rawRecords, nowMs, schedule]);

  const records = useMemo(
    () => rawRecords.map((r) => normalizeAttendanceRecord(r, nowMs, schedule)),
    [rawRecords, nowMs, schedule]
  );

  const existingAttendanceMemberKeys = useMemo(
    () =>
      new Set(
        records
          .filter((r) => r.status === 'in' || r.status === 'left')
          .map((r) => r.memberKey)
      ),
    [records]
  );

  const absenceByMemberForSelectedDate = useMemo(() => {
    const map = new Map<string, AbsenceRecord>();
    const sorted = [...absences]
      .filter((a) => a.date === selectedDate)
      .sort((a, b) => a.createdAt - b.createdAt);
    for (const a of sorted) {
      if (!map.has(a.memberKey)) {
        map.set(a.memberKey, a);
      }
    }
    return map;
  }, [absences, selectedDate]);

  const presentByMemberForSelectedDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const r of records) {
      if (r.status === 'in' || r.status === 'left') {
        map.set(r.memberKey, r);
      }
    }
    return map;
  }, [records]);

  const mergedRows = useMemo<MergedLogRow[]>(() => {
    const map = new Map<string, MergedLogRow>();

    for (const r of records) {
      const baseMethod = r.imported ? 'Imported (Past)' : formatMethodLabel(r.method);
      const isForced = isUnacknowledgedForceSignOut(r);
      const lateCheckOutAt = getLateSelfCheckOutAt(r, schedule);
      const actualCheckOutAfterCapAt = getSelfCheckOutAfterCapAt(r, schedule);
      const matchingNotice = absenceByMemberForSelectedDate.get(r.memberKey);
      const isLate = isAttendanceLate(r, matchingNotice);
      const notes = [baseMethod];
      if (isForced) {
        notes.push(`Did not sign out — forced at ${forceLabel} (capped at ${endLabel})`);
      }
      if (lateCheckOutAt) {
        notes.push(`Signed out late at ${formatTime(lateCheckOutAt)} (capped at ${endLabel})`);
      } else if (actualCheckOutAfterCapAt) {
        notes.push(`Signed out at ${formatTime(actualCheckOutAfterCapAt)} (capped at ${endLabel})`);
      }
      if (isLate) {
        notes.push(
          isTardyRecord(matchingNotice)
            ? 'Signed in late (reported tardy)'
            : 'Signed in late (had absence)'
        );
      }

      map.set(r.memberKey, {
        id: r.id,
        memberKey: r.memberKey,
        memberName: r.memberName,
        subteam: r.subteam,
        status: r.status,
        forceSignedOut: isForced,
        lateCheckOutAt,
        actualCheckOutAfterCapAt,
        arrivedLate: isLate,
        enteredAt: r.enteredAt,
        leftAt: r.leftAt,
        durationMinutes: r.durationMinutes ?? null,
        imported: Boolean(r.imported),
        methodText: notes.join(' · '),
        rawRecord: r,
      });
    }

    return Array.from(map.values()).sort((a, b) => a.memberName.localeCompare(b.memberName));
  }, [absenceByMemberForSelectedDate, endLabel, forceLabel, records, schedule]);

  const stats = useMemo(() => {
    let inBuilding = 0;
    let checkedOut = 0;
    let forceSignedOutCount = 0;
    let lateCheckOutCount = 0;
    let lateCount = 0;
    const forcedNames: string[] = [];
    const lateCheckOutEntries: Array<{ name: string; at: number }> = [];
    for (const row of mergedRows) {
      if (row.arrivedLate) lateCount++;
      if (row.status === 'in') inBuilding++;
      else if (row.status === 'left') {
        checkedOut++;
        if (row.forceSignedOut) {
          forceSignedOutCount++;
          forcedNames.push(row.memberName);
        } else if (row.lateCheckOutAt) {
          lateCheckOutCount++;
          lateCheckOutEntries.push({ name: row.memberName, at: row.lateCheckOutAt });
        }
      }
    }
    const latestUncheckedNoticeByMember = new Map<string, AbsenceRecord>();
    for (const a of absences) {
      if (a.date !== selectedDate || existingAttendanceMemberKeys.has(a.memberKey)) continue;
      const existing = latestUncheckedNoticeByMember.get(a.memberKey);
      if (!existing || a.createdAt >= existing.createdAt) {
        latestUncheckedNoticeByMember.set(a.memberKey, a);
      }
    }
    let absent = 0;
    let pendingTardies = 0;
    for (const notice of latestUncheckedNoticeByMember.values()) {
      if (isTardyRecord(notice)) pendingTardies++;
      else absent++;
    }
    const total = Math.max(1, mergedRows.length + absent, members.length);
    return {
      inBuilding,
      checkedOut,
      forceSignedOutCount,
      lateCheckOutCount,
      forcedNames,
      lateCheckOutEntries,
      lateCount,
      absent,
      pendingTardies,
      totalAccounted: mergedRows.length,
      inPct: Math.min(100, Math.round((inBuilding / total) * 100)),
      leftPct: Math.min(100, Math.round((checkedOut / total) * 100)),
      absentPct: Math.min(100, Math.round((absent / total) * 100)),
    };
  }, [absences, existingAttendanceMemberKeys, members.length, mergedRows, selectedDate]);

  const visibleRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedRows.filter((row) => {
      const statusOk =
        statusFilter === 'all'
          ? true
          : statusFilter === 'late'
            ? row.arrivedLate
            : statusFilter === 'forced'
              ? row.status === 'left' && (row.forceSignedOut || Boolean(row.lateCheckOutAt))
              : row.status === statusFilter;
      const searchOk =
        !q ||
        row.memberName.toLowerCase().includes(q) ||
        row.subteam.toLowerCase().includes(q) ||
        row.methodText.toLowerCase().includes(q);
      return statusOk && searchOk;
    });
  }, [mergedRows, searchQuery, statusFilter]);

  const upcomingAbsences = useMemo(() => {
    const base = showAllAbsences
      ? [...absences]
      : absences.filter((a) => a.date >= todayKey);
    const list = base.filter((a) => {
      if (noticeTypeFilter === 'absence') return !isTardyRecord(a);
      if (noticeTypeFilter === 'tardy') return isTardyRecord(a);
      return true;
    });
    return list.sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      return dateCmp !== 0 ? dateCmp : a.memberName.localeCompare(b.memberName);
    });
  }, [absences, noticeTypeFilter, showAllAbsences, todayKey]);

  const futureAbsenceCount = useMemo(
    () => absences.filter((a) => a.date > todayKey).length,
    [absences, todayKey]
  );

  const handleRotateCode = async () => {
    if (!admin) return;
    setRotating(true);
    try {
      await rotateDailyCode(todayKey, admin.email);
    } finally {
      setRotating(false);
    }
  };

  const cappedNowMs = useMemo(
    () => Math.min(nowMs, getMeetingWindow(selectedDate, schedule).endMs),
    [nowMs, schedule, selectedDate]
  );

  const handleExportCsv = () => {
    const escapeCsv = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const headers = [
      'Date',
      'Member Name',
      'Status',
      'Entered Building',
      'Left Building',
      'Total Time',
      'Method / Note',
    ];

    const lines = [
      headers.map(escapeCsv).join(','),
      ...visibleRows.map((row) =>
        [
          selectedDate,
          row.memberName,
          row.status === 'in'
            ? row.arrivedLate
              ? 'In Building (Late)'
              : 'In Building'
            : row.status === 'left'
              ? row.forceSignedOut
                ? row.arrivedLate
                  ? 'No Sign-Out - Forced (Late)'
                  : 'No Sign-Out - Forced'
                : row.lateCheckOutAt
                  ? row.arrivedLate
                    ? `Late Out ${formatTime(row.lateCheckOutAt)} (Late)`
                    : `Late Out ${formatTime(row.lateCheckOutAt)}`
                  : row.actualCheckOutAfterCapAt
                    ? row.arrivedLate
                      ? `Left (Out ${formatTime(row.actualCheckOutAfterCapAt)}, Late)`
                      : `Left (Out ${formatTime(row.actualCheckOutAfterCapAt)})`
                    : row.arrivedLate
                      ? 'Left (Late)'
                      : 'Left'
              : 'Absent',
          formatTime(row.enteredAt),
          formatTime(row.leftAt),
          row.enteredAt
            ? formatDuration(row.enteredAt, row.leftAt, cappedNowMs)
            : formatFallbackMinutes(row.durationMinutes),
          row.methodText,
        ]
          .map(escapeCsv)
          .join(',')
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `frc-10079-attendance-${selectedDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSyncSheets = async () => {
    setSyncingSheets(true);
    setSheetsBanner(null);
    try {
      const res = await syncGoogleSheets();
      if (res.synced) {
        setSheetsBanner({
          type: 'success',
          message: `Google Sheet updated (${res.summaryRows ?? 0} students, ${res.logRows ?? 0} attendance rows).`,
        });
      } else if (res.error) {
        setSheetsBanner({
          type: 'error',
          message: res.error,
        });
      } else {
        setSheetsBanner({
          type: 'info',
          message:
            'Google Sheets sync is not configured in Vercel yet. Add GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY in Vercel Environment Variables.',
        });
      }
    } catch (err: unknown) {
      setSheetsBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to sync Google Sheets.',
      });
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleSignOut = async () => {
    if (!admin && unlockSession) {
      clearUnlockSession();
      navigate('/admin/signin', { replace: true });
      return;
    }
    await signOutAdmin();
    navigate('/admin/signin', { replace: true });
  };

  const handleResetDeviceLock = () => {
    if (!lockedDeviceMember) return;
    if (
      !window.confirm(
        `Reset the device name lock for ${lockedDeviceMember.memberName}? This lets someone pick a new name on this browser.`
      )
    ) {
      return;
    }
    const previousName = lockedDeviceMember.memberName;
    clearLockedDeviceMember();
    setDeviceLockBanner(`Device name lock cleared (was ${previousName}).`);
  };

  const jumpToMemberSummary = (memberKey: string, memberName: string) => {
    setSummaryMember({ key: memberKey, name: memberName });
    setSummaryExpanded(true);
    document.getElementById('member-summary-section')?.scrollIntoView({ behavior: 'smooth' });
  };

  if (loading || (!admin && !unlockSession)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-surface-canvas">
        <p className="font-body text-body-md text-on-surface-variant">Verifying admin access...</p>
      </div>
    );
  }

  if (!admin) {
    if (!unlockSession) return null;
    const countdownLabel = formatCountdownMMSS(unlockRemainingMs);

    return (
      <div className="min-h-screen flex flex-col bg-surface-canvas">
        <header className="sticky top-0 z-30 bg-surface border-b border-outline">
          <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg min-h-[56px] sm:h-nav-height flex items-center justify-between gap-2 sm:gap-gutter-md">
            <Link
              to="/"
              className="flex items-center gap-gutter-sm min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              <img
                src="/logo.svg"
                alt="FRC Team 10079 Logo"
                className="w-8 h-8 sm:w-9 sm:h-9 rounded object-contain border border-outline bg-surface shrink-0"
              />
              <span className="font-title text-title-md text-on-surface truncate">
                Device Unlock
              </span>
            </Link>

            <div className="flex items-center gap-2 sm:gap-gutter-md shrink-0">
              <ThemeToggle />
              <span
                role="status"
                aria-label={`Session expires in ${countdownLabel}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container font-mono text-mono-sm tabular-nums"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  timer
                </span>
                <span>{countdownLabel}</span>
              </span>

              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center px-2.5 py-1.5 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                Sign Out
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-xl mx-auto px-gutter-md py-gutter-lg flex flex-col gap-gutter-md">
          <div
            role="status"
            className="rounded-lg bg-primary-container/60 border border-primary/30 px-gutter-md py-3 flex items-start gap-gutter-sm text-on-primary-container"
          >
            <span className="material-symbols-outlined text-[20px] shrink-0 mt-0.5" aria-hidden="true">
              timer
            </span>
            <p className="font-body text-body-sm">
              Temporary unlock-only session ({unlockSession.username}) · auto signs out in{' '}
              <strong className="font-mono">{countdownLabel}</strong>. This login can only reset the
              device name lock on this browser.
            </p>
          </div>

          {deviceLockBanner && (
            <div
              role="status"
              className="rounded-lg bg-primary-container/60 border border-primary/30 px-gutter-md py-3 flex items-center justify-between gap-gutter-md text-on-primary-container"
            >
              <div className="flex items-center gap-gutter-xs min-w-0">
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  check_circle
                </span>
                <p className="font-body text-body-sm">{deviceLockBanner}</p>
              </div>
              <button
                type="button"
                onClick={() => setDeviceLockBanner(null)}
                aria-label="Dismiss device lock notification"
                className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-surface-hover shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
          )}

          {lockedDeviceMember ? (
            <section
              aria-label="Device Name Lock"
              className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md"
            >
              <div className="flex items-start gap-gutter-sm">
                <span
                  className="material-symbols-outlined text-[22px] text-primary shrink-0 mt-0.5"
                  aria-hidden="true"
                >
                  lock
                </span>
                <div className="flex flex-col gap-gutter-xs min-w-0">
                  <h1 className="font-title text-title-lg text-on-surface">
                    This Device Is Locked to {lockedDeviceMember.memberName}
                  </h1>
                  <p className="font-body text-body-sm text-on-surface-variant">
                    This browser was linked via{' '}
                    {lockedDeviceMember.lockedBy === 'absence' ? 'an absence report' : 'check-in'}.
                    Resetting lets someone pick a new name on this browser.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetDeviceLock}
                className="w-full sm:w-auto self-start inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-2.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  lock_open
                </span>
                <span>Reset Device Lock</span>
              </button>
            </section>
          ) : (
            <section
              aria-label="Device Name Lock Status"
              className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex items-start gap-gutter-sm"
            >
              <span
                className="material-symbols-outlined text-[20px] text-on-surface-variant shrink-0 mt-0.5"
                aria-hidden="true"
              >
                lock_open
              </span>
              <div className="flex flex-col gap-gutter-xs">
                <h1 className="font-title text-title-md text-on-surface">
                  Device Name Lock: Unlocked
                </h1>
                <p className="font-body text-body-sm text-on-surface-variant">
                  No student name is currently locked to this browser.
                </p>
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-xs">
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
            >
              <span>Sign Out Now</span>
            </button>
            <Link
              to="/"
              className="inline-flex items-center gap-gutter-xs text-on-primary-container hover:underline underline-offset-4 font-label text-label-md px-gutter-xs py-1"
            >
              <span>← Back to Member Check-In</span>
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-surface-canvas">
      {/* Top Navigation Bar (64px, pure white, 1px bottom border) */}
      <header className="sticky top-0 z-30 bg-surface border-b border-outline">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg min-h-[56px] sm:h-nav-height flex items-center justify-between gap-2 sm:gap-gutter-md">
          {/* Left: Team 10079 Logo + Admin Console */}
          <div className="flex items-center gap-gutter-sm min-w-0">
            <Link
              to="/"
              className="flex items-center gap-gutter-sm min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              <img
                src="/logo.svg"
                alt="FRC Team 10079 Logo"
                className="w-8 h-8 sm:w-9 sm:h-9 rounded object-contain border border-outline bg-surface shrink-0"
              />
              <span className="font-title text-title-md text-on-surface truncate">
                Admin Console
              </span>
            </Link>
            <Link
              to="/"
              className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-canvas border border-outline text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change shrink-0"
            >
              <span>Member View</span>
            </Link>
          </div>

          {/* Right: Date Picker, Display Fullscreen, Admin Chip + Sign Out */}
          <div className="flex items-center gap-2 sm:gap-gutter-md shrink-0">
            <div className="hidden md:flex items-center gap-gutter-xs">
              <CalendarDatePicker
                value={selectedDate}
                onChange={setSelectedDate}
                ariaLabel="Filter log by date"
                schedule={schedule}
                quickActions="admin"
                align="right"
                renderTrigger={({ ref, onClick, isOpen }) => (
                  <button
                    ref={ref}
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={isOpen}
                    aria-label="Filter log by date"
                    onClick={onClick}
                    className={`inline-flex items-center gap-gutter-xs px-3 py-1.5 rounded-full border text-on-surface cursor-pointer focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-colors duration-state-change ${
                      selectedDate !== todayKey
                        ? 'bg-primary-container/50 border-primary text-on-primary-container'
                        : 'bg-surface border-outline hover:border-outline-strong'
                    }`}
                  >
                    <span
                      className="material-symbols-outlined text-[18px] text-on-surface-variant"
                      aria-hidden="true"
                    >
                      calendar_today
                    </span>
                    <span className="font-label text-label-md whitespace-nowrap">
                      {formatShortDate(selectedDate)}
                    </span>
                    <span
                      className="material-symbols-outlined text-[16px] text-on-surface-variant"
                      aria-hidden="true"
                    >
                      expand_more
                    </span>
                  </button>
                )}
              />

              {selectedDate !== todayKey && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayKey)}
                  className="px-2.5 py-1.5 rounded-full bg-primary-container text-on-primary-container hover:opacity-90 font-label text-label-sm whitespace-nowrap transition-opacity duration-state-change"
                >
                  Today
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => fullscreenDialogRef.current?.openFullscreen()}
              aria-label="Display Fullscreen"
              title="Display Fullscreen"
              className="inline-flex items-center justify-center gap-gutter-xs px-2.5 sm:px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                fullscreen
              </span>
              <span className="hidden sm:inline font-label text-label-md whitespace-nowrap">
                Display Fullscreen
              </span>
            </button>

            <ThemeToggle />

            <div className="flex items-center gap-gutter-sm pl-2 sm:pl-gutter-sm border-l border-outline">
              <div className="hidden sm:flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-surface-canvas border border-outline">
                <span className="material-symbols-outlined text-[16px] text-on-surface-variant" aria-hidden="true">
                  person
                </span>
                <span className="font-label text-label-sm text-on-surface whitespace-nowrap">
                  {admin.displayName}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center px-2 py-1.5 text-on-surface-variant hover:text-on-surface font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Dashboard Workspace */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
        {deviceLockBanner && (
          <div
            role="status"
            className="rounded-lg bg-primary-container/60 border border-primary/30 px-gutter-md py-3 flex items-center justify-between gap-gutter-md text-on-primary-container"
          >
            <div className="flex items-center gap-gutter-xs min-w-0">
              <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                check_circle
              </span>
              <p className="font-body text-body-sm">{deviceLockBanner}</p>
            </div>
            <button
              type="button"
              onClick={() => setDeviceLockBanner(null)}
              aria-label="Dismiss device lock notification"
              className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-surface-hover shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        )}

        {lockedDeviceMember && (
          <section
            aria-label="Device Name Lock"
            className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-gutter-md"
          >
            <div className="flex items-start gap-gutter-sm min-w-0">
              <span
                className="material-symbols-outlined text-[22px] text-primary shrink-0 mt-0.5"
                aria-hidden="true"
              >
                lock
              </span>
              <div className="flex flex-col gap-gutter-xs min-w-0">
                <h2 className="font-title text-title-md text-on-surface">
                  This Device Is Locked to {lockedDeviceMember.memberName}
                </h2>
                <p className="font-body text-body-sm text-on-surface-variant">
                  This browser was linked via{' '}
                  {lockedDeviceMember.lockedBy === 'absence' ? 'an absence report' : 'check-in'}.
                  Resetting lets someone pick a new name on this browser.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResetDeviceLock}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                lock_open
              </span>
              <span>Reset Device Lock</span>
            </button>
          </section>
        )}
        {/* Top 2-Column Layout */}
        <section
          aria-label="Daily Check-In Code and Attendance Summary"
          className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-stretch"
        >
          {/* Left Card: Today's Check-In Code (7 cols) */}
          <article className="lg:col-span-7 bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md">
            <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
              <div className="flex flex-col gap-gutter-xs">
                <h1 className="font-title text-title-lg text-on-surface">Today’s Check-In Code</h1>
                <p className="font-body text-body-sm text-on-surface-variant">
                  {schedule.openAllDayOverride
                    ? `Open All Day Override (12:00 AM – 11:59 PM) · Regular: ${scheduleLabel}`
                    : todayConfig.isMeeting
                      ? `${todayConfig.label ? `${todayConfig.label} · ` : ''}Today: ${formatMeetingDayWindowLabel(todayKey, schedule)} · Auto force sign-out at ${todayForceLabel} (time capped at ${todayEndLabel}).`
                      : `${todayConfig.label ? `${todayConfig.label} · ` : ''}No meeting scheduled today · Regular: ${scheduleLabel}.`}
                </p>
              </div>
              <span className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-surface-canvas border border-outline text-on-surface-variant">
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  schedule
                </span>
                <span className="font-label text-label-sm">
                  Resets at 12:00 AM ({countdown})
                </span>
              </span>
            </header>

            {/* QR Code + Large Spaced Monospace 6-Digit PIN */}
            <div className="flex flex-col sm:flex-row items-center gap-gutter-lg py-gutter-xs">
              <div
                className="w-36 h-36 p-3 bg-white border border-outline rounded-md flex items-center justify-center shrink-0 [&>svg]:w-full [&>svg]:h-full"
                aria-label="Check-in QR code"
                dangerouslySetInnerHTML={
                  qrSvg
                    ? { __html: qrSvg }
                    : { __html: '<span style="font-size:12px;color:#52525B">Loading QR...</span>' }
                }
              />

              <div className="flex-1 w-full bg-primary-container rounded-md p-gutter-lg flex flex-col items-center sm:items-start justify-center gap-gutter-xs">
                <span className="font-label text-label-sm text-on-primary-container uppercase tracking-wider">
                  Daily Check-In PIN
                </span>
                <div className="font-mono text-headline-lg tabular-nums text-on-surface tracking-widest">
                  {dailyCode ? formatSpacedPin(dailyCode.pin) : '--- ---'}
                </div>
                <span className="font-body text-body-sm text-on-surface-variant">
                  {formatDisplayDate(todayKey)} ·{' '}
                  {schedule.openAllDayOverride
                    ? 'Check-in window 12:00 AM – 11:59 PM (Override)'
                    : todayConfig.isMeeting
                      ? `Check-in window ${formatTimeHHMM(todayConfig.startTime)} – ${todayEndLabel}`
                      : todayConfig.label || 'No meeting scheduled today'}
                </span>
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-gutter-sm pt-gutter-sm border-t border-outline">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => fullscreenDialogRef.current?.openFullscreen()}
                  className="inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-2.5 rounded-full bg-secondary text-on-secondary hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-strong focus-visible:ring-offset-2 transition-opacity duration-state-change ease-state-change"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    tv
                  </span>
                  <span className="font-label text-label-md">Display Fullscreen</span>
                </button>

                <button
                  type="button"
                  onClick={() => setScheduleOpen(true)}
                  className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    edit_calendar
                  </span>
                  <span>Edit Schedule</span>
                </button>
              </div>

              <button
                type="button"
                disabled={rotating}
                onClick={handleRotateCode}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full text-on-primary-container hover:bg-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change ease-state-change disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  refresh
                </span>
                <span className="font-label text-label-md">
                  {rotating ? 'Rotating...' : 'Rotate Code'}
                </span>
              </button>
            </footer>
          </article>

          {/* Right Summary Stat Tiles (5 cols) */}
          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-gutter-md">
            <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col justify-between gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-label text-label-md text-on-surface-variant">
                  Currently In Building
                </span>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {stats.inBuilding}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-canvas overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-surface-enter"
                  style={{ width: `${stats.inPct}%` }}
                />
              </div>
            </article>

            <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col justify-between gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <div className="flex flex-col">
                  <span className="font-label text-label-md text-on-surface-variant">
                    {selectedDate === todayKey ? 'Checked Out Today' : 'Checked Out'}
                  </span>
                  {stats.forceSignedOutCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAttendanceLogExpanded(true);
                        setStatusFilter('forced');
                      }}
                      className="text-left font-body text-body-sm text-rose-700 dark:text-rose-300 font-medium hover:underline underline-offset-4"
                    >
                      {stats.forceSignedOutCount} never signed out (forced {forceLabel})
                    </button>
                  )}
                  {stats.lateCheckOutCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAttendanceLogExpanded(true);
                        setStatusFilter('forced');
                      }}
                      className="text-left font-body text-body-sm text-amber-800 dark:text-amber-300 font-medium hover:underline underline-offset-4"
                    >
                      {stats.lateCheckOutCount} signed out past {endLabel}
                    </button>
                  )}
                </div>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {stats.checkedOut}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-canvas overflow-hidden">
                <div
                  className="h-full rounded-full bg-secondary transition-all duration-surface-enter"
                  style={{ width: `${stats.leftPct}%` }}
                />
              </div>
            </article>

            <article className="bg-surface border border-outline rounded-lg p-gutter-md flex flex-col justify-between gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <div className="flex flex-col">
                  <span className="font-label text-label-md text-on-surface-variant">
                    Reported Absences
                  </span>
                  {stats.pendingTardies > 0 && (
                    <a
                      href="#upcoming-absences-section"
                      onClick={() => setAbsencesLogExpanded(true)}
                      className="font-body text-body-sm text-amber-800 dark:text-amber-300 hover:underline underline-offset-4"
                    >
                      {stats.pendingTardies} {stats.pendingTardies === 1 ? 'tardy' : 'tardies'} expected
                    </a>
                  )}
                  {futureAbsenceCount > 0 && (
                    <a
                      href="#upcoming-absences-section"
                      onClick={() => setAbsencesLogExpanded(true)}
                      className="font-body text-body-sm text-on-primary-container hover:underline underline-offset-4"
                    >
                      {futureAbsenceCount} upcoming notices
                    </a>
                  )}
                </div>
                <span className="font-mono text-headline-lg tabular-nums text-on-surface">
                  {stats.absent}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-surface-canvas overflow-hidden">
                <div
                  className="h-full rounded-full bg-outline transition-all duration-surface-enter"
                  style={{ width: `${stats.absentPct}%` }}
                />
              </div>
            </article>
          </div>
        </section>

        {/* Full-Width Clean Data Table: Attendance Log */}
        <section
          aria-labelledby="attendance-log-heading"
          className="bg-surface border border-outline rounded-lg overflow-hidden flex flex-col"
        >
          {/* Table Toolbar */}
          <div
            className={`p-gutter-md sm:p-gutter-lg flex flex-col xl:flex-row xl:items-center xl:justify-between gap-gutter-md ${
              attendanceLogExpanded ||
              sheetsBanner ||
              stats.forceSignedOutCount > 0 ||
              stats.lateCheckOutCount > 0 ||
              (selectedSessionState === 'grace' && stats.inBuilding > 0)
                ? 'border-b border-outline'
                : ''
            }`}
          >
            <div className="flex flex-col gap-gutter-xs">
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <button
                  type="button"
                  aria-expanded={attendanceLogExpanded}
                  onClick={() => setAttendanceLogExpanded((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                >
                  <span
                    className="material-symbols-outlined text-[22px] text-on-surface-variant group-hover:text-on-surface shrink-0"
                    aria-hidden="true"
                  >
                    {attendanceLogExpanded ? 'expand_less' : 'expand_more'}
                  </span>
                  <h2 id="attendance-log-heading" className="font-title text-title-lg text-on-surface">
                    Attendance Log · {formatShortDate(selectedDate)}
                  </h2>
                </button>
                <CalendarDatePicker
                  value={selectedDate}
                  onChange={setSelectedDate}
                  ariaLabel="Select attendance log date"
                  schedule={schedule}
                  quickActions="admin"
                  renderTrigger={({ ref, onClick, isOpen }) => (
                    <button
                      ref={ref}
                      type="button"
                      aria-haspopup="dialog"
                      aria-expanded={isOpen}
                      aria-label="Select attendance log date"
                      onClick={onClick}
                      className="md:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface border border-outline hover:border-outline-strong text-on-surface focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 cursor-pointer"
                    >
                      <span
                        className="material-symbols-outlined text-[16px] text-on-surface-variant"
                        aria-hidden="true"
                      >
                        calendar_today
                      </span>
                      <span className="font-label text-label-sm whitespace-nowrap">
                        Choose Date
                      </span>
                    </button>
                  )}
                />
                {selectedDate !== todayKey && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(todayKey)}
                    className="px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container hover:opacity-90 font-label text-label-sm whitespace-nowrap transition-opacity duration-state-change"
                  >
                    Back to Today
                  </button>
                )}
              </div>
              <p className="font-body text-body-sm text-on-surface-variant">
                {stats.totalAccounted} team {stats.totalAccounted === 1 ? 'member' : 'members'}{' '}
                attended this session
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <search className="relative flex items-center w-full sm:w-56">
                <span
                  className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search member..."
                  aria-label="Search attendance log"
                  className="w-full pl-9 pr-3 py-2 rounded-full bg-surface border border-outline text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                />
              </search>

              {/* Monochrome / Blue Filter Pills */}
              <div className="flex flex-wrap items-center gap-gutter-xs" role="group" aria-label="Filter by status">
                {(
                  [
                    { key: 'all', label: 'All' },
                    { key: 'in', label: 'In Building' },
                    { key: 'left', label: 'Left' },
                    { key: 'late', label: 'Late' },
                    {
                      key: 'forced',
                      label:
                        stats.forceSignedOutCount + stats.lateCheckOutCount > 0
                          ? `Flagged (${stats.forceSignedOutCount + stats.lateCheckOutCount})`
                          : 'Flagged',
                    },
                  ] as const
                ).map((item) => {
                  const active = statusFilter === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setStatusFilter(item.key)}
                      className={
                        active
                          ? 'px-3 py-1.5 rounded-full bg-primary text-on-primary transition-colors duration-state-change'
                          : 'px-3 py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong transition-colors duration-state-change'
                      }
                    >
                      <span className="font-label text-label-sm">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setAddEntryOpen(true)}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  person_add
                </span>
                <span>Add Entry</span>
              </button>

              <button
                type="button"
                onClick={() => setRosterOpen(true)}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  group
                </span>
                <span>Manage Roster</span>
              </button>

              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  upload_file
                </span>
                <span>Import Past CSV</span>
              </button>

              <button
                type="button"
                disabled={syncingSheets}
                onClick={handleSyncSheets}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  sync
                </span>
                <span>{syncingSheets ? 'Syncing Sheets...' : 'Sync Sheets'}</span>
              </button>

              <a
                href={GOOGLE_SHEET_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-primary-container border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md whitespace-nowrap transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  open_in_new
                </span>
                <span>Open Sheet</span>
              </a>

              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change ease-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  download
                </span>
                <span className="font-label text-label-md whitespace-nowrap">Export CSV</span>
              </button>
            </div>
          </div>

          {sheetsBanner && (
            <div
              role={sheetsBanner.type === 'error' ? 'alert' : 'status'}
              className={`px-gutter-md sm:px-gutter-lg py-3 border-b border-outline flex items-center justify-between gap-gutter-md ${
                sheetsBanner.type === 'success'
                  ? 'bg-primary-container/60 text-on-primary-container'
                  : sheetsBanner.type === 'error'
                    ? 'bg-surface-canvas text-on-surface'
                    : 'bg-surface-canvas text-on-surface-variant'
              }`}
            >
              <div className="flex items-center gap-gutter-xs min-w-0">
                <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                  {sheetsBanner.type === 'success'
                    ? 'check_circle'
                    : sheetsBanner.type === 'error'
                      ? 'error'
                      : 'info'}
                </span>
                <p className="font-body text-body-sm">{sheetsBanner.message}</p>
              </div>
              <button
                type="button"
                onClick={() => setSheetsBanner(null)}
                aria-label="Dismiss notification"
                className="w-7 h-7 rounded-full inline-flex items-center justify-center hover:bg-surface-hover shrink-0"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>
          )}

          {stats.forceSignedOutCount > 0 && (
            <div
              role="status"
              className="px-gutter-md sm:px-gutter-lg py-3 border-b border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/55 dark:text-rose-200 flex flex-wrap items-center justify-between gap-gutter-md"
            >
              <div className="flex items-start gap-gutter-xs min-w-0">
                <span
                  className="material-symbols-outlined text-[18px] text-rose-700 dark:text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                >
                  warning
                </span>
                <p className="font-body text-body-sm">
                  <strong className="font-medium">
                    Did not acknowledge sign-out ({stats.forceSignedOutCount}):
                  </strong>{' '}
                  {stats.forcedNames.join(', ')} stayed checked in until {forceLabel} without signing out (hours capped at {endLabel}).
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAttendanceLogExpanded(true);
                  setStatusFilter(statusFilter === 'forced' ? 'all' : 'forced');
                }}
                className="px-3 py-1 rounded-full bg-surface border border-rose-300 hover:bg-rose-100 text-rose-900 dark:border-rose-700 dark:hover:bg-rose-950/80 dark:text-rose-200 font-label text-label-sm shrink-0 transition-colors duration-state-change"
              >
                {statusFilter === 'forced' ? 'Show All' : 'Show Only Flagged'}
              </button>
            </div>
          )}

          {stats.lateCheckOutCount > 0 && (
            <div
              role="status"
              className="px-gutter-md sm:px-gutter-lg py-2.5 border-b border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/55 dark:text-amber-200 flex flex-wrap items-center justify-between gap-gutter-md"
            >
              <div className="flex items-start gap-gutter-xs min-w-0">
                <span
                  className="material-symbols-outlined text-[18px] text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                >
                  schedule
                </span>
                <p className="font-body text-body-sm">
                  <strong className="font-medium">
                    Signed out after {endLabel} ({stats.lateCheckOutCount}):
                  </strong>{' '}
                  {stats.lateCheckOutEntries
                    .map((entry) => `${entry.name} (${formatTime(entry.at)})`)
                    .join(', ')}{' '}
                  — counted hours capped at {endLabel}.
                </p>
              </div>
              {stats.forceSignedOutCount === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAttendanceLogExpanded(true);
                    setStatusFilter(statusFilter === 'forced' ? 'all' : 'forced');
                  }}
                  className="px-3 py-1 rounded-full bg-surface border border-amber-300 hover:bg-amber-100 text-amber-900 dark:border-amber-700 dark:hover:bg-amber-950/80 dark:text-amber-200 font-label text-label-sm shrink-0 transition-colors duration-state-change"
                >
                  {statusFilter === 'forced' ? 'Show All' : 'Show Only Flagged'}
                </button>
              )}
            </div>
          )}

          {selectedSessionState === 'grace' && stats.inBuilding > 0 && (
            <div
              role="status"
              className="px-gutter-md sm:px-gutter-lg py-2.5 border-b border-outline bg-surface-canvas text-on-surface-variant flex items-start gap-gutter-xs"
            >
              <span
                className="material-symbols-outlined text-[18px] text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              >
                schedule
              </span>
              <p className="font-body text-body-sm">
                Past {endLabel}: {stats.inBuilding}{' '}
                {stats.inBuilding === 1 ? 'member has' : 'members have'} not signed out yet.
                Hours are capped at {endLabel}; anyone still signed in at {forceLabel} will be force signed out &amp; flagged.
              </p>
            </div>
          )}

          {/* Responsive Table Container */}
          {attendanceLogExpanded && (
            <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-canvas">
                  <th scope="col" className="py-3 px-gutter-md sm:px-gutter-lg">
                    <span className="font-label text-label-sm text-on-surface-variant">Member Name</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Status</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Entered Building</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Left Building</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Total Time</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md sm:px-gutter-lg">
                    <span className="font-label text-label-sm text-on-surface-variant">Method</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-gutter-xl px-gutter-lg text-center">
                      <p className="font-body text-body-md text-on-surface-variant">
                        No attendance entries match this filter for {formatShortDate(selectedDate)}.
                      </p>
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row) => (
                    <tr
                      key={row.id}
                      className="hover:bg-surface-canvas transition-colors duration-state-change"
                    >
                      <td className="py-3.5 px-gutter-md sm:px-gutter-lg">
                        <button
                          type="button"
                          onClick={() => jumpToMemberSummary(row.memberKey, row.memberName)}
                          title="View member summary & attendance history"
                          className="font-body text-body-md text-on-surface font-medium hover:text-on-primary-container hover:underline underline-offset-4 text-left"
                        >
                          {row.memberName}
                        </button>
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <StatusBadge
                          status={row.status}
                          forceSignedOut={row.forceSignedOut}
                          lateCheckOutAt={row.lateCheckOutAt}
                          arrivedLate={row.arrivedLate}
                          endTimeLabel={endLabel}
                          forceSignOutTimeLabel={forceLabel}
                          compact
                        />
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <span
                          className={`font-mono text-mono-md tabular-nums ${
                            row.enteredAt ? 'text-on-surface' : 'text-on-surface-variant'
                          }`}
                        >
                          {formatTime(row.enteredAt)}
                        </span>
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <span
                          className={`font-mono text-mono-md tabular-nums ${
                            row.leftAt ? 'text-on-surface' : 'text-on-surface-variant'
                          }`}
                        >
                          {formatTime(row.leftAt)}
                        </span>
                        {row.forceSignedOut && (
                          <span className="block font-body text-[11px] text-rose-700 dark:text-rose-300">
                            Forced {forceLabel} (no sign-out)
                          </span>
                        )}
                        {!row.forceSignedOut && row.lateCheckOutAt && (
                          <span className="block font-body text-[11px] text-amber-800 dark:text-amber-300">
                            Clicked out {formatTime(row.lateCheckOutAt)}
                          </span>
                        )}
                        {!row.forceSignedOut && !row.lateCheckOutAt && row.actualCheckOutAfterCapAt && (
                          <span className="block font-body text-[11px] text-on-surface-variant">
                            Clicked out {formatTime(row.actualCheckOutAfterCapAt)}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <span
                          className={`font-mono text-mono-md tabular-nums ${
                            row.status === 'in'
                              ? 'text-on-primary-container'
                              : row.status === 'left'
                                ? 'text-on-surface'
                                : 'text-on-surface-variant'
                          }`}
                        >
                          {row.enteredAt
                            ? formatDuration(row.enteredAt, row.leftAt, cappedNowMs)
                            : formatFallbackMinutes(row.durationMinutes)}
                        </span>
                      </td>
                      <td className="py-3.5 px-gutter-md sm:px-gutter-lg">
                        <div className="flex items-center justify-between gap-gutter-sm">
                          <span className="font-body text-body-sm text-on-surface-variant">
                            {row.methodText}
                          </span>
                          <div className="flex items-center gap-gutter-xs shrink-0">
                            {row.rawRecord && (
                              <button
                                type="button"
                                aria-label={`Edit times for ${row.memberName}`}
                                onClick={() => setEditingRecord(row.rawRecord)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm transition-colors duration-state-change"
                              >
                                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                  edit
                                </span>
                                <span>Edit</span>
                              </button>
                            )}
                            {row.status === 'in' && row.rawRecord && (
                              <button
                                type="button"
                                onClick={() => adminCheckOutMember(selectedDate, row.rawRecord!, schedule)}
                                className="px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface font-label text-label-sm transition-colors duration-state-change"
                              >
                                Mark Left
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Delete ${row.memberName} record`}
                              onClick={() => {
                                const msg = row.rawRecord
                                  ? `Delete attendance record for ${row.memberName}?`
                                  : `Delete absence notice for ${row.memberName}?`;
                                if (!window.confirm(msg)) return;
                                if (row.rawRecord) {
                                  deleteAttendanceRecord(row.rawRecord.id);
                                } else {
                                  cancelAbsence(row.id);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change"
                            >
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                delete
                              </span>
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          )}
        </section>

        {/* Individual Member Summary Card */}
        <MemberSummarySection
          members={members}
          absences={absences}
          schedule={schedule}
          todayKey={todayKey}
          nowMs={nowMs}
          adminEmail={admin.email}
          expanded={summaryExpanded}
          onToggleExpanded={() => setSummaryExpanded((prev) => !prev)}
          selectedMemberKey={summaryMember?.key ?? ''}
          selectedMemberFallbackName={summaryMember?.name}
          onSelectMember={(key, name) => {
            setSummaryMember({ key, name });
            setSummaryExpanded(true);
          }}
          onJumpToDate={(dateKey) => {
            setSelectedDate(dateKey);
            setAttendanceLogExpanded(true);
            document.getElementById('attendance-log-heading')?.scrollIntoView({ behavior: 'smooth' });
          }}
          onEditRecord={(record) => setEditingRecord(record)}
        />

        {/* Full-Width Upcoming Reported Absences Card */}
        <section
          id="upcoming-absences-section"
          aria-labelledby="upcoming-absences-heading"
          className="bg-surface border border-outline rounded-lg overflow-hidden flex flex-col"
        >
          <div
            className={`p-gutter-md sm:p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md ${
              absencesLogExpanded ? 'border-b border-outline' : ''
            }`}
          >
            <button
              type="button"
              aria-expanded={absencesLogExpanded}
              onClick={() => setAbsencesLogExpanded((prev) => !prev)}
              className="flex items-start gap-gutter-xs text-left group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              <span
                className="material-symbols-outlined text-[22px] text-on-surface-variant group-hover:text-on-surface mt-0.5 shrink-0"
                aria-hidden="true"
              >
                {absencesLogExpanded ? 'expand_less' : 'expand_more'}
              </span>
              <div className="flex flex-col gap-gutter-xs">
                <div className="flex items-center gap-gutter-sm">
                  <h2 id="upcoming-absences-heading" className="font-title text-title-lg text-on-surface">
                    {showAllAbsences ? 'All Reported Absences & Tardies' : 'Upcoming Absences & Tardies'}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
                    {upcomingAbsences.length}
                  </span>
                </div>
                <p className="font-body text-body-sm text-on-surface-variant">
                  Advance absence and tardy notices submitted by team members.
                </p>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <div
                role="group"
                aria-label="Filter notices by type"
                className="flex items-center gap-1"
              >
                {(
                  [
                    { key: 'all', label: 'All' },
                    { key: 'absence', label: 'Absences' },
                    { key: 'tardy', label: 'Tardies' },
                  ] as const
                ).map((tab) => {
                  const active = noticeTypeFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setNoticeTypeFilter(tab.key)}
                      className={
                        active
                          ? 'px-3 py-1.5 rounded-full bg-primary text-on-primary font-label text-label-sm transition-colors duration-state-change'
                          : 'px-3 py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change'
                      }
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <span className="px-3 py-1.5 rounded-full bg-surface-canvas border border-outline font-label text-label-sm text-on-surface-variant">
                {emailSettings.mode === 'digest' ? 'Mass Email Mode' : 'Individual Email Mode'}
                {emailSettings.testMode ? ' · Test Mode' : ''}
              </span>
              <button
                type="button"
                onClick={() => setEmailSettingsOpen(true)}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  mail
                </span>
                <span>Email Settings</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAllAbsences((prev) => !prev)}
                className="inline-flex items-center px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
              >
                {showAllAbsences ? 'Upcoming only' : 'Show past'}
              </button>
            </div>
          </div>

          {absencesLogExpanded && (
            <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-outline bg-surface-canvas">
                  <th scope="col" className="py-3 px-gutter-md sm:px-gutter-lg">
                    <span className="font-label text-label-sm text-on-surface-variant">Meeting Date</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Member Name</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md">
                    <span className="font-label text-label-sm text-on-surface-variant">Reason &amp; Note</span>
                  </th>
                  <th scope="col" className="py-3 px-gutter-md sm:px-gutter-lg">
                    <span className="font-label text-label-sm text-on-surface-variant">Status</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline">
                {upcomingAbsences.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-gutter-xl px-gutter-lg text-center">
                      <p className="font-body text-body-md text-on-surface-variant">
                        No {showAllAbsences ? '' : 'upcoming '}
                        {noticeTypeFilter === 'tardy'
                          ? 'tardies'
                          : noticeTypeFilter === 'absence'
                            ? 'absences'
                            : 'absences or tardies'}{' '}
                        reported.
                      </p>
                    </td>
                  </tr>
                ) : (
                  upcomingAbsences.map((item) => {
                    const reasonText = formatAbsenceReasonText(item);
                    const isTardy = isTardyRecord(item);
                    const noticeWord = isTardy ? 'tardy' : 'absence';
                    const lateAttendance =
                      item.date === selectedDate
                        ? presentByMemberForSelectedDate.get(item.memberKey) ?? null
                        : null;
                    return (
                    <tr
                      key={item.id}
                      className="hover:bg-surface-canvas transition-colors duration-state-change"
                    >
                      <td className="py-3.5 px-gutter-md sm:px-gutter-lg">
                        <div className="flex flex-wrap items-center gap-gutter-xs">
                          <button
                            type="button"
                            onClick={() => setSelectedDate(item.date)}
                            title="View this date in the Attendance Log above"
                            className="font-mono text-mono-md tabular-nums text-on-surface hover:text-on-primary-container hover:underline underline-offset-4"
                          >
                            {formatShortDate(item.date)}
                          </button>
                          {item.date === todayKey && (
                            <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
                              Today
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <button
                          type="button"
                          onClick={() => jumpToMemberSummary(item.memberKey, item.memberName)}
                          title="View member summary & notice history"
                          className="font-body text-body-md text-on-surface font-medium hover:text-on-primary-container hover:underline underline-offset-4 text-left"
                        >
                          {item.memberName}
                        </button>
                      </td>
                      <td className="py-3.5 px-gutter-md">
                        <span className="font-body text-body-sm text-on-surface-variant">
                          {reasonText}
                          {!isTardy && item.excusedAt ? ' (Excused by admin)' : ''}
                        </span>
                      </td>
                      <td className="py-3.5 px-gutter-md sm:px-gutter-lg">
                        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <AbsenceTypeBadge
                              reportType={item.reportType}
                              expectedArrivalTime={item.expectedArrivalTime}
                            />
                            <AbsenceStatusBadge reason={item.reason} reportType={item.reportType} />
                            {lateAttendance && (
                              <LateArrivalBadge enteredAt={lateAttendance.enteredAt} />
                            )}
                          </div>
                          <div className="flex items-center gap-gutter-xs shrink-0">
                            <AbsenceExcuseButton absence={item} adminEmail={admin.email} />
                            <button
                              type="button"
                              aria-label={`Delete ${noticeWord} for ${item.memberName}`}
                              onClick={() => {
                                if (!window.confirm(`Delete ${noticeWord} notice for ${item.memberName}?`)) {
                                  return;
                                }
                                cancelAbsence(item.id);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change shrink-0"
                            >
                              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                                delete
                              </span>
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          )}
        </section>

        {!lockedDeviceMember && (
          <section
            aria-label="Device Name Lock Status"
            className="bg-surface border border-outline rounded-lg px-gutter-md sm:px-gutter-lg py-gutter-md flex items-center gap-gutter-sm"
          >
            <span className="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0" aria-hidden="true">
              lock_open
            </span>
            <p className="font-body text-body-sm text-on-surface-variant">
              <strong className="font-medium text-on-surface">Device Name Lock: Unlocked</strong>, no student name is currently locked to this browser.
            </p>
          </section>
        )}
      </main>

      <CheckInFullscreenDialog
        ref={fullscreenDialogRef}
        dailyCode={dailyCode}
        qrSvg={qrSvg}
        dateKey={todayKey}
      />

      <RosterDialog open={rosterOpen} onClose={() => setRosterOpen(false)} members={members} />

      <ScheduleDialog
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        schedule={schedule}
        adminEmail={admin.email}
      />

      <ImportPastAttendanceDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        members={members}
        onImported={(message) => setSheetsBanner({ type: 'success', message })}
      />

      <EmailSettingsDialog
        open={emailSettingsOpen}
        onClose={() => setEmailSettingsOpen(false)}
        settings={emailSettings}
        schedule={schedule}
        absences={absences}
        adminEmail={admin.email}
        onSent={(message) => setSheetsBanner({ type: 'success', message })}
      />

      <EditAttendanceTimeDialog
        open={Boolean(editingRecord)}
        onClose={() => setEditingRecord(null)}
        record={editingRecord}
        schedule={schedule}
        onSaved={(message) => setSheetsBanner({ type: 'success', message })}
      />

      <AddAttendanceEntryDialog
        open={addEntryOpen}
        onClose={() => setAddEntryOpen(false)}
        defaultDate={selectedDate}
        members={members}
        existingMemberKeysForDefaultDate={existingAttendanceMemberKeys}
        schedule={schedule}
        onAdded={(message, addedDate) => {
          setSheetsBanner({ type: 'success', message });
          if (addedDate !== selectedDate) {
            setSelectedDate(addedDate);
          }
        }}
      />
    </div>
  );
}
