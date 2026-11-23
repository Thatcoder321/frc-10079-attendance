import { useRef, useState } from 'react';

interface PinInputProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
}

/**
 * Single accessible numeric input visually rendered across 6 Stitch monospace digit slots.
 * Avoids split-input keyboard/paste/screen-reader issues while matching the Stitch UI.
 */
export function PinInput({ value, onChange, id = 'daily-pin-input' }: PinInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const clean = value.replace(/\D/g, '').slice(0, 6);
  const activeIndex = Math.min(clean.length, 5);

  return (
    <div className="flex flex-col items-center gap-gutter-sm">
      <div
        className="relative inline-flex items-center justify-center gap-gutter-sm cursor-text"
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
          const borderClass = isCurrent
            ? 'border-primary ring-2 ring-primary/20'
            : digit
              ? 'border-outline-strong'
              : 'border-outline';

          return (
            <div
              key={idx}
              aria-hidden="true"
              className={`w-11 h-14 rounded bg-surface border flex items-center justify-center font-mono text-mono-lg tabular-nums transition-colors duration-state-change ${borderClass} ${
                digit ? 'text-on-surface' : 'text-on-surface-variant'
              }`}
            >
              {digit || '•'}
            </div>
          );
        })}
      </div>
    </div>
  );
}
