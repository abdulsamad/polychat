import {
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  CornerDownRightIcon,
  PaperclipIcon,
  SendHorizonalIcon,
  SquareIcon,
  XIcon,
} from 'lucide-react';

import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';
import { Button } from '@/components/ui/button';
import AttachmentViewer from '@/components/Message/AttachmentViewer';
import DataCheck, { useCheckedFile } from '@/components/DataCheck';
import DataFileButton from '@/components/DataCheck/DataFileButton';
import FileTypeIcon from '@/components/FileTypeIcon';
import OpenFileButton from '@/components/FileViewer/OpenFileButton';
import ReadingFile from '@/components/ReadingFile';
import { Textarea } from '@/components/ui/textarea';
import EarlierFilesNotice from '@/components/Input/EarlierFilesNotice';
import FileDropOverlay from '@/components/Input/FileDropOverlay';
import useFileDrop, {
  getOtherFormatDrop,
  summarizeDrop,
  type FileDrag,
  type FileDropState,
} from '@/hooks/useFileDrop';
import type { ReadingFile as ReadingFileData } from '@/store';
import type { FileToAttach } from '@/utils/read-attachments';
import {
  ATTACHMENT_TYPES,
  cn,
  DOCX_MEDIA_TYPE,
  getAttachmentKind,
  isDrawableImage,
  MAX_IMAGE_ATTACHMENTS,
  PDF_MEDIA_TYPE,
} from '@/utils';
import { canCheckData } from '@/utils/data-check';
import {
  DATA_FILE_ACCEPT,
  DOCUMENT_ACCEPT,
  isDocument,
  isPdf,
  isPythonFile,
} from '@/utils/python/chat-files';
import { OLD_OFFICE_ACCEPT } from '@/utils/read-attachments';

/** Mirrors the server-side prompt limit in `chatRequestSchema`. */
const MAX_PROMPT_LENGTH = 32_000;

interface CompareComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isRunning: boolean;
  canSubmit: boolean;
  disabledReason?: string;
  children?: ReactNode;
  attachments: readonly ImageAttachment[];
  readingFiles: readonly ReadingFileData[];
  onCancelReading: (id: string) => void;
  /** From earlier turns, which a follow-up doesn't send again. */
  filesLeftOut: readonly ImageAttachment[];
  /** Every file goes to every model in the run, so all of them must be able to read it. */
  canAttachType: (mediaType: string) => boolean;
  /** Such as "images, CSV or Excel files", and empty when nothing can be attached. */
  attachableNames: string;
  attachHint: string;
  onAddFiles: (files: FileToAttach[] | FileList) => Promise<void> | void;
  onRemoveFile: (id: string) => void;
  /** Present when the shown run has ended and is open to follow-ups. */
  followUp?: {
    isActive: boolean;
    parentPrompt: string;
    onToggle: () => void;
    /** Why it can't be continued, if it can't. */
    blocker?: string;
    /** The models whose answers were incomplete, which a follow-up leaves out. */
    leftOut?: string;
  };
}

const CHIP_BUTTON =
  'rounded-xl pr-9 text-sm transition-colors duration-150 hover:bg-accent/70 focus-visible:ring-inset';
/** Clear, or it covers the focus ring. */
const CHIP_ICON = 'h-full w-11 bg-transparent group-hover/file:bg-transparent';

