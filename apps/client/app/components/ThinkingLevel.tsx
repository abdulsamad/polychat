import { useId } from 'react';
import type { ReasoningLevel } from 'utils';

import SegmentedControl from '@/components/SegmentedControl';

type ThinkingChoice = ReasoningLevel | 'auto';

const options = [
  { value: 'auto', label: 'Auto', ariaLabel: 'Auto, the model decides' },
  { value: 'none', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
] as const satisfies readonly { value: ThinkingChoice; label: string; ariaLabel?: string }[];

const captions: Record<ThinkingChoice, string> = {
  auto: 'The model decides how much to think.',
  none: 'Answers right away. Models that always think use their lowest level.',
  low: 'More thinking helps with hard questions but is slower and uses more tokens.',
  medium: 'More thinking helps with hard questions but is slower and uses more tokens.',
  high: 'More thinking helps with hard questions but is slower and uses more tokens.',
};

interface ThinkingLevelProps {
  /** Unset leaves it to the provider. */
  value: ReasoningLevel | undefined;
  onChange: (value: ReasoningLevel | undefined) => void;
}

/** How much a thinking model reasons before it answers. */
const ThinkingLevel = ({ value, onChange }: ThinkingLevelProps) => {
  const labelId = useId();
  const captionId = useId();
  const choice: ThinkingChoice = value ?? 'auto';

  return (
    <div className="grid gap-2">
      <span id={labelId} className="flex min-h-6 items-center text-xs font-medium text-foreground">
        Thinking
      </span>
      <SegmentedControl
        options={options}
        value={choice}
        onChange={(next) => onChange(next === 'auto' ? undefined : next)}
        labelledBy={labelId}
        describedBy={captionId}
      />
      <p id={captionId} className="text-xs text-muted-foreground">
        {captions[choice]}
      </p>
    </div>
  );
};

export default ThinkingLevel;
