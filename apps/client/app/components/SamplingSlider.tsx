import { useRef } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import * as SliderPrimitive from '@radix-ui/react-slider';

import { cn } from '@/utils';

interface SamplingSliderProps {
  label: string;
  /** The chat's own value; undefined means "Auto", the profile's value. */
  value?: number;
  /** What Auto answers with: the profile's value, or undefined when the provider decides. */
  autoValue?: number;
  /** Where Auto's value comes from, read out to screen readers, e.g. "Chef profile". */
  autoSource: string;
  min: number;
  max: number;
  step: number;
  decimals: number;
  /** Labels under the track's two ends, e.g. Focused and Creative. */
  ends?: readonly [string, string];
  /** Set when the model ignores this setting: the slider stays in place, disabled. */
  ignored?: boolean;
  /** Label, slider and value on one line, for the chat's own panel. */
  isInline?: boolean;
  /** Why it is ignored, in a few words, in place of the slider when inline. */
  ignoredReason?: string;
  onChange: (value: number | undefined) => void;
}

/**
 * A generation setting that can be left to the profile. Unset, the thumb is hollow at the
 * profile's value and reads "Auto"; dragging or an arrow key sets the chat's own value, and the
 * reset button returns it to Auto. A slider cannot leave its range and, unlike a number field,
 * never changes under a stray scroll wheel.
 */
const SamplingSlider = ({
  label,
  value,
  autoValue,
  autoSource,
  min,
  max,
  step,
  decimals,
  ends,
  ignored = false,
  isInline = false,
  ignoredReason,
  onChange,
}: SamplingSliderProps) => {
  const thumbRef = useRef<HTMLSpanElement>(null);
  const isAuto = value === undefined;
  // Without a profile value the provider decides, which for these settings is the top of the range.
  const shown = Math.min(max, Math.max(min, value ?? autoValue ?? max));
  const format = (number: number) => number.toFixed(decimals);
  const readout = ignored
    ? 'Set by model'
    : isAuto
      ? autoValue === undefined
        ? 'Auto'
        : `Auto - ${format(autoValue)}`
      : format(shown);
  const valueText = isAuto
    ? autoValue === undefined
      ? 'Automatic'
      : `${format(autoValue)}, automatic from ${autoSource}`
    : format(shown);

  const reset = !isAuto && !ignored && (
    <button
      type="button"
      aria-label={`Reset ${label.toLowerCase()} to automatic`}
      title="Back to Auto"
      onClick={() => {
        onChange(undefined);
        // The button goes away with the value, so keep focus on the slider.
        thumbRef.current?.focus();
      }}
      className={cn(
        'relative flex size-6 items-center justify-center rounded-full text-muted-foreground outline-none transition-[color,scale] duration-150 ease-[var(--ease-out)] after:absolute after:-inset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94] motion-reduce:transition-none',
        isInline && 'after:-inset-1 pointer-coarse:after:-inset-2.5'
      )}>
      <RotateCcwIcon aria-hidden="true" className="size-3.5" />
    </button>
  );
  const slider = (
    <SliderPrimitive.Root
      min={min}
      max={max}
      step={step}
      value={[shown]}
      disabled={ignored}
      onValueChange={([next]) => onChange(Number(next.toFixed(decimals)))}
      className="stepped-slider relative flex h-6 w-full touch-none items-center select-none data-[disabled]:cursor-not-allowed">
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-primary/20 data-[disabled]:bg-muted">
        <SliderPrimitive.Range
          className={cn(
            'absolute h-full bg-primary transition-opacity duration-150 ease-[var(--ease-out)] data-[disabled]:opacity-0',
            isAuto && 'opacity-40'
          )}
        />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        ref={thumbRef}
        aria-label={label}
        aria-valuetext={valueText}
        className={cn(
          // 20px thumb with a 44px touch area.
          "relative block size-5 rounded-full border-2 border-primary shadow-sm outline-none transition-[background-color,scale] duration-150 ease-[var(--ease-out)] after:absolute after:-inset-3 active:scale-115 motion-reduce:active:scale-100 [@media(hover:hover)]:hover:scale-110 [@media(hover:hover)]:hover:active:scale-115 after:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[disabled]:invisible",
          isAuto ? 'bg-background' : 'bg-primary'
        )}
      />
    </SliderPrimitive.Root>
  );

  if (isInline) {
    return (
      <div className="flex h-5 items-center gap-2">
        <span
          className={cn('shrink-0 text-sm font-medium text-foreground', !ignored && 'w-[5.75rem]')}>
          {label}
        </span>
        {ignored ? (
          <span className="flex-1 text-right text-xs text-muted-foreground">
            {ignoredReason ?? readout}
          </span>
        ) : (
          <>
            {slider}
            {/* As wide as its longest text, or the slider would change width while dragged. */}
            <span className="flex w-[4.75rem] shrink-0 items-center justify-end gap-1 text-xs text-muted-foreground tabular-nums">
              {reset}
              <span className={cn(!isAuto && 'font-medium text-foreground')}>{readout}</span>
            </span>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-2.5">
      <div className="flex min-h-6 items-center justify-between gap-2 text-xs">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="flex items-center gap-1 text-muted-foreground tabular-nums">
          <span
            className={cn(
              'rounded-full border border-border/70 px-2 py-0.5 transition-colors duration-150 ease-[var(--ease-out)]',
              !isAuto && !ignored && 'border-primary/40 bg-primary/10 text-foreground'
            )}>
            {readout}
          </span>
          {reset}
        </span>
      </div>
      {slider}
      {ends && !ignored && (
        <p
          aria-hidden="true"
          className="flex justify-between text-[0.6875rem] text-muted-foreground">
          <span>{ends[0]}</span>
          <span>{ends[1]}</span>
        </p>
      )}
    </div>
  );
};

export default SamplingSlider;
