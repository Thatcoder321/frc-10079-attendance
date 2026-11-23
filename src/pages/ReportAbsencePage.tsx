import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { StatusBadge } from '../components/StatusBadge';
import { TopNav } from '../components/TopNav';
import {
  cancelAbsence,
  submitAbsence,
  subscribeAbsences,
  subscribeMembers,
} from '../lib/attendanceService';
import {
  formatShortDate,
  getFollowingMeetingDateKey,
  getNextMeetingDateKey,
  getUpcomingMeetingDateKey,
  isMeetingDay,
  MEETING_SCHEDULE_LABEL,
  slugifyMemberKey,
  useCurrentDateKey,
} from '../lib/dateUtils';
import { loadSavedMember } from '../lib/memberStorage';
import type { AbsenceRecord, TeamMember } from '../types/attendance';

const REASON_OPTIONS = [
  'Illness',
  'Academics / Exam',
  'Family',
  'Transportation',
  'Other',
];

export function ReportAbsencePage() {
  const todayKey = useCurrentDateKey();
  const todayIsMeeting = useMemo(() => isMeetingDay(todayKey), [todayKey]);
  const upcomingMeetingKey = useMemo(() => getUpcomingMeetingDateKey(), [todayKey]);
  const nextMeetingKey = useMemo(
    () => (todayIsMeeting ? getNextMeetingDateKey() : getFollowingMeetingDateKey(upcomingMeetingKey)),
    [todayIsMeeting, todayKey, upcomingMeetingKey]
  );

  const [members, setMembers] = useState<TeamMember[]>([]);
  const [absences, setAbsences] = useState<AbsenceRecord[]>([]);

  const [memberInput, setMemberInput] = useState(() => {
    const saved = loadSavedMember();
    return saved?.isManualMode ? saved.manualName : '';
  });
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [meetingDate, setMeetingDate] = useState(upcomingMeetingKey);
  const [reason, setReason] = useState('Academics / Exam');
  const [note, setNote] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [showAllUpcoming, setShowAllUpcoming] = useState(false);

  const comboboxRef = useRef<HTMLDivElement>(null);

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
    return () => {
      unsubMembers();
      unsubAbsences();
    };
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (comboboxRef.current && !comboboxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('click', onDocClick);
    return () => document.removeEventListener('click', onDocClick);
  }, []);

  const filteredMembers = useMemo(() => {
    const q = memberInput.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => m.name.toLowerCase().includes(q) || m.subteam.toLowerCase().includes(q)
    );
  }, [memberInput, members]);

  const selectedMember = useMemo(() => {
    const clean = memberInput.trim().toLowerCase();
    return members.find((m) => m.name.toLowerCase() === clean) ?? null;
  }, [memberInput, members]);

  const selectedDateIsMeeting = useMemo(
    () => Boolean(meetingDate && isMeetingDay(meetingDate)),
    [meetingDate]
  );

  const upcomingAbsences = useMemo(() => {
    const futureOrToday = absences.filter((a) => a.date >= todayKey);
    if (showAllUpcoming || !memberInput.trim()) {
      return futureOrToday;
    }
    const key = slugifyMemberKey(memberInput);
    return futureOrToday.filter((a) => a.memberKey === key);
  }, [absences, memberInput, showAllUpcoming, todayKey]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!memberInput.trim()) {
      setFeedback({ type: 'error', message: 'Please select or enter your name.' });
      return;
    }

    if (!isMeetingDay(meetingDate)) {
      setFeedback({
        type: 'error',
        message: 'Meetings are only held on Mondays and Thursdays. Please select a Monday or Thursday.',
      });
      return;
    }

    setSubmitting(true);
    try {
      await submitAbsence({
        date: meetingDate,
        memberName: memberInput.trim(),
        subteam: selectedMember?.subteam || 'Member',
        reason,
        note,
      });
      setNote('');
      setFeedback({
        type: 'success',
        message: `Absence reported for ${memberInput.trim()} on ${formatShortDate(meetingDate)}.`,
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
              Let mentors and leads know ahead of time if you can’t make a Monday or Thursday meeting.
            </p>
          </header>

          <form onSubmit={handleSubmit} className="flex flex-col gap-gutter-lg">
            {/* Member Name (Searchable Dropdown) */}
            <div ref={comboboxRef} className="relative flex flex-col gap-gutter-xs">
              <label htmlFor="absence-member-input" className="font-label text-label-md text-on-surface">
                Member Name
              </label>
              <div className="relative flex items-center">
                <span
                  className="material-symbols-outlined text-[20px] text-on-surface-variant absolute left-3.5 pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  id="absence-member-input"
                  name="memberName"
                  type="search"
                  required
                  value={memberInput}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    setMemberInput(e.target.value);
                    setDropdownOpen(true);
                  }}
                  placeholder="Select or type your name"
                  autoComplete="off"
                  aria-expanded={dropdownOpen}
                  aria-controls="absence-roster-list"
                  className="w-full pl-11 pr-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                />
              </div>

              {dropdownOpen && filteredMembers.length > 0 && (
                <ul
                  id="absence-roster-list"
                  role="listbox"
                  aria-label="Team 10079 Roster"
                  className="absolute top-full left-0 right-0 mt-1 z-20 bg-surface border border-outline rounded-md py-1 max-h-48 overflow-y-auto"
                >
                  {filteredMembers.map((member) => (
                    <li key={member.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setMemberInput(member.name);
                          setDropdownOpen(false);
                        }}
                        className="w-full px-gutter-md py-2.5 text-left hover:bg-surface-hover transition-colors duration-state-change flex items-center justify-between gap-gutter-sm"
                      >
                        <span className="font-body text-body-md text-on-surface">{member.name}</span>
                        <span className="font-body text-body-sm text-on-surface-variant">
                          {member.subteam}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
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
                Meetings are held {MEETING_SCHEDULE_LABEL}.
              </span>

              {!selectedDateIsMeeting && meetingDate && (
                <div
                  role="alert"
                  className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-center gap-gutter-sm"
                >
                  <span className="material-symbols-outlined text-[18px] text-on-surface shrink-0" aria-hidden="true">
                    event_busy
                  </span>
                  <span className="font-body text-body-sm text-on-surface">
                    Meetings are only held on Mondays and Thursdays. Please select a Monday or Thursday.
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
                disabled={submitting || !selectedDateIsMeeting}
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
              No upcoming absences reported{!showAllUpcoming && memberInput.trim() ? ` for ${memberInput.trim()}` : ''}.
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
    </div>
  );
}
