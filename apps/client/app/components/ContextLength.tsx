import { useId } from 'react';

import SegmentedControl from '@/components/SegmentedControl';
import SettingRow from '@/components/SettingRow';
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
  /** One line that stays in place, locked, while context is off: for the chat's own panel. */
  isFlat?: boolean;
}

const options = CONTEXT_MESSAGE_LIMITS.map((option) => ({
  value: option,
  label: option === 'all' ? 'All' : String(option),
  ariaLabel: option === 'all' ? 'All messages' : undefined,
}));

/**
 * How many earlier messages context sends, a setting for models on the user's own key. Reveals
 * with the toggle above it.
 */
const ContextLength = ({
  open,
  value,
  onChange,
  freeModel = false,
  isFlat = false,
}: ContextLengthProps) => {
  const labelId = useId();
  const captionId = useId();
  // A free model sends the cap whatever is chosen, so show what it actually sends.
  const shown: ContextMessageLimit = freeModel ? HOSTED_CONTEXT_MESSAGES : value;

  if (isFlat) {
    const off = "Off: replies don't see earlier messages.";
    const captionFor = (limit: ContextMessageLimit) =>
      freeModel
        ? `Free models always remember the last ${HOSTED_CONTEXT_MESSAGES}.`
        : limit === 'all'
          ? "The whole chat can outgrow a model's limit."
          : 'The oldest are dropped a few at a time.';

    return (
      <SettingRow
        isFlat
        label={
          <>
            Messages<span className="sr-only"> to remember</span>
          </>
        }
        labelId={labelId}
        caption={open ? captionFor(value) : off}
        otherCaptions={[off, ...CONTEXT_MESSAGE_LIMITS.map(captionFor)]}
        captionId={captionId}>
        <SegmentedControl
          options={options}
          value={shown}
          onChange={onChange}
          disabled={freeModel || !open}
          labelledBy={labelId}
          describedBy={captionId}
          isCompact
        />
      </SettingRow>
    );
  }

  return (
    <div
      inert={!open}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-[opacity]',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      )}>
      <div className="min-h-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 pt-4">
          <span id={labelId} className="text-xs text-muted-foreground">
            Messages to remember
          </span>
          <SegmentedControl
            options={options}
            value={shown}
            onChange={onChange}
            disabled={freeModel}
            labelledBy={labelId}
            describedBy={captionId}
          />
        </div>
        <p id={captionId} className="pt-2.5 text-xs text-muted-foreground">
          {freeModel
            ? `Free models always remember the last ${HOSTED_CONTEXT_MESSAGES}. Own-key models use this setting.`
            : `${
                value === 'all'
                  ? "Remembers the whole chat, which can outgrow a model's limit."
                  : `Remembers up to ${value} messages, dropping the oldest a few at a time.`
              } Free models always remember the last ${HOSTED_CONTEXT_MESSAGES}.`}
        </p>
      </div>
    </div>
  );
};

export default ContextLength;
