import { useMemo, useRef, useState } from 'react';
import { getReplyAnswer } from '@/utils/reply-steps';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  ChevronDownIcon,
  Code2Icon,
  CopyIcon,
  GitBranchIcon,
  HatGlassesIcon,
  ImageIcon,
  PencilIcon,
  QuoteIcon,
  RefreshCwIcon,
  ReplaceIcon,
  ShareIcon,
  TextSelectIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { getVideoPrice, withPrice } from '@/utils/video-settings';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';

import {
  cancelQueuedChatJobAtom,
  clearSelectedMessagesAtom,
  editRequestMessageIdAtom,
  type IMessage,
  messagesAtom,
  queuedChatJobsAtom,
  regenerateWithMessageIdAtom,
  removeThreadMessagesByIdAtom,
  resendWaitHintAtom,
  threadBusyElsewhereAtom,
  selectedMessageIdsAtom,
  textSelectionMessageIdAtom,
  threadAtom,
} from '@/store';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import useSubmitMessage from '@/hooks/useSubmitMessage';
import { useThreadForks } from '@/hooks/useThreadForks';
import { canEditPrompt, getRegenerableId } from '@/utils/message-actions';
import type { ImageAttachment } from 'utils';
import { getMainPicture, readPicture } from '@/utils/chat-images';
import { shareWithFiles } from '@/utils/share-message';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';
import { canForkMessage } from '@/utils/thread-forks';
import { useBackDismiss } from '@/hooks/useBackDismiss';

type CopyableItem =
  | { type: 'text'; label: string; value: string }
  | { type: 'image'; label: string; value: ImageAttachment };

const stripQuoteMarkdown = (value: string) =>
  value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]/g, '')
    .trim();

