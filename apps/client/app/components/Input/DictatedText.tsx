import type { ReactNode } from 'react';
import { useAtomValue } from 'jotai';

import { configAtom, dictatedTextAtom, editorAtom, voiceInputAtom } from '@/store';
import { cn } from '@/utils';
import { isEmptyDraft } from '@/utils/editor-html';
import { getVoiceInputLanguage, isLanguageDetected } from '@/utils/voice-input-language';

/**
 * The message with what is being dictated where it will go: in place of an empty message, or after
 * one that was started. It joins the draft only once it is done, as its words may still change.
 */
const DictatedText = ({ children }: { children: ReactNode }) => {
  const isDictating = useAtomValue(voiceInputAtom) !== 'idle';
  const heard = useAtomValue(dictatedTextAtom);
  const config = useAtomValue(configAtom);
  const language = isLanguageDetected(config) ? '' : ` in ${getVoiceInputLanguage(config).text}`;
  const isInPlace = isEmptyDraft(useAtomValue(editorAtom)) && isDictating;
  return (
    <div
      className={cn(
        'grid min-w-0 grid-cols-[minmax(0,1fr)]',
        isInPlace &&
          'caret-transparent [&_.is-editor-empty]:before:invisible [&>*]:col-start-1 [&>*]:row-start-1'
      )}>
      {children}
      {isDictating && (heard || isInPlace) && (
        // Hidden from screen readers, which the microphone would hear.
        <div
          aria-hidden="true"
          data-dictated
          className="composer-editor pointer-events-none flex flex-col justify-end text-muted-foreground"
          // The newest words stay in view.
          style={{ overflow: 'hidden' }}>
          <p>{heard || `Listening${language}...`}</p>
        </div>
      )}
    </div>
  );
};

export default DictatedText;
