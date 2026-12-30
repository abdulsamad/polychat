import type { Ref } from 'react';
import { AudioLinesIcon, MicIcon, PauseIcon, XIcon } from 'lucide-react';

import type { VoiceConversation } from '@/store';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import { Spinner } from '@/components/ui/spinner';

const phases = {
  listening: { label: 'Listening', hint: "Pause when you're done, and it's sent." },
  paused: { label: 'Paused while you type', hint: 'Send or clear your message to go on.' },
  thinking: { label: 'Waiting for the reply', hint: 'It will be read aloud.' },
  speaking: { label: 'Speaking', hint: 'Interrupt to say something else.' },
} as const;

/** Its newest words: a long prompt has its start cut off. */
const MAX_HEARD_CHARS = 140;

interface Props {
  conversation: VoiceConversation | null;
  onInterrupt: () => void;
  onEnd: () => void;
  endButtonRef: Ref<HTMLButtonElement>;
}

/** What a spoken conversation is doing, above the message. */
const VoiceConversationBar = ({ conversation, onInterrupt, onEnd, endButtonRef }: Props) => {
  const { phase, heard } = conversation ?? { phase: 'listening', heard: '' };
  const { label, hint } = phases[phase];
  const words = heard.length > MAX_HEARD_CHARS ? `...${heard.slice(-MAX_HEARD_CHARS)}` : heard;
  return (
    <Collapsible open={conversation !== null}>
      <CollapsibleContent className="flex min-w-0 items-center gap-3 px-1.5 pt-1 pb-2">
        <span
          aria-hidden="true"
          className="relative flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          {phase === 'listening' && (
            <span className="absolute inset-0 rounded-full bg-primary/20 motion-safe:animate-ping" />
          )}
          {phase === 'listening' ? (
            <MicIcon className="size-4" />
          ) : phase === 'thinking' ? (
            <Spinner />
          ) : phase === 'paused' ? (
            <PauseIcon className="size-4" />
          ) : (
            <AudioLinesIcon className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{label}</p>
          {/* Not the other phases: the microphone would hear a screen reader say them. */}
          <p role="status" className="sr-only">
            {conversation && phase === 'thinking' && label}
          </p>
          <p className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {words || hint}
          </p>
        </div>
        {(phase === 'thinking' || phase === 'speaking' || heard) && (
          <Button
            type="button"
            variant="ghost"
            className="h-9 shrink-0 rounded-full px-3 pointer-coarse:h-11"
            onClick={onInterrupt}>
            {phase === 'listening' ? 'Discard' : 'Interrupt'}
          </Button>
        )}
        <Button
          ref={endButtonRef}
          type="button"
          variant="secondary"
          title="End conversation"
          aria-label="End conversation"
          className="h-9 shrink-0 rounded-full px-3 pointer-coarse:h-11"
          onClick={onEnd}>
          <XIcon aria-hidden="true" className="size-4" />
          End
        </Button>
      </CollapsibleContent>
    </Collapsible>
  );
};

export default VoiceConversationBar;
