import { useEffect, useId, useRef } from 'react';
import { useAtom, useSetAtom } from 'jotai';
import { GlobeIcon, GlobeOffIcon } from 'lucide-react';
import { AnimatePresence, useIsPresent, useReducedMotion } from 'motion/react';

import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { webSearchQuestionAtom } from '@/hooks/useChatTools';
import { costSeenAtom, useWebSearch } from '@/hooks/useWebSearch';
import { cn } from '@/utils';
import Glide from '@/components/Glide';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const Toggle = ({ search }: { search: NonNullable<ReturnType<typeof useWebSearch>> }) => {
  const setCostSeen = useSetAtom(costSeenAtom);
  const [isAsking, setIsAsking] = useAtom(webSearchQuestionAtom);
  useEffect(() => () => setIsAsking(false), [setIsAsking]);
  const isPresent = useIsPresent();
  const textId = useId();
  /** The message box, if it had the focus when the popover opened. */
  const messageBoxRef = useRef<HTMLElement | null>(null);
  const isStill = useReducedMotion();
  const globeRef = useRef<HTMLSpanElement>(null);
  const { isOn, isHeldBack, service, risk, setOn } = search;
  /** Only for a press: search is also on as a page loads or another chat opens. */
  const turnGlobe = () => {
    if (isStill) return;
    globeRef.current?.animate(
      { rotate: ['-90deg', '0deg'], opacity: [0, 1] },
      { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
  };
  const Icon = isOn ? GlobeIcon : GlobeOffIcon;
  const cost =
    service === 'firecrawl'
      ? 'Firecrawl searches with your credits.'
      : 'the provider may charge for each search.';
  const costSentence = `${cost[0].toUpperCase()}${cost.slice(1)}`;
  const button = (
    <Button
      type="button"
      variant="ghost"
      // Held back, it opens the popover, which is there only for that. Else it is a switch.
      {...(isHeldBack
        ? { 'aria-label': 'Web search is off' }
        : {
            'aria-pressed': isOn,
            'aria-haspopup': undefined,
            'aria-expanded': undefined,
            'aria-controls': undefined,
          })}
      title={
        isOn
          ? `Web search is on. ${costSentence}`
          : isHeldBack
            ? 'Web search is off. Select to see why.'
            : `Web search is off. When on, ${cost}`
      }
      className={cn(
        'h-9 shrink-0 gap-1.5 rounded-full border px-2.5 text-sm font-medium active:scale-[0.97] pointer-coarse:h-11 pointer-coarse:min-w-11',
        // Only on has a fill and an outline, also under the pointer that just turned it off.
        isOn
          ? 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'
          : 'border-transparent text-muted-foreground hover:bg-transparent hover:text-foreground'
      )}
      // Leaves the message box focused, so a phone's keyboard stays open.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (isHeldBack) return;
        event.preventDefault();
        if (!isOn) turnGlobe();
        setOn(!isOn);
      }}>
      <span ref={globeRef} className="flex shrink-0">
        <Icon aria-hidden="true" className="icon-move size-4 shrink-0 pointed:rotate-12" />
      </span>
      <span className="sr-only @lg:not-sr-only">Web search</span>
    </Button>
  );
  return (
    <Popover open={isAsking && isHeldBack && isPresent} onOpenChange={setIsAsking}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label="Web search"
        aria-describedby={`${textId}-risk ${textId}-cost`}
        // Not its button, which a second Enter would press before the text is read.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const { activeElement } = document;
          messageBoxRef.current =
            activeElement instanceof HTMLElement && activeElement.isContentEditable
              ? activeElement
              : null;
          (event.currentTarget as HTMLElement).focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!messageBoxRef.current || document.activeElement !== document.body) return;
          event.preventDefault();
          messageBoxRef.current.focus();
        }}
        className="grid w-72 max-w-[calc(100vw-1.5rem)] gap-3">
        <p id={`${textId}-risk`} className="text-sm text-pretty">
          {risk}
        </p>
        <p id={`${textId}-cost`} className="text-xs text-muted-foreground">
          {costSentence}
        </p>
        <Button
          type="button"
          size="sm"
          className="justify-self-start pointer-coarse:h-11"
          onClick={() => {
            setIsAsking(false);
            // It says so just above.
            if (service === 'built-in') setCostSeen();
            turnGlobe();
            setOn(true);
          }}>
          Turn on for this chat
        </Button>
      </PopoverContent>
    </Popover>
  );
};

/**
 * Web search for the open chat, shown wherever its replies can search: it is on by default and
 * can cost money, so it is never on out of sight. Beside a project's files it is off, and says
 * what the risk is before it turns on.
 */
const WebSearchToggle = ({ model }: { model?: ModelOption }) => {
  const search = useWebSearch(model);
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {search && (
        <Glide key="web-search" className="flex">
          <Toggle search={search} />
        </Glide>
      )}
    </AnimatePresence>
  );
};

export default WebSearchToggle;
