import { cn } from '@/utils';
import { toPercents, type TokenSplit } from '@/utils/reply-usage';

const COLORS = {
  input: 'bg-[hsl(var(--chart-2))]',
  output: 'bg-[hsl(var(--chart-1))]',
  other: 'bg-muted-foreground/60',
};
type Part = keyof typeof COLORS;

/** The parts a chat or reply has, with their shares. */
export const getTokenParts = ({ input, output, other }: TokenSplit) => {
  const parts = (
    [
      { part: 'input', label: 'Input', tokens: input },
      { part: 'output', label: 'Output', tokens: output },
      { part: 'other', label: 'Not split', tokens: other || undefined },
    ] as const
  ).flatMap(({ tokens, ...rest }) => (tokens === undefined ? [] : { ...rest, tokens }));
  const percents = toPercents(parts.map(({ tokens }) => tokens));
  return parts.map((part, at) => ({ ...part, percent: percents[at] }));
};

export const Swatch = ({ part }: { part: Part }) => (
  <span
    aria-hidden="true"
    className={cn('size-2 shrink-0 rounded-full forced-color-adjust-none', COLORS[part])}
  />
);

/** Input and output as shares of the total. A tiny one still shows. */
const TokenBar = ({ tokens, className }: { tokens: TokenSplit; className?: string }) => {
  const parts = getTokenParts(tokens).filter((part) => part.tokens > 0);
  // As shares: between counts of another size, the larger ones would decide the whole move.
  const total = parts.reduce((sum, part) => sum + part.tokens, 0);
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex w-full gap-0.5 overflow-hidden',
        !parts.length && 'bg-border',
        className
      )}>
      {parts.map(({ part, tokens: size }) => (
        <span
          key={part}
          style={{ flexGrow: (size / total) * 100 }}
          className={cn(
            'min-w-1.5 basis-0 forced-color-adjust-none transition-[flex-grow] duration-300 ease-[var(--ease-in-out)] motion-reduce:transition-none',
            COLORS[part]
          )}
        />
      ))}
    </span>
  );
};

export default TokenBar;
