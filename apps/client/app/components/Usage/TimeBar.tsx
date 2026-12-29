import { cn } from '@/utils';
import { formatDuration, type TimeSplit } from '@/utils/thread-stats';

/** In the order they come in a reply. Thinking and writing share the color of the output they make. */
const PARTS = [
  { part: 'waiting', label: 'Waiting', color: 'bg-muted-foreground/80' },
  { part: 'thinking', label: 'Thinking', color: 'bg-[hsl(var(--chart-1)/0.5)]' },
  { part: 'tools', label: 'Tools', color: 'bg-[hsl(var(--chart-3))]' },
  { part: 'writing', label: 'Writing', color: 'bg-[hsl(var(--chart-1))]' },
] as const;

/** What time went to, as shares of the total and in words. */
const TimeBar = ({ split }: { split: TimeSplit }) => {
  const parts = PARTS.filter(({ part }) => split[part] > 0);
  return (
    <div className="grid gap-2 pb-2.5">
      <span aria-hidden="true" className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-sm">
        {parts.map(({ part, color }) => (
          <span
            key={part}
            style={{ flexGrow: split[part] }}
            className={cn('min-w-1.5 basis-0 forced-color-adjust-none', color)}
          />
        ))}
      </span>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1 @max-[20rem]:grid-cols-1">
        {parts.map(({ part, label, color }) => (
          <li key={part} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-[2px] forced-color-adjust-none', color)}
            />
            {label}
            <span className="ml-auto font-medium whitespace-nowrap tabular-nums">
              {formatDuration(split[part])}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default TimeBar;
