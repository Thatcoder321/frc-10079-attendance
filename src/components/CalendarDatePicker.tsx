import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import {
  formatPickerDateLabel,
  getLocalDateKey,
  getUpcomingMeetingDateKey,
  isMeetingDay,
  normalizeMeetingDays,
  shiftDateKey,
} from '../lib/dateUtils';
import type { MeetingSchedule } from '../types/attendance';

interface CalendarDatePickerProps {
  value: string;
  onChange: (dateKey: string) => void;
  id?: string;
  ariaLabel?: string;
  schedule?: MeetingSchedule;
  disableNonMeetingDays?: boolean;
  quickActions?: 'admin' | 'absence' | 'none';
  align?: 'left' | 'right';
  className?: string;
  renderTrigger?: (props: {
    ref: RefObject<HTMLButtonElement>;
    onClick: () => void;
    formattedDate: string;
    isOpen: boolean;
  }) => ReactNode;
}

interface CalendarDayCell {
  dateKey: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  weekday: number;
  isToday: boolean;
  isSelected: boolean;
  isMeeting: boolean;
  disabled: boolean;
  fullLabel: string;
}

const WEEKDAY_HEADERS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;
const POPOVER_WIDTH = 320;
const POPOVER_MAX_HEIGHT = 410;

function parseYearMonth(dateKey: string): { year: number; month: number } {
  const match = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    return {
      year: Number(match[1]),
      month: Math.max(0, Math.min(11, Number(match[2]) - 1)),
    };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

export function CalendarDatePicker({
  value,
  onChange,
  id,
  ariaLabel = 'Choose date',
  schedule,
  disableNonMeetingDays = false,
  quickActions = 'admin',
  align = 'left',
  className = '',
  renderTrigger,
}: CalendarDatePickerProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [viewState, setViewState] = useState(() => parseYearMonth(value));
  const [anchorPos, setAnchorPos] = useState<{ top: number; left: number } | null>(null);

  const computeAnchorPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || window.innerWidth < 640) {
      setAnchorPos(null);
      return;
    }

    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const rawLeft = align === 'right' ? rect.right - POPOVER_WIDTH : rect.left;
    const left = Math.max(
      margin,
      Math.min(rawLeft, window.innerWidth - POPOVER_WIDTH - margin)
    );

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    let top: number;
    if (spaceBelow >= POPOVER_MAX_HEIGHT || spaceBelow >= spaceAbove) {
      top = Math.min(rect.bottom + 8, window.innerHeight - POPOVER_MAX_HEIGHT - margin);
    } else {
      top = Math.max(margin, rect.top - POPOVER_MAX_HEIGHT - 8);
    }
    top = Math.max(margin, top);

    setAnchorPos({ top, left });
  }, [align]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setViewState(parseYearMonth(value));
      computeAnchorPosition();
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [computeAnchorPosition, isOpen, value]);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => computeAnchorPosition();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [computeAnchorPosition, isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setIsOpen(false);
    };

    // Safari backdrop-click fallback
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
  }, []);

  const todayKey = getLocalDateKey();
  const meetingDaysSet = useMemo(
    () => (schedule ? new Set(normalizeMeetingDays(schedule.meetingDays)) : null),
    [schedule]
  );

  const monthTitle = useMemo(() => {
    return new Date(viewState.year, viewState.month, 1, 12, 0, 0).toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
  }, [viewState.month, viewState.year]);

  const cells = useMemo<CalendarDayCell[]>(() => {
    const firstOfMonth = new Date(viewState.year, viewState.month, 1, 12, 0, 0);
    const firstWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewState.year, viewState.month + 1, 0, 12, 0, 0).getDate();
    const totalCells = firstWeekday + daysInMonth > 35 ? 42 : 35;

    const result: CalendarDayCell[] = [];
    for (let i = 0; i < totalCells; i++) {
      const dayOffset = i - firstWeekday + 1;
      const cellDate = new Date(viewState.year, viewState.month, dayOffset, 12, 0, 0);
      const dateKey = getLocalDateKey(cellDate);
      const weekday = cellDate.getDay();
      const inCurrentMonth = cellDate.getMonth() === viewState.month;
      const isMeeting = meetingDaysSet ? meetingDaysSet.has(weekday) : false;
      const disabled = Boolean(
        disableNonMeetingDays && schedule && !isMeetingDay(dateKey, schedule)
      );

      result.push({
        dateKey,
        dayNumber: cellDate.getDate(),
        inCurrentMonth,
        weekday,
        isToday: dateKey === todayKey,
        isSelected: dateKey === value,
        isMeeting,
        disabled,
        fullLabel: cellDate.toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
      });
    }
    return result;
  }, [disableNonMeetingDays, meetingDaysSet, schedule, todayKey, value, viewState.month, viewState.year]);

  const goPrevMonth = () => {
    setViewState((prev) =>
      prev.month === 0
        ? { year: prev.year - 1, month: 11 }
        : { year: prev.year, month: prev.month - 1 }
    );
  };

  const goNextMonth = () => {
    setViewState((prev) =>
      prev.month === 11
        ? { year: prev.year + 1, month: 0 }
        : { year: prev.year, month: prev.month + 1 }
    );
  };

  const selectDate = (dateKey: string) => {
    onChange(dateKey);
    dialogRef.current?.close();
  };

  const yesterdayKey = shiftDateKey(todayKey, -1);
  const upcomingMeetingKey = schedule
    ? getUpcomingMeetingDateKey(new Date(), schedule)
    : todayKey;

  const formattedDate = formatPickerDateLabel(value);

  const calendarDialog = createPortal(
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      style={
        anchorPos
          ? {
              margin: 0,
              top: `${anchorPos.top}px`,
              left: `${anchorPos.left}px`,
              bottom: 'auto',
              right: 'auto',
            }
          : undefined
      }
      className="calendar-popover-dialog m-auto w-[min(94vw,336px)] sm:w-[320px] rounded-lg bg-surface text-on-surface border border-outline shadow-xl p-0 overflow-hidden"
    >
      <div className="flex flex-col">
        {/* Month Header */}
        <header className="px-gutter-md py-3 border-b border-outline flex items-center justify-between gap-gutter-sm bg-surface-canvas">
          <button
            type="button"
            aria-label="Previous month"
            onClick={goPrevMonth}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              chevron_left
            </span>
          </button>

          <span className="font-title text-title-md text-on-surface">{monthTitle}</span>

          <button
            type="button"
            aria-label="Next month"
            onClick={goNextMonth}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              chevron_right
            </span>
          </button>
        </header>

        {/* Calendar Grid */}
        <div className="p-gutter-md flex flex-col gap-gutter-sm">
          <div className="grid grid-cols-7 gap-1 text-center">
            {WEEKDAY_HEADERS.map((label, idx) => {
              const isMeetingWeekday = meetingDaysSet ? meetingDaysSet.has(idx) : false;
              return (
                <span
                  key={label}
                  className={`py-1 font-label text-label-sm ${
                    isMeetingWeekday ? 'text-on-primary-container' : 'text-on-surface-variant'
                  }`}
                >
                  {label}
                </span>
              );
            })}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell) => {
              let buttonStyle =
                'text-on-surface hover:bg-surface-hover border border-transparent';

              if (cell.disabled) {
                buttonStyle =
                  'text-on-surface-variant/35 border border-transparent cursor-not-allowed';
              } else if (cell.isSelected) {
                buttonStyle =
                  'bg-primary text-on-primary border border-primary font-semibold';
              } else if (cell.isToday) {
                buttonStyle =
                  'bg-primary-container/50 text-on-primary-container border border-primary font-semibold hover:bg-primary-container';
              } else if (!cell.inCurrentMonth) {
                buttonStyle =
                  'text-on-surface-variant/50 hover:bg-surface-hover border border-transparent';
              }

              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  disabled={cell.disabled}
                  aria-label={cell.fullLabel}
                  aria-pressed={cell.isSelected}
                  onClick={() => selectDate(cell.dateKey)}
                  className={`h-9 rounded-md flex flex-col items-center justify-center relative transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${buttonStyle}`}
                >
                  <span className="font-mono text-mono-sm tabular-nums leading-none">
                    {cell.dayNumber}
                  </span>
                  {cell.isMeeting && (
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 w-1 h-1 rounded-full ${
                        cell.isSelected
                          ? 'bg-on-primary'
                          : cell.disabled
                            ? 'bg-on-surface-variant/30'
                            : 'bg-primary'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {schedule && (
            <div className="flex items-center justify-between pt-1 border-t border-outline">
              <span className="inline-flex items-center gap-1.5 font-body text-body-sm text-on-surface-variant">
                <span className="w-1.5 h-1.5 rounded-full bg-primary inline-block" aria-hidden="true" />
                <span>Scheduled meeting day</span>
              </span>
            </div>
          )}
        </div>

        {/* Footer Quick Actions */}
        <footer className="px-gutter-md py-2.5 border-t border-outline bg-surface-canvas flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            {quickActions === 'admin' && (
              <>
                <button
                  type="button"
                  onClick={() => selectDate(yesterdayKey)}
                  className="px-2.5 py-1 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change"
                >
                  Yesterday
                </button>
                <button
                  type="button"
                  onClick={() => selectDate(todayKey)}
                  className="px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container hover:opacity-90 font-label text-label-sm transition-opacity duration-state-change"
                >
                  Today
                </button>
              </>
            )}

            {quickActions === 'absence' && (
              <button
                type="button"
                onClick={() => selectDate(upcomingMeetingKey)}
                className="px-2.5 py-1 rounded-full bg-primary-container text-on-primary-container hover:opacity-90 font-label text-label-sm transition-opacity duration-state-change"
              >
                {upcomingMeetingKey === todayKey ? 'Today' : 'Next Meeting'}
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="px-2.5 py-1 rounded-full text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change"
          >
            Close
          </button>
        </footer>
      </div>
    </dialog>,
    document.body
  );

  return (
    <>
      {renderTrigger ? (
        renderTrigger({
          ref: triggerRef,
          onClick: () => setIsOpen(true),
          formattedDate,
          isOpen,
        })
      ) : (
        <button
          ref={triggerRef}
          id={id}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-label={ariaLabel}
          onClick={() => setIsOpen(true)}
          className={`w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-left flex items-center justify-between gap-gutter-sm focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-colors duration-state-change ${className}`}
        >
          <span className="font-mono text-mono-md tabular-nums text-on-surface truncate">
            {formattedDate}
          </span>
          <span
            className="material-symbols-outlined text-[20px] text-on-surface-variant shrink-0"
            aria-hidden="true"
          >
            calendar_today
          </span>
        </button>
      )}
      {calendarDialog}
    </>
  );
}
