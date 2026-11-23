import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { saveSchedule } from '../lib/attendanceService';
import {
  DEFAULT_MEETING_SCHEDULE,
  formatMeetingDays,
  formatTimeHHMM,
  normalizeMeetingDays,
  timeToMinutes,
} from '../lib/dateUtils';
import type { MeetingSchedule } from '../types/attendance';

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

  const previewSummary = useMemo(() => {
    if (openAllDayOverride) {
      return 'All-Day Override active: check-in & check-out open 12:00 AM – 11:59 PM on any day.';
    }
    if (meetingDays.length === 0) {
      return 'Select at least one meeting day.';
    }
    const daysText = formatMeetingDays(meetingDays);
    const startLabel = formatTimeHHMM(startTime);
    const endLabel = formatTimeHHMM(endTime);
    const forceLabel = formatTimeHHMM(forceSignOutTime);
    const hasGrace = timeToMinutes(forceSignOutTime) > timeToMinutes(endTime);
    return hasGrace
      ? `${daysText} · ${startLabel} – ${endLabel} (grace sign-out until ${forceLabel}, capped at ${endLabel})`
      : `${daysText} · ${startLabel} – ${endLabel} (auto force sign-out at ${forceLabel})`;
  }, [endTime, forceSignOutTime, meetingDays, openAllDayOverride, startTime]);

  const handleResetDefaults = () => {
    setMeetingDays([...DEFAULT_MEETING_SCHEDULE.meetingDays]);
    setStartTime(DEFAULT_MEETING_SCHEDULE.startTime);
    setEndTime(DEFAULT_MEETING_SCHEDULE.endTime);
    setForceSignOutTime(DEFAULT_MEETING_SCHEDULE.forceSignOutTime);
    setOpenAllDayOverride(false);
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
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">Check-In Opens</span>
              <input
                type="time"
                required
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value);
                  setError('');
                }}
                className="w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">Meeting Ends (Cap)</span>
              <input
                type="time"
                required
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setError('');
                }}
                className="w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface">Auto Force Sign-Out</span>
              <input
                type="time"
                required
                value={forceSignOutTime}
                onChange={(e) => {
                  setForceSignOutTime(e.target.value);
                  setError('');
                }}
                className="w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-md text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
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
