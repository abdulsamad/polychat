import { cn } from '@/utils';
import { formatDuration, type TimeSplit } from '@/utils/thread-stats';

const COLORS = {
  waiting: 'bg-muted-foreground/80',
  thinking: 'bg-[hsl(var(--chart-1)/0.5)]',
  tools: 'bg-[hsl(var(--chart-3))]',
  writing: 'bg-[hsl(var(--chart-1))]',
};

export interface TimePart {
  part: keyof typeof COLORS;
  label: string;
  ms: number;
}

/** In the order they come in a reply. Thinking and writing share the color of the output they make. */
export const getTimeParts = (split: TimeSplit): TimePart[] => [
  { part: 'waiting', label: 'Waiting', ms: split.waiting },
  { part: 'thinking', label: 'Thinking', ms: split.thinking },
  { part: 'tools', label: 'Tools', ms: split.tools },
  { part: 'writing', label: 'Writing', ms: split.writing },
];

/** What time went to, as shares of the total and in words. */
const TimeBar = ({ parts, isLive }: { parts: TimePart[]; isLive?: boolean }) => {
  const shown = parts.filter(({ ms }) => ms > 0);
  return (
    <>
      <span aria-hidden="true" className="flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full">
        {shown.map(({ part, ms }) => (
          <span
            key={part}
            style={{ flexGrow: ms }}
            className={cn('min-w-1.5 basis-0 forced-color-adjust-none', COLORS[part])}
          />
        ))}
      </span>
      <ul className="grid grid-cols-2 gap-x-7 gap-y-1.5 @max-[20rem]:grid-cols-1">
        {shown.map(({ part, label, ms }) => (
          <li key={part} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-full forced-color-adjust-none', COLORS[part])}
            />
            {label}
            <span className="ml-auto font-medium whitespace-nowrap tabular-nums">
              {formatDuration(ms, isLive)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
};

export default TimeBar;
