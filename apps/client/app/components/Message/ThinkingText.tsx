import { useRef } from 'react';

import useFollowEnd from '@/hooks/useFollowEnd';
import useStreamFade from '@/hooks/useStreamFade';
import { STREAM_FADE_CLASS, splitFadingText } from '@/utils/stream-fade';
import FadeWord from './FadeWord';

const ThinkingText = ({ text, isLive }: { text: string; isLive: boolean }) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const fade = useStreamFade(text, isLive);
  useFollowEnd(boxRef, contentRef, isLive);
  const { settled, words } = fade
    ? splitFadingText(text, fade.entries, fade.now)
    : { settled: text, words: [] };

  return (
    <div ref={boxRef} className="max-h-72 overflow-y-auto">
      <div ref={contentRef} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {settled}
        {words.map(({ word, offset, start }) => (
          <FadeWord key={offset} className={STREAM_FADE_CLASS} data-start={start}>
            {word}
          </FadeWord>
        ))}
      </div>
    </div>
  );
};

export default ThinkingText;
