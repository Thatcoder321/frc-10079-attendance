import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { TimePicker } from './TimePicker';
import { saveSchedule } from '../lib/attendanceService';
import {
  DEFAULT_MEETING_SCHEDULE,
  formatMeetingDays,
  formatMeetingScheduleLabel,
  formatShortDate,
  formatTimeHHMM,
  minutesToHHMM,
  normalizeMeetingDays,
  timeToMinutes,
} from '../lib/dateUtils';
import type {
  DateRangeOverride,
  DateScheduleOverride,
  MeetingSchedule,
  SchedulePhase,
} from '../types/attendance';

interface ScheduleDialogProps {
  open: boolean;
  onClose: () => void;
  schedule: MeetingSchedule;
  adminEmail: string;
}

const DAY_PILLS = [
  { day: 0, label: 'Sun' },
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
] as const;

export function ScheduleDialog({
  open,
  onClose,
  schedule,
  adminEmail,
}: ScheduleDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [meetingDays, setMeetingDays] = useState<number[]>(schedule.meetingDays);
  const [startTime, setStartTime] = useState(schedule.startTime);
  const [endTime, setEndTime] = useState(schedule.endTime);
  const [forceSignOutTime, setForceSignOutTime] = useState(schedule.forceSignOutTime);
  const [openAllDayOverride, setOpenAllDayOverride] = useState(
    Boolean(schedule.openAllDayOverride)
  );
  const [noSchoolRanges, setNoSchoolRanges] = useState<DateRangeOverride[]>(
    schedule.noSchoolRanges ?? DEFAULT_MEETING_SCHEDULE.noSchoolRanges ?? []
  );
  const [schedulePhases, setSchedulePhases] = useState<SchedulePhase[]>(
    schedule.schedulePhases ?? DEFAULT_MEETING_SCHEDULE.schedulePhases ?? []
  );
  const [dateOverrides, setDateOverrides] = useState<DateScheduleOverride[]>(
    schedule.dateOverrides ?? DEFAULT_MEETING_SCHEDULE.dateOverrides ?? []
  );

  const [newOverrideDate, setNewOverrideDate] = useState('');
  const [newOverrideType, setNewOverrideType] = useState<'off' | 'meeting'>('off');
  const [newOverrideLabel, setNewOverrideLabel] = useState('');
  const [newOverrideStart, setNewOverrideStart] = useState('09:00');
  const [newOverrideEnd, setNewOverrideEnd] = useState('17:00');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setMeetingDays(normalizeMeetingDays(schedule.meetingDays));
      setStartTime(schedule.startTime);
      setEndTime(schedule.endTime);
      setForceSignOutTime(schedule.forceSignOutTime);
      setOpenAllDayOverride(Boolean(schedule.openAllDayOverride));
      setNoSchoolRanges(
        schedule.noSchoolRanges ?? DEFAULT_MEETING_SCHEDULE.noSchoolRanges ?? []
      );
      setSchedulePhases(
        schedule.schedulePhases ?? DEFAULT_MEETING_SCHEDULE.schedulePhases ?? []
      );
      setDateOverrides(
        schedule.dateOverrides ?? DEFAULT_MEETING_SCHEDULE.dateOverrides ?? []
      );
      setNewOverrideDate('');
      setNewOverrideLabel('');
      setError('');
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, schedule]);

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

  const toggleDay = (day: number) => {
    setError('');
    setMeetingDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b)
    );
  };

  const draftSchedule = useMemo<MeetingSchedule>(
    () => ({
      meetingDays,
      startTime,
      endTime,
      forceSignOutTime,
      openAllDayOverride,
      noSchoolRanges,
      schedulePhases,
      dateOverrides,
    }),
    [
      dateOverrides,
      endTime,
      forceSignOutTime,
      meetingDays,
      noSchoolRanges,
      openAllDayOverride,
      schedulePhases,
      startTime,
    ]
  );

  const previewSummary = useMemo(() => {
    if (openAllDayOverride) {
      return 'All-Day Override active: check-in & check-out open 12:00 AM – 11:59 PM on any day.';
    }
    if (meetingDays.length === 0) {
      return 'Select at least one meeting day.';
    }
    const baseText = formatMeetingScheduleLabel(draftSchedule);
    const forceLabel = formatTimeHHMM(forceSignOutTime);
    const hasGrace = timeToMinutes(forceSignOutTime) > timeToMinutes(endTime);
    const timingNote = hasGrace
      ? `sign-out tracking until ${forceLabel}, hours capped at ${formatTimeHHMM(endTime)}`
      : `auto force sign-out at ${forceLabel}`;
    const extrasCount =
      noSchoolRanges.length + schedulePhases.length + dateOverrides.length;
    return extrasCount > 0
      ? `${baseText} (${timingNote}) · ${noSchoolRanges.length} break, ${schedulePhases.length} phase, ${dateOverrides.length} date exceptions configured`
      : `${baseText} (${timingNote})`;
  }, [
    dateOverrides.length,
    draftSchedule,
    endTime,
    forceSignOutTime,
    meetingDays.length,
    noSchoolRanges.length,
    openAllDayOverride,
    schedulePhases.length,
  ]);

  const handleAddDateOverride = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newOverrideDate)) {
      setError('Select a valid exception date first.');
      return;
    }
    if (
      newOverrideType === 'meeting' &&
      timeToMinutes(newOverrideEnd) <= timeToMinutes(newOverrideStart)
    ) {
      setError('Exception meeting end time must be after start time.');
      return;
    }

    const nextOverride: DateScheduleOverride =
      newOverrideType === 'meeting'
        ? {
            date: newOverrideDate,
            isMeeting: true,
            startTime: newOverrideStart,
            endTime: newOverrideEnd,
            forceSignOutTime:
              timeToMinutes(forceSignOutTime) >= timeToMinutes(newOverrideEnd)
                ? forceSignOutTime
                : minutesToHHMM(Math.min(23 * 60 + 59, timeToMinutes(newOverrideEnd) + 30)),
            ...(newOverrideLabel.trim() ? { label: newOverrideLabel.trim() } : {}),
          }
        : {
            date: newOverrideDate,
            isMeeting: false,
            label: newOverrideLabel.trim() || 'No School',
          };

    setDateOverrides((prev) =>
      [...prev.filter((o) => o.date !== newOverrideDate), nextOverride].sort((a, b) =>
        a.date.localeCompare(b.date)
      )
    );
    setNewOverrideDate('');
    setNewOverrideLabel('');
    setError('');
  };

  const handleRemoveDateOverride = (date: string) => {
    setDateOverrides((prev) => prev.filter((o) => o.date !== date));
    setError('');
  };

  const handleResetDefaults = () => {
    setMeetingDays([...DEFAULT_MEETING_SCHEDULE.meetingDays]);
    setStartTime(DEFAULT_MEETING_SCHEDULE.startTime);
    setEndTime(DEFAULT_MEETING_SCHEDULE.endTime);
    setForceSignOutTime(DEFAULT_MEETING_SCHEDULE.forceSignOutTime);
    setOpenAllDayOverride(false);
    setNoSchoolRanges([...(DEFAULT_MEETING_SCHEDULE.noSchoolRanges ?? [])]);
    setSchedulePhases(
      (DEFAULT_MEETING_SCHEDULE.schedulePhases ?? []).map((phase) => ({
        ...phase,
        meetingDays: [...phase.meetingDays],
        weekdayTimes: phase.weekdayTimes
          ? Object.fromEntries(
              Object.entries(phase.weekdayTimes).map(([k, v]) => [k, { ...v }])
            )
          : undefined,
      }))
    );
    setDateOverrides([...(DEFAULT_MEETING_SCHEDULE.dateOverrides ?? [])]);
    setNewOverrideDate('');
    setNewOverrideLabel('');
    setError('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await saveSchedule(
        {
          meetingDays,
          startTime,
          endTime,
          forceSignOutTime,
          openAllDayOverride,
          noSchoolRanges,
          schedulePhases,
          dateOverrides,
          forceSignOutPolicyVersion: 2,
        },
        adminEmail
      );
      dialogRef.current?.close();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to save meeting schedule.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="schedule-dialog-title"
      className="m-auto w-[min(94vw,540px)] max-h-[90vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-y-auto"
    >
      <form onSubmit={handleSubmit} className="flex flex-col">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div>
            <h2 id="schedule-dialog-title" className="font-title text-title-lg text-on-surface">
              Meeting Schedule Settings
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Changes apply live across the entire website without redeploying.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close schedule settings"
            onClick={() => dialogRef.current?.close()}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <div className="p-gutter-lg flex flex-col gap-gutter-lg">
          {/* Meeting Days */}
          <fieldset className="flex flex-col gap-gutter-sm">
            <legend className="font-label text-label-md text-on-surface mb-gutter-xs">
              Meeting Days
            </legend>
            <div className="flex flex-wrap items-center gap-gutter-xs">
              {DAY_PILLS.map(({ day, label }) => {
                const active = meetingDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(day)}
                    className={
                      active
                        ? 'px-3.5 py-2 rounded-full bg-primary text-on-primary font-label text-label-md transition-colors duration-state-change'
                        : 'px-3.5 py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-md transition-colors duration-state-change'
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Time Inputs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="schedule-start-time" className="font-label text-label-sm text-on-surface">
                Check-In Opens
              </label>
              <TimePicker
                id="schedule-start-time"
                ariaLabel="Check-In Opens"
                value={startTime}
                onChange={(val) => {
                  setStartTime(val);
                  setError('');
                }}
              />
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="schedule-end-time" className="font-label text-label-sm text-on-surface">
                Meeting Ends (Cap)
              </label>
              <TimePicker
                id="schedule-end-time"
                ariaLabel="Meeting Ends (Cap)"
                value={endTime}
                onChange={(val) => {
                  setEndTime(val);
                  setError('');
                }}
              />
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <label htmlFor="schedule-force-time" className="font-label text-label-sm text-on-surface">
                Auto Force Sign-Out
              </label>
              <TimePicker
                id="schedule-force-time"
                ariaLabel="Auto Force Sign-Out"
                value={forceSignOutTime}
                align="right"
                onChange={(val) => {
                  setForceSignOutTime(val);
                  setError('');
                }}
              />
            </div>
          </div>

          {/* Breaks, Build Phases & Date Exceptions */}
          <div className="rounded-md bg-surface-canvas border border-outline p-gutter-md flex flex-col gap-gutter-sm">
            <div>
              <p className="font-label text-label-md text-on-surface">
                Breaks, Phases & Date Exceptions
              </p>
              <p className="font-body text-body-sm text-on-surface-variant">
                No-school breaks, seasonal weekday changes (e.g. Jan 4+ build season), and single-day overrides.
              </p>
            </div>

            {noSchoolRanges.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant uppercase tracking-wider">
                  No-School Breaks
                </span>
                {noSchoolRanges.map((range) => (
                  <div
                    key={`${range.startDate}_${range.endDate}`}
                    className="flex items-center justify-between gap-gutter-sm rounded-sm bg-surface border border-outline px-2.5 py-1.5 text-body-sm"
                  >
                    <span className="text-on-surface">
                      {formatShortDate(range.startDate)} – {formatShortDate(range.endDate)}
                      {range.label ? ` · ${range.label}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setNoSchoolRanges((prev) =>
                          prev.filter(
                            (r) =>
                              !(r.startDate === range.startDate && r.endDate === range.endDate)
                          )
                        )
                      }
                      className="text-on-surface-variant hover:text-on-surface font-label text-label-sm shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            {schedulePhases.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-on-surface-variant uppercase tracking-wider">
                  Upcoming Phases
                </span>
                {schedulePhases.map((phase) => (
                  <div
                    key={phase.effectiveFrom}
                    className="flex items-center justify-between gap-gutter-sm rounded-sm bg-surface border border-outline px-2.5 py-1.5 text-body-sm"
                  >
                    <span className="text-on-surface">
                      From {formatShortDate(phase.effectiveFrom)}: {formatMeetingDays(phase.meetingDays)}
                      {phase.weekdayTimes?.['3']?.startTime
                        ? ` (Wed starts ${formatTimeHHMM(phase.weekdayTimes['3'].startTime)})`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSchedulePhases((prev) =>
                          prev.filter((p) => p.effectiveFrom !== phase.effectiveFrom)
                        )
                      }
                      className="text-on-surface-variant hover:text-on-surface font-label text-label-sm shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant uppercase tracking-wider">
                Date Exceptions ({dateOverrides.length})
              </span>
              {dateOverrides.length === 0 ? (
                <p className="font-body text-body-sm text-on-surface-variant">
                  No single-date overrides configured.
                </p>
              ) : (
                <div className="flex flex-col gap-1 max-h-36 overflow-y-auto">
                  {dateOverrides.map((ov) => (
                    <div
                      key={ov.date}
                      className="flex items-center justify-between gap-gutter-sm rounded-sm bg-surface border border-outline px-2.5 py-1.5 text-body-sm"
                    >
                      <span className="text-on-surface">
                        {formatShortDate(ov.date)} ·{' '}
                        {ov.isMeeting
                          ? `${ov.label ? `${ov.label} (` : ''}${formatTimeHHMM(ov.startTime ?? startTime)} – ${formatTimeHHMM(ov.endTime ?? endTime)}${ov.label ? ')' : ''}`
                          : ov.label || 'Off Day'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveDateOverride(ov.date)}
                        className="text-on-surface-variant hover:text-on-surface font-label text-label-sm shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-outline mt-1 flex flex-col gap-gutter-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
                  <input
                    type="date"
                    aria-label="Exception date"
                    value={newOverrideDate}
                    onChange={(e) => {
                      setNewOverrideDate(e.target.value);
                      setError('');
                    }}
                    className="h-9 px-2.5 rounded-md bg-surface border border-outline-strong text-on-surface font-body text-body-sm focus:outline-none focus:border-primary"
                  />
                  <select
                    aria-label="Exception type"
                    value={newOverrideType}
                    onChange={(e) =>
                      setNewOverrideType(e.target.value === 'meeting' ? 'meeting' : 'off')
                    }
                    className="h-9 px-2.5 rounded-md bg-surface border border-outline-strong text-on-surface font-body text-body-sm focus:outline-none focus:border-primary"
                  >
                    <option value="off">No Meeting / No School</option>
                    <option value="meeting">Custom Meeting Hours</option>
                  </select>
                </div>

                {newOverrideType === 'meeting' && (
                  <div className="grid grid-cols-2 gap-gutter-xs">
                    <TimePicker
                      id="override-start-time"
                      ariaLabel="Exception start time"
                      value={newOverrideStart}
                      onChange={setNewOverrideStart}
                    />
                    <TimePicker
                      id="override-end-time"
                      ariaLabel="Exception end time"
                      value={newOverrideEnd}
                      align="right"
                      onChange={setNewOverrideEnd}
                    />
                  </div>
                )}

                <div className="flex items-center gap-gutter-xs">
                  <input
                    type="text"
                    aria-label="Exception label"
                    placeholder={
                      newOverrideType === 'meeting'
                        ? 'Label (e.g. FRC Kickoff)'
                        : 'Label (e.g. No School)'
                    }
                    value={newOverrideLabel}
                    onChange={(e) => setNewOverrideLabel(e.target.value)}
                    className="flex-1 h-9 px-2.5 rounded-md bg-surface border border-outline-strong text-on-surface font-body text-body-sm focus:outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={handleAddDateOverride}
                    className="h-9 px-3 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-sm shrink-0"
                  >
                    Add Date
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* All-Day Override Checkbox */}
          <label className="flex items-start gap-gutter-sm p-gutter-md rounded-md bg-surface-canvas border border-outline cursor-pointer">
            <input
              type="checkbox"
              checked={openAllDayOverride}
              onChange={(e) => setOpenAllDayOverride(e.target.checked)}
              className="mt-0.5 rounded border-outline-strong text-primary focus:ring-primary"
            />
            <div className="flex flex-col">
              <span className="font-label text-label-md text-on-surface">
                Open All Day Override (Testing / Special Event)
              </span>
              <span className="font-body text-body-sm text-on-surface-variant">
                Temporarily allows check-in and check-out anytime from 12:00 AM – 11:59 PM on any day.
              </span>
            </div>
          </label>

          {/* Live Summary Preview */}
          <div className="rounded-md bg-primary-container border border-primary/20 px-gutter-md py-3">
            <p className="font-label text-label-sm text-on-primary-container uppercase tracking-wider mb-0.5">
              Active Preview
            </p>
            <p className="font-body text-body-sm text-on-surface">{previewSummary}</p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-start gap-gutter-xs"
            >
              <span className="material-symbols-outlined text-[18px] text-on-surface shrink-0 mt-0.5" aria-hidden="true">
                error
              </span>
              <span className="font-body text-body-sm text-on-surface">{error}</span>
            </div>
          )}
        </div>

        <footer className="px-gutter-lg py-gutter-md border-t border-outline bg-surface-canvas flex flex-wrap items-center justify-between gap-gutter-sm">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="text-on-primary-container hover:underline underline-offset-4 font-label text-label-sm"
          >
            Reset to Defaults (Mon/Thu 3:15–5:30 PM)
          </button>

          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-gutter-lg py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
