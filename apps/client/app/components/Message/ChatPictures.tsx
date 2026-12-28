import { useId, useMemo, useState } from 'react';
import { useAtomValue } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { CheckIcon, ImageOffIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { Button } from '@/components/ui/button';
import { useOpenChatImage } from '@/components/Thread/ChatImageViewer';
import { useFileUrl } from '@/hooks/useFileUrl';
import { messagesAtom, pictureQuestionsAtom, threadAtom } from '@/store';
import { cn } from '@/utils';
import {
  findChatPicture,
  MAX_EDITED_PICTURES,
  type ChatPicture,
  type PictureQuestion as Question,
} from '@/utils/chat-pictures';
import { REPLY_QUESTION_WAIT_MS } from '@/utils/reply-question';

/** Older ones have their own Edit with AI button. */
const MAX_CHOICES = 24;

const Thumbnail = ({ file, className }: { file: ImageAttachment; className?: string }) => {
  const { url, isMissing } = useFileUrl(file);
  if (isMissing) {
    return (
      <span className={cn('flex items-center justify-center bg-muted', className)}>
        <ImageOffIcon className="size-4 text-muted-foreground" aria-hidden="true" />
      </span>
    );
  }
  return url ? (
    <img src={url} alt="" className={cn('bg-muted object-cover', className)} />
  ) : (
    <span className={cn('block bg-muted', className)} />
  );
};

/** The chat's picture with this id. The messages change on every streamed token, and it doesn't. */
const useChatPicture = (id: string) =>
  useAtomValue(
    useMemo(
      () =>
        selectAtom(
          messagesAtom,
          (messages) => findChatPicture(messages, id),
          (a, b) =>
            a?.viewerId === b?.viewerId &&
            a?.file.fileId === b?.file.fileId &&
            a?.file.dataUrl === b?.file.dataUrl
        ),
      [id]
    )
  );

const SourcePicture = ({ id }: { id: string }) => {
  const picture = useChatPicture(id);
  const openChatImage = useOpenChatImage();
  if (!picture) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      className="size-9 shrink-0 overflow-hidden rounded-md border border-border/70 p-0 pointer-coarse:size-11"
      title="View the original"
      aria-label="View the original"
      onClick={() => openChatImage?.(picture.viewerId)}>
      <Thumbnail file={picture.file} className="size-full" />
    </Button>
  );
};

/** Which pictures of the chat another was made from, or is being made from. */
export const SourcePictures = ({ ids, label }: { ids: readonly string[]; label: string }) => (
  <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground has-[>:only-child]:hidden">
    <span className="shrink-0">{label}</span>
    {ids.map((id) => (
      <SourcePicture key={id} id={id} />
    ))}
  </p>
);

const QuestionCard = ({ question }: { question: Question }) => {
  const { pictures, suggested, prompt, answer } = question;
  const [chosen, setChosen] = useState(suggested);
  const [isChoosing, setIsChoosing] = useState(false);
  const titleId = useId();
  const takesMany = suggested.length > 1;
  const isMany = chosen.length > 1;
  // One suggested is always there to be left out, however old.
  const choices = pictures.filter(
    (picture, at) => at >= pictures.length - MAX_CHOICES || suggested.includes(picture)
  );

  const toggle = (picture: ChatPicture) =>
    setChosen((current) => {
      if (!takesMany) return [picture];
      if (current.includes(picture)) return current.filter((other) => other !== picture);
      return current.length < MAX_EDITED_PICTURES ? [...current, picture] : current;
    });

  return (
    <section
      aria-labelledby={titleId}
      className="step-entry flex w-full max-w-[48rem] min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card p-3 text-sm text-foreground">
      <div role="status" className="flex min-w-0 flex-col gap-1">
        <p id={titleId} className="font-medium">
          {isChoosing
            ? takesMany
              ? 'Which pictures should be used?'
              : 'Which picture should be edited?'
            : isMany
              ? 'Use these pictures?'
              : 'Edit this picture?'}
        </p>
        <p className="line-clamp-4 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {prompt}
        </p>
      </div>
      <ul className="flex max-h-72 flex-wrap gap-2 overflow-y-auto p-0.5" aria-label="Pictures">
        {(isChoosing ? choices : chosen).map((picture) => {
          const isChosen = chosen.includes(picture);
          return (
            <li key={picture.id}>
              {isChoosing ? (
                <button
                  type="button"
                  aria-pressed={isChosen}
                  aria-label={`${picture.label}: ${picture.description}`}
                  title={picture.description}
                  onClick={() => toggle(picture)}
                  className={cn(
                    'relative block overflow-hidden rounded-lg border-2 border-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    isChosen && 'border-primary'
                  )}>
                  <Thumbnail file={picture.file} className="size-20" />
                  {isChosen && (
                    <span className="absolute right-1 top-1 rounded-full bg-primary p-0.5 text-primary-foreground">
                      <CheckIcon className="size-3" aria-hidden="true" />
                    </span>
                  )}
                </button>
              ) : (
                <span
                  role="img"
                  aria-label={`${picture.label}: ${picture.description}`}
                  className="block overflow-hidden rounded-lg border border-border/70">
                  <Thumbnail
                    file={picture.file}
                    className={isMany ? 'size-28' : 'size-40 object-contain'}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          className="h-9 pointer-coarse:h-11"
          disabled={!chosen.length}
          onClick={() => answer(chosen)}>
          {takesMany ? 'Use these' : 'Edit'}
        </Button>
        {!isChoosing && pictures.length > 1 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 pointer-coarse:h-11"
            onClick={() => setIsChoosing(true)}>
            {takesMany ? 'Choose others' : 'Choose another'}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-9 pointer-coarse:h-11"
          onClick={() => answer()}>
          Cancel
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Nothing is sent or charged for the edit until you confirm. Without an answer in{' '}
        {REPLY_QUESTION_WAIT_MS / 60_000} minutes, nothing is changed.
      </p>
    </section>
  );
};

/** Asked in the reply itself, before a picture the person may not have meant is changed. */
export const PictureQuestion = () => {
  const openThreadId = useAtomValue(threadAtom)?.id;
  const question = useAtomValue(pictureQuestionsAtom).find(
    ({ threadId }) => threadId === openThreadId
  );
  return question ? <QuestionCard key={question.id} question={question} /> : null;
};
