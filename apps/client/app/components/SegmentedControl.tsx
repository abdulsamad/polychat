import { useRef, type KeyboardEvent } from 'react';

import { cn } from '@/utils';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  /** Read aloud in place of the label when the label alone is unclear. */
  ariaLabel?: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Shows the choice but locks it. */
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  /** Narrower options, to fit beside a label. */
  isCompact?: boolean;
  className?: string;
}

/**
 * A row of mutually exclusive options, as a radio group. The selected pill is a second copy of
 * the options, clipped to the chosen one, so its background and text move as one instead of two
 * colors crossfading.
 */
const SegmentedControl = <T extends string | number>({
  options,
  value,
  onChange,
  disabled = false,
  labelledBy,
  describedBy,
  isCompact = false,
  className,
}: SegmentedControlProps<T>) => {
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // A value outside the options selects none, and Tab lands on the first.
  const selected = options.findIndex((option) => option.value === value);
  const index = Math.max(0, selected);
  const step = 100 / options.length;
  const clipPath = `inset(0 ${100 - (index + 1) * step}% 0 ${index * step}% round 0.375rem)`;
  const columns = { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` };

  // Arrow keys move the choice, Home and End jump to the ends.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const last = options.length - 1;
    const targets: Record<string, number> = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowUp: Math.max(0, index - 1),
      ArrowRight: Math.min(last, index + 1),
      ArrowDown: Math.min(last, index + 1),
      Home: 0,
      End: last,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onChange(options[next].value);
    optionRefs.current[next]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      onKeyDown={onKeyDown}
      style={columns}
      className={cn(
        'relative grid rounded-lg border border-border/60 bg-muted p-0.5 transition-opacity duration-200 ease-[var(--ease-out)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
        disabled && 'opacity-60',
        className
      )}>
      {options.map((option, optionIndex) => (
        <button
          key={String(option.value)}
          ref={(element) => {
            optionRefs.current[optionIndex] = element;
          }}
          type="button"
          role="radio"
          aria-checked={optionIndex === selected}
          aria-label={option.ariaLabel}
          tabIndex={optionIndex === index ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-7 min-w-10 rounded-md pointer-coarse:h-9 px-2 text-xs font-medium text-muted-foreground tabular-nums outline-none transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100',
            isCompact &&
              'relative min-w-[2.125rem] px-1 after:absolute after:inset-x-0 after:-inset-y-1'
          )}>
          {option.label}
        </button>
      ))}
      {/* The selected pill: a copy of the options above them, clipped to the chosen one. */}
      <div
        aria-hidden="true"
        style={{ ...columns, clipPath }}
        className={cn(
          'pointer-events-none absolute inset-0.5 grid rounded-md transition-[clip-path] duration-250 ease-[var(--ease-in-out)] motion-reduce:transition-none',
          // Gray while locked, as a switch is.
          disabled
            ? 'bg-muted-foreground/25 text-foreground ring-1 ring-muted-foreground/50 ring-inset'
            : 'bg-primary text-primary-foreground',
          selected < 0 && 'invisible'
        )}>
        {options.map((option) => (
          <span
            key={String(option.value)}
            className="flex items-center justify-center text-xs font-medium tabular-nums">
            {option.label}
          </span>
        ))}
      </div>
    </div>
  );
};

export default SegmentedControl;
