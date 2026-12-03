import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatTimeHHMM, parseTimeHHMM } from '../lib/dateUtils';
import { useAnchoredDialog } from '../lib/useAnchoredDialog';

interface TimePickerProps {
  value: string; // "HH:MM" or ""
  onChange: (hhmm: string) => void;
  id?: string;
  ariaLabel?: string;
  placeholder?: string;
  defaultPickerTime?: string; // fallback "HH:MM" when value is empty
  allowClear?: boolean;
  align?: 'left' | 'right';
  className?: string;
}

type Meridiem = 'AM' | 'PM';

const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;
const MINUTES = Array.from({ length: 60 }, (_, i) => i);
const QUICK_MINUTES = [0, 15, 30, 45] as const;
const POPOVER_WIDTH = 296;
const POPOVER_MAX_HEIGHT = 390;

function to12HourParts(hhmm: string, fallback: string): {
  hour12: number;
  minute: number;
  period: Meridiem;
} {
  const source = /^\d{1,2}:\d{2}$/.test(hhmm.trim()) ? hhmm : fallback;
  const { hours, minutes } = parseTimeHHMM(source, 15, 15);
  const period: Meridiem = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  return { hour12, minute: minutes, period };
}

function to24HourString(hour12: number, minute: number, period: Meridiem): string {
  const hours24 =
    period === 'AM'
      ? hour12 === 12
        ? 0
        : hour12
      : hour12 === 12
        ? 12
        : hour12 + 12;
  return `${String(hours24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function TimePicker({
  value,
  onChange,
  id,
  ariaLabel = 'Choose time',
  placeholder = 'Select time',
  defaultPickerTime = '15:15',
  allowClear = false,
  align = 'left',
  className = '',
}: TimePickerProps) {
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);

  const [draft, setDraft] = useState(() => to12HourParts(value, defaultPickerTime));

  const { triggerRef, dialogRef, isOpen, openDialog, closeDialog, anchorStyle } =
    useAnchoredDialog({
      popoverWidth: POPOVER_WIDTH,
      popoverMaxHeight: POPOVER_MAX_HEIGHT,
      align,
      onOpen: () => {
        setDraft(to12HourParts(value, defaultPickerTime));
      },
    });

  useEffect(() => {
    if (!isOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const selectedHour = hourListRef.current?.querySelector('[data-selected="true"]');
      const selectedMinute = minuteListRef.current?.querySelector('[data-selected="true"]');
      selectedHour?.scrollIntoView({ block: 'center' });
      selectedMinute?.scrollIntoView({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  const draftHHMM = useMemo(
    () => to24HourString(draft.hour12, draft.minute, draft.period),
    [draft.hour12, draft.minute, draft.period]
  );

  const updateDraft = (next: Partial<typeof draft>) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    onChange(to24HourString(merged.hour12, merged.minute, merged.period));
  };

  const handleSetNow = () => {
    const now = new Date();
    const nowHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setDraft(to12HourParts(nowHHMM, defaultPickerTime));
    onChange(nowHHMM);
    closeDialog();
  };

  const handleDone = () => {
    if (!value) {
      onChange(draftHHMM);
    }
    closeDialog();
  };

  const hasValidValue = /^\d{1,2}:\d{2}$/.test(value.trim());
  const displayLabel = hasValidValue ? formatTimeHHMM(value) : placeholder;

  const dialog = createPortal(
    <dialog
      ref={dialogRef}
      aria-label={ariaLabel}
      style={anchorStyle}
      className="calendar-popover-dialog m-auto w-[min(94vw,308px)] sm:w-[296px] rounded-lg bg-surface text-on-surface border border-outline shadow-xl p-0 overflow-hidden"
    >
      <div className="flex flex-col">
        {/* Header Preview + AM/PM Switch */}
        <header className="px-gutter-md py-3 border-b border-outline bg-surface-canvas flex items-center justify-between gap-gutter-sm">
          <div className="flex flex-col">
            <span className="font-label text-label-sm text-on-surface-variant">Selected Time</span>
            <span className="font-mono text-title-lg tabular-nums text-on-surface">
              {formatTimeHHMM(draftHHMM)}
            </span>
          </div>

          <div
            role="group"
            aria-label="AM or PM"
            className="inline-flex p-0.5 rounded-full bg-surface border border-outline"
          >
            {(['AM', 'PM'] as const).map((period) => {
              const active = draft.period === period;
              return (
                <button
                  key={period}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateDraft({ period })}
                  className={`px-3 py-1 rounded-full font-label text-label-sm transition-colors duration-state-change ${
                    active
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {period}
                </button>
              );
            })}
          </div>
        </header>

        {/* Hour & Minute Columns */}
        <div className="p-gutter-md flex flex-col gap-gutter-sm">
          <div className="grid grid-cols-2 gap-gutter-sm">
            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant text-center">
                Hour
              </span>
              <div
                ref={hourListRef}
                role="listbox"
                aria-label="Hour"
                className="h-44 overflow-y-auto rounded-md border border-outline bg-surface divide-y divide-outline/50 p-1 flex flex-col gap-0.5"
              >
                {HOURS_12.map((hr) => {
                  const active = draft.hour12 === hr;
                  return (
                    <button
                      key={hr}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-selected={active ? 'true' : undefined}
                      onClick={() => updateDraft({ hour12: hr })}
                      className={`w-full py-1.5 rounded font-mono text-mono-md tabular-nums transition-colors duration-state-change ${
                        active
                          ? 'bg-primary text-on-primary font-semibold'
                          : 'text-on-surface hover:bg-surface-hover'
                      }`}
                    >
                      {hr}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant text-center">
                Minute
              </span>
              <div
                ref={minuteListRef}
                role="listbox"
                aria-label="Minute"
                className="h-44 overflow-y-auto rounded-md border border-outline bg-surface divide-y divide-outline/50 p-1 flex flex-col gap-0.5"
              >
                {MINUTES.map((min) => {
                  const active = draft.minute === min;
                  return (
                    <button
                      key={min}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-selected={active ? 'true' : undefined}
                      onClick={() => updateDraft({ minute: min })}
                      className={`w-full py-1.5 rounded font-mono text-mono-md tabular-nums transition-colors duration-state-change ${
                        active
                          ? 'bg-primary text-on-primary font-semibold'
                          : 'text-on-surface hover:bg-surface-hover'
                      }`}
                    >
                      :{String(min).padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Quick Minute Chips */}
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {QUICK_MINUTES.map((min) => {
              const active = draft.minute === min;
              return (
                <button
                  key={min}
                  type="button"
                  onClick={() => updateDraft({ minute: min })}
                  className={`py-1 rounded-full font-mono text-mono-sm border transition-colors duration-state-change ${
                    active
                      ? 'bg-primary-container border-primary text-on-primary-container font-semibold'
                      : 'bg-surface-canvas border-outline text-on-surface-variant hover:border-outline-strong hover:text-on-surface'
                  }`}
                >
                  :{String(min).padStart(2, '0')}
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <footer className="px-gutter-md py-2.5 border-t border-outline bg-surface-canvas flex items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <button
              type="button"
              onClick={handleSetNow}
              className="px-2.5 py-1 rounded-full bg-surface text-on-surface border border-outline hover:border-outline-strong font-label text-label-sm transition-colors duration-state-change"
            >
              Now
            </button>
            {allowClear && hasValidValue && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  closeDialog();
                }}
                className="px-2.5 py-1 rounded-full text-on-surface-variant hover:text-on-surface font-label text-label-sm transition-colors duration-state-change"
              >
                Clear
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleDone}
            className="px-3.5 py-1 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-sm transition-colors duration-state-change"
          >
            Done
          </button>
        </footer>
      </div>
    </dialog>,
    document.body
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={openDialog}
        className={`w-full px-3 py-2.5 rounded bg-surface border border-outline hover:border-outline-strong text-left flex items-center justify-between gap-gutter-sm focus-visible:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 transition-colors duration-state-change ${className}`}
      >
        <span
          className={`font-mono text-mono-md tabular-nums truncate ${
            hasValidValue ? 'text-on-surface' : 'text-on-surface-variant'
          }`}
        >
          {displayLabel}
        </span>
        <span
          className="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0"
          aria-hidden="true"
        >
          schedule
        </span>
      </button>
      {dialog}
    </>
  );
}
