import { PRE_WEBSITE_RANGE_LABEL, type PreWebsiteSession } from '../data/preWebsiteAttendance';
import { formatDisplayDate, formatTimeHHMM } from '../lib/dateUtils';
import { formatMinutesLabel } from '../lib/memberStats';

interface PreWebsiteHoursDetailsProps {
  sessions: PreWebsiteSession[];
  totalMinutes: number;
  variant?: 'card' | 'embedded';
}

export function PreWebsiteHoursDetails({
  sessions,
  totalMinutes,
  variant = 'card',
}: PreWebsiteHoursDetailsProps) {
  if (sessions.length === 0) return null;

  const containerClass =
    variant === 'embedded'
      ? 'bg-surface-canvas border border-outline rounded-md overflow-hidden group'
      : 'bg-surface border border-outline rounded-lg overflow-hidden group';

  return (
    <details className={containerClass}>
      <summary className="p-gutter-md sm:p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none hover:bg-surface-canvas/60 transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <div className="flex items-center gap-gutter-xs flex-wrap">
          <span
            className="material-symbols-outlined text-[22px] text-on-surface-variant transition-transform duration-150 group-open:rotate-90 shrink-0"
            aria-hidden="true"
          >
            chevron_right
          </span>
          <span className="font-title text-title-md text-on-surface">
            Prior Paper Sign-In Hours ({PRE_WEBSITE_RANGE_LABEL})
          </span>
          <span className="px-2.5 py-0.5 rounded-full bg-surface-canvas border border-outline font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {sessions.length} {sessions.length === 1 ? 'meeting' : 'meetings'} ·{' '}
            {formatMinutesLabel(totalMinutes)}
          </span>
        </div>
        <span className="font-body text-body-sm text-on-surface-variant">
          {sessions.some((s) => s.checkOutInferred)
            ? '* Check-outs capped/defaulted at 5:30 PM'
            : 'Transcribed from sign-in sheets'}
        </span>
      </summary>

      <div className="border-t border-outline overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-outline bg-surface-canvas/50">
              <th className="py-2.5 px-gutter-md font-label text-label-sm text-on-surface-variant">
                Date
              </th>
              <th className="py-2.5 px-gutter-md font-label text-label-sm text-on-surface-variant">
                Check In
              </th>
              <th className="py-2.5 px-gutter-md font-label text-label-sm text-on-surface-variant">
                Check Out
              </th>
              <th className="py-2.5 px-gutter-md font-label text-label-sm text-on-surface-variant">
                Duration
              </th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((session) => (
              <tr
                key={`${session.memberKey}-${session.date}`}
                className="border-b border-outline last:border-b-0 hover:bg-surface-canvas/50"
              >
                <td className="py-2.5 px-gutter-md font-body text-body-md text-on-surface whitespace-nowrap">
                  {formatDisplayDate(session.date)}
                </td>
                <td className="py-2.5 px-gutter-md font-mono text-mono-md tabular-nums text-on-surface-variant whitespace-nowrap">
                  {formatTimeHHMM(session.checkInTime)}
                </td>
                <td className="py-2.5 px-gutter-md font-mono text-mono-md tabular-nums text-on-surface-variant whitespace-nowrap">
                  {formatTimeHHMM(session.checkOutTime)}
                  {session.checkOutInferred ? ' *' : ''}
                </td>
                <td className="py-2.5 px-gutter-md font-mono text-mono-md tabular-nums font-medium text-on-surface whitespace-nowrap">
                  {formatMinutesLabel(session.minutes)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
