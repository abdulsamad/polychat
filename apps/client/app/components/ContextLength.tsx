import { useId, useRef, type KeyboardEvent } from 'react';

import { cn } from '@/utils';
import {
  CONTEXT_MESSAGE_LIMITS,
  HOSTED_CONTEXT_MESSAGES,
  type ContextMessageLimit,
} from '@/utils/chat-context';

interface ContextLengthProps {
  /** Whether context is on; the row folds away when it is off. */
  open: boolean;
  value: ContextMessageLimit;
  onChange: (value: ContextMessageLimit) => void;
  /**
   * The chat runs on a free model, which always sends the hosted cap: the choice is shown at that
   * number and locked, and comes back once the chat moves to a model on the user's own key.
   */
  freeModel?: boolean;
}

const step = 100 / CONTEXT_MESSAGE_LIMITS.length;
const optionLabel = (option: ContextMessageLimit) => (option === 'all' ? 'All' : option);

/**
 * How many earlier messages context sends, a setting for models on the user's own key. The
 * selected pill is a second copy of the options, clipped to the chosen one, so its background and
 * text move as one instead of two colors crossfading. Reveals with the toggle above it.
 */
const ContextLength = ({ open, value, onChange, freeModel = false }: ContextLengthProps) => {
  const labelId = useId();
  const captionId = useId();
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  // A free model sends the cap whatever is chosen, so show what it actually sends.
  const shown: ContextMessageLimit = freeModel ? HOSTED_CONTEXT_MESSAGES : value;
  const index = CONTEXT_MESSAGE_LIMITS.indexOf(shown);
  const clipPath = `inset(0 ${100 - (index + 1) * step}% 0 ${index * step}% round 0.375rem)`;

  // A radio group: arrow keys move the choice, Home and End jump to the ends.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (freeModel) return;
    const last = CONTEXT_MESSAGE_LIMITS.length - 1;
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
    onChange(CONTEXT_MESSAGE_LIMITS[next]);
    optionRefs.current[next]?.focus();
  };

  return (
    <div
      inert={!open}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-[opacity]',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      )}>
      <div className="min-h-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-3">
          <span id={labelId} className="text-xs text-muted-foreground">
            Messages to remember
          </span>
          <div
            role="radiogroup"
            aria-labelledby={labelId}
            aria-describedby={captionId}
            aria-disabled={freeModel || undefined}
            onKeyDown={onKeyDown}
            className={cn(
              'relative grid grid-cols-5 rounded-lg border border-border/60 bg-muted p-0.5 transition-opacity duration-200 ease-[var(--ease-out)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
              freeModel && 'opacity-60'
            )}>
            {CONTEXT_MESSAGE_LIMITS.map((option, optionIndex) => (
              <button
                key={option}
                ref={(element) => {
                  optionRefs.current[optionIndex] = element;
                }}
                type="button"
                role="radio"
                aria-checked={option === shown}
                aria-label={option === 'all' ? 'All messages' : undefined}
                tabIndex={option === shown ? 0 : -1}
                disabled={freeModel}
                onClick={() => onChange(option)}
                className="h-7 min-w-10 rounded-md px-2 text-xs font-medium text-muted-foreground tabular-nums outline-none transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100">
                {optionLabel(option)}
              </button>
            ))}
            {/* The selected pill: a copy of the options above them, clipped to the chosen one. */}
            <div
              aria-hidden="true"
              style={{ clipPath }}
              className="pointer-events-none absolute inset-0.5 grid grid-cols-5 rounded-md bg-card text-foreground transition-[clip-path] duration-250 ease-[var(--ease-in-out)] motion-reduce:transition-none dark:bg-accent">
              {CONTEXT_MESSAGE_LIMITS.map((option) => (
                <span
                  key={option}
                  className="flex items-center justify-center text-xs font-medium tabular-nums">
                  {optionLabel(option)}
                </span>
              ))}
            </div>
          </div>
        </div>
        <p id={captionId} className="pt-2 text-xs text-muted-foreground">
          {freeModel
            ? `Free models always remember the last ${HOSTED_CONTEXT_MESSAGES}. Own-key models use this setting.`
            : `Applies to own-key models. Free models always remember the last ${HOSTED_CONTEXT_MESSAGES}.`}
          {!freeModel && value === 'all' && (
            <span className="block">
              A whole chat can outgrow a model&apos;s limit when it gets very long.
            </span>
          )}
        </p>
      </div>
    </div>
  );
};

export default ContextLength;
