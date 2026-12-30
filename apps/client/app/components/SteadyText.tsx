import { cn } from '@/utils';

interface SteadyTextProps {
  id?: string;
  text: string;
  /** What it can change to. */
  others?: readonly string[];
  className?: string;
}

/** A text that takes the room of the longest one it can change to, so nothing below it moves. */
const SteadyText = ({ id, text, others = [], className }: SteadyTextProps) => (
  <span className={cn('grid text-xs text-muted-foreground *:[grid-area:1/1]', className)}>
    <span id={id}>{text}</span>
    {[...new Set(others)]
      .filter((other) => other !== text)
      .map((other) => (
        <span key={other} aria-hidden="true" className="invisible select-none">
          {other}
        </span>
      ))}
  </span>
);

export default SteadyText;
