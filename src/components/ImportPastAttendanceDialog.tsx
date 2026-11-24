import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  importPastAttendanceRecords,
  importPastMeetingCounts,
  syncGoogleSheets,
} from '../lib/attendanceService';
import {
  getSuggestedSeasonYear,
  parsePastAttendanceCsv,
} from '../lib/pastAttendanceCsv';
import type { TeamMember } from '../types/attendance';

interface ImportPastAttendanceDialogProps {
  open: boolean;
  onClose: () => void;
  members: TeamMember[];
  onImported: (message: string) => void;
}

export function ImportPastAttendanceDialog({
  open,
  onClose,
  members,
  onImported,
}: ImportPastAttendanceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [defaultYear, setDefaultYear] = useState(() => getSuggestedSeasonYear());
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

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

  const parsed = useMemo(() => {
    if (!csvText.trim()) return null;
    return parsePastAttendanceCsv(csvText, members, defaultYear);
  }, [csvText, defaultYear, members]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setFileName(file.name);
    try {
      const text = await file.text();
      setCsvText(text);
    } catch {
      setError('Could not read the selected CSV file.');
    }
  };

  const hasImportableData = Boolean(
    parsed && (parsed.records.length > 0 || parsed.summaryCounts.length > 0)
  );

  const handleImport = async () => {
    if (!parsed || !hasImportableData) {
      setError('Load or paste a valid CSV with at least one attendance entry first.');
      return;
    }

    setError('');
    setImporting(true);
    try {
      let importedCount = 0;
      let skippedCount = 0;

      if (parsed.format === 'summary') {
        const res = await importPastMeetingCounts(parsed.summaryCounts);
        importedCount = res.importedCount;
      } else {
        const res = await importPastAttendanceRecords(parsed.records);
        importedCount = res.importedCount;
        skippedCount = res.skippedCount;
      }

      const sheetRes = await syncGoogleSheets();

      const parts = [
        parsed.format === 'summary'
          ? `Imported past meeting totals for ${importedCount} ${importedCount === 1 ? 'student' : 'students'}`
          : `Imported ${importedCount} past attendance ${importedCount === 1 ? 'record' : 'records'}`,
      ];
      if (skippedCount > 0) {
        parts.push(`${skippedCount} skipped (live website check-ins kept)`);
      }
      if (sheetRes.synced) {
        parts.push(`Google Sheet updated (${sheetRes.summaryRows ?? 0} students)`);
      } else {
        parts.push('saved to database (connect Google Sheets in Vercel to sync automatically)');
      }

      onImported(`${parts.join(' · ')}.`);
      dialogRef.current?.close();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to import past attendance CSV.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="import-past-dialog-title"
      className="m-auto w-[min(94vw,640px)] max-h-[90vh] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[90vh]">
        <header className="px-gutter-lg py-gutter-md border-b border-outline flex items-center justify-between gap-gutter-md">
          <div>
            <h2 id="import-past-dialog-title" className="font-title text-title-lg text-on-surface">
              Import Past Attendance (Sept 10+)
            </h2>
            <p className="font-body text-body-sm text-on-surface-variant">
              Export your old tracker as CSV (File → Download → CSV) to merge past meetings into Firebase and Google Sheets.
            </p>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close import dialog"
            className="w-9 h-9 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover shrink-0"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </header>

        <div className="p-gutter-lg overflow-y-auto flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-end justify-between gap-gutter-md bg-surface-canvas border border-outline rounded-md p-gutter-md">
            <div className="flex flex-wrap items-center gap-gutter-sm">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-gutter-xs px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  upload_file
                </span>
                <span>{fileName ? `Replace (${fileName})` : 'Choose CSV File'}</span>
              </button>
              <span className="font-body text-body-sm text-on-surface-variant">
                Supports matrix grids (Name + date columns) or row logs.
              </span>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Year (if omitted in dates)
              </span>
              <input
                type="number"
                min={2020}
                max={2035}
                value={defaultYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  if (Number.isInteger(y) && y >= 2020 && y <= 2035) {
                    setDefaultYear(y);
                  }
                }}
                className="w-24 px-3 py-1.5 rounded bg-surface border border-outline font-mono text-mono-sm text-on-surface focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-sm text-on-surface">
              CSV Contents (or paste directly)
            </span>
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setError('');
              }}
              placeholder={'Name,9/10,9/14,9/17\nAlex K,1,1,1\nJordan M,1,,1'}
              className="w-full px-gutter-md py-2.5 rounded bg-surface border border-outline hover:border-outline-strong font-mono text-mono-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none"
            />
          </label>

          {parsed && (
            <div className="rounded-md border border-outline bg-surface-canvas p-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <span className="font-title text-title-sm text-on-surface">
                  Preview (
                  {parsed.format === 'matrix'
                    ? 'Grid / Matrix'
                    : parsed.format === 'log'
                      ? 'Row Log'
                      : parsed.format === 'summary'
                        ? 'Meeting Count Summary'
                        : 'Unrecognized'}
                  )
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-primary-container text-on-primary-container font-label text-label-sm">
                  {parsed.format === 'summary'
                    ? `${parsed.summaryCounts.length} students · prior totals`
                    : `${parsed.records.length} records · ${parsed.uniqueStudents} students · ${parsed.uniqueDates} meetings`}
                </span>
              </div>

              {parsed.minDate && parsed.maxDate && (
                <p className="font-body text-body-sm text-on-surface-variant">
                  Date range: <span className="font-mono text-on-surface">{parsed.minDate}</span> to{' '}
                  <span className="font-mono text-on-surface">{parsed.maxDate}</span>
                </p>
              )}

              {parsed.warnings.map((w) => (
                <p key={w} className="font-body text-body-sm text-on-surface">
                  {w}
                </p>
              ))}

              {parsed.format === 'summary' && parsed.summaryCounts.length > 0 && (
                <div className="overflow-x-auto border border-outline rounded bg-surface">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-outline bg-surface-canvas">
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Roster Name</th>
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Full Name</th>
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Past Meetings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline">
                      {parsed.summaryCounts.slice(0, 6).map((sc) => (
                        <tr key={sc.memberKey}>
                          <td className="py-1.5 px-3 font-body text-body-sm text-on-surface">{sc.memberName}</td>
                          <td className="py-1.5 px-3 font-body text-body-sm text-on-surface-variant">{sc.fullName}</td>
                          <td className="py-1.5 px-3 font-mono text-mono-sm text-on-surface">{sc.pastMeetingsCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {parsed.records.length > 0 && (
                <div className="overflow-x-auto border border-outline rounded bg-surface">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-outline bg-surface-canvas">
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Date</th>
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Student</th>
                        <th className="py-2 px-3 font-label text-label-sm text-on-surface-variant">Tracked Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline">
                      {parsed.records.slice(0, 5).map((rec) => (
                        <tr key={`${rec.date}_${rec.memberKey}`}>
                          <td className="py-1.5 px-3 font-mono text-mono-sm text-on-surface">{rec.date}</td>
                          <td className="py-1.5 px-3 font-body text-body-sm text-on-surface">{rec.memberName}</td>
                          <td className="py-1.5 px-3 font-mono text-mono-sm text-on-surface-variant">
                            {rec.durationMinutes !== null ? `${rec.durationMinutes}m` : 'Present'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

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

        <footer className="px-gutter-lg py-gutter-md border-t border-outline flex items-center justify-end gap-gutter-sm bg-surface-canvas">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="px-gutter-md py-2 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-md"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || !hasImportableData}
            onClick={handleImport}
            className="inline-flex items-center gap-gutter-xs px-gutter-lg py-2 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-50"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              cloud_upload
            </span>
            <span>{importing ? 'Importing & Syncing...' : 'Import to Database & Sync Sheets'}</span>
          </button>
        </footer>
      </div>
    </dialog>
  );
}
