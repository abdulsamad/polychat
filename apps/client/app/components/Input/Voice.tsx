import { useAtomValue } from 'jotai';
import { Mic } from 'lucide-react';
import clsx from 'clsx';

import { threadLoadingAtom } from '@/store';
import type useSpeech from '@/hooks/useSpeech';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import VoiceBars, { VoiceGlow } from '@/components/VoiceBars';

interface VoiceProps extends Pick<ReturnType<typeof useSpeech>, 'status' | 'stop'> {
  start: () => void;
}

const Voice = ({ status, start, stop }: VoiceProps) => {
  const isChatResponseLoading = useAtomValue(threadLoadingAtom);

  const isListening = status === 'listening';
  const isTranscribing = status === 'transcribing';
  const isBusy = isChatResponseLoading || isTranscribing;
  const label = isTranscribing
    ? 'Turning speech into text'
    : isListening
      ? 'Stop dictating'
      : 'Dictate a message';

  return (
    <Button
      type="button"
      variant="link"
      title={label}
      size="icon"
      className={clsx(
        'group flex size-10 items-center justify-center rounded-full bg-primary p-0 text-primary-foreground shadow-md transition-[translate,scale,background-color,box-shadow,color,border-color] duration-150 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:text-primary-foreground hover:shadow-primary/30 active:scale-[0.95] motion-reduce:hover:translate-y-0 motion-reduce:active:scale-100 disabled:translate-none disabled:scale-100 disabled:cursor-not-allowed disabled:opacity-60 sm:size-11',
        isListening && 'relative isolate [&_svg]:size-5'
      )}
      onClick={isListening ? stop : start}
      disabled={isBusy && !isListening}
      aria-pressed={isListening}>
      {isListening ? (
        <>
          <VoiceGlow />
          {/* The glow is behind the button's own background without this. */}
          <span aria-hidden="true" className="absolute inset-0 -z-10 rounded-full bg-primary" />
          <VoiceBars mode="listening" />
        </>
      ) : isBusy ? (
        <Spinner aria-hidden="true" />
      ) : (
        <Mic className="size-4 transition-transform duration-200 group-hover:scale-110" />
      )}
      <span className="sr-only">{label}</span>
    </Button>
  );
};

export default Voice;
