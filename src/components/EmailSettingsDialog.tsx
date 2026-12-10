import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDatePicker } from './CalendarDatePicker';
import {
  saveEmailSettings,
  sendAbsenceDigestEmail,
} from '../lib/attendanceService';
import {
  formatShortDate,
  getLocalDateKey,
  getUpcomingMeetingDateKey,
  isTardyRecord,
} from '../lib/dateUtils';
import type {
  AbsenceEmailMode,
  AbsenceRecord,
  EmailNotificationSettings,
  MeetingSchedule,
} from '../types/attendance';

interface EmailSettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: EmailNotificationSettings;
  schedule: MeetingSchedule;
  absences: AbsenceRecord[];
  adminEmail: string;
  onSent?: (message: string) => void;
}

export function EmailSettingsDialog({
  open,
  onClose,
  settings,
  schedule,
  absences,
  adminEmail,
  onSent,
}: EmailSettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const latestSettingsRef = useRef(settings);
  const latestScheduleRef = useRef(schedule);
  latestSettingsRef.current = settings;
  latestScheduleRef.current = schedule;

  const [mode, setMode] = useState<AbsenceEmailMode>(settings.mode);
  const [testMode, setTestMode] = useState<boolean>(settings.testMode);
  const [testModeOnlyMe, setTestModeOnlyMe] = useState<boolean>(settings.testModeOnlyMe);
  const [targetDate, setTargetDate] = useState<string>(() =>
    getUpcomingMeetingDateKey(new Date(), schedule)
  );

  const [saving, setSaving] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        const currentSettings = latestSettingsRef.current;
        const currentSchedule = latestScheduleRef.current;
        setMode(currentSettings.mode);
        setTestMode(currentSettings.testMode);
        setTestModeOnlyMe(currentSettings.testModeOnlyMe);
        setTargetDate(
          currentSettings.testMode
            ? getLocalDateKey()
            : getUpcomingMeetingDateKey(new Date(), currentSchedule)
        );
        setStatusMsg(null);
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

  const absencesForTargetDate = useMemo(
    () => absences.filter((a) => a.date === targetDate),
    [absences, targetDate]
  );

  const tardiesForTargetDateCount = useMemo(
    () => absencesForTargetDate.filter((a) => isTardyRecord(a)).length,
    [absencesForTargetDate]
  );
  const absencesOnlyForTargetDateCount =
    absencesForTargetDate.length - tardiesForTargetDateCount;

  const recipientPreview =
    testMode && testModeOnlyMe
      ? 'nethul2011@gmail.com only'
      : 'kfinney@nsd.org, cdevidal@nsd.org & nethul2011@gmail.com';

  const handleSave = async () => {
    setStatusMsg(null);
    setSaving(true);
    try {
      await saveEmailSettings({ mode, testMode, testModeOnlyMe }, adminEmail);
      setStatusMsg({
        type: 'success',
        message: 'Absence email settings saved.',
      });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save email settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendDigest = async () => {
    setStatusMsg(null);
    setSendingDigest(true);
    try {
      // Save any pending toggle changes so server reads latest mode/test settings
      await saveEmailSettings({ mode, testMode, testModeOnlyMe }, adminEmail);
      const res = await sendAbsenceDigestEmail(targetDate);
      if (res.sent) {
        const recipientsList = res.recipients?.join(', ') || recipientPreview;
        const msg = `${res.testMode ? '[TEST] ' : ''}Mass absence email sent for ${formatShortDate(targetDate)} (${res.count ?? 0} ${res.count === 1 ? 'student' : 'students'}) to ${recipientsList}.`;
        setStatusMsg({ type: 'success', message: msg });
        onSent?.(msg);
      } else {
        setStatusMsg({
          type: 'error',
          message:
            res.error ||
            'Email was not sent. Check Vercel SMTP credentials or reported absences for that date.',
        });
      }
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to send mass absence email.',
      });
    } finally {
      setSendingDigest(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="email-settings-dialog-title"
      className="m-auto w-[min(94vw,580px)] max-h-[90vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[90vh]">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div>
            <h2 id="email-settings-dialog-title" className="font-title text-title-lg text-on-surface">
              Absence &amp; Tardy Email Settings
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Control mass digest vs. individual emails and test mode recipients.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close email settings"
            onClick={() => dialogRef.current?.close()}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <div className="p-gutter-lg overflow-y-auto flex flex-col gap-gutter-lg">
          {/* Section 1: Mass Email vs Individual */}
          <div className="flex flex-col gap-gutter-sm">
            <span className="font-label text-label-md text-on-surface">Notification Delivery Mode</span>
            <div
              role="radiogroup"
              aria-label="Absence email delivery mode"
              className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === 'digest'}
                onClick={() => {
                  setMode('digest');
                  setStatusMsg(null);
                }}
                className={`p-gutter-md rounded-md border text-left transition-colors duration-state-change ${
                  mode === 'digest'
                    ? 'bg-primary-container border-primary text-on-primary-container'
                    : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                }`}
              >
                <div className="font-label text-label-md">Mass Email (Recommended)</div>
                <p className="font-body text-body-sm opacity-85 mt-1">
                  Sends 1 combined summary email per meeting before start time (or when you click Send Now) to avoid spamming inboxes.
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={mode === 'individual'}
                onClick={() => {
                  setMode('individual');
                  setStatusMsg(null);
                }}
                className={`p-gutter-md rounded-md border text-left transition-colors duration-state-change ${
                  mode === 'individual'
                    ? 'bg-primary-container border-primary text-on-primary-container'
                    : 'bg-surface border-outline hover:border-outline-strong text-on-surface'
                }`}
              >
                <div className="font-label text-label-md">Individual Emails</div>
                <p className="font-body text-body-sm opacity-85 mt-1">
                  Sends an immediate separate email every time a student submits an absence.
                </p>
              </button>
            </div>
          </div>

          {/* Section 2: Test Mode */}
          <div className="rounded-md border border-outline bg-surface-canvas p-gutter-md flex flex-col gap-gutter-md">
            <label className="flex items-start gap-gutter-sm cursor-pointer">
              <input
                type="checkbox"
                checked={testMode}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setTestMode(checked);
                  if (checked) {
                    setTargetDate(getLocalDateKey());
                  }
                  setStatusMsg(null);
                }}
                className="mt-1 h-4 w-4 rounded border-outline-strong text-primary focus:ring-primary"
              />
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-md text-on-surface">
                  Email Test Mode (Any Day)
                </span>
                <span className="font-body text-body-sm text-on-surface-variant">
                  Lets you report test absences and send mass/individual test emails on any day of the week (even non-meeting days).
                </span>
              </div>
            </label>

            {testMode && (
              <div className="pl-6 flex flex-col gap-gutter-xs border-t border-outline pt-gutter-sm">
                <span className="font-label text-label-sm text-on-surface">
                  During Test Mode, send emails to:
                </span>
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <button
                    type="button"
                    aria-pressed={testModeOnlyMe}
                    onClick={() => setTestModeOnlyMe(true)}
                    className={`px-3.5 py-1.5 rounded-full font-label text-label-sm border transition-colors duration-state-change ${
                      testModeOnlyMe
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface text-on-surface border-outline hover:border-outline-strong'
                    }`}
                  >
                    Only me (nethul2011@gmail.com)
                  </button>
                  <button
                    type="button"
                    aria-pressed={!testModeOnlyMe}
                    onClick={() => setTestModeOnlyMe(false)}
                    className={`px-3.5 py-1.5 rounded-full font-label text-label-sm border transition-colors duration-state-change ${
                      !testModeOnlyMe
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface text-on-surface border-outline hover:border-outline-strong'
                    }`}
                  >
                    All 3 mentors (kfinney, cdevidal &amp; nethul)
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-gutter-md">
            <span className="font-body text-body-sm text-on-surface-variant">
              Active recipients: <strong className="text-on-surface">{recipientPreview}</strong>
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-gutter-lg py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60 shrink-0"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>

          {/* Section 4: Manual Mass Digest Trigger */}
          <div className="border-t border-outline pt-gutter-md flex flex-col gap-gutter-sm">
            <div className="flex flex-col gap-1">
              <h3 className="font-title text-title-sm text-on-surface">
                Send Mass Absence Email Now
              </h3>
              <p className="font-body text-body-sm text-on-surface-variant">
                Automatic mass emails run daily before meeting start (when Mass Email mode is active), or send one right now for a chosen date.
              </p>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-gutter-md bg-surface-canvas border border-outline rounded-md p-gutter-md">
              <div className="flex flex-col gap-1 min-w-[220px] flex-1 sm:flex-initial">
                <label
                  htmlFor="email-settings-date-picker"
                  className="font-label text-label-sm text-on-surface"
                >
                  Meeting Date
                </label>
                <CalendarDatePicker
                  id="email-settings-date-picker"
                  ariaLabel="Choose mass email meeting date"
                  value={targetDate}
                  onChange={setTargetDate}
                  schedule={schedule}
                  quickActions="admin"
                  className="!py-2 !px-3 !text-mono-sm"
                />
              </div>

              <div className="flex flex-col items-start sm:items-end gap-gutter-xs">
                <span className="font-body text-body-sm text-on-surface-variant">
                  {absencesForTargetDate.length === 0
                    ? `0 absences or tardies reported for ${formatShortDate(targetDate)}`
                    : `${absencesOnlyForTargetDateCount} ${
                        absencesOnlyForTargetDateCount === 1 ? 'absence' : 'absences'
                      }${
                        tardiesForTargetDateCount > 0
                          ? `, ${tardiesForTargetDateCount} ${
                              tardiesForTargetDateCount === 1 ? 'tardy' : 'tardies'
                            }`
                          : ''
                      } reported for ${formatShortDate(targetDate)}`}
                </span>
                <button
                  type="button"
                  disabled={sendingDigest}
                  onClick={handleSendDigest}
                  className="inline-flex items-center gap-gutter-xs px-gutter-lg py-2.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60"
                >
                  <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                    send
                  </span>
                  <span>{sendingDigest ? 'Sending...' : 'Send Mass Email Now'}</span>
                </button>
              </div>
            </div>
          </div>

          {statusMsg && (
            <div
              role={statusMsg.type === 'error' ? 'alert' : 'status'}
              className={`rounded-md px-gutter-md py-2.5 border flex items-start gap-gutter-xs ${
                statusMsg.type === 'success'
                  ? 'bg-primary-container/60 border-primary/30 text-on-primary-container'
                  : 'bg-surface-canvas border-outline-strong text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">
                {statusMsg.type === 'success' ? 'check_circle' : 'error'}
              </span>
              <span className="font-body text-body-sm">{statusMsg.message}</span>
            </div>
          )}
        </div>

        <footer className="px-gutter-lg py-gutter-md border-t border-outline flex items-center justify-end bg-surface-canvas">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="px-gutter-lg py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-md"
          >
            Done
          </button>
        </footer>
      </div>
    </dialog>
  );
}
