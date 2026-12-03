import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CalendarDatePicker } from './CalendarDatePicker';
import { adminAddAttendanceEntry } from '../lib/attendanceService';
import {
  dateKeyAndTimeToMs,
  formatDuration,
  formatShortDate,
  formatTime,
  getMeetingWindow,
} from '../lib/dateUtils';
import type { MeetingSchedule, TeamMember } from '../types/attendance';

interface AddAttendanceEntryDialogProps {
  open: boolean;
  onClose: () => void;
  defaultDate: string;
  members: TeamMember[];
  existingMemberKeysForDefaultDate: Set<string>;
  schedule: MeetingSchedule;
  onAdded?: (message: string, addedDate: string) => void;
}

export function AddAttendanceEntryDialog({
  open,
  onClose,
  defaultDate,
  members,
  existingMemberKeysForDefaultDate,
  schedule,
  onAdded,
}: AddAttendanceEntryDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const latestDefaultDateRef = useRef(defaultDate);
  const latestScheduleRef = useRef(schedule);
  latestDefaultDateRef.current = defaultDate;
  latestScheduleRef.current = schedule;

  const [date, setDate] = useState(defaultDate);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [enteredTime, setEnteredTime] = useState(schedule.startTime);
  const [leftTime, setLeftTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        const initDate = latestDefaultDateRef.current;
        const initSchedule = latestScheduleRef.current;
        setDate(initDate);
        setSelectedMemberId('');
        setMemberSearch('');
        setEnteredTime(initSchedule.startTime);
        const ended = Date.now() >= getMeetingWindow(initDate, initSchedule).forceSignOutMs;
        setLeftTime(ended ? initSchedule.endTime : '');
        setError('');
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    // Safari backdrop-click fallback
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
  }, [onClose]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.fullName?.toLowerCase().includes(q) ?? false)
    );
  }, [members, memberSearch]);

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId]
  );

  const isPastForceSignOut = useMemo(() => {
    if (!date) return false;
    return Date.now() >= getMeetingWindow(date, schedule).forceSignOutMs;
  }, [date, schedule]);

  const willOverwriteExisting = Boolean(
    selectedMemberId &&
      date === defaultDate &&
      existingMemberKeysForDefaultDate.has(selectedMemberId)
  );

  const preview = useMemo(() => {
    if (!date) return null;
    const enteredMs = dateKeyAndTimeToMs(date, enteredTime);
    if (!enteredMs) return null;
    const trimmedLeft = leftTime.trim();
    const leftMs = trimmedLeft ? dateKeyAndTimeToMs(date, trimmedLeft) : null;
    if (trimmedLeft && !leftMs) return null;
    if (leftMs !== null && leftMs < enteredMs) {
      return { invalidOrder: true as const };
    }
    return {
      invalidOrder: false as const,
      statusLabel: leftMs !== null ? 'Checked Out' : 'In Building',
      durationLabel: formatDuration(enteredMs, leftMs),
    };
  }, [date, enteredTime, leftTime]);

  const handleDateChange = (nextDate: string) => {
    setDate(nextDate);
    setError('');
    if (
      nextDate &&
      !leftTime.trim() &&
      Date.now() >= getMeetingWindow(nextDate, schedule).forceSignOutMs
    ) {
      setLeftTime(schedule.endTime);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!selectedMember) {
      setError('Please select a team member from the roster.');
      return;
    }

    const enteredMs = dateKeyAndTimeToMs(date, enteredTime);
    if (!enteredMs) {
      setError('Please enter a valid Time In.');
      return;
    }

    const trimmedLeft = leftTime.trim();
    if (!trimmedLeft && isPastForceSignOut) {
      setError('Time Out is required because this meeting window has already ended.');
      return;
    }

    let leftMs: number | null = null;
    if (trimmedLeft) {
      leftMs = dateKeyAndTimeToMs(date, trimmedLeft);
      if (!leftMs) {
        setError('Please enter a valid Time Out.');
        return;
      }
      if (leftMs < enteredMs) {
        setError('Time Out cannot be earlier than Time In.');
        return;
      }
    }

    setSaving(true);
    try {
      await adminAddAttendanceEntry({
        dateKey: date,
        member: selectedMember,
        enteredAt: enteredMs,
        leftAt: leftMs,
      });
      onAdded?.(
        `Added attendance entry for ${selectedMember.name} on ${formatShortDate(date)} (${formatTime(enteredMs)} – ${
          leftMs ? formatTime(leftMs) : 'In Building'
        }).`,
        date
      );
      dialogRef.current?.close();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to add attendance entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="add-attendance-entry-title"
      className="m-auto w-[min(94vw,520px)] max-h-[90vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <form onSubmit={handleSubmit} className="flex flex-col max-h-[90vh]">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md shrink-0">
          <div>
            <h2 id="add-attendance-entry-title" className="font-title text-title-lg text-on-surface">
              Add Attendance Entry
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Manually log attendance for someone who forgot to sign in.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close add attendance entry"
            onClick={() => dialogRef.current?.close()}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <div className="p-gutter-lg overflow-y-auto flex flex-col gap-gutter-md">
          {/* Team Member Picker */}
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-sm text-on-surface">Team Member</span>
              {selectedMember && (
                <span className="font-label text-label-sm text-on-primary-container">
                  Selected: {selectedMember.name}
                </span>
              )}
            </div>

            <div className="relative flex items-center">
              <span
                className="material-symbols-outlined text-[18px] text-on-surface-variant absolute left-3 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search roster member..."
                aria-label="Search roster member"
                className="w-full pl-9 pr-3 py-2 rounded-md bg-surface border border-outline hover:border-outline-strong text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </div>

            <div
              role="listbox"
              aria-label="Team roster"
              className="max-h-44 overflow-y-auto border border-outline rounded-md divide-y divide-outline bg-surface"
            >
              {filteredMembers.length === 0 ? (
                <p className="px-gutter-md py-gutter-md font-body text-body-sm text-on-surface-variant text-center">
                  {members.length === 0
                    ? 'No roster members available. Add members in Manage Roster first.'
                    : `No roster member matches "${memberSearch.trim()}".`}
                </p>
              ) : (
                filteredMembers.map((member) => {
                  const active = member.id === selectedMemberId;
                  const alreadyLogged =
                    date === defaultDate && existingMemberKeysForDefaultDate.has(member.id);
                  return (
                    <button
                      key={member.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => {
                        setSelectedMemberId(member.id);
                        setError('');
                      }}
                      className={`w-full px-gutter-md py-2.5 text-left flex items-center justify-between gap-gutter-sm transition-colors duration-state-change ${
                        active
                          ? 'bg-primary-container text-on-primary-container'
                          : 'hover:bg-surface-hover text-on-surface'
                      }`}
                    >
                      <span className="font-body text-body-md font-medium truncate">
                        {member.name}
                      </span>
                      <div className="flex items-center gap-gutter-xs shrink-0">
                        {alreadyLogged && (
                          <span className="px-2 py-0.5 rounded-full bg-surface-canvas border border-outline font-label text-label-sm text-on-surface-variant">
                            Logged
                          </span>
                        )}
                        {active && (
                          <span
                            className="material-symbols-outlined text-[18px] text-primary"
                            aria-hidden="true"
                          >
                            check_circle
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {willOverwriteExisting && (
              <p className="font-body text-body-sm text-on-surface-variant">
                This member already has an entry for this date — saving will overwrite their times.
              </p>
            )}
          </div>

          {/* Meeting Date */}
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor="add-entry-date-picker"
              className="font-label text-label-sm text-on-surface"
            >
              Meeting Date
            </label>
            <CalendarDatePicker
              id="add-entry-date-picker"
              ariaLabel="Choose attendance entry date"
              value={date}
              onChange={handleDateChange}
              schedule={schedule}
              quickActions="admin"
              className="!py-2.5 !px-3"
            />
          </div>

          {/* Time In / Time Out */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">
                Time In (Entered Building)
              </span>
              <input
                type="time"
                required
                value={enteredTime}
                onChange={(e) => {
                  setEnteredTime(e.target.value);
                  setError('');
                }}
                className="w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>

            <div className="flex flex-col gap-gutter-xs">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface">
                  Time Out (Left Building)
                </span>
                <input
                  type="time"
                  required={isPastForceSignOut}
                  value={leftTime}
                  onChange={(e) => {
                    setLeftTime(e.target.value);
                    setError('');
                  }}
                  className="w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
                />
              </label>
              {!isPastForceSignOut && leftTime && (
                <button
                  type="button"
                  onClick={() => {
                    setLeftTime('');
                    setError('');
                  }}
                  className="self-start text-on-primary-container hover:underline underline-offset-4 font-label text-label-sm"
                >
                  Clear (Still In)
                </button>
              )}
            </div>
          </div>

          {isPastForceSignOut && (
            <p className="font-body text-body-sm text-on-surface-variant">
              This meeting window has ended, so both Time In and Time Out are required.
            </p>
          )}

          {preview && (
            <div className="rounded-md bg-surface-canvas border border-outline px-gutter-md py-3">
              {preview.invalidOrder ? (
                <p className="font-body text-body-sm text-on-surface">
                  Time Out cannot be earlier than Time In.
                </p>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <span className="font-body text-body-sm text-on-surface-variant">
                    Resulting Status:{' '}
                    <strong className="font-medium text-on-surface">{preview.statusLabel}</strong>
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface">
                    Duration: {preview.durationLabel}
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-start gap-gutter-xs"
            >
              <span
                className="material-symbols-outlined text-[18px] text-on-surface shrink-0 mt-0.5"
                aria-hidden="true"
              >
                error
              </span>
              <span className="font-body text-body-sm text-on-surface">{error}</span>
            </div>
          )}
        </div>

        <footer className="px-gutter-lg py-gutter-md border-t border-outline bg-surface-canvas flex items-center justify-end gap-gutter-sm shrink-0">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || members.length === 0}
            className="px-gutter-lg py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
          >
            {saving ? 'Adding...' : 'Add Entry'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
