import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { RosterPickerDialog } from '../components/RosterPickerDialog';
import { StatusBadge } from '../components/StatusBadge';
import { TopNav } from '../components/TopNav';
import {
  DEFAULT_EMAIL_SETTINGS,
  cancelAbsence,
  submitAbsence,
  subscribeAbsences,
  subscribeEmailSettings,
  subscribeMembers,
} from '../lib/attendanceService';
import { useSchedule } from '../context/ScheduleContext';
import {
  formatMeetingDays,
  formatMeetingScheduleLabel,
  formatShortDate,
  getFollowingMeetingDateKey,
  getNextMeetingDateKey,
  getUpcomingMeetingDateKey,
  isMeetingDay,
  slugifyMemberKey,
  useCurrentDateKey,
} from '../lib/dateUtils';
import { getLastInitial, resolveTypedMember } from '../lib/memberMatcher';
import { loadSavedMember } from '../lib/memberStorage';
import type {
  AbsenceRecord,
  EmailNotificationSettings,
  TeamMember,
} from '../types/attendance';

const REASON_OPTIONS = [
  'Illness',
  'Academics / Exam',
  'Family',
  'Transportation',
  'Other',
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
  const daysLong = useMemo(
    () => formatMeetingDays(schedule.meetingDays, true),
    [schedule.meetingDays]
  );
  const scheduleLabel = useMemo(() => formatMeetingScheduleLabel(schedule), [schedule]);

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);

  const [memberInput, setMemberInput] = useState(() => {
    const saved = loadSavedMember();
    return saved?.isManualMode ? saved.manualName : '';
  });
  const [lastInitial, setLastInitial] = useState('');
  const [rosterPickerOpen, setRosterPickerOpen] = useState(false);

  const [meetingDate, setMeetingDate] = useState(upcomingMeetingKey);
  const [reason, setReason] = useState('Academics / Exam');
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);
  const [emailSettings, setEmailSettings] = useState<EmailNotificationSettings>(
    DEFAULT_EMAIL_SETTINGS
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const unsubMembers = subscribeMembers((list) => {
      setMembers(list);
      setMemberInput((prev) => {
        if (prev) return prev;
        const saved = loadSavedMember();
        if (saved?.selectedMemberId) {
          const match = list.find((m) => m.id === saved.selectedMemberId);
          if (match) return match.name;
        }
        return list[0]?.name || '';
      });
    });
    const unsubAbsences = subscribeAbsences(setAbsences);
    const unsubEmail = subscribeEmailSettings(setEmailSettings);
    return () => {
      unsubMembers();
      unsubAbsences();
      unsubEmail();
    };
  }, []);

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

  const typedMatch = useMemo(
    () => resolveTypedMember(memberInput, lastInitial, members),
    [lastInitial, memberInput, members]
  );

  const resolvedMember = useMemo(() => {
    if (typedMatch.kind === 'roster') {
      return {
        name: typedMatch.member.name,
        key: typedMatch.member.id,
        subteam: typedMatch.member.subteam,
      };
    }
    if (typedMatch.kind === 'guest') {
      return {
        name: typedMatch.displayName,
        key: typedMatch.memberKey,
        subteam: 'Member',
      };
    }
    return {
      name: memberInput.trim(),
      key: memberInput.trim() ? slugifyMemberKey(memberInput) : '',
      subteam: 'Member',
    };
  }, [memberInput, typedMatch]);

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

  const upcomingAbsences = useMemo(() => {
    const futureOrToday = absences.filter((a) => a.date >= todayKey);
    if (showAllUpcoming || !resolvedMember.key) {
      return futureOrToday;
    }
    return futureOrToday.filter((a) => a.memberKey === resolvedMember.key);
  }, [absences, resolvedMember.key, showAllUpcoming, todayKey]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (typedMatch.kind === 'ambiguous') {
      setFeedback({
        type: 'error',
        message: typedMatch.needsFullLastName
          ? `Multiple members named "${typedMatch.firstName}" share that initial. Tap your name below or type your full last name.`
          : `Multiple members are named "${typedMatch.firstName}". Enter the first letter of your last name or tap your name below.`,
      });
      return;
    }

    if (!resolvedMember.name) {
      setFeedback({ type: 'error', message: 'Please pick or enter your name.' });
      return;
    }

    if (!emailSettings.testMode && !isMeetingDay(meetingDate, schedule)) {
      setFeedback({
        type: 'error',
        message: `Meetings are only held on ${daysLong}. Please select a scheduled meeting day.`,
      });
      return;
    }

    setConfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    setConfirmOpen(false);
    setFeedback(null);
    setSubmitting(true);
    try {
      await submitAbsence({
        date: meetingDate,
        memberName: resolvedMember.name,
        subteam: '',
        reason,
        note,
        schedule,
        allowAnyDate: emailSettings.testMode,
      });

      let emailSummarySuffix = '.';
      if (emailSettings.mode === 'individual') {
        try {
          const response = await fetch('/api/notify-absence', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'individual',
              date: meetingDate,
              memberName: resolvedMember.name,
              reason,
              note,
            }),
          });
          const data = (await response.json().catch(() => null)) as
            | { sent?: boolean; queuedForDigest?: boolean; testMode?: boolean }
            | null;
          if (response.ok && data?.sent) {
            emailSummarySuffix = data.testMode
              ? ' — test email sent.'
              : ' — mentors notified by email.';
          } else if (response.ok && data?.queuedForDigest) {
            emailSummarySuffix = ' — included in the meeting’s mentor absence summary email.';
          }
        } catch (notifyErr: unknown) {
          console.warn('[notify-absence] request failed:', notifyErr);
        }
      } else {
        emailSummarySuffix = ' — included in the meeting’s mentor absence summary email.';
      }

      setNote('');
      setFeedback({
        type: 'success',
        message: `Absence reported for ${resolvedMember.name} on ${formatShortDate(meetingDate)}${emailSummarySuffix}`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to submit absence.',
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
            <h1 className="font-headline text-headline-lg text-on-surface">Report an Absence</h1>
            <p className="font-body text-body-md text-on-surface-variant text-pretty">
              Let mentors and leads know ahead of time if you can’t make a meeting ({daysLong}).
            </p>
          </header>

          <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-lg">
            {/* Member Name + Roster Overlay Trigger */}
            <div className="flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <label htmlFor="absence-member-input" className="font-label text-label-md text-on-surface">
                  Member Name
                </label>
                {members.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setRosterPickerOpen(true)}
                    className="inline-flex items-center gap-gutter-xs text-on-primary-container hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      groups
                    </span>
                    <span className="font-label text-label-sm">Pick from roster</span>
                  </button>
                )}
              </div>

              <input
                id="absence-member-input"
                name="memberName"
                type="text"
                required
                value={memberInput}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  const prevFirst = memberInput.trim().split(' ')[0]?.toLowerCase() || '';
                  const nextFirst = nextVal.trim().split(' ')[0]?.toLowerCase() || '';
                  if (prevFirst !== nextFirst) {
                    setLastInitial('');
                  }
                  setMemberInput(nextVal);
                }}
                placeholder="Type your name or click Pick from roster"
                autoComplete="name"
                className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
              />

              {typedMatch.kind === 'roster' && (
                <div className="rounded-md bg-primary-container border border-primary/20 px-gutter-md py-2 flex items-center justify-between gap-gutter-sm">
                  <span className="font-body text-body-sm text-on-primary-container">
                    Matched on roster: <strong>{typedMatch.member.name}</strong>
                  </span>
                  <span
                    className="material-symbols-outlined text-[18px] text-on-primary-container shrink-0"
                    aria-hidden="true"
                  >
                    check_circle
                  </span>
                </div>
              )}

              {typedMatch.kind === 'ambiguous' && (
                <div
                  role="region"
                  aria-label="Disambiguate duplicate first name"
                  className="rounded-md bg-surface-canvas border border-outline-strong p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">
                      Multiple members are named “{typedMatch.firstName}”
                    </span>
                    <p className="font-body text-body-sm text-on-surface-variant">
                      {typedMatch.needsFullLastName
                        ? 'More than one person shares that initial. Tap your name below or type more of your last name:'
                        : 'Enter the first letter of your last name, or tap your name below:'}
                    </p>
                  </div>

                  {!typedMatch.needsFullLastName && (
                    <div className="flex items-center gap-gutter-sm">
                      <label
                        htmlFor="absence-last-initial"
                        className="font-label text-label-sm text-on-surface"
                      >
                        First letter of last name:
                      </label>
                      <input
                        id="absence-last-initial"
                        type="text"
                        maxLength={1}
                        autoFocus
                        autoCapitalize="characters"
                        value={lastInitial}
                        onChange={(e) =>
                          setLastInitial(e.target.value.replace(/[^a-zA-Z]/g, '').toUpperCase())
                        }
                        placeholder="?"
                        className="w-12 h-11 text-center rounded bg-surface border border-outline-strong font-mono text-title-lg uppercase text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    {typedMatch.candidates.map((candidate) => (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => {
                          setMemberInput(candidate.name);
                          setLastInitial('');
                        }}
                        className="inline-flex items-center gap-gutter-xs px-3 py-1.5 rounded-full bg-surface border border-outline hover:border-primary hover:bg-primary-container font-label text-label-sm text-on-surface transition-colors duration-state-change"
                      >
                        <span className="font-mono text-on-primary-container">
                          {getLastInitial(candidate.name) || '·'}
                        </span>
                        <span>{candidate.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Meeting Date (Date Picker + Monday/Thursday Quick-Select Pills) */}
            <div className="flex flex-col gap-gutter-sm">
              <label htmlFor="absence-date-input" className="font-label text-label-md text-on-surface">
                Meeting Date
              </label>
              <input
                id="absence-date-input"
                name="meetingDate"
                type="date"
                required
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
                className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md tabular-nums text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
              />
              <span className="font-body text-body-sm text-on-surface-variant">
                Meetings are held {scheduleLabel}.
              </span>

              {emailSettings.testMode && (
                <div className="rounded-md bg-primary-container/60 border border-primary/30 px-gutter-md py-2 flex items-center gap-gutter-xs text-on-primary-container">
                  <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                    science
                  </span>
                  <span className="font-body text-body-sm">
                    Email Test Mode is active — you can report an absence for any day.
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
                    Meetings are only held on {daysLong}. Please select a scheduled meeting day.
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

            {/* Reason Pill Chips */}
            <fieldset className="flex flex-col gap-gutter-sm">
              <legend className="font-label text-label-md text-on-surface mb-gutter-xs">Reason</legend>
              <div className="flex flex-wrap items-center gap-gutter-sm">
                {REASON_OPTIONS.map((option) => {
                  const active = reason === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setReason(option)}
                      className={
                        active
                          ? 'inline-flex items-center px-gutter-md py-2 rounded-full bg-primary-container text-on-primary-container border border-primary transition-colors duration-state-change'
                          : 'inline-flex items-center px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong transition-colors duration-state-change'
                      }
                    >
                      <span className="font-label text-label-md">{option}</span>
                    </button>
                  );
                })}
              </div>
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
                placeholder="Add any context for your subteam lead (e.g., arriving late, covering CAD handoff)..."
                className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change resize-y"
              />
            </label>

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
                disabled={submitting || !selectedDateAllowed}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-gutter-sm px-gutter-xl py-3.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span className="font-label text-label-lg">
                  {submitting ? 'Submitting...' : 'Submit Absence'}
                </span>
              </button>
            </footer>
          </form>
        </article>

        {/* Compact Card: Your Upcoming Absences */}
        <article className="bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm">
              <h2 className="font-title text-title-md text-on-surface">
                {showAllUpcoming ? 'All Upcoming Absences' : 'Your Upcoming Absences'}
              </h2>
              <span className="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {upcomingAbsences.length} reported
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowAllUpcoming((prev) => !prev)}
              className="font-label text-label-sm text-on-primary-container hover:underline underline-offset-4"
            >
              {showAllUpcoming ? 'Filter to selected member' : 'Show all team absences'}
            </button>
          </header>

          {upcomingAbsences.length === 0 ? (
            <p className="py-gutter-md font-body text-body-sm text-on-surface-variant">
              No upcoming absences reported{!showAllUpcoming && resolvedMember.name ? ` for ${resolvedMember.name}` : ''}.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-outline">
              {upcomingAbsences.map((item) => (
                <li
                  key={item.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-gutter-sm"
                >
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-mono text-mono-md tabular-nums text-on-surface">
                      {formatShortDate(item.date)} · Build Meeting
                      {showAllUpcoming ? ` · ${item.memberName}` : ''}
                    </span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {item.note ? `${item.reason} · ${item.note}` : item.reason}
                    </span>
                  </div>
                  <div className="flex items-center gap-gutter-md">
                    <StatusBadge status="absent" labelOverride="Reported" />
                    <button
                      type="button"
                      onClick={() => cancelAbsence(item.id)}
                      className="text-on-surface-variant hover:text-on-surface underline underline-offset-4 font-label text-label-sm transition-colors duration-state-change"
                    >
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </article>
      </main>

      <RosterPickerDialog
        open={rosterPickerOpen}
        onClose={() => setRosterPickerOpen(false)}
        members={members}
        selectedMemberId={typedMatch.kind === 'roster' ? typedMatch.member.id : undefined}
        onSelectMember={(member) => {
          setMemberInput(member.name);
          setLastInitial('');
          setFeedback(null);
        }}
        onChooseManual={() => {
          setMemberInput('');
          setLastInitial('');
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
                Confirm Absence Report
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
              Are you sure you want to submit this absence? This will notify team mentors by email.
            </p>

            <div className="rounded-md bg-surface-canvas border border-outline p-gutter-md flex flex-col gap-gutter-xs text-body-sm">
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
              <div className="flex justify-between gap-gutter-sm">
                <span className="text-on-surface-variant">Reason</span>
                <span className="font-medium text-on-surface">{reason}</span>
              </div>
              {note.trim() && (
                <div className="flex flex-col gap-0.5 pt-1 border-t border-outline mt-1">
                  <span className="text-on-surface-variant">Notes</span>
                  <span className="text-on-surface">{note.trim()}</span>
                </div>
              )}
            </div>

            <p className="font-body text-body-sm text-on-surface-variant">
              {emailSettings.mode === 'individual'
                ? 'An email notification will be sent to mentors right away.'
                : 'Your absence will be included in the mentor absence summary email for this meeting.'}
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
              Yes, Submit Absence
            </button>
          </footer>
        </div>
      </dialog>
    </div>
  );
}