const getCopyableItems = (message: IMessage | undefined) => {
  if (!message) return [];

  const items: CopyableItem[] = [];
  const codeBlocks = [...message.content.matchAll(/```[^\n]*\n([\s\S]*?)```/g)]
    .map((match) => match[1].trimEnd())
    .filter(Boolean);

  codeBlocks.forEach((code, index) => {
    items.push({
      type: 'text',
      label: codeBlocks.length === 1 ? 'Copy code' : `Copy code ${index + 1}`,
      value: code,
    });
  });

  const quoteLines: string[] = [];
  const quotes: string[] = [];
  const addQuote = () => {
    const quote = stripQuoteMarkdown(quoteLines.join('\n'));
    if (quote) quotes.push(quote);
    quoteLines.length = 0;
  };

  let insideCodeBlock = false;
  message.content.split('\n').forEach((line) => {
    if (/^\s*```/.test(line)) {
      addQuote();
      insideCodeBlock = !insideCodeBlock;
      return;
    }
    if (insideCodeBlock) return;
    if (/^\s*>/.test(line)) {
      quoteLines.push(line.replace(/^\s*>\s?/, ''));
      return;
    }
    addQuote();
  });
  addQuote();
  quotes.forEach((quote, index) => {
    items.push({
      type: 'text',
      label: quotes.length === 1 ? 'Copy quote' : `Copy quote ${index + 1}`,
      value: quote,
    });
  });

  const picture = getMainPicture(message);
  if (picture) items.push({ type: 'image', label: 'Copy image', value: picture });

  return items;
};

const MessageSelectionBar = () => {
  const liveIds = useAtomValue(selectedMessageIdsAtom);
  // On its way out nothing is selected any more, and it still shows what was.
  const [lastIds, setLastIds] = useState(liveIds);
  if (liveIds.length && liveIds !== lastIds) setLastIds(liveIds);
  const selectedIds = liveIds.length ? liveIds : lastIds;
  const messages = useAtomValue(messagesAtom);
  const thread = useAtomValue(threadAtom);
  const { findModel } = useByokModelAvailability();
  const clearSelection = useSetAtom(clearSelectedMessagesAtom);
  const removeMessages = useSetAtom(removeThreadMessagesByIdAtom);
  const queuedJobs = useAtomValue(queuedChatJobsAtom);
  const cancelQueuedJob = useSetAtom(cancelQueuedChatJobAtom);
  const busyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const setTextSelectionMessageId = useSetAtom(textSelectionMessageIdAtom);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isCopyMenuOpen, setIsCopyMenuOpen] = useState(false);
  const { forkThread } = useThreadForks();
  const { canResend, regenerateReply, unsentFollowerIds } = useSubmitMessage();
  const resendWaitHint = useAtomValue(resendWaitHintAtom);
  const setEditRequestMessageId = useSetAtom(editRequestMessageIdAtom);
  const setRegenerateWithMessageId = useSetAtom(regenerateWithMessageIdAtom);
  // The model picker opens once this menu has closed, so the two never overlap.
  const pickModelWhenMenuCloses = useRef(false);
  const selectedMessages = useMemo(
    () => messages.filter((message) => selectedIds.includes(message.id)),
    [messages, selectedIds]
  );
  const selectedText = selectedMessages
    .map((message) =>
      message.type === 'image_url'
        ? message.image_url.alt || 'Generated image'
        : getReplyAnswer(message).text
    )
    .filter(Boolean)
    .join('\n\n');
  const sharedFiles = selectedMessages.flatMap(({ imageAttachments, fileAttachments }) => [
    ...(imageAttachments ?? []),
    ...(fileAttachments ?? []),
  ]);
  // What is shared where files can't be: the text, then the files' names.
  const shareSummary = [selectedText, ...sharedFiles.map(({ name }) => name)]
    .filter(Boolean)
    .join('\n');
  const copyableItems = useMemo(
    () => (selectedIds.length === 1 ? getCopyableItems(selectedMessages[0]) : []),
    [selectedIds.length, selectedMessages]
  );

  // A long press selects messages, so touch screens reach a message's text from here.
  const textSelectableId =
    selectedIds.length === 1 && selectedMessages[0]?.type === 'text' && selectedMessages[0].content
      ? selectedMessages[0].id
      : undefined;
  const hasCopyMenu = copyableItems.length > 0 || !!textSelectableId;

  useBackDismiss(clearSelection, liveIds.length > 0);

  if (!selectedIds.length) return null;

  // A long press is the touch screen's right click, so a single selected message offers what its
  // context menu does. These carry words, not just icons: a title never shows on touch.
  const only =
    selectedIds.length === 1 && !thread?.metadata.isDemo ? selectedMessages[0] : undefined;
  const forkableId = canForkMessage(only) ? only?.id : undefined;
  const regenerableId = only && getRegenerableId(messages) === only.id ? only.id : undefined;
  // As in the message's own menu, videos offer no choice of model.
  const regenerateLabel =
    thread?.settings.modelType === 'video'
      ? withPrice(
          'Make another video',
          getVideoPrice(
            thread.settings.modelConfig,
            findModel(thread.settings.model)?.videoCapabilities,
            messages.findLast(({ role }) => role === 'user')?.imageAttachments
          )
        )
      : 'Regenerate reply';
  const canPickModel = Boolean(regenerableId) && only?.type !== 'video_url';
  const editableId = canEditPrompt(
    only,
    new Set<string>(queuedJobs.map(({ id }) => id)),
    new Set<string>(unsentFollowerIds)
  )
    ? only?.id
    : undefined;
  const fork = (incognito = false) => {
    if (!forkableId) return;
    void forkThread(forkableId, { incognito }).then((forked) => {
      if (forked) clearSelection();
    });
  };

  const copySelected = async () => {
    try {
      await navigator.clipboard.writeText(selectedText);
      toast.success('Messages copied');
    } catch (error) {
      console.error('Failed to copy messages:', error);
      toast.error("Couldn't copy the messages");
    }
  };

  const shareSelected = async () => {
    if (!shareSummary) return;
    try {
      if (typeof navigator.share === 'function')
        await shareWithFiles(selectedText, sharedFiles, shareSummary);
      else {
        await navigator.clipboard.writeText(shareSummary);
        toast.success('Messages copied');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Failed to share messages:', error);
      toast.error("Couldn't share the messages");
    }
  };

  const copyItem = async (item: CopyableItem) => {
    try {
      if (item.type === 'text') {
        await navigator.clipboard.writeText(item.value);
      } else {
        if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
          throw new Error('Image clipboard is not supported');
        }

        const blob = await readPicture(item.value);
        if (!blob) {
          toast.error(FILE_MISSING_TEXT);
          return;
        }
        if (!blob.type.startsWith('image/')) throw new Error('Image data is invalid');

        await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      }
      toast.success(`${item.label.replace(/^Copy /, '')} copied`);
    } catch (error) {
      console.error(`Failed to copy ${item.label.toLowerCase()}:`, error);
      toast.error(`${item.label} couldn't be copied`);
    }
  };

  const deleteSelected = () => {
    if (!thread) return;
    if (busyElsewhere) {
      toast.info(BUSY_ELSEWHERE_REFUSAL);
      return;
    }
    // A prompt still waiting is cancelled too, or it would still go out after its bubble is gone.
    const selectedRequestIds = new Set<string>(
      selectedMessages.flatMap(({ metadata }) => (metadata.requestId ? [metadata.requestId] : []))
    );
    queuedJobs
      .filter(({ id }) => selectedRequestIds.has(id))
      .forEach(({ id }) => cancelQueuedJob(id));
    removeMessages({ threadId: thread.id, ids: selectedIds });
    setIsDeleteDialogOpen(false);
    toast.success(
      `${selectedIds.length} ${selectedIds.length === 1 ? 'message' : 'messages'} deleted`
    );
  };

  return (
    <>
      <div className="flex min-h-14 items-center justify-between gap-2 rounded-2xl border border-border/80 bg-card px-2 py-1.5 shadow-[0_8px_28px_hsl(var(--foreground)/0.1)] sm:min-h-16 sm:px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 shrink-0 rounded-full"
            aria-label="Cancel message selection"
            title="Cancel selection"
            onClick={clearSelection}>
            <XIcon />
          </Button>
          {/* The actions leave no room for the words on a phone. */}
          <span className="truncate text-sm font-medium tabular-nums">
            {selectedIds.length}
            <span className="max-sm:sr-only">
              {selectedIds.length === 1 ? ' message' : ' messages'} selected
            </span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center overflow-hidden rounded-full border border-border/60 bg-muted/20">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className={
                hasCopyMenu ? 'size-10 rounded-l-full rounded-r-none' : 'size-10 rounded-full'
              }
              aria-label="Copy selected messages"
              title="Copy"
              disabled={!selectedText}
              onClick={() => void copySelected()}>
              <CopyIcon />
            </Button>
            {hasCopyMenu && (
              <DropdownMenu open={isCopyMenuOpen} onOpenChange={setIsCopyMenuOpen}>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-l-none rounded-r-full border-l border-border/60 px-2"
                    aria-label="More copy options"
                    title="More copy options">
                    <ChevronDownIcon
                      className={`size-4 transition-transform duration-200 ${
                        isCopyMenuOpen ? 'rotate-0' : 'rotate-180'
                      }`}
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44">
                  {textSelectableId && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setTextSelectionMessageId(textSelectableId);
                        clearSelection();
                      }}>
                      <TextSelectIcon />
                      Select text
                    </DropdownMenuItem>
                  )}
                  {copyableItems.map((item, index) => (
                    <DropdownMenuItem
                      key={`${item.type}-${index}`}
                      onSelect={() => void copyItem(item)}>
                      {item.type === 'image' ? (
                        <ImageIcon />
                      ) : item.label.startsWith('Copy quote') ? (
                        <QuoteIcon />
                      ) : (
                        <Code2Icon />
                      )}
                      {item.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {editableId && (
            <Button
              type="button"
              variant="ghost"
              className="h-10 gap-1.5 rounded-full px-3 aria-disabled:opacity-50 max-[359px]:px-1.5"
              // Pressable while it waits, to say why.
              aria-disabled={!canResend}
              onClick={() => {
                if (!canResend) {
                  toast.info(resendWaitHint);
                  return;
                }
                setEditRequestMessageId(editableId);
                clearSelection();
              }}>
              <PencilIcon />
              Edit
            </Button>
          )}
          {(regenerableId || forkableId) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-10 rounded-full px-3 max-[359px]:px-1.5"
                  aria-label="More actions for this reply">
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-44"
                onCloseAutoFocus={(event) => {
                  if (!pickModelWhenMenuCloses.current) return;
                  pickModelWhenMenuCloses.current = false;
                  event.preventDefault();
                  if (!regenerableId) return;
                  setRegenerateWithMessageId(regenerableId);
                  clearSelection();
                }}>
                {regenerableId && (
                  <DropdownMenuItem
                    aria-disabled={!canResend}
                    className="aria-disabled:opacity-50"
                    onSelect={() => {
                      if (!canResend) toast.info(resendWaitHint);
                      else {
                        void regenerateReply(regenerableId).then((sent) => {
                          if (sent) clearSelection();
                        });
                      }
                    }}>
                    <RefreshCwIcon />
                    {regenerateLabel}
                  </DropdownMenuItem>
                )}
                {canPickModel && (
                  <DropdownMenuItem
                    aria-disabled={!canResend}
                    className="aria-disabled:opacity-50"
                    onSelect={() => {
                      if (!canResend) toast.info(resendWaitHint);
                      else pickModelWhenMenuCloses.current = true;
                    }}>
                    <ReplaceIcon />
                    Regenerate with...
                  </DropdownMenuItem>
                )}
                {forkableId && (
                  <DropdownMenuItem onSelect={() => fork()}>
                    <GitBranchIcon />
                    Fork from here
                  </DropdownMenuItem>
                )}
                {forkableId && !thread?.metadata.incognito && (
                  <DropdownMenuItem onSelect={() => fork(true)}>
                    <HatGlassesIcon />
                    Fork incognito
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 rounded-full"
            aria-label="Share selected messages"
            title="Share"
            disabled={!shareSummary}
            onClick={() => void shareSelected()}>
            <ShareIcon />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-10 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
            aria-label="Delete selected messages"
            title="Delete"
            onClick={() => setIsDeleteDialogOpen(true)}>
            <Trash2Icon />
          </Button>
        </div>
      </div>
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent className="origin-center">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete selected messages?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete {selectedIds.length} selected{' '}
              {selectedIds.length === 1 ? 'message' : 'messages'} from this chat.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={deleteSelected}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default MessageSelectionBar;
