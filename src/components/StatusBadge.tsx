import {
  formatTime,
  getAbsenceReportLabel,
  isTardyRecord,
  parseAbsenceClassification,
} from '../lib/dateUtils';
import type { AbsenceReportType, AttendanceStatus } from '../types/attendance';

interface StatusBadgeProps {
  status: AttendanceStatus;
  forceSignedOut?: boolean;
  lateCheckOutAt?: number | null;
  arrivedLate?: boolean;
  compact?: boolean;
  labelOverride?: string;
  endTimeLabel?: string;
  forceSignOutTimeLabel?: string;
}

export function StatusBadge({
  status,
  forceSignedOut = false,
  lateCheckOutAt = null,
  arrivedLate = false,
  compact = false,
  labelOverride,
  endTimeLabel = '5:30 PM',
  forceSignOutTimeLabel = '11:59 PM',
}: StatusBadgeProps) {
  const withLate = (base: string) => (arrivedLate ? `${base} · Late` : base);

  if (status === 'in') {
    const label = withLate(labelOverride || 'In Building');
    if (arrivedLate && !labelOverride) {
      return (
        <span
          role="status"
          title="Signed in late (tardy or reported absence)"
          className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 shrink-0"
        >
          <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
          <span className="font-label text-label-sm whitespace-nowrap">{label}</span>
        </span>
      );
    }

    return (
      <span
        role="status"
        className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-primary-container text-on-primary-container shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-primary dark:bg-blue-400" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">{label}</span>
      </span>
    );
  }

  if (status === 'left') {
    if (forceSignedOut) {
      const label = withLate(
        labelOverride || (compact ? 'No Sign-Out' : `No Sign-Out (${forceSignOutTimeLabel})`)
      );
      return (
        <span
          role="status"
          title={`Did not acknowledge sign-out — auto force signed out at ${forceSignOutTimeLabel} (counted hours capped at ${endTimeLabel})${
            arrivedLate ? '; arrived late' : ''
          }`}
          className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-rose-900 dark:bg-rose-950/60 dark:border-rose-700/70 dark:text-rose-200 shrink-0"
        >
          <span className="material-symbols-outlined text-[14px] text-rose-700 dark:text-rose-400" aria-hidden="true">
            warning
          </span>
          <span className="font-label text-label-sm whitespace-nowrap">{label}</span>
        </span>
      );
    }

    if (lateCheckOutAt) {
      const actualLabel = formatTime(lateCheckOutAt);
      const label = withLate(labelOverride || (compact ? 'Late Out' : `Late Out (${actualLabel})`));
      return (
        <span
          role="status"
          title={`Signed out at ${actualLabel} past ${endTimeLabel} (counted hours capped at ${endTimeLabel})${
            arrivedLate ? '; arrived late' : ''
          }`}
          className="inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 shrink-0"
        >
          <span className="material-symbols-outlined text-[14px] text-amber-700 dark:text-amber-400" aria-hidden="true">
            schedule
          </span>
          <span className="font-label text-label-sm whitespace-nowrap">{label}</span>
        </span>
      );
    }

    const label = withLate(labelOverride || (compact ? 'Left' : 'Left Building'));
    return (
      <span
        role="status"
        title={arrivedLate ? 'Signed in late (tardy or reported absence)' : undefined}
        className={
          arrivedLate
            ? 'inline-flex items-center gap-gutter-xs px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 shrink-0'
            : 'inline-flex items-center px-3 py-1 rounded-full bg-secondary text-on-secondary shrink-0'
        }
      >
        {arrivedLate && (
          <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
        )}
        <span className="font-label text-label-sm whitespace-nowrap">{label}</span>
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

export function AbsenceStatusBadge({
  reason,
  reportType,
}: {
  reason: string;
  reportType?: AbsenceReportType;
}) {
  if (isTardyRecord({ reportType })) {
    return null;
  }

  const { classification } = parseAbsenceClassification(reason);

  if (classification === 'unexcused') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-rose-50 border border-rose-300 text-rose-800 dark:bg-rose-950/60 dark:border-rose-700/70 dark:text-rose-200 shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-rose-600 dark:bg-rose-400" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">Unexcused</span>
      </span>
    );
  }

  if (classification === 'excused') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-700/70 dark:text-emerald-200 shrink-0"
      >
        <span className="w-2 h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" aria-hidden="true" />
        <span className="font-label text-label-sm whitespace-nowrap">Excused</span>
      </span>
    );
  }

  return <StatusBadge status="absent" labelOverride="Reported" />;
}

export function AbsenceTypeBadge({
  reportType,
  expectedArrivalTime,
}: {
  reportType?: AbsenceReportType;
  expectedArrivalTime?: string;
}) {
  if (isTardyRecord({ reportType })) {
    return (
      <span
        role="status"
        title={
          expectedArrivalTime
            ? `Tardy reported · Expected arrival around ${expectedArrivalTime}`
            : 'Tardy reported (arriving late)'
        }
        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 font-label text-label-sm shrink-0"
      >
        <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
          schedule
        </span>
        <span className="whitespace-nowrap">
          {getAbsenceReportLabel({ reportType, expectedArrivalTime })}
        </span>
      </span>
    );
  }

  return (
    <span
      role="status"
      className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline text-on-surface-variant font-label text-label-sm shrink-0 whitespace-nowrap"
    >
      Absence
    </span>
  );
}

export function LateArrivalBadge({ enteredAt }: { enteredAt: number | null }) {
  return (
    <span
      role="status"
      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:border-amber-700/70 dark:text-amber-200 font-label text-label-sm shrink-0"
    >
      <span className="w-2 h-2 rounded-full bg-amber-600 dark:bg-amber-400" aria-hidden="true" />
      <span className="whitespace-nowrap">
        Signed in late{enteredAt ? ` (${formatTime(enteredAt)})` : ''}
      </span>
    </span>
  );
}