const CompareComposer = ({
  value,
  onChange,
  onSubmit,
  onStop,
  isRunning,
  canSubmit,
  disabledReason,
  children,
  attachments,
  readingFiles,
  onCancelReading,
  filesLeftOut,
  canAttachType,
  attachableNames,
  attachHint,
  onAddFiles,
  onRemoveFile,
  followUp,
}: CompareComposerProps) => {
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const [previewImage, setPreviewImage] = useState<ImageAttachment>();
  const [checkedFile, setCheckedFile] = useCheckedFile(({ id }) =>
    attachments.some((file) => file.id === id)
  );
  const isFollowingUp = Boolean(followUp?.isActive);

  const canAttach = Boolean(attachableNames);
  const getDropState = ({ mediaTypes }: FileDrag): FileDropState => {
    if (!canAttach) {
      return { refused: true, title: "Can't attach files here", detail: attachHint };
    }
    const room = MAX_IMAGE_ATTACHMENTS - attachments.length;
    if (room <= 0) {
      return {
        refused: true,
        title: 'Attachment limit reached',
        detail: `You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`,
      };
    }
    if (!mediaTypes) {
      return { refused: false, title: 'Drop to attach', detail: attachableNames };
    }
    const { usable, detail } = summarizeDrop(
      mediaTypes,
      (mediaType) =>
        canAttachType(mediaType) &&
        (getAttachmentKind(mediaType) === 'image' || isPythonFile({ mediaType })),
      room
    );
    const otherFormat = getOtherFormatDrop(mediaTypes, canAttachType);
    if (!usable.length && otherFormat) return otherFormat;
    return usable.length
      ? { refused: false, title: 'Drop to attach', detail }
      : {
          refused: true,
          title: "These models can't all read that",
          detail: `Drop ${attachableNames}.`,
        };
  };
  const fileDrag = useFileDrop(formRef, {
    canDrop: (drag) => !getDropState(drag).refused,
    onDrop: onAddFiles,
  });
  const fileDrop = fileDrag && getDropState(fileDrag);

  // Grow with the content; CSS caps it at 4 lines on mobile and 6 lines on larger screens.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  const submit = () => {
    if (!isRunning && canSubmit) onSubmit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter submits, Shift+Enter inserts a newline, IME composition never submits.
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    ) {
      return;
    }
    event.preventDefault();
    submit();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  return (
    <>
      <EarlierFilesNotice
        files={filesLeftOut}
        onAttach={(files) => {
          textareaRef.current?.focus();
          void onAddFiles(files);
        }}
      />
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        aria-label="Compare prompt"
        data-file-drop={fileDrop ? (fileDrop.refused ? 'refuse' : 'accept') : undefined}
        className="file-drop-target glass-light relative flex min-w-0 flex-col gap-2 rounded-[1.4rem] border border-input bg-(--glass-field) p-2 shadow-[var(--glass-shine),0_12px_36px_hsl(225_60%_10%/0.1)] focus-within:border-ring focus-within:shadow-[0_0_0_3px_hsl(var(--ring)/0.18)]">
        {children}
        {followUp && (
          <div className="flex min-w-0 items-center gap-2 px-1 duration-150 ease-[var(--ease-out)] animate-in fade-in-0">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={isFollowingUp}
              disabled={isRunning || Boolean(followUp.blocker)}
              className={
                isFollowingUp
                  ? 'h-8 shrink-0 gap-1.5 rounded-full bg-accent px-3 text-accent-foreground hover:bg-accent hover:text-accent-foreground'
                  : 'h-8 shrink-0 gap-1.5 rounded-full px-3 text-muted-foreground hover:text-foreground'
              }
              onClick={followUp.onToggle}>
              <CornerDownRightIcon />
              Follow up
            </Button>
            <div className="min-w-0 text-xs text-muted-foreground">
              {followUp.blocker ? (
                <p>{followUp.blocker}</p>
              ) : (
                <>
                  <p className="truncate" title={followUp.parentPrompt}>
                    {isFollowingUp
                      ? `Continuing each model's answer to "${followUp.parentPrompt}"`
                      : 'Send a new comparison, or follow up on this one.'}
                  </p>
                  {followUp.leftOut && (
                    <p className="line-clamp-2" title={followUp.leftOut}>
                      Incomplete answers are left out: {followUp.leftOut}.
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {(attachments.length > 0 || readingFiles.length > 0) && (
          <ul aria-label="Attached files" className="flex min-w-0 gap-2 overflow-x-auto px-1 pt-1">
            {attachments.map((attachment) => (
              <li
                key={attachment.id}
                className={cn(
                  'composer-attachment-entry relative h-14 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-muted',
                  isDrawableImage(attachment)
                    ? 'w-14'
                    : canCheckData(attachment) || isDocument(attachment) || isPdf(attachment)
                      ? 'flex max-w-72'
                      : 'flex max-w-52 items-center gap-2 pr-8 pl-3'
                )}>
                {isDrawableImage(attachment) ? (
                  <button
                    type="button"
                    aria-label={`View ${attachment.name} full screen`}
                    className="block size-full transition-[scale] duration-150 ease-[var(--ease-out)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset motion-reduce:active:scale-100"
                    onClick={() => setPreviewImage(attachment)}>
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name}
                      draggable={false}
                      className="size-full object-cover"
                    />
                  </button>
                ) : canCheckData(attachment) ? (
                  <DataFileButton
                    attachment={attachment}
                    isUnasked
                    onOpen={() => setCheckedFile(attachment)}
                    className={CHIP_BUTTON}
                    iconClassName={CHIP_ICON}
                  />
                ) : isDocument(attachment) || isPdf(attachment) ? (
                  <OpenFileButton
                    attachment={attachment}
                    opening={isPdf(attachment) ? 'pdf' : 'text'}
                    className={CHIP_BUTTON}
                    iconClassName={CHIP_ICON}
                  />
                ) : (
                  <>
                    <FileTypeIcon name={attachment.name} className="-ml-1 size-9" />
                    <span className="truncate text-xs text-foreground" title={attachment.name}>
                      {attachment.name}
                    </span>
                  </>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label={`Remove ${attachment.name}`}
                  className={cn(
                    'absolute top-0.5 right-0.5 size-6 rounded-full p-0 shadow-sm [&_svg]:size-3',
                    // A thumbnail is a button of its own, which a larger area would cover.
                    !isDrawableImage(attachment) &&
                      'pointer-coarse:after:absolute pointer-coarse:after:-inset-3'
                  )}
                  onClick={() => {
                    // Not the prompt, which would open the keyboard on phones.
                    attachButtonRef.current?.focus();
                    onRemoveFile(attachment.id);
                  }}>
                  <XIcon />
                </Button>
              </li>
            ))}
            {readingFiles.map(({ id, name }) => (
              <li key={id} className="max-w-72 shrink-0">
                <ReadingFile
                  name={name}
                  className="h-14 gap-2 bg-muted p-1 text-sm"
                  iconClassName="size-11 sm:size-11"
                  onCancel={() => {
                    attachButtonRef.current?.focus();
                    onCancelReading(id);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="sr-only">
          {readingFiles.length > 0
            ? `Reading ${readingFiles.map(({ name }) => name).join(', ')}`
            : attachments.length > 0 &&
              `Attached: ${attachments.map(({ name }) => name).join(', ')}`}
        </p>
        <div className="flex min-w-0 items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={[
              ...(canAttachType('image/png') ? ATTACHMENT_TYPES.image : []),
              ...(canAttachType('text/csv') ? [PDF_MEDIA_TYPE, ...DATA_FILE_ACCEPT] : []),
              ...(canAttachType(DOCX_MEDIA_TYPE) ? [...DOCUMENT_ACCEPT, ...OLD_OFFICE_ACCEPT] : []),
            ].join(',')}
            multiple
            hidden
            tabIndex={-1}
            onChange={(event) => {
              if (event.target.files?.length) onAddFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <Button
            ref={attachButtonRef}
            type="button"
            variant="ghost"
            size="icon"
            // Stays pressable, so a press can say why files can't be attached.
            aria-disabled={!canAttach}
            title={attachHint}
            aria-label={`Attach files. ${attachHint}`}
            className="size-10 shrink-0 rounded-full text-muted-foreground hover:text-foreground aria-disabled:opacity-50 sm:size-11"
            onClick={() => (canAttach ? fileInputRef.current?.click() : toast(attachHint))}>
            <PaperclipIcon className="size-4" />
          </Button>
          <Textarea
            ref={textareaRef}
            rows={1}
            value={value}
            maxLength={MAX_PROMPT_LENGTH}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              isFollowingUp
                ? followUp?.leftOut
                  ? 'Follow up on the complete answers...'
                  : 'Follow up with every model...'
                : 'Ask every model the same question...'
            }
            aria-label={isFollowingUp ? 'Follow-up prompt' : 'Prompt'}
            aria-describedby="compare-composer-help"
            enterKeyHint="send"
            className="max-h-[calc(4*1.5rem+1rem)] min-h-10 min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-3 py-2 leading-6 shadow-none focus-visible:ring-0 sm:max-h-[calc(6*1.5rem+1rem)]"
          />
          {/* Distinct keys keep Stop and Send separate elements. Reusing one <button> lets the
            Stop click, once the run ends mid-click, finish as a submit and start a new run. */}
          {isRunning ? (
            <Button
              key="stop"
              type="button"
              onClick={onStop}
              className="size-10 shrink-0 rounded-full border border-destructive/30 bg-destructive/15 p-0 text-destructive shadow-sm duration-150 ease-[var(--ease-out)] animate-in fade-in-0 hover:bg-destructive/25 focus-visible:ring-destructive/30 motion-safe:zoom-in-90 sm:size-11">
              <SquareIcon className="size-4 fill-current" />
              <span className="sr-only">Stop all models</span>
            </Button>
          ) : (
            <Button
              key="send"
              type="submit"
              disabled={!canSubmit}
              title={disabledReason}
              className="size-10 shrink-0 rounded-full p-0 shadow-sm hover:shadow-lg sm:size-11">
              <SendHorizonalIcon className="size-4" />
              <span className="sr-only">Compare answers</span>
            </Button>
          )}
        </div>
        <p id="compare-composer-help" className="sr-only">
          Press Enter to compare. Press Shift and Enter for a new line.
          {disabledReason ? ` ${disabledReason}` : ''}
        </p>
        <FileDropOverlay state={fileDrop} />
      </form>
      <AttachmentViewer attachment={previewImage} onClose={() => setPreviewImage(undefined)} />
      <DataCheck
        attachment={checkedFile}
        onClose={() => setCheckedFile(undefined)}
        onAsk={(text) => {
          onChange((value.trim() ? `${value}\n\n${text}` : text).slice(0, MAX_PROMPT_LENGTH));
          textareaRef.current?.focus();
        }}
      />
    </>
  );
};

export default CompareComposer;
