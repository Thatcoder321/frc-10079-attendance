import { useRef, useState } from 'react';

export type PinValidationStatus = 'idle' | 'checking' | 'valid' | 'invalid';

interface PinInputProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  status?: PinValidationStatus;
}

/**
 * Single accessible numeric input visually rendered across 6 Stitch monospace digit slots.
 * Avoids split-input keyboard/paste/screen-reader issues while matching the Stitch UI.
 */
export function PinInput({
  value,
  onChange,
  id = 'daily-pin-input',
  status = 'idle',
}: PinInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const clean = value.replace(/\D/g, '').slice(0, 6);
  const activeIndex = Math.min(clean.length, 5);

  return (
    <div className="flex flex-col items-center gap-gutter-sm">
      <div
        className="relative inline-flex items-center justify-center gap-1.5 sm:gap-gutter-sm cursor-text"
        onClick={() => inputRef.current?.focus()}
      >
        <label htmlFor={id} className="sr-only">
          6-digit daily PIN
        </label>
        <input
          ref={inputRef}
          id={id}
          name="dailyPin"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          enterKeyHint="done"
          maxLength={6}
          value={clean}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-text z-10"
        />

        {[0, 1, 2, 3, 4, 5].map((idx) => {
          const digit = clean[idx] || '';
          const isCurrent = focused && idx === activeIndex;

          let slotStyle = digit ? 'bg-surface border-outline-strong text-on-surface' : 'bg-surface border-outline text-on-surface-variant';
          if (status === 'valid' && clean.length === 6) {
            slotStyle = isCurrent
              ? 'bg-emerald-50 border-emerald-600 ring-2 ring-emerald-500/25 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-500 dark:ring-emerald-400/30 dark:text-emerald-200'
              : 'bg-emerald-50 border-emerald-600 text-emerald-800 dark:bg-emerald-950/60 dark:border-emerald-500 dark:text-emerald-200';
          } else if (status === 'invalid' && clean.length === 6) {
            slotStyle = isCurrent
              ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-500/20 text-rose-800 dark:bg-rose-950/60 dark:border-rose-500 dark:ring-rose-400/25 dark:text-rose-200'
              : 'bg-rose-50 border-rose-500 text-rose-800 dark:bg-rose-950/60 dark:border-rose-500 dark:text-rose-200';
          } else if (isCurrent) {
            slotStyle = 'bg-surface border-primary ring-2 ring-primary/20 text-on-surface';
          }

          return (
            <div
              key={idx}
              aria-hidden="true"
              className={`w-10 h-12 sm:w-11 sm:h-14 rounded border flex items-center justify-center font-mono text-mono-lg tabular-nums transition-colors duration-state-change ${slotStyle}`}
            >
              {digit || '•'}
            </div>
          );
        })}
      </div>
    </div>
  );
}
