import { useId } from 'react';
import { DEFAULT_MAX_TOKENS, THINKING_MAX_TOKENS, replyLimitOptions } from 'utils';

import SegmentedControl from '@/components/SegmentedControl';

type ReplyLimitChoice = number | 'auto' | 'max';

const compact = (tokens: number) => `${tokens / 1000}K`;
const grouped = (count: number) => count.toLocaleString('en-US');

const compactOrGrouped = (tokens: number) =>
  tokens % 1000 === 0 ? compact(tokens) : `${grouped(tokens)} tokens`;

interface ReplyLimitProps {
  /** Unset is Auto; null is no limit, the model's own maximum. */
  value: number | null | undefined;
  /** The chat asks the model to think, which raises Auto and counts toward the limit. */
  thinking: boolean;
  /** The model's longest reply, when known: options above it are left out. */
  maxOutputTokens?: number;
  onChange: (value: number | null | undefined) => void;
}

/** The most tokens a reply can use before the model stops, for models on the user's own key. */
const ReplyLimit = ({ value, thinking, maxOutputTokens, onChange }: ReplyLimitProps) => {
  const labelId = useId();
  const captionId = useId();
  const presets = replyLimitOptions.filter(
    (tokens) => maxOutputTokens === undefined || tokens <= maxOutputTokens
  );
  const options = [
    { value: 'auto' as const, label: 'Auto' },
    ...presets.map((tokens) => ({
      value: tokens,
      label: compact(tokens),
      ariaLabel: `${grouped(tokens)} tokens`,
    })),
    { value: 'max' as const, label: 'Max', ariaLabel: 'Max, no limit' },
  ];
  const autoTokens = thinking ? THINKING_MAX_TOKENS : DEFAULT_MAX_TOKENS;
  const autoCapped = maxOutputTokens !== undefined && maxOutputTokens < autoTokens;
  // A limit kept from another model can be above this one's own, which is then what is sent.
  const isMax =
    value === null ||
    (value !== undefined && maxOutputTokens !== undefined && value > maxOutputTokens);
  const choice: ReplyLimitChoice = isMax ? 'max' : (value ?? 'auto');
  const isPreset = options.some((option) => option.value === choice);
  const thinkingNote = thinking ? ' Thinking counts toward it on some models.' : '';

  const caption =
    choice === 'auto'
      ? autoCapped
        ? `Auto uses ${compactOrGrouped(maxOutputTokens)}, the longest reply this model allows.`
        : thinking
          ? `Auto uses ${compact(THINKING_MAX_TOKENS)} while the model thinks, since thinking counts toward the limit on some models.`
          : `Auto uses ${compact(DEFAULT_MAX_TOKENS)}. A reply stops when it reaches the limit.`
      : choice === 'max'
        ? maxOutputTokens
          ? `No limit beyond the model's own maximum of ${grouped(maxOutputTokens)} tokens. Long replies cost more.`
          : 'No limit: the model can use its own maximum. Long replies cost more.'
        : isPreset
          ? `A reply stops at about ${grouped(Math.round(choice * 0.75))} words.${thinkingNote}`
          : `Custom limit of ${grouped(choice)} tokens. Pick an option to change it.${thinkingNote}`;

  return (
    <div className="grid gap-2">
      <span id={labelId} className="flex min-h-6 items-center text-sm font-medium text-foreground">
        Reply limit{' '}
        <span className="ml-1 text-xs font-normal text-muted-foreground">(max output tokens)</span>
      </span>
      <SegmentedControl
        options={options}
        value={choice}
        onChange={(next) => onChange(next === 'auto' ? undefined : next === 'max' ? null : next)}
        labelledBy={labelId}
        describedBy={captionId}
      />
      <p id={captionId} className="text-xs text-muted-foreground">
        {caption}
      </p>
    </div>
  );
};

export default ReplyLimit;
