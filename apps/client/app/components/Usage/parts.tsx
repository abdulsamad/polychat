import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { ChevronRightIcon, type LucideIcon } from 'lucide-react';

import InfoBox from '@/components/InfoBox';
import { cn } from '@/utils';
import type { TokenSplit } from '@/utils/reply-usage';
import { formatExactTokens } from '@/utils/thread-stats';
import { getTokenParts, Swatch } from './TokenBar';

/** Names a row that opens another page of the card, for the focus to go back to. */
export const ROW_ID = 'data-usage-row';

export const count = (amount: number, one: string, many = `${one}s`) =>
  `${formatExactTokens(amount)} ${amount === 1 ? one : many}`;

export const Tag = ({ isThinking, children }: { isThinking?: boolean; children: ReactNode }) => (
  <span
    className={cn(
      'rounded-md px-1.5 text-xs leading-5 whitespace-nowrap tabular-nums contrast-more:ring-1 contrast-more:ring-border',
      isThinking ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground'
    )}>
    {children}
  </span>
);

export const SmallNote = ({ children }: { children: ReactNode }) => (
  <p className="text-xs text-pretty text-muted-foreground">{children}</p>
);

/** What a figure leaves out or includes. */
export const InfoNotes = ({
  label,
  notes,
}: {
  label: string;
  notes: (string | false | 0 | undefined)[];
}) => (
  <InfoBox
    label={label}
    side="top"
    className="-mx-1 pointer-coarse:-mx-2 pointer-coarse:-my-3 [&_svg]:size-3.5!">
    <div className="grid gap-2 text-pretty">
      {notes.map((note) => note && <p key={note}>{note}</p>)}
    </div>
  </InfoBox>
);

/** One figure of the card: its name and what is known of it, the figure, and what it is made of. */
export const Section = ({
  name,
  about,
  figure,
  isMissing,
  children,
}: {
  name: string;
  about?: ReactNode;
  figure: ReactNode;
  /** Said in words, as there is no figure. */
  isMissing?: boolean;
  children?: ReactNode;
}) => (
  <section className="grid gap-2.5 px-4 py-3.5 not-first:border-t not-first:border-border/70">
    <div className="flex items-center gap-x-3 @max-[18rem]:flex-wrap">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 @max-[18rem]:flex-auto">
        <h3 className="text-muted-foreground">{name}</h3>
        {about}
      </div>
      <p
        className={cn(
          'ml-auto shrink-0 leading-[1.625rem] tabular-nums',
          isMissing ? 'text-muted-foreground' : 'text-xl font-semibold tracking-[-0.01em]'
        )}>
        {figure}
      </p>
    </div>
    {children}
  </section>
);

const describePart = {
  input: ({ cached }: TokenSplit) =>
    cached === undefined ? '' : cached ? `${formatExactTokens(cached)} cached` : 'none cached',
  output: ({ thinking }: TokenSplit, isLive?: boolean) =>
    thinking ? `${isLive ? '~' : ''}${formatExactTokens(thinking)} thinking` : '',
  other: () => '',
};

/**
 * What each color is, with its numbers. While a reply is written its output is an estimate, and with
 * no input known yet there are no shares to tell.
 */
export const TokenRows = ({ tokens, isLive }: { tokens: TokenSplit; isLive?: boolean }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-x-2 gap-y-1.5 tabular-nums empty:hidden @max-[18rem]:grid-cols-[auto_minmax(0,1fr)_auto]">
    {isLive && tokens.input === undefined && (
      <div className="col-span-full grid grid-cols-subgrid items-baseline">
        <Swatch part="input" />
        <dt className="font-medium">Input</dt>
        <dd className="col-span-2 text-right text-muted-foreground @max-[18rem]:col-span-1">
          when it ends
        </dd>
      </div>
    )}
    {getTokenParts(tokens).map(({ part, label, tokens: size, percent }) => {
      const about = describePart[part](tokens, isLive);
      return (
        <div key={part} className="col-span-full grid grid-cols-subgrid items-baseline">
          <Swatch part={part} />
          <dt className="flex min-w-0 flex-wrap items-baseline gap-x-2 @max-[18rem]:row-span-2">
            <span className="font-medium">{label}</span>
            {about && <Tag isThinking={part === 'output'}>{about}</Tag>}
          </dt>
          <dd className="text-right font-medium">
            {isLive && part === 'output' && '~'}
            {formatExactTokens(size)}
          </dd>
          <dd className="min-w-10 pl-1 text-right text-muted-foreground @max-[18rem]:col-start-3 @max-[18rem]:row-start-2">
            {!(isLive && tokens.input === undefined) && percent}
          </dd>
        </div>
      );
    })}
  </dl>
);

export const RowChevron = () => (
  <ChevronRightIcon
    aria-hidden="true"
    className="size-3.5 shrink-0 text-muted-foreground transition-[translate] duration-150 ease-[var(--ease-out)] motion-safe:pointer-fine:group-hover/row:translate-x-0.5"
  />
);

/** The second click of a double one lands on the page that slides in, on whatever is there. */
export const onFirstClick = (act: (() => void) | undefined) => (event: MouseEvent) => {
  if (event.detail < 2) act?.();
};

/** Edge to edge, so its ring is drawn inside it. */
export const PRESSABLE =
  'group/row w-full px-4 text-left outline-none hover:bg-muted/60 active:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset';

/** A row that leads on, to another page of the card or into the chat. */
export const RowButton = ({
  icon: Icon,
  label,
  onOpen,
  children,
  ...props
}: ComponentProps<'button'> & { icon: LucideIcon; label: string; onOpen: () => void }) => (
  <div className="border-t border-border/70">
    <button
      type="button"
      className={cn(PRESSABLE, 'flex min-h-11 items-center gap-x-2.5')}
      onClick={onFirstClick(onOpen)}
      {...props}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="font-medium">{label}</span>
      <span className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
        {children}
        <RowChevron />
      </span>
    </button>
  </div>
);
