import { useEffect, useRef, useState } from 'react';
import { formatDisplayDate, formatSpacedPin, getTimeUntilMidnight } from '../lib/dateUtils';
import type { DailyCode } from '../types/attendance';

interface KioskDialogProps {
  open: boolean;
  onClose: () => void;
  dailyCode: DailyCode | null;
  qrSvg: string;
  dateKey: string;
  onRotate: () => void;
  rotating: boolean;
}

export function KioskDialog({
  open,
  onClose,
  dailyCode,
  qrSvg,
  dateKey,
  onRotate,
  rotating,
}: KioskDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [countdown, setCountdown] = useState(() => getTimeUntilMidnight());

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
      dialog.returnValue = '';
      onClose();
    };

    // Safari fallback for closedby="any" backdrop click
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

  useEffect(() => {
    if (!open) return;
    setCountdown(getTimeUntilMidnight());
    const id = window.setInterval(() => setCountdown(getTimeUntilMidnight()), 30000);
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [open]);

  const toggleFullscreen = async () => {
    const el = dialogRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable in some embedded contexts
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="kiosk-dialog-title"
      className="m-auto w-[min(94vw,860px)] max-h-[92vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-y-auto"
    >
      <div className="p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline pb-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <img
              src="/logo.svg"
              alt="FRC Team 10079 Logo"
              className="w-10 h-10 rounded object-contain border border-outline bg-surface shrink-0"
            />
            <div>
              <h2 id="kiosk-dialog-title" className="font-headline text-headline-md text-on-surface">
                FRC Team 10079 · Shop Check-In Kiosk
              </h2>
              <p className="font-body text-body-sm text-on-surface-variant">
                {formatDisplayDate(dateKey)} · Resets automatically at midnight ({countdown})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {isFullscreen ? 'fullscreen_exit' : 'fullscreen'}
              </span>
              <span>{isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
            </button>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              autoFocus
              className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                close
              </span>
              <span>Close</span>
            </button>
          </div>
        </div>

        {/* High-Contrast QR + Giant PIN */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg items-center py-gutter-sm">
          <div className="flex flex-col items-center gap-gutter-md">
            <div
              className="w-72 h-72 p-4 bg-surface border-2 border-outline-strong rounded-lg flex items-center justify-center [&>svg]:w-full [&>svg]:h-full"
              aria-label="Scannable shop check-in QR code"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <p className="font-body text-body-md text-on-surface-variant text-center">
              Scan with your phone camera to check in at the shop.
            </p>
          </div>

          <div className="flex flex-col gap-gutter-md">
            <div className="bg-primary-container rounded-lg p-gutter-xl flex flex-col items-center md:items-start gap-gutter-sm border border-primary/20">
              <span className="font-label text-label-md text-on-primary-container uppercase tracking-wider">
                No Phone? Enter Daily 6-Digit PIN
              </span>
              <div className="font-mono text-4xl sm:text-5xl font-semibold tabular-nums text-on-surface tracking-widest">
                {dailyCode ? formatSpacedPin(dailyCode.pin) : '--- ---'}
              </div>
              <p className="font-body text-body-sm text-on-surface-variant">
                Only valid for today’s meeting. Do not share outside the robotics shop.
              </p>
            </div>

            <div className="flex items-center justify-between gap-gutter-sm bg-surface-canvas border border-outline rounded-md px-gutter-md py-3">
              <span className="font-body text-body-sm text-on-surface-variant">
                Need to invalidate an exposed code?
              </span>
              <button
                type="button"
                onClick={onRotate}
                disabled={rotating}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded-full text-on-primary-container hover:bg-primary-container font-label text-label-md transition-colors duration-state-change disabled:opacity-50"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  refresh
                </span>
                <span>{rotating ? 'Rotating...' : 'Rotate Code'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
