import type { AttendanceStatus } from '../types/attendance';

interface StatusBadgeProps {
  status: AttendanceStatus;
  compact?: boolean;
  labelOverride?: string;
}

export function StatusBadge({ status, compact = false, labelOverride }: StatusBadgeProps) {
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
