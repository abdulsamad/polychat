import { useId } from 'react';
import { getHostedReasoning, type ReasoningLevel } from 'utils';

import SegmentedControl, { type SegmentedOption } from '@/components/SegmentedControl';
import SettingRow from '@/components/SettingRow';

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
  /** One line with a short caption, for the chat's own panel. */
  isFlat?: boolean;
}

/** How much a thinking model reasons before it answers. */
const ThinkingLevel = ({
  levels,
  value,
  onChange,
  freeModel = false,
  unavailable,
  offMayBeLowest = false,
  isFlat = false,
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
    ...(isFlat && level === 'medium' && { label: 'Med', ariaLabel: levelLabels.medium }),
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

  const captionFor = (option: ThinkingChoice) => {
    if (option === 'auto') return 'The model decides how much to think.';
    if (option === 'none' && offMayBeLowest) {
      return isFlat
        ? 'No thinking, where the model allows it.'
        : 'Answers without thinking where the model allows it.';
    }
    if (option === 'none') return 'Answers right away, without thinking.';
    return isFlat ? 'For hard questions. Slower, uses more tokens.' : thinkingCost;
  };
  const freeCaption = isFlat
    ? 'Free models: up to Low. Own-key models offer more.'
    : 'Free models think at Low at most. Own-key models offer more levels.';

  return (
    <SettingRow
      label="Thinking"
      labelId={labelId}
      caption={fixed ?? (freeModel ? freeCaption : captionFor(choice))}
      otherCaptions={
        fixed || freeModel ? undefined : options.map((option) => captionFor(option.value))
      }
      captionId={captionId}
      isFlat={isFlat}>
      {!fixed && (
        <SegmentedControl
          options={options}
          value={choice}
          onChange={(next) => onChange(next === 'auto' ? undefined : next)}
          labelledBy={labelId}
          describedBy={captionId}
          isCompact={isFlat}
        />
      )}
    </SettingRow>
  );
};

export default ThinkingLevel;
