import { useState } from 'react';
import { excuseAbsence, revertAbsenceExcuse } from '../lib/attendanceService';
import { isTardyRecord, parseAbsenceClassification } from '../lib/dateUtils';
import type { AbsenceRecord } from '../types/attendance';

interface AbsenceExcuseButtonProps {
  absence: AbsenceRecord;
  adminEmail?: string;
}

export function AbsenceExcuseButton({
  absence,
  adminEmail = 'Admin',
}: AbsenceExcuseButtonProps) {
  const [pending, setPending] = useState(false);
  const { classification } = parseAbsenceClassification(absence.reason);
  const noticeWord = isTardyRecord(absence) ? 'tardy' : 'absence';

  if (classification !== 'excused') {
    return (
      <button
        type="button"
        disabled={pending}
        aria-label={`Excuse ${noticeWord} on ${absence.date} for ${absence.memberName}`}
        onClick={async () => {
          setPending(true);
          try {
            await excuseAbsence(absence, adminEmail);
          } finally {
            setPending(false);
          }
        }}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 hover:border-emerald-400 text-emerald-800 font-label text-label-sm transition-colors duration-state-change shrink-0 disabled:opacity-50"
      >
        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
          check_circle
        </span>
        <span>{pending ? 'Saving...' : 'Excuse'}</span>
      </button>
    );
  }

  if (absence.previousReason) {
    return (
      <button
        type="button"
        disabled={pending}
        title={
          absence.excusedBy
            ? `Excused by ${absence.excusedBy}. Click to revert to original status.`
            : 'Click to revert to original status.'
        }
        aria-label={`Revert excused status on ${absence.date} for ${absence.memberName}`}
        onClick={async () => {
          setPending(true);
          try {
            await revertAbsenceExcuse(absence);
          } finally {
            setPending(false);
          }
        }}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-outline hover:border-outline-strong text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change shrink-0 disabled:opacity-50"
      >
        <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
          undo
        </span>
        <span>{pending ? 'Saving...' : 'Revert'}</span>
      </button>
    );
  }

  return null;
}
