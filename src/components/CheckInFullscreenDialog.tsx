import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ThemeToggle } from './ThemeToggle';
import { useSchedule } from '../context/ScheduleContext';
import {
  formatDisplayDate,
  formatMeetingDayWindowLabel,
  formatSpacedPin,
  getTimeUntilMidnight,
} from '../lib/dateUtils';
import type { DailyCode } from '../types/attendance';

export interface CheckInFullscreenHandle {
  openFullscreen: () => void;
}

interface CheckInFullscreenDialogProps {
  dailyCode: DailyCode | null;
  qrSvg: string;
  dateKey: string;
}

export const CheckInFullscreenDialog = forwardRef<
  CheckInFullscreenHandle,
  CheckInFullscreenDialogProps
>(function CheckInFullscreenDialog({ dailyCode, qrSvg, dateKey }, ref) {
  const { schedule } = useSchedule();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const enteredOsFullscreenRef = useRef(false);
  const [countdown, setCountdown] = useState(() => getTimeUntilMidnight());

  useImperativeHandle(ref, () => ({
    openFullscreen: () => {
      const dialog = dialogRef.current;
      if (!dialog) return;

      enteredOsFullscreenRef.current = false;
      if (!dialog.open) {
        dialog.showModal();
      }
      if (!document.fullscreenElement && dialog.requestFullscreen) {
        dialog.requestFullscreen().catch(() => {});
      }
    },
  }));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      enteredOsFullscreenRef.current = false;
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };

    const handleFullscreenChange = () => {
      if (document.fullscreenElement === dialog) {
        enteredOsFullscreenRef.current = true;
      } else if (enteredOsFullscreenRef.current && dialog.open) {
        enteredOsFullscreenRef.current = false;
        dialog.close();
      }
    };

    dialog.addEventListener('close', handleClose);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      dialog.removeEventListener('close', handleClose);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    setCountdown(getTimeUntilMidnight());
    const id = window.setInterval(() => setCountdown(getTimeUntilMidnight()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const handleExit = () => {
    const dialog = dialogRef.current;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (dialog?.open) {
      dialog.close();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="checkin-fullscreen-title"
      className="open:flex flex-col w-screen h-screen max-w-none max-h-none m-0 p-0 rounded-none border-0 bg-surface text-on-surface overflow-y-auto"
    >
      {/* Clean Fullscreen Top Bar */}
      <header className="border-b border-outline px-gutter-lg sm:px-gutter-xl py-gutter-md flex items-center justify-between gap-gutter-md shrink-0">
        <div className="flex items-center gap-gutter-sm">
          <img
            src="/logo.svg"
            alt="FRC Team 10079 Logo"
            className="w-10 h-10 rounded object-contain border border-outline bg-surface shrink-0"
          />
          <div>
            <h2
              id="checkin-fullscreen-title"
              className="font-headline text-headline-md text-on-surface"
            >
              FRC Team 10079 · Check-In
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              {formatDisplayDate(dateKey)} ·{' '}
              {schedule.openAllDayOverride
                ? 'Open All Day (12:00 AM – 11:59 PM)'
                : formatMeetingDayWindowLabel(dateKey, schedule)}{' '}
              · Resets at midnight ({countdown})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-gutter-sm shrink-0">
          <ThemeToggle />
          <button
            type="button"
            autoFocus
            onClick={handleExit}
            className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              fullscreen_exit
            </span>
            <span>Exit Fullscreen</span>
          </button>
        </div>
      </header>

      {/* Main Fullscreen Check-In Stage */}
      <div className="flex-1 flex items-center justify-center p-gutter-lg sm:p-gutter-xl">
        <div className="max-w-5xl w-full grid grid-cols-1 md:grid-cols-2 gap-gutter-xl items-center">
          {/* Left: High-Contrast Scannable QR Code */}
          <div className="flex flex-col items-center gap-gutter-md">
            <div
              className="w-72 h-72 sm:w-80 sm:h-80 lg:w-96 lg:h-96 p-5 bg-white border-2 border-outline-strong rounded-lg flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
              aria-label="Scannable check-in QR code"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <p className="font-body text-body-lg text-on-surface-variant text-center">
              Scan with your phone camera to check in.
            </p>
          </div>

          {/* Right: No Phone? Enter 6-Digit PIN */}
          <div className="bg-primary-container rounded-lg p-gutter-xl sm:p-10 flex flex-col items-center md:items-start gap-gutter-md border border-primary/20">
            <span className="font-label text-label-lg text-on-primary-container uppercase tracking-wider">
              No Phone? Enter 6-Digit PIN
            </span>
            <div className="font-mono text-5xl sm:text-6xl font-semibold tabular-nums text-on-surface tracking-widest">
              {dailyCode ? formatSpacedPin(dailyCode.pin) : '--- ---'}
            </div>
            <p className="font-body text-body-md text-on-surface-variant">
              Valid for today’s meeting only. Resets automatically at midnight.
            </p>
          </div>
        </div>
      </div>
    </dialog>
  );
});
