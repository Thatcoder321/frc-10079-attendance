import { parseAbsenceClassification } from '../lib/dateUtils';
import type { AttendanceStatus } from '../types/attendance';

interface StatusBadgeProps {
  status: AttendanceStatus;
  forceSignedOut?: boolean;
  compact?: boolean;
  labelOverride?: string;
  endTimeLabel?: string;
  forceSignOutTimeLabel?: string;
}

export function StatusBadge({
  status,
  forceSignedOut = false,
  compact = false,
  labelOverride,
  endTimeLabel = '5:30 PM',
  forceSignOutTimeLabel = '6:00 PM',
}: StatusBadgeProps) {
  if (status === 'in') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-primary-container text-on-primary-container shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-primary" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">
          {labelOverride || 'In Building'}
        </span>
      </span>
    );
  }

  if (status === 'left') {
    if (forceSignedOut) {
      return (
        <span
          role="status"
          title={`Automatically force signed out at ${forceSignOutTimeLabel} (time capped at ${endTimeLabel})`}
          className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-secondary text-on-secondary shrink-0"
        >
          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
            schedule
          </span>
          <span className="font-label text-label-sm whitespace-nowrap">
            {labelOverride || 'Force Signed Out'}
          </span>
        </span>
      );
    }

    return (
      <span
        role="status"
        className="inline-flex items-center px-3 py-1 rounded-full bg-secondary text-on-secondary shrink-0"
      >
        <span className="font-label text-label-sm whitespace-nowrap">
          {labelOverride || (compact ? 'Left' : 'Left Building')}
        </span>
      </span>
    );
  }

  if (status === 'absent') {
    return (
      <span
        role="status"
        className="inline-flex items-center px-3 py-1 rounded-full bg-surface text-on-surface border border-outline-strong shrink-0"
      >
        <span className="font-label text-label-sm whitespace-nowrap">
          {labelOverride || (compact ? 'Absent' : 'Absence Reported')}
        </span>
      </span>
    );
  }

  return (
    <span
      role="status"
      className="inline-flex items-center px-3 py-1 rounded-full bg-surface text-on-surface-variant border border-outline shrink-0"
    >
      <span className="font-label text-label-sm whitespace-nowrap">
        {labelOverride || 'Not Checked In'}
      </span>
    </span>
  );
}

export function AbsenceStatusBadge({ reason }: { reason: string }) {
  const { classification } = parseAbsenceClassification(reason);

  if (classification === 'unexcused') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-rose-800 shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-rose-600" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">Unexcused</span>
      </span>
    );
  }

  if (classification === 'excused') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">Excused</span>
      </span>
    );
  }

  return <StatusBadge status="absent" labelOverride="Reported" />;
}
