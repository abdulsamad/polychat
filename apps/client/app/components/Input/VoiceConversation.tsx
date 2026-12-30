import { useState, type Ref } from 'react';
import { useAtomValue } from 'jotai';
import { PauseIcon, XIcon } from 'lucide-react';

import { configAtom, type VoiceConversation } from '@/store';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { Spinner } from '@/components/ui/spinner';
import VoiceBars, { VoiceGlow } from '@/components/VoiceBars';
import { cn } from '@/utils';
import { getVoiceInputLanguage, isLanguageDetected } from '@/utils/voice-input-language';

const phases = {
  listening: { label: 'Listening', hint: "Pause when you're done, and it's sent." },
  paused: { label: 'Paused while you type', hint: 'Send or clear your message to go on.' },
  thinking: { label: 'Waiting', hint: 'The reply will be read aloud.' },
  speaking: { label: 'Speaking', hint: 'Interrupt to say something else.' },
} as const;

/** Its newest words: a long prompt has its start cut off. */
const MAX_HEARD_CHARS = 140;

interface Props {
  conversation: VoiceConversation | null;
  onInterrupt: (button: HTMLButtonElement) => void;
  onEnd: () => void;
  endButtonRef: Ref<HTMLButtonElement>;
}

/** What a spoken conversation is doing, above the message. */
const VoiceConversationBar = ({ conversation, onInterrupt, onEnd, endButtonRef }: Props) => {
  // Kept while it closes, or it would seem to listen again.
  const [last, setLast] = useState(conversation);
  if (conversation && conversation !== last) setLast(conversation);
  const { phase, heard } = conversation ?? last ?? { phase: 'listening', heard: '' };
  const config = useAtomValue(configAtom);
  const language = isLanguageDetected(config) ? '' : ` in ${getVoiceInputLanguage(config).text}`;
  const isHearing = phase === 'listening' && Boolean(heard);
  const words = heard.length > MAX_HEARD_CHARS ? `...${heard.slice(-MAX_HEARD_CHARS)}` : heard;
  return (
    <Collapsible open={conversation !== null}>
      <CollapsibleContent className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 px-1.5 pt-1 pb-2 @md:gap-x-3 @md:gap-y-0">
        <span
          aria-hidden="true"
          className={cn(
            'relative isolate flex size-9 items-center justify-center rounded-full transition-colors duration-200 @md:row-span-2',
            phase === 'speaking' ? 'bg-foreground/10 text-foreground' : 'bg-primary/10 text-primary'
          )}>
          {phase === 'listening' && <VoiceGlow />}
          {phase === 'thinking' ? (
            <Spinner />
          ) : phase === 'paused' ? (
            <PauseIcon className="size-4" />
          ) : (
            <VoiceBars mode={phase} />
          )}
        </span>
        <p className="text-sm font-medium">
          {isHearing
            ? 'Pause to send'
            : phase === 'listening'
              ? `Listening${language}`
              : phases[phase].label}
        </p>
        <div className="flex items-center gap-1 @md:row-span-2">
          {(phase === 'thinking' || phase === 'speaking' || isHearing) && (
            <Button
              type="button"
              variant="ghost"
              className="h-9 rounded-full px-2.5 pointer-coarse:h-11 @xs:px-3"
              onClick={({ currentTarget }) => onInterrupt(currentTarget)}>
              {phase === 'listening' ? 'Discard' : 'Interrupt'}
            </Button>
          )}
          <Button
            ref={endButtonRef}
            type="button"
            variant="secondary"
            title="End conversation"
            aria-label="End conversation"
            className="h-9 min-w-9 rounded-full px-2.5 pointer-coarse:h-11 pointer-coarse:min-w-11 @xs:px-3"
            onClick={onEnd}>
            <XIcon aria-hidden="true" className="size-4" />
            <span className="hidden @xs:inline">End</span>
          </Button>
        </div>
        {/* Always two lines high, so the composer keeps still. The newest words stay in view. */}
        <div className="col-span-3 h-8 @md:col-span-1 @md:col-start-2">
          <div className="flex max-h-8 flex-col justify-end overflow-hidden">
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {words || phases[phase].hint}
            </p>
          </div>
        </div>
        {/* Only while the microphone is off, as it would hear a screen reader. */}
        <p role="status" className="sr-only">
          {conversation && phase === 'thinking' && 'Waiting for the reply'}
          {conversation && phase === 'paused' && phases.paused.label}
        </p>
      </CollapsibleContent>
    </Collapsible>
  );
};

export default VoiceConversationBar;
