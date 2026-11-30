import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { adminUpdateAttendanceTimes } from '../lib/attendanceService';
import {
  dateKeyAndTimeToMs,
  formatDuration,
  formatMsToTimeInput,
  formatShortDate,
  formatTime,
  getMeetingWindow,
} from '../lib/dateUtils';
import type { AttendanceRecord, MeetingSchedule } from '../types/attendance';

interface EditAttendanceTimeDialogProps {
  open: boolean;
  onClose: () => void;
  record: AttendanceRecord | null;
  schedule: MeetingSchedule;
  onSaved?: (message: string) => void;
}

export function EditAttendanceTimeDialog({
  open,
  onClose,
  record,
  schedule,
  onSaved,
}: EditAttendanceTimeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const latestRecordRef = useRef<AttendanceRecord | null>(record);
  latestRecordRef.current = record;

  const [enteredTime, setEnteredTime] = useState('');
  const [leftTime, setLeftTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && record) {
      const current = latestRecordRef.current ?? record;
      setEnteredTime(formatMsToTimeInput(current.enteredAt));
      setLeftTime(formatMsToTimeInput(current.leftAt));
      setError('');
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open, record?.id]);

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

  const isPastForceSignOut = useMemo(() => {
    if (!record) return false;
    return Date.now() >= getMeetingWindow(record.date, schedule).forceSignOutMs;
  }, [record, schedule]);

  const preview = useMemo(() => {
    if (!record) return null;
    const enteredMs = dateKeyAndTimeToMs(record.date, enteredTime);
    if (!enteredMs) return null;
    const trimmedLeft = leftTime.trim();
    const leftMs = trimmedLeft ? dateKeyAndTimeToMs(record.date, trimmedLeft) : null;
    if (trimmedLeft && !leftMs) return null;
    if (leftMs !== null && leftMs < enteredMs) {
      return { invalidOrder: true as const };
    }
    return {
      invalidOrder: false as const,
      statusLabel: leftMs !== null ? 'Checked Out' : 'In Building',
      durationLabel: formatDuration(enteredMs, leftMs),
    };
  }, [enteredTime, leftTime, record]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const targetRecord = latestRecordRef.current;
    if (!targetRecord) return;

    setError('');

    const enteredMs = dateKeyAndTimeToMs(targetRecord.date, enteredTime);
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
      leftMs = dateKeyAndTimeToMs(targetRecord.date, trimmedLeft);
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
      await adminUpdateAttendanceTimes({
        record: targetRecord,
        enteredAt: enteredMs,
        leftAt: leftMs,
      });
      onSaved?.(
        `Updated attendance times for ${targetRecord.memberName} (${formatTime(enteredMs)} – ${
          leftMs ? formatTime(leftMs) : 'In Building'
        }).`
      );
      dialogRef.current?.close();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to update attendance times.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="edit-attendance-time-title"
      className="m-auto w-[min(94vw,480px)] max-h-[90vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-y-auto"
    >
      <form onSubmit={handleSubmit} className="flex flex-col">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div className="min-w-0">
            <h2 id="edit-attendance-time-title" className="font-title text-title-lg text-on-surface">
              Edit Attendance Times
            </h2>
            {record && (
              <p className="font-body text-body-sm text-on-surface-variant truncate">
                {record.memberName} · {formatShortDate(record.date)}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close edit attendance times"
            onClick={() => dialogRef.current?.close()}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <div className="p-gutter-lg flex flex-col gap-gutter-md">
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

          {record?.forceSignedOut && (
            <p className="font-body text-body-sm text-on-surface-variant">
              Saving custom times will clear the automatic force sign-out status.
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

        <footer className="px-gutter-lg py-gutter-md border-t border-outline bg-surface-canvas flex items-center justify-end gap-gutter-sm">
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
            {saving ? 'Saving...' : 'Save Times'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
