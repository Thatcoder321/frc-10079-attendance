import { useId } from 'react';
import type { CompetitionEligibilityProgress } from '../lib/memberStats';

interface CompetitionEligibilityCardProps {
  eligibility: CompetitionEligibilityProgress;
  memberName?: string;
  viewer?: 'member' | 'admin';
  surface?: 'card' | 'canvas';
}

export function CompetitionEligibilityCard({
  eligibility,
  memberName,
  viewer = 'member',
  surface = 'card',
}: CompetitionEligibilityCardProps) {
  const headingId = useId();
  const {
    totalMeetings,
    requiredMeetings,
    requiredPercent,
    attendedCount,
    onSiteAttendedCount,
    excusedAbsenceCount,
    heldMeetingsCount,
    remainingMeetingsCount,
    seasonPercent,
    pacePercent,
    meetingsNeededForCut,
    maxPossibleAttended,
    maxPossiblePercent,
    requirementMet,
    canStillMakeCut,
    windowEnded,
  } = eligibility;

  const isMemberView = viewer === 'member';
  const subjectName = memberName?.trim() || 'This member';
  const pluralMeetings = (n: number) => (n === 1 ? 'meeting' : 'meetings');
  const pluralExcused = (n: number) => (n === 1 ? 'excused absence' : 'excused absences');
  const creditedBreakdown = `${onSiteAttendedCount} attended + ${excusedAbsenceCount} ${pluralExcused(excusedAbsenceCount)}`;

  const statusBadge = requirementMet
    ? {
        label: '50% Minimum Met',
        icon: 'check_circle',
        className:
          'bg-emerald-50 border border-emerald-300 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-700/70 dark:text-emerald-200',
      }
    : canStillMakeCut
      ? {
          label:
            pacePercent !== null && pacePercent >= requiredPercent
              ? `On Track · ${remainingMeetingsCount} Left`
              : `Still in Reach · ${remainingMeetingsCount} Left`,
          icon: 'schedule',
          className: 'bg-primary-container border border-primary/30 text-on-primary-container',
        }
      : {
          label: 'Below 50% Minimum',
          icon: 'info',
          className:
            'bg-rose-50 border border-rose-300 text-rose-800 dark:bg-rose-950/60 dark:border-rose-700/70 dark:text-rose-200',
        };

  const attendedBarClass = requirementMet
    ? 'bg-emerald-600 dark:bg-emerald-500'
    : canStillMakeCut
      ? 'bg-primary'
      : 'bg-rose-600 dark:bg-rose-500';

  const potentialBarClass = requirementMet
    ? 'bg-emerald-500/20 dark:bg-emerald-400/25'
    : canStillMakeCut
      ? 'bg-primary/20'
      : 'bg-rose-500/15 dark:bg-rose-400/20';

  let reassuranceText: string;
  let calloutStyle: string;
  let calloutIcon: string;

  if (requirementMet) {
    calloutStyle =
      'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/55 dark:border-emerald-700/70 dark:text-emerald-200';
    calloutIcon = 'check_circle';
    const metDetails =
      excusedAbsenceCount > 0
        ? `${attendedCount} of ${totalMeetings} meetings counted — ${creditedBreakdown}, ${seasonPercent}%`
        : `${attendedCount} of ${totalMeetings} meetings attended, ${seasonPercent}%`;
    const baseText = isMemberView
      ? `You’ve met the ${requiredPercent}% competition minimum (${metDetails}).`
      : `${subjectName} has met the ${requiredPercent}% competition minimum (${metDetails}).`;
    reassuranceText =
      remainingMeetingsCount > 0
        ? `${baseText} ${remainingMeetingsCount} ${
            remainingMeetingsCount === 1 ? 'meeting remains' : 'meetings remain'
          } through Feb 13 (up to ${maxPossibleAttended}/${totalMeetings} · ${maxPossiblePercent}% possible).`
        : `${baseText} The Dec 1 – Feb 13 window is complete.`;
  } else if (canStillMakeCut) {
    calloutStyle = 'bg-primary-container/60 border-primary/30 text-on-primary-container';
    calloutIcon = 'info';
    if (heldMeetingsCount === 0) {
      reassuranceText = isMemberView
        ? `Your number is at 0% only because no Dec 1 – Feb 13 meetings have been logged yet. All ${remainingMeetingsCount} meetings are still ahead, and attending ${requiredMeetings} meets the ${requiredPercent}% competition minimum.`
        : `Percentage is at 0% because no Dec 1 – Feb 13 meetings have been logged yet. All ${remainingMeetingsCount} meetings are still ahead, and ${requiredMeetings} are needed for the ${requiredPercent}% competition minimum.`;
    } else {
      const lowPrefix =
        seasonPercent < 35
          ? `A low percentage right now (${seasonPercent}%) doesn’t mean ${
              isMemberView ? 'you' : subjectName
            } won’t make the cut`
          : `Being under ${requiredPercent}% right now (${seasonPercent}%) doesn’t mean ${
              isMemberView ? 'you' : subjectName
            } won’t make the cut`;
      reassuranceText = `${lowPrefix}, since only ${heldMeetingsCount} of ${totalMeetings} meetings have happened so far. With ${remainingMeetingsCount} ${pluralMeetings(
        remainingMeetingsCount
      )} still to come through Feb 13, attending ${meetingsNeededForCut} of the next ${remainingMeetingsCount} reaches the ${requiredPercent}% requirement (up to ${maxPossibleAttended}/${totalMeetings} · ${maxPossiblePercent}% possible).`;
    }
  } else {
    calloutStyle =
      'bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-950/55 dark:border-rose-700/70 dark:text-rose-200';
    calloutIcon = 'info';
    const progressSummary =
      excusedAbsenceCount > 0
        ? `${attendedCount} of ${totalMeetings} meetings counted (${creditedBreakdown}, ${seasonPercent}%)`
        : `${attendedCount} of ${totalMeetings} meetings attended (${seasonPercent}%)`;
    reassuranceText =
      remainingMeetingsCount > 0 && !windowEnded
        ? `${isMemberView ? 'You have' : `${subjectName} has`} ${
            excusedAbsenceCount > 0 ? progressSummary : `attended ${attendedCount} of ${totalMeetings} meetings (${seasonPercent}%)`
          }. With ${remainingMeetingsCount} ${pluralMeetings(
            remainingMeetingsCount
          )} left through Feb 13, the maximum possible is ${maxPossibleAttended}/${totalMeetings} (${maxPossiblePercent}%), which is below the ${requiredMeetings}-meeting (${requiredPercent}%) requirement.`
        : `The Dec 1 – Feb 13 window ended with ${progressSummary}, short of the ${requiredMeetings}-meeting (${requiredPercent}%) competition minimum.`;
  }

  const containerClass =
    surface === 'canvas'
      ? 'bg-surface-canvas border border-outline rounded-md p-gutter-md flex flex-col gap-gutter-md'
      : 'bg-surface border border-outline rounded-lg p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md';

  const tileClass =
    surface === 'canvas'
      ? 'bg-surface border border-outline rounded-md p-gutter-sm sm:p-gutter-md flex flex-col gap-0.5'
      : 'bg-surface-canvas border border-outline rounded-md p-gutter-sm sm:p-gutter-md flex flex-col gap-0.5';

  const trackBgClass = surface === 'canvas' ? 'bg-surface' : 'bg-surface-canvas';

  return (
    <section aria-labelledby={headingId} className={containerClass}>
      <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-gutter-xs">
            <span className="material-symbols-outlined text-[20px] text-primary shrink-0" aria-hidden="true">
              emoji_events
            </span>
            <h3 id={headingId} className="font-title text-title-md text-on-surface">
              Competition Requirement · Dec 1 – Feb 13
            </h3>
          </div>
          <p className="font-body text-body-sm text-on-surface-variant">
            {requiredPercent}% minimum attendance ({requiredMeetings} of {totalMeetings} meetings) required to attend competitions. Excused absences count toward this {totalMeetings}-meeting goal without adding meeting time.
          </p>
        </div>

        <span
          role="status"
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-label text-label-sm shrink-0 ${statusBadge.className}`}
        >
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            {statusBadge.icon}
          </span>
          <span className="whitespace-nowrap">{statusBadge.label}</span>
        </span>
      </div>

      {/* Progress Bar Toward 24 Meetings with 50% Cut Marker */}
      <div className="flex flex-col gap-gutter-xs">
        <div className="flex flex-wrap items-baseline justify-between gap-gutter-sm">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-headline-md tabular-nums text-on-surface">
              {attendedCount}{' '}
              <span className="font-mono text-title-md text-on-surface-variant font-normal">
                / {totalMeetings} meetings
              </span>
            </span>
            <span className="px-2 py-0.5 rounded-full bg-primary-container text-on-primary-container font-mono text-mono-sm tabular-nums">
              {seasonPercent}% of season
            </span>
          </div>

          <span className="font-label text-label-md text-on-surface">
            {requirementMet
              ? `${attendedCount} / ${requiredMeetings} required (Met)`
              : `${attendedCount} / ${requiredMeetings} required · ${meetingsNeededForCut} more needed`}
          </span>
        </div>

        <div className="relative pt-1 pb-1">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={totalMeetings}
            aria-valuenow={Math.min(totalMeetings, attendedCount)}
            aria-valuetext={
              excusedAbsenceCount > 0
                ? `${attendedCount} of ${totalMeetings} meetings counted (${onSiteAttendedCount} attended + ${excusedAbsenceCount} excused, ${seasonPercent}%), ${requiredMeetings} needed for ${requiredPercent}% minimum, ${remainingMeetingsCount} meetings remaining`
                : `${attendedCount} of ${totalMeetings} meetings attended (${seasonPercent}%), ${requiredMeetings} needed for ${requiredPercent}% minimum, ${remainingMeetingsCount} meetings remaining`
            }
            aria-label="Competition attendance progress across 24 meetings"
            className={`relative w-full h-3.5 rounded-full border border-outline overflow-hidden ${trackBgClass}`}
          >
            {remainingMeetingsCount > 0 && (
              <div
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 rounded-full transition-all duration-300 ${potentialBarClass}`}
                style={{ width: `${maxPossiblePercent}%` }}
              />
            )}
            <div
              aria-hidden="true"
              className={`relative h-full rounded-full transition-all duration-300 ${attendedBarClass}`}
              style={{ width: `${seasonPercent}%` }}
            />
            <div
              aria-hidden="true"
              title="50% minimum requirement (12 meetings)"
              className="absolute inset-y-0 w-0.5 bg-on-surface/80"
              style={{ left: `${requiredPercent}%` }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono text-on-surface-variant">
          <span>0</span>
          <span className="font-medium text-on-surface">
            {requiredPercent}% min ({requiredMeetings})
          </span>
          <span>{totalMeetings}</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-1 pt-0.5 font-body text-body-sm text-on-surface-variant">
          <span className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-sm ${attendedBarClass}`} aria-hidden="true" />
            <span>
              {excusedAbsenceCount > 0
                ? `Counted (${attendedCount}: ${onSiteAttendedCount} attended + ${excusedAbsenceCount} excused)`
                : `Attended (${attendedCount})`}
            </span>
          </span>
          {remainingMeetingsCount > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2.5 h-2.5 rounded-sm border ${
                  requirementMet
                    ? 'border-emerald-500/40 dark:border-emerald-400/50'
                    : canStillMakeCut
                      ? 'border-primary/40'
                      : 'border-rose-500/40 dark:border-rose-400/50'
                } ${potentialBarClass}`}
                aria-hidden="true"
              />
              <span>
                Potential with {remainingMeetingsCount} upcoming (up to {maxPossibleAttended}/{totalMeetings} · {maxPossiblePercent}%)
              </span>
            </span>
          )}
        </div>
      </div>

      {/* 3 Breakdown Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
        <div className={tileClass}>
          <span className="font-label text-label-sm text-on-surface-variant">
            {excusedAbsenceCount > 0 ? 'Counted So Far' : 'Attended So Far'}
          </span>
          <span className="font-mono text-title-lg tabular-nums text-on-surface">
            {attendedCount} / {totalMeetings}{' '}
            <span className="text-body-sm font-normal text-on-surface-variant">({seasonPercent}%)</span>
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            {heldMeetingsCount > 0 && pacePercent !== null
              ? excusedAbsenceCount > 0
                ? `${onSiteAttendedCount} attended + ${excusedAbsenceCount} excused · ${pacePercent}% of ${heldMeetingsCount} held`
                : `${pacePercent}% of ${heldMeetingsCount} held so far`
              : 'No meetings logged yet'}
          </span>
        </div>

        <div className={tileClass}>
          <span className="font-label text-label-sm text-on-surface-variant">
            {requiredPercent}% Minimum Cut
          </span>
          <span className="font-mono text-title-lg tabular-nums text-on-surface">
            {requiredMeetings} meetings
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            {requirementMet
              ? `Met (+${attendedCount - requiredMeetings} buffer)`
              : `${meetingsNeededForCut} more ${pluralMeetings(meetingsNeededForCut)} needed`}
          </span>
        </div>

        <div className={tileClass}>
          <span className="font-label text-label-sm text-on-surface-variant">
            Meetings Still to Come
          </span>
          <span className="font-mono text-title-lg tabular-nums text-on-surface">
            {remainingMeetingsCount} left
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            {remainingMeetingsCount > 0
              ? `Max possible: ${maxPossibleAttended}/${totalMeetings} (${maxPossiblePercent}%)`
              : 'Window ended Feb 13'}
          </span>
        </div>
      </div>

      {/* Reassurance / Context Banner */}
      <div
        role="note"
        className={`rounded-md border px-gutter-md py-2.5 flex items-start gap-gutter-xs ${calloutStyle}`}
      >
        <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5" aria-hidden="true">
          {calloutIcon}
        </span>
        <p className="font-body text-body-sm text-pretty">{reassuranceText}</p>
      </div>
    </section>
  );
}
