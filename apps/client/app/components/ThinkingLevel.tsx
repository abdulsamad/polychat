import { useId } from 'react';
import { getHostedReasoning, type ReasoningLevel } from 'utils';

import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';

type ThinkingChoice = ReasoningLevel | 'auto';

const levelLabels: Record<ReasoningLevel, string> = {
  none: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

const thinkingCost = 'More thinking helps with hard questions but is slower and uses more tokens.';

interface ThinkingLevelProps {
  /** The levels this model tells apart, from getThinkingLevels. */
  levels: readonly ReasoningLevel[];
  /** Unset leaves it to the provider. */
  value: ReasoningLevel | undefined;
  onChange: (value: ReasoningLevel | undefined) => void;
  /**
   * The chat runs on a free model, which thinks at Low at most: the row shows what is sent, and
   * the other levels come back once the chat moves to a model on the user's own key.
   */
  freeModel?: boolean;
  /** Why this model takes no thinking setting here; shown in place of the choice. */
  unavailable?: string;
  /** The provider may keep a little thinking on models that cannot switch it off. */
  offMayBeLowest?: boolean;
}

/** How much a thinking model reasons before it answers. */
const ThinkingLevel = ({
  levels,
  value,
  onChange,
  freeModel = false,
  unavailable,
  offMayBeLowest = false,
}: ThinkingLevelProps) => {
  const labelId = useId();
  const captionId = useId();
  // A model with only Off and one level is a switch.
  const isSwitch = levels.length === 2 && levels[0] === 'none';
  const labelFor = (level: ReasoningLevel) =>
    isSwitch && level !== 'none' ? 'On' : levelLabels[level];
  const toOption = (level: ReasoningLevel): SegmentedOption<ThinkingChoice> => ({
    value: level,
    label: labelFor(level),
  });

  const freeLevels: ReasoningLevel[] = levels.filter(
    (level) => level === 'none' || level === 'low'
  );
  const options: SegmentedOption<ThinkingChoice>[] = freeModel
    ? freeLevels.map(toOption)
    : [
        { value: 'auto', label: 'Auto', ariaLabel: 'Auto, the model decides' },
        ...levels.map(toOption),
      ];
  const hostedChoice = getHostedReasoning(value);
  const choice: ThinkingChoice = freeModel
    ? freeLevels.includes(hostedChoice)
      ? hostedChoice
      : 'low'
    : (value ?? 'auto');

  // One option is not a choice: say what the model does instead.
  const fixed =
    unavailable ??
    (freeModel && options.length < 2
      ? 'Free models think at Low. Own-key models let you choose.'
      : undefined);

  const caption = freeModel
    ? 'Free models think at Low at most. Own-key models offer more levels.'
    : choice === 'auto'
      ? 'The model decides how much to think.'
      : choice === 'none'
        ? offMayBeLowest
          ? 'Answers without thinking where the model allows it.'
          : 'Answers right away, without thinking.'
        : thinkingCost;

  return (
    <div className="grid gap-2">
      <span id={labelId} className="flex min-h-6 items-center text-xs font-medium text-foreground">
        Thinking
      </span>
      {fixed ? (
        <p className="text-xs text-muted-foreground">{fixed}</p>
      ) : (
        <>
          <SegmentedControl
            options={options}
            value={choice}
            onChange={(next) => onChange(next === 'auto' ? undefined : next)}
            labelledBy={labelId}
            describedBy={captionId}
          />
          <p id={captionId} className="text-xs text-muted-foreground">
            {caption}
          </p>
        </>
      )}
    </div>
  );
};

export default ThinkingLevel;
