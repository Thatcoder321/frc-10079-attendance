import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CalendarDatePicker } from '../components/CalendarDatePicker';
import { RosterPickerDialog } from '../components/RosterPickerDialog';
import { AbsenceStatusBadge, AbsenceTypeBadge, LateArrivalBadge } from '../components/StatusBadge';
import { TimePicker } from '../components/TimePicker';
import { TopNav } from '../components/TopNav';
import {
  DEFAULT_EMAIL_SETTINGS,
  cancelAbsence,
  submitAbsence,
  subscribeAbsencesForMember,
  subscribeAttendanceForMember,
  subscribeEmailSettings,
  subscribeMembers,
} from '../lib/attendanceService';
import { useSchedule } from '../context/ScheduleContext';
import {
  formatAbsenceReasonText,
  formatMeetingDayWindowLabel,
  formatMeetingDays,
  formatMeetingScheduleLabel,
  formatShortDate,
  formatTimeHHMM,
  getActiveWeekdaySetForDate,
  getFollowingMeetingDateKey,
  getMeetingDayConfig,
  getNextMeetingDateKey,
  getUpcomingMeetingDateKey,
  isMeetingDay,
  isTardyRecord,
  minutesToHHMM,
  timeToMinutes,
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
import type {
  AbsenceRecord,
  AbsenceReportType,
  AttendanceRecord,
  EmailNotificationSettings,
  TeamMember,
} from '../types/attendance';

interface ReasonOption {
  value: string;
  label: string;
  description?: string;
}

const EXCUSED_REASON_OPTIONS: ReasonOption[] = [
  {
    value: 'Excused: Illness',
    label: 'Illness',
  },
  {
    value: 'Excused: Family commitments (pre-arranged family travel or obligations)',
    label: 'Family commitments',
    description: 'Pre-arranged family travel or obligations',
  },
  {
    value: 'Excused: Attending team outreach activities',
    label: 'Attending team outreach activities',
  },
  {
    value: 'Excused: Holiday for sincerely held religious beliefs',
    label: 'Religious holiday',
    description: 'Holiday for sincerely held religious beliefs',
  },
  {
    value: 'Excused: Performance required for a grade (e.g., band, choir, orchestra)',
    label: 'Performance required for a grade',
    description: 'e.g., band, choir, orchestra',
  },
  {
    value: 'Excused: At coach’s discretion (not explicitly covered above)',
    label: 'At coach’s discretion',
    description: 'For excused absences not explicitly covered above',
  },
];

const UNEXCUSED_REASON_OPTIONS: ReasonOption[] = [
  {
    value: 'Unexcused: Working on homework or other projects in lieu of attending assigned meeting',
    label: 'Homework or other projects',
    description: 'Working on homework or other projects in lieu of attending assigned meeting',
  },
  {
    value: 'Unexcused: Other situations not explicitly covered (at coach’s discretion)',
    label: 'Other situations',
    description: 'Other situations not explicitly covered, at coach’s discretion',
  },
];

const REASON_GROUPS: Array<{
  title: string;
  badgeClass: string;
  options: ReasonOption[];
}> = [
  {
    title: 'Excused',
    badgeClass: 'bg-primary-container text-on-primary-container',
    options: EXCUSED_REASON_OPTIONS,
  },
  {
    title: 'Unexcused',
    badgeClass: 'bg-surface-canvas border border-outline text-on-surface-variant',
    options: UNEXCUSED_REASON_OPTIONS,
  },
];

export function ReportAbsencePage() {
  const todayKey = useCurrentDateKey();
  const { schedule } = useSchedule();
  const todayIsMeeting = useMemo(() => isMeetingDay(todayKey, schedule), [schedule, todayKey]);
  const upcomingMeetingKey = useMemo(
    () => getUpcomingMeetingDateKey(new Date(), schedule),
    [schedule, todayKey]
  );
  const nextMeetingKey = useMemo(
    () =>
      todayIsMeeting
        ? getNextMeetingDateKey(new Date(), schedule)
        : getFollowingMeetingDateKey(upcomingMeetingKey, schedule),
    [schedule, todayIsMeeting, todayKey, upcomingMeetingKey]
  );
  const [reportType, setReportType] = useState<AbsenceReportType>('absence');
  const [meetingDate, setMeetingDate] = useState(upcomingMeetingKey);
  const [expectedArrivalTime, setExpectedArrivalTime] = useState('');
  const [reason, setReason] = useState('');
  const [tardyReason, setTardyReason] = useState('');
  const [note, setNote] = useState('');

  const activeReferenceDate = meetingDate || upcomingMeetingKey;
  const daysLong = useMemo(
    () =>
      formatMeetingDays(
        Array.from(getActiveWeekdaySetForDate(activeReferenceDate, schedule)).sort((a, b) => a - b),
        true
      ),
    [activeReferenceDate, schedule]
  );
  const scheduleLabel = useMemo(
    () => formatMeetingScheduleLabel(schedule, activeReferenceDate),
    [activeReferenceDate, schedule]
  );
  const selectedDateConfig = useMemo(
    () => (meetingDate ? getMeetingDayConfig(meetingDate, schedule) : null),
    [meetingDate, schedule]
  );
  const referenceDayConfig = useMemo(
    () => selectedDateConfig ?? getMeetingDayConfig(upcomingMeetingKey, schedule),
    [schedule, selectedDateConfig, upcomingMeetingKey]
  );
  const suggestedArrivalTime = useMemo(() => {
    const startMins = timeToMinutes(referenceDayConfig.startTime);
    const endMins = timeToMinutes(referenceDayConfig.endTime);
    if (schedule.openAllDayOverride || endMins <= startMins + 15) {
      return minutesToHHMM(Math.min(23 * 60 + 45, startMins + 30));
    }
    return minutesToHHMM(Math.min(endMins - 15, startMins + 30));
  }, [referenceDayConfig.endTime, referenceDayConfig.startTime, schedule.openAllDayOverride]);

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);
  const [memberAttendance, setMemberAttendance] = useState<AttendanceRecord[]>([]);

  const [lockedMember, setLockedMember] = useState<LockedDeviceMember | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [rosterPickerOpen, setRosterPickerOpen] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [emailSettings, setEmailSettings] = useState<EmailNotificationSettings>(
    DEFAULT_EMAIL_SETTINGS
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);

  const quickArrivalOptions = useMemo(() => {
    const startMins = timeToMinutes(referenceDayConfig.startTime);
    const endMins = timeToMinutes(referenceDayConfig.endTime);
    return [15, 30, 45, 60]
      .map((offset) => {
        const mins = startMins + offset;
        if (
          !emailSettings.testMode &&
          !schedule.openAllDayOverride &&
          referenceDayConfig.isMeeting &&
          mins >= endMins
        ) {
          return null;
        }
        if (mins > 23 * 60 + 59) return null;
        const hhmm = minutesToHHMM(mins);
        return {
          label: offset === 60 ? '+1 hr' : `+${offset} min`,
          hhmm,
          display: formatTimeHHMM(hhmm),
        };
      })
      .filter((item): item is { label: string; hhmm: string; display: string } => item !== null);
  }, [
    emailSettings.testMode,
    referenceDayConfig.endTime,
    referenceDayConfig.isMeeting,
    referenceDayConfig.startTime,
    schedule.openAllDayOverride,
  ]);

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
    const unsubEmail = subscribeEmailSettings(setEmailSettings);
    return () => {
      unsubMembers();
      unsubEmail();
    };
  }, []);

  const effectiveMemberId = lockedMember ? lockedMember.memberId : selectedMemberId;

  useRemoteDeviceLockSync(lockedMember, members);

  useEffect(() => {
    if (!lockedMember) {
      setAbsences([]);
      setMemberAttendance([]);
      return;
    }
    const unsubAbs = subscribeAbsencesForMember(lockedMember.memberId, setAbsences);
    const unsubAtt = subscribeAttendanceForMember(lockedMember.memberId, setMemberAttendance);
    return () => {
      unsubAbs();
      unsubAtt();
    };
  }, [lockedMember]);

  useEffect(() => {
    if (!effectiveMemberId) return;
    saveSelectedMember({ isManualMode: false, selectedMemberId: effectiveMemberId, manualName: '' });
  }, [effectiveMemberId]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;
    if (confirmOpen && !dialog.open) {
      dialog.showModal();
    } else if (!confirmOpen && dialog.open) {
      dialog.close();
    }
  }, [confirmOpen]);

  useEffect(() => {
    const dialog = confirmDialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setConfirmOpen(false);
    };

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const selectedRosterMember = useMemo(
    () => members.find((m) => m.id === effectiveMemberId) ?? null,
    [members, effectiveMemberId]
  );

  const lockedMemberMissingFromRoster = Boolean(
    lockedMember && members.length > 0 && !selectedRosterMember
  );

  const resolvedMember = useMemo(() => {
    if (!selectedRosterMember) {
      return {
        name: '',
        key: '',
        subteam: 'Member',
      };
    }
    return {
      name: selectedRosterMember.name,
      key: selectedRosterMember.id,
      subteam: selectedRosterMember.subteam,
    };
  }, [selectedRosterMember]);

  const selectedDateIsMeeting = useMemo(
    () => Boolean(meetingDate && isMeetingDay(meetingDate, schedule)),
    [meetingDate, schedule]
  );
  const selectedDateAllowed = selectedDateIsMeeting || emailSettings.testMode;

  // If schedule changes and the current default date is no longer a meeting day, snap to upcomingMeetingKey
  useEffect(() => {
    if (emailSettings.testMode) return;
    setMeetingDate((prev) => {
      if (!prev || !isMeetingDay(prev, schedule)) {
        return upcomingMeetingKey;
      }
      return prev;
    });
  }, [emailSettings.testMode, schedule, upcomingMeetingKey]);

  // Clear stale expected arrival times when switching meeting dates if outside the new window
  useEffect(() => {
    if (!expectedArrivalTime || emailSettings.testMode || schedule.openAllDayOverride) return;
    if (!selectedDateConfig?.isMeeting) return;
    const mins = timeToMinutes(expectedArrivalTime);
    if (
      mins <= timeToMinutes(selectedDateConfig.startTime) ||
      mins >= timeToMinutes(selectedDateConfig.endTime)
    ) {
      setExpectedArrivalTime('');
    }
  }, [
    emailSettings.testMode,
    expectedArrivalTime,
    schedule.openAllDayOverride,
    selectedDateConfig,
  ]);

  const upcomingAbsences = useMemo(() => {
    if (!resolvedMember.key) return [];
    return absences.filter((a) => a.date >= todayKey && a.memberKey === resolvedMember.key);
  }, [absences, resolvedMember.key, todayKey]);

  const attendedByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const r of memberAttendance) {
      if (r.status === 'in' || r.status === 'left') {
        map.set(r.date, r);
      }
    }
    return map;
  }, [memberAttendance]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!selectedRosterMember) {
      setFeedback({ type: 'error', message: 'Please pick your name from the roster.' });
      return;
    }

    if (lockedMember && selectedRosterMember.id !== lockedMember.memberId) {
      setFeedback({
        type: 'error',
        message: `This device is locked to ${lockedMember.memberName}. Ask an admin to reset this device if you need to switch names.`,
      });
      return;
    }

    if (!emailSettings.testMode && !isMeetingDay(meetingDate, schedule)) {
      setFeedback({
        type: 'error',
        message: selectedDateConfig?.label
          ? `No meeting scheduled on ${formatShortDate(meetingDate)} (${selectedDateConfig.label}). Please select a scheduled meeting day.`
          : `No meeting scheduled on ${formatShortDate(meetingDate)}. Meetings follow the team schedule (${scheduleLabel}).`,
      });
      return;
    }

    if (reportType === 'tardy' && expectedArrivalTime) {
      if (!/^\d{1,2}:\d{2}$/.test(expectedArrivalTime)) {
        setFeedback({
          type: 'error',
          message: 'Please select a valid expected arrival time.',
        });
        return;
      }
      if (!emailSettings.testMode && !schedule.openAllDayOverride && selectedDateConfig?.isMeeting) {
        const arrMins = timeToMinutes(expectedArrivalTime);
        if (arrMins <= timeToMinutes(selectedDateConfig.startTime)) {
          setFeedback({
            type: 'error',
            message: `Expected arrival time for a tardy must be after the meeting starts (${formatTimeHHMM(selectedDateConfig.startTime)}).`,
          });
          return;
        }
        if (arrMins >= timeToMinutes(selectedDateConfig.endTime)) {
          setFeedback({
            type: 'error',
            message: `Expected arrival time must be before the meeting ends (${formatTimeHHMM(selectedDateConfig.endTime)}). Select Absence if you will miss the entire meeting.`,
          });
          return;
        }
      }
    }

    if (reportType === 'absence' && !reason) {
      setFeedback({
        type: 'error',
        message: 'Please select a reason for your absence.',
      });
      return;
    }

    setConfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    setConfirmOpen(false);
    setFeedback(null);
    if (!selectedRosterMember) {
      setFeedback({ type: 'error', message: 'Please pick your name from the roster.' });
      return;
    }
    if (lockedMember && resolvedMember.key !== lockedMember.memberId) {
      setFeedback({
        type: 'error',
        message: `This device is locked to ${lockedMember.memberName}. Ask an admin to reset this device if you need to switch names.`,
      });
      return;
    }

    setSubmitting(true);
    try {
      const submittedType = reportType;
      const submittedArrival = submittedType === 'tardy' ? expectedArrivalTime : '';
      const submittedReason = submittedType === 'tardy' ? tardyReason.trim() : reason;
      const submittedNote = submittedType === 'tardy' ? '' : note;
      const createdAbsence = await submitAbsence({
        date: meetingDate,
        memberKey: resolvedMember.key,
        memberName: resolvedMember.name,
        subteam: '',
        reason: submittedReason,
        note: submittedNote,
        reportType: submittedType,
        ...(submittedArrival ? { expectedArrivalTime: submittedArrival } : {}),
        schedule,
        allowAnyDate: emailSettings.testMode,
      });

      lockDeviceMember({
        memberId: resolvedMember.key,
        memberName: resolvedMember.name,
        lockedBy: 'absence',
        minLockedAt:
          typeof selectedRosterMember.deviceLockResetBefore === 'number'
            ? selectedRosterMember.deviceLockResetBefore + 1
            : undefined,
      });

      let emailSummarySuffix = '.';
      if (isFirebaseConfigured && emailSettings.mode === 'individual') {
        try {
          const response = await fetch('/api/notify-absence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'individual',
              absenceId: createdAbsence.id,
            }),
          });
          const data = (await response.json().catch(() => null)) as
            | { sent?: boolean; queuedForDigest?: boolean; testMode?: boolean }
            | null;
          if (response.ok && data?.sent) {
            emailSummarySuffix = data.testMode
              ? ', test email sent.'
              : ', mentors notified by email.';
          } else if (response.ok && data?.queuedForDigest) {
            emailSummarySuffix = ', included in the meeting’s mentor notice summary email.';
          }
        } catch (notifyErr: unknown) {
          console.warn('[notify-absence] request failed:', notifyErr);
        }
      } else if (emailSettings.mode !== 'individual') {
        emailSummarySuffix = ', included in the meeting’s mentor notice summary email.';
      }

      if (submittedType === 'tardy') {
        setTardyReason('');
        setExpectedArrivalTime('');
      } else {
        setNote('');
      }
      setFeedback({
        type: 'success',
        message:
          submittedType === 'tardy'
            ? `Tardy reported for ${resolvedMember.name} on ${formatShortDate(meetingDate)}${
                submittedArrival ? ` (expected ${formatTimeHHMM(submittedArrival)})` : ''
              }${emailSummarySuffix}`
            : `Absence reported for ${resolvedMember.name} on ${formatShortDate(meetingDate)}${emailSummarySuffix}`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : `Unable to submit ${reportType === 'tardy' ? 'tardy' : 'absence'}.`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface-canvas">
      <TopNav />

      <main className="flex-1 w-full max-w-2xl mx-auto px-gutter-md sm:px-gutter-lg py-gutter-lg sm:py-gutter-xl flex flex-col gap-gutter-lg">
        {/* Main Absence Form Card */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
          <header className="flex flex-col gap-gutter-xs">
            <h1 className="font-headline text-headline-lg text-on-surface">
              Report an Absence or Tardy
            </h1>
            <p className="font-body text-body-md text-on-surface-variant text-pretty">
              Let mentors and leads know ahead of time if you’ll miss a meeting or arrive late ({daysLong}).
            </p>
          </header>

          <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-lg">
            {/* Roster Overlay Picker (Locked after first check-in or absence report) */}
            <div className="flex flex-col gap-gutter-sm">
              <label
                htmlFor={lockedMember ? undefined : 'absence-roster-btn'}
                className="font-label text-label-md text-on-surface"
              >
                Member Name
              </label>

              {lockedMember ? (
                <div className="flex flex-col gap-gutter-xs">
                  <div className="w-full px-gutter-md py-3 rounded bg-surface-canvas border border-outline flex flex-wrap items-center justify-between gap-gutter-sm">
                    <span className="font-body text-body-md font-medium text-on-surface truncate">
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
                      {lockedMember.memberName} is no longer on the team roster. Ask a mentor or admin to reset this device in the Admin Console before submitting a report.
                    </p>
                  ) : (
                    <p className="font-body text-body-sm text-on-surface-variant">
                      This device is linked to {selectedRosterMember?.name ?? lockedMember.memberName} for check-in, absence, and tardy reporting. Picked the wrong name? Ask a mentor or admin to reset this device in the Admin Console.
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-gutter-xs">
                  <button
                    id="absence-roster-btn"
                    type="button"
                    onClick={() => setRosterPickerOpen(true)}
                    className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-left flex items-center justify-between gap-gutter-sm focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-colors duration-state-change"
                  >
                    <span className="font-body text-body-md text-on-surface truncate">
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
                    Once you report an absence, tardy, or check in, this device will stay linked to your name.
                  </p>
                </div>
              )}
            </div>

            {/* Report Type: Absence vs Tardy */}
            <fieldset className="flex flex-col gap-gutter-xs">
              <legend className="font-label text-label-md text-on-surface mb-1">Report Type</legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                <label
                  className={`relative min-h-[56px] p-3.5 rounded-md border cursor-pointer flex items-start gap-gutter-sm transition-colors duration-state-change has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${
                    reportType === 'absence'
                      ? 'bg-primary-container border-primary text-on-primary-container'
                      : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                  }`}
                >
                  <input
                    type="radio"
                    name="reportType"
                    value="absence"
                    checked={reportType === 'absence'}
                    onChange={() => {
                      setReportType('absence');
                      setFeedback(null);
                    }}
                    className="sr-only"
                  />
                  <span
                    className="material-symbols-outlined text-[20px] shrink-0 mt-0.5"
                    aria-hidden="true"
                  >
                    event_busy
                  </span>
                  <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                    <span className="font-label text-label-md flex items-center justify-between gap-2">
                      <span>Absence</span>
                      {reportType === 'absence' && (
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          check_circle
                        </span>
                      )}
                    </span>
                    <span className="font-body text-body-sm opacity-85">
                      Missing the entire meeting
                    </span>
                  </div>
                </label>

                <label
                  className={`relative min-h-[56px] p-3.5 rounded-md border cursor-pointer flex items-start gap-gutter-sm transition-colors duration-state-change has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${
                    reportType === 'tardy'
                      ? 'bg-amber-50 border-amber-500 text-amber-950 dark:bg-amber-950/60 dark:border-amber-500 dark:text-amber-200'
                      : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                  }`}
                >
                  <input
                    type="radio"
                    name="reportType"
                    value="tardy"
                    checked={reportType === 'tardy'}
                    onChange={() => {
                      setReportType('tardy');
                      setFeedback(null);
                    }}
                    className="sr-only"
                  />
                  <span
                    className="material-symbols-outlined text-[20px] shrink-0 mt-0.5"
                    aria-hidden="true"
                  >
                    schedule
                  </span>
                  <div className="flex flex-col gap-0.5 flex-1 min-w-0">
                    <span className="font-label text-label-md flex items-center justify-between gap-2">
                      <span>Tardy (Arriving Late)</span>
                      {reportType === 'tardy' && (
                        <span
                          className="material-symbols-outlined text-[16px]"
                          aria-hidden="true"
                        >
                          check_circle
                        </span>
                      )}
                    </span>
                    <span className="font-body text-body-sm opacity-85">
                      Arriving late to part of the meeting
                    </span>
                  </div>
                </label>
              </div>
            </fieldset>

            {/* Meeting Date (Date Picker + Monday/Thursday Quick-Select Pills) */}
            <div className="flex flex-col gap-gutter-sm">
              <label htmlFor="absence-date-input" className="font-label text-label-md text-on-surface">
                Meeting Date
              </label>
              <CalendarDatePicker
                id="absence-date-input"
                ariaLabel="Choose meeting date"
                value={meetingDate}
                onChange={setMeetingDate}
                schedule={schedule}
                disableNonMeetingDays={!emailSettings.testMode}
                quickActions="absence"
              />
              <span className="font-body text-body-sm text-on-surface-variant">
                {meetingDate && selectedDateConfig?.isMeeting
                  ? `Meeting hours on ${formatShortDate(meetingDate)}${selectedDateConfig.label ? ` (${selectedDateConfig.label})` : ''}: ${formatMeetingDayWindowLabel(meetingDate, schedule)}.`
                  : `Meetings are held ${scheduleLabel}.`}
              </span>

              {emailSettings.testMode && (
                <div className="rounded-md bg-primary-container/60 border border-primary/30 px-gutter-md py-2 flex items-center gap-gutter-xs text-on-primary-container">
                  <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                    science
                  </span>
                  <span className="font-body text-body-sm">
                    Email Test Mode is active, you can report test absences or tardies on any day.
                  </span>
                </div>
              )}

              {!selectedDateAllowed && meetingDate && (
                <div
                  role="alert"
                  className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-center gap-gutter-sm"
                >
                  <span className="material-symbols-outlined text-[18px] text-on-surface shrink-0" aria-hidden="true">
                    event_busy
                  </span>
                  <span className="font-body text-body-sm text-on-surface">
                    {selectedDateConfig?.label
                      ? `No meeting scheduled on ${formatShortDate(meetingDate)} (${selectedDateConfig.label}). Please select a scheduled meeting day.`
                      : `No meeting scheduled on ${formatShortDate(meetingDate)}. Meetings follow the team schedule (${scheduleLabel}).`}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => setMeetingDate(upcomingMeetingKey)}
                  className={
                    meetingDate === upcomingMeetingKey
                      ? 'inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-primary-container text-on-primary-container border border-primary transition-colors duration-state-change'
                      : 'inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong transition-colors duration-state-change'
                  }
                >
                  <span className="font-label text-label-sm">
                    {todayIsMeeting && upcomingMeetingKey === todayKey
                      ? `Today (${formatShortDate(upcomingMeetingKey).replace('Today, ', '')})`
                      : `Next Meeting (${formatShortDate(upcomingMeetingKey)})`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setMeetingDate(nextMeetingKey)}
                  className={
                    meetingDate === nextMeetingKey
                      ? 'inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-primary-container text-on-primary-container border border-primary transition-colors duration-state-change'
                      : 'inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong transition-colors duration-state-change'
                  }
                >
                  <span className="font-label text-label-sm">
                    {todayIsMeeting
                      ? `Next Meeting (${formatShortDate(nextMeetingKey)})`
                      : `Following Meeting (${formatShortDate(nextMeetingKey)})`}
                  </span>
                </button>
              </div>
            </div>

            {/* Expected Arrival Time (Tardy only) */}
            {reportType === 'tardy' && (
              <div className="flex flex-col gap-gutter-sm p-gutter-md rounded-md bg-surface-canvas border border-outline">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="tardy-arrival-time"
                    className="font-label text-label-md text-on-surface"
                  >
                    Expected Arrival Time (Optional)
                  </label>
                  <span id="tardy-arrival-hint" className="font-body text-body-sm text-on-surface-variant">
                    Let mentors know roughly when you expect to arrive
                    {selectedDateConfig?.isMeeting
                      ? ` (${formatMeetingDayWindowLabel(meetingDate, schedule)} meeting).`
                      : '.'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-gutter-sm">
                  <div className="w-full sm:w-64 shrink-0">
                    <TimePicker
                      id="tardy-arrival-time"
                      ariaLabel="Expected arrival time"
                      placeholder="Select arrival time (optional)"
                      value={expectedArrivalTime}
                      defaultPickerTime={suggestedArrivalTime}
                      allowClear
                      onChange={(val) => {
                        setExpectedArrivalTime(val);
                        setFeedback(null);
                      }}
                    />
                  </div>

                  {quickArrivalOptions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      {quickArrivalOptions.map((opt) => {
                        const active = expectedArrivalTime === opt.hhmm;
                        return (
                          <button
                            key={opt.hhmm}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              setExpectedArrivalTime(active ? '' : opt.hhmm);
                              setFeedback(null);
                            }}
                            className={`px-3 py-1.5 rounded-full font-label text-label-sm border transition-colors duration-state-change ${
                              active
                                ? 'bg-amber-50 border-amber-400 text-amber-950 dark:bg-amber-950/60 dark:border-amber-500 dark:text-amber-200'
                                : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                            }`}
                          >
                            {opt.label} ({opt.display})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {reportType === 'tardy' ? (
              /* Free-text Optional Reason for Tardy (no Excused/Unexcused distinction) */
              <div className="flex flex-col gap-gutter-xs w-full">
                <label
                  htmlFor="tardy-reason-input"
                  className="font-label text-label-md text-on-surface"
                >
                  Reason (Optional)
                </label>
                <span id="tardy-reason-hint" className="font-body text-body-sm text-on-surface-variant">
                  Optional — type a reason if you’d like mentors to know why you’ll be arriving late.
                </span>
                <textarea
                  id="tardy-reason-input"
                  name="tardyReason"
                  rows={3}
                  value={tardyReason}
                  onChange={(e) => {
                    setTardyReason(e.target.value);
                    setFeedback(null);
                  }}
                  aria-describedby="tardy-reason-hint"
                  placeholder="e.g., bus schedule, tutoring until 4:00 PM, traffic..."
                  className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-lg sm:text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change resize-y"
                />
              </div>
            ) : (
              <>
                {/* Reason Options (Excused & Unexcused) */}
                <fieldset className="flex flex-col gap-gutter-md">
                  <legend className="font-label text-label-md text-on-surface mb-gutter-xs">Reason</legend>

                  {REASON_GROUPS.map((group) => (
                    <div key={group.title} className="flex flex-col gap-gutter-xs">
                      <div className="flex items-center gap-gutter-xs">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-label text-label-sm ${group.badgeClass}`}
                        >
                          {group.title}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                        {group.options.map((option) => {
                          const active = reason === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                setReason(option.value);
                                setFeedback(null);
                              }}
                              className={`p-3 rounded-md border text-left flex flex-col gap-0.5 transition-colors duration-state-change ${
                                active
                                  ? 'bg-primary-container border-primary text-on-primary-container'
                                  : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                              }`}
                            >
                              <span className="font-label text-label-md">{option.label}</span>
                              {option.description && (
                                <span className="font-body text-body-sm opacity-85">
                                  {option.description}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </fieldset>

                {/* Optional Note Textarea */}
                <label className="flex flex-col gap-gutter-xs w-full">
                  <span className="font-label text-label-md text-on-surface">Optional Note</span>
                  <textarea
                    id="absence-note-input"
                    name="note"
                    rows={3}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Add any context for your subteam lead (e.g., covering CAD handoff, out of town)..."
                    className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change resize-y"
                  />
                </label>
              </>
            )}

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

            <footer className="flex items-center justify-end pt-gutter-sm border-t border-outline">
              <button
                type="submit"
                disabled={submitting || !selectedDateAllowed || lockedMemberMissingFromRoster}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-gutter-sm px-gutter-xl py-3.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="font-label text-label-lg">
                  {submitting
                    ? 'Submitting...'
                    : reportType === 'tardy'
                      ? 'Submit Tardy'
                      : 'Submit Absence'}
                </span>
              </button>
            </footer>
          </form>
        </article>
 
        {/* Compact Card: Your Upcoming Notices (Strictly scoped to selected roster member) */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm">
              <h2 className="font-title text-title-md text-on-surface">
                {resolvedMember.name
                  ? `${resolvedMember.name}’s Upcoming Notices`
                  : 'Your Upcoming Absences & Tardies'}
              </h2>
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {upcomingAbsences.length} reported
              </span>
            </div>
          </header>

          {!lockedMember ? (
            <p className="py-gutter-md font-body text-body-sm text-on-surface-variant">
              Your upcoming absences and tardies will appear here after you check in or submit a notice on this device.
            </p>
          ) : upcomingAbsences.length === 0 ? (
            <p className="py-gutter-md font-body text-body-sm text-on-surface-variant">
              No upcoming absences or tardies reported{resolvedMember.name ? ` for ${resolvedMember.name}` : ''}.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-outline">
              {upcomingAbsences.map((item) => {
                const reasonText = formatAbsenceReasonText(item);
                const lateAttendance = attendedByDate.get(item.date);
                const dayLabel = getMeetingDayConfig(item.date, schedule).label || 'Build Meeting';
                const isTardy = isTardyRecord(item);
                const noticeWord = isTardy ? 'tardy' : 'absence';
                return (
                <li
                  key={item.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-gutter-sm"
                >
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatShortDate(item.date)} · {dayLabel}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {reasonText}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <AbsenceTypeBadge
                      reportType={item.reportType}
                      expectedArrivalTime={item.expectedArrivalTime}
                    />
                    {!isTardy && <AbsenceStatusBadge reason={item.reason} />}
                    {lateAttendance && <LateArrivalBadge enteredAt={lateAttendance.enteredAt} />}
                    {!lateAttendance && (
                      <button
                        type="button"
                        aria-label={`Cancel ${noticeWord} on ${formatShortDate(item.date)}`}
                        onClick={() => cancelAbsence(item.id)}
                        className="text-on-surface-variant hover:text-on-surface underline underline-offset-4 font-label text-label-sm transition-colors duration-state-change"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </li>
                );
              })}
            </ul>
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
      />

      <dialog
        ref={confirmDialogRef}
        aria-labelledby="confirm-absence-title"
        className="m-auto w-[min(92vw,460px)] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
      >
        <div className="flex flex-col">
          <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-gutter-sm">
              <span className="material-symbols-outlined text-[20px] text-primary" aria-hidden="true">
                mail
              </span>
              <h2 id="confirm-absence-title" className="font-title text-title-lg text-on-surface">
                {reportType === 'tardy' ? 'Confirm Tardy Report' : 'Confirm Absence Report'}
              </h2>
            </div>
            <button
              type="button"
              aria-label="Close confirmation"
              onClick={() => confirmDialogRef.current?.close()}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                close
              </span>
            </button>
          </header>

          <div className="p-gutter-lg flex flex-col gap-gutter-md">
            <p className="font-body text-body-md text-on-surface">
              {reportType === 'tardy'
                ? 'Are you sure you want to submit this tardy notice? This will notify team mentors by email.'
                : 'Are you sure you want to submit this absence? This will notify team mentors by email.'}
            </p>

            <div className="rounded-md bg-surface-canvas border border-outline p-gutter-md flex flex-col gap-gutter-xs text-body-sm">
              <div className="flex justify-between gap-gutter-sm">
                <span className="text-on-surface-variant">Type</span>
                <span className="font-medium text-on-surface">
                  {reportType === 'tardy' ? 'Tardy (Arriving Late)' : 'Absence'}
                </span>
              </div>
              <div className="flex justify-between gap-gutter-sm">
                <span className="text-on-surface-variant">Member</span>
                <span className="font-medium text-on-surface">{resolvedMember.name}</span>
              </div>
              <div className="flex justify-between gap-gutter-sm">
                <span className="text-on-surface-variant">Meeting Date</span>
                <span className="font-mono text-mono-sm text-on-surface">
                  {formatShortDate(meetingDate)} ({meetingDate})
                </span>
              </div>
              {reportType === 'tardy' && expectedArrivalTime && (
                <div className="flex justify-between gap-gutter-sm">
                  <span className="text-on-surface-variant">Expected Arrival</span>
                  <span className="font-mono text-mono-sm text-on-surface">
                    {formatTimeHHMM(expectedArrivalTime)}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-gutter-sm">
                <span className="text-on-surface-variant shrink-0">Reason</span>
                <span
                  className={`text-right break-words min-w-0 ${
                    reportType === 'tardy' && !tardyReason.trim()
                      ? 'text-on-surface-variant'
                      : 'font-medium text-on-surface'
                  }`}
                >
                  {reportType === 'tardy' ? tardyReason.trim() || 'None provided' : reason}
                </span>
              </div>
              {reportType === 'absence' && note.trim() && (
                <div className="flex flex-col gap-0.5 pt-1 border-t border-outline mt-1">
                  <span className="text-on-surface-variant">Notes</span>
                  <span className="text-on-surface">{note.trim()}</span>
                </div>
              )}
            </div>

            <p className="font-body text-body-sm text-on-surface-variant">
              {emailSettings.mode === 'individual'
                ? 'An email notification will be sent to mentors right away.'
                : `Your ${reportType === 'tardy' ? 'tardy' : 'absence'} will be included in the mentor notice summary email for this meeting.`}
            </p>
          </div>

          <footer className="px-gutter-lg py-gutter-md border-t border-outline flex items-center justify-end gap-gutter-sm bg-surface-canvas">
            <button
              type="button"
              onClick={() => confirmDialogRef.current?.close()}
              className="px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-md"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirmedSubmit}
              className="px-gutter-lg py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
            >
              {reportType === 'tardy' ? 'Yes, Submit Tardy' : 'Yes, Submit Absence'}
            </button>
          </footer>
        </div>
      </dialog>
    </div>
  );
}
