import {
  Fragment,
  memo,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type SyntheticEvent,
  useMemo,
} from 'react';
import clsx from 'clsx';
import type { ImageAttachment as ImageAttachmentData } from 'utils';
import {
  AlertCircleIcon,
  CopyIcon,
  GitBranchIcon,
  HatGlassesIcon,
  PencilIcon,
  RefreshCwIcon,
  ReplaceIcon,
  RotateCcwIcon,
  SendHorizonalIcon,
  ShareIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { shareWithFiles } from '@/utils/share-message';
import { BUSY_ELSEWHERE_REFUSAL } from '@/utils/chat-tab-locks';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';

import { atom, useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';

import {
  IMessageCommons,
  ITextMessage,
  IImageMessage,
  IVideoMessage,
  isTextSelectionMessageAtom,
  forgetPreviousReplyAtom,
  removeThreadMessageAtom,
  chatsBusyElsewhereAtom,
  resendWaitHintAtom,
  restoreThreadMessageAtom,
  selectMessageAtom,
  selectedMessageAtom,
  selectionModeAtom,
  editRequestMessageIdAtom,
  isEditRequestedAtom,
  isRegenerateWithRequestedAtom,
  regenerateWithMessageIdAtom,
  textSelectionMessageIdAtom,
  toggleSelectedMessageAtom,
  threadAtom,
  threadBusyElsewhereAtom,
  updateVideoReplyAtom,
} from '@/store';
import { UserInfo } from '@/components/Thread';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import ImageGenerating from '@/components/Thread/ImageGenerating';
import { composerAtom } from '@/hooks/useChatTools';
import { getMadePicture, isEditablePicture } from '@/utils/chat-pictures';
import { PictureQuestion, SourcePictures } from './ChatPictures';
import FoundImages from './FoundImages';
import SaveReportButton from '@/components/SavedReports/SaveReportButton';
import {
  PicturesLeftOutNotice,
  ProjectSearchNotice,
  ProjectSearchStatus,
  Sources,
  UnreadLinks,
  WebActivityStatus,
  WebProblemNotice,
} from './Sources';

import CopyButton from './CopyButton';
import Image from './Image';
import Text from './Text';
import ImageAttachment from './ImageAttachment';
import { useOpenDataCheck } from '@/components/DataCheck';
import { useOpenChatImage } from '@/components/Thread/ChatImageViewer';
import { isDrawableImage } from '@/utils';
import {
  chatImageId,
  getMainPicture,
  isViewableAttachment,
  readPicture,
} from '@/utils/chat-images';
import ReplyPrice from './ReplyPrice';
import { formatDuration, getReplyMs } from '@/utils/thread-stats';
import { getReplyAnswer, isBetweenRuns } from '@/utils/reply-steps';
import { FILE_MISSING_TEXT } from '@/utils/stored-files';
import MessageEditor from './MessageEditor';
import ReplyStatus from './ReplyStatus';
import ReplySteps, { RunResults } from './ReplySteps';
import ForkVersions from './ForkVersions';
import RegenerateWith from './RegenerateWith';
import ProfileAvatar from '@/components/ProfileAvatar';
import { ModelLogo } from '@/components/ModelCombobox';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import type { ForkLink } from '@/utils/thread-forks';
import Video from './Video';

/** The earlier reply whose actions a tap showed: one at a time, since touch has no hover. */
const revealedActionsAtom = atom<string | null>(null);

/** A press on a link belongs to the link, so the browser's own menu can open or copy it. */
/** The player's controls take presses of their own, such as holding to move through the clip. */
const isOnPlayer = (target: EventTarget) =>
  target instanceof Element && target.closest('video') !== null;

const isOnLink = (target: EventTarget) =>
  target instanceof Element && target.closest('a[href]') !== null;

interface ExtraProps extends IMessageCommons {
  /** The listed model that wrote a reply, for its maker's mark. Unlisted models show none. */
  modelOption?: Pick<ModelOption, 'provider' | 'text'>;
  message?: ITextMessage;
  image_url?: IImageMessage['image_url'];
  video_url?: IVideoMessage['video_url'];
  /** Set only on the latest user message whose request failed or was interrupted. */
  onRetry?: () => void;
  canRetry?: boolean;
  /** Prompts never sent after this one, which go out after it. */
  retryFollowers?: number;
  /** Another tab is sending this prompt; it shows here once that tab is done. */
  inAnotherTab?: boolean;
  /** The newest assistant reply keeps its actions visible; older ones show them on hover. */
  isLatest?: boolean;
  /** Set on the user's messages: sends this message again with new text. */
  onEdit?: (id: string, content: string) => Promise<boolean>;
  /** How many messages follow this one, which an edit replaces. */
  messagesAfter?: number;
  /** Set on the newest reply: asks for it again. */
  onRegenerate?: (id: string) => Promise<boolean>;
  /** Set with `onRegenerate`: asks another of `regenerateModels` for it. */
  onRegenerateWith?: (id: string, model: ModelOption) => void;
  /** What asking again does, when it isn't replacing the reply: a new video, at a price. */
  regenerateLabel?: string;
  /** What asking again costs, for the actions that pay for a video. */
  retryPrice?: string;
  /** What sending an edit does, when it isn't replacing what follows. */
  editNote?: string;
  /** This video's prompt still waits in the chat's queue. */
  isWaitingTurn?: boolean;
  regenerateModels?: readonly ModelOption[];
  /** False while a reply is running or queued. */
  canResend?: boolean;
  /** Set on finished replies: copies the chat up to this reply into a new chat. */
  onFork?: (id: string, incognito?: boolean) => void;
  /** Offer an incognito fork too. Forks of an incognito chat are always incognito. */
  canForkIncognito?: boolean;
  /** Other chats that branch at this reply. */
  forkLinks?: ForkLink[];
  /** Set on a prompt still waiting in the chat's queue. */
  queued?: {
    /** The chat's queue waits for the person after a reply that didn't finish. */
    paused: boolean;
    /** Takes the prompt back into the composer. */
    onCancel: () => void;
    /** Set on a paused chat's next prompt: lets the queue go on. */
    onSendNow?: () => void;
    /** Other prompts wait after this one, and go on with it. */
    hasFollowers?: boolean;
  };
}

// A message gets the user's picture or the assistant's profile, by its role.
type MessageProps = ExtraProps &
  Partial<UserInfo['user'] & UserInfo['assistant']> &
  (ITextMessage | IImageMessage | IVideoMessage);

const MessageContent = ({
  name,
  messageClassNames,
  avatarImageSrc,
  assistantProfile,
  modelOption,
  type,
  id,
  content,
  reasoning,
  image_url: image,
  video_url: video,
  imageAttachments,
  fileAttachments,
  pendingImages = 0,
  editedPictures,
  pythonRuns,
  pythonProgress,
  sources,
  foundImages,
  searchQueries,
  firecrawlQueries,
  citations,
  unreadLinks,
  searchService,
  webProblem,
  arePicturesLeftOut,
  webActivity,
  projectSearch,
  projectActivity,
  role,
  metadata,
  onRetry,
  retryFollowers = 0,
  inAnotherTab = false,
  canRetry = true,
  isLatest = false,
  onEdit,
  messagesAfter = 0,
  onRegenerate,
  onRegenerateWith,
  regenerateModels,
  regenerateLabel = 'Regenerate reply',
  retryPrice,
  editNote,
  isWaitingTurn = false,
  canResend = true,
  onFork,
  canForkIncognito = false,
  forkLinks,
  queued,
}: MessageProps) => {
  const [isEditing, setIsEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  // Cancelling unmounts the focused field, so focus goes back to the Edit button it came from.
  const returnFocusToEdit = useRef(false);
  // Edit chosen from the menu opens once the menu has closed: while open, it holds focus.
  const editWhenMenuCloses = useRef(false);
  const {
    model,
    usage,
    imageUsageUnreported,
    cost,
    requests,
    firecrawlCredits,
    finishReason,
    cancelled,
    requestState,
    emptyResponse,
    reasoningComplete,
    assistantName,
  } = metadata;
  const thread = useAtomValue(threadAtom);
  const removeThreadMessage = useSetAtom(removeThreadMessageAtom);
  const forgetPreviousReply = useSetAtom(forgetPreviousReplyAtom);
  const store = useStore();
  const restoreThreadMessage = useSetAtom(restoreThreadMessageAtom);
  const updateVideoReply = useSetAtom(updateVideoReplyAtom);
  const selectMessage = useSetAtom(selectMessageAtom);
  const toggleSelectedMessage = useSetAtom(toggleSelectedMessageAtom);
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  const isSelectionMode = useAtomValue(selectionModeAtom);
  const isSelected = useAtomValue(selectedMessageAtom(id));
  const isSelectingText = useAtomValue(isTextSelectionMessageAtom(id));
  const setTextSelectionMessageId = useSetAtom(textSelectionMessageIdAtom);
  const isEditRequested = useAtomValue(isEditRequestedAtom(id));
  const setEditRequestMessageId = useSetAtom(editRequestMessageIdAtom);
  const isRegenerateWithRequested = useAtomValue(isRegenerateWithRequestedAtom(id));
  const setRegenerateWithMessageId = useSetAtom(regenerateWithMessageIdAtom);
  const [isPickingModel, setIsPickingModel] = useState(false);
  // As with Edit, the picker opens once the menu it was chosen from has closed.
  const pickModelWhenMenuCloses = useRef(false);
  const articleRef = useRef<HTMLElement>(null);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressNextClick = useRef(false);
  const isTouchInteraction = useRef(false);
  const pressedOnSelection = useRef(false);
  const showDetailedUsage = thread?.settings.showDetailedUsage ?? false;
  const isImage = type === 'image_url';
  const isVideo = type === 'video_url';
  const openChatImage = useOpenChatImage();
  const openDataCheck = useOpenDataCheck();
  const openAttachment = (attachment: ImageAttachmentData) =>
    openChatImage && isViewableAttachment(attachment)
      ? () => openChatImage(chatImageId(id, attachment.id))
      : undefined;
  const isUser = role === 'user';
  const editPicture = useAtomValue(composerAtom)?.editPicture;
  const getEdit = (picture: ImageAttachmentData) =>
    editPicture && !isSelectionMode && isEditablePicture(picture)
      ? () => editPicture(picture)
      : undefined;
  const mainPicture = isImage && getMadePicture({ id, type, image_url: image });
  // Demo replies are examples, not a run the visitor made. A demo captured with an API key says
  // so, since a free model can't search or make images.
  const displayModel = thread?.metadata.isDemo
    ? thread.metadata.demoKeyModel
      ? `Example - ${thread.metadata.demoKeyModel} with an API key`
      : modelOption
        ? `Example - ${modelOption.text}`
        : 'Example'
    : model;
  // The mark sits beside the name it stands for, so it is decorative. Examples have none.
  const creditsChip = firecrawlCredits ? (
    <span
      title="What this reply's searches and page reads cost, as Firecrawl reports it."
      className="inline-flex items-center rounded-full border border-border/70 bg-background/70 px-2.5 py-1 font-medium shadow-sm">
      Firecrawl: {firecrawlCredits.toLocaleString()} {firecrawlCredits === 1 ? 'credit' : 'credits'}
    </span>
  ) : null;
  const replyMs = isUser ? undefined : getReplyMs(metadata);
  const timeChip = replyMs !== undefined && (
    <span
      title="From sending to the finished reply, without time spent waiting for you."
      className="inline-flex items-center rounded-full border border-border/70 bg-background/70 px-2.5 py-1 font-medium shadow-sm">
      Time: {formatDuration(replyMs)}
    </span>
  );
  const modelLabel = displayModel && (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      {/* Phones hide the name beside the reply. */}
      {assistantName && (
        <span className="mr-1 max-w-[45%] shrink-0 truncate text-[11px] font-medium text-muted-foreground sm:hidden">
          {assistantName}
        </span>
      )}
      {modelOption && !thread?.metadata.isDemo && (
        <ModelLogo model={modelOption} className="size-3.5" />
      )}
      <span className="min-w-0 break-words font-mono text-[11px] text-muted-foreground [font-variant-ligatures:none] [overflow-wrap:anywhere]">
        {displayModel}
      </span>
    </span>
  );
  const showActions =
    !isUser && !isImage && !isVideo && requestState !== 'streaming' && Boolean(content.trim());
  // An empty reply can be regenerated too. A picture or video keeps it in the menus: one stray tap
  // here would replace the result and may be billed again.
  const showRegenerate =
    Boolean(onRegenerate) && !isImage && !isVideo && requestState !== 'streaming';
  // Touch screens have no hover, so a tap on an earlier reply shows its actions.
  const [revealedId, setRevealedId] = useAtom(revealedActionsAtom);
  const isRevealed = revealedId === id;
  const canEdit = Boolean(onEdit);
  const waitHint = useAtomValue(resendWaitHintAtom);
  const resendHint = canResend ? undefined : waitHint;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => clearLongPress, []);
  useEffect(() => {
    if (!isEditRequested) return;
    setEditRequestMessageId(null);
    if (canEdit) setIsEditing(true);
  }, [canEdit, isEditRequested, setEditRequestMessageId]);
  // Videos offer no choice of model yet: each one's lengths and sizes differ too much to carry over.
  const canPickModel = Boolean(onRegenerateWith && regenerateModels) && !isVideo;
  useEffect(() => {
    if (!isRegenerateWithRequested) return;
    setRegenerateWithMessageId(null);
    if (canPickModel) setIsPickingModel(true);
  }, [canPickModel, isRegenerateWithRequested, setRegenerateWithMessageId]);
  useEffect(() => {
    if (isEditing || !returnFocusToEdit.current) return;
    returnFocusToEdit.current = false;
    editButtonRef.current?.focus();
  }, [isEditing]);

  // "Select text" from the selection bar: the text starts fully selected, so its handles show
  // where the browser offers them, and a tap anywhere else puts it back.
  useEffect(() => {
    if (!isSelectingText) return;
    const article = articleRef.current;
    const text = article?.querySelector('.message');
    const selection = window.getSelection();
    if (text && selection) {
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    const leaveOnOutsidePress = (event: Event) => {
      if (event.target instanceof Node && article?.contains(event.target)) return;
      setTextSelectionMessageId(null);
    };
    document.addEventListener('pointerdown', leaveOnOutsidePress, true);
    return () => {
      document.removeEventListener('pointerdown', leaveOnOutsidePress, true);
      // Also on unmount, so a chat opened later does not find this message still selectable.
      setTextSelectionMessageId((current) => (current === id ? null : current));
    };
  }, [id, isSelectingText, setTextSelectionMessageId]);
  useEffect(() => {
    if (!isVideo || !video?.url.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(video.url);
  }, [isVideo, video?.url]);
  const answer = useMemo(
    () => getReplyAnswer({ content, pythonRuns, citations, projectSearch }),
    [citations, content, projectSearch, pythonRuns]
  );
  const chatOrigin = isUser ? 'origin-right' : 'origin-left';
  const shareText = isImage
    ? image?.alt || 'Generated image'
    : isVideo
      ? 'Generated video'
      : [
          answer.text,
          ...(imageAttachments || []).map(({ name }) => name),
          ...(fileAttachments || []).map(({ name }) => name),
        ]
          .filter(Boolean)
          .join('\n');
  const picture = getMainPicture({ type, image_url: image, imageAttachments });

  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      toast.success('Message copied');
    } catch (error) {
      console.error('Failed to copy message:', error);
      toast.error("Couldn't copy the message");
    }
  };

  const shareMessage = async () => {
    if (!shareText) return;

    if (typeof navigator.share === 'function') {
      try {
        await shareWithFiles(
          answer.text,
          isImage ? [] : [...(imageAttachments || []), ...(fileAttachments || [])],
          shareText
        );
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        console.error('Failed to share message:', error);
        toast.error("Couldn't share the message");
      }
      return;
    }

    await copyMessage();
  };

  const copyImage = async () => {
    if (!picture) return;

    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('Image clipboard is not supported');
      }

      const blob = await readPicture(picture);
      if (!blob) {
        toast.error(FILE_MISSING_TEXT);
        return;
      }
      if (!blob.type.startsWith('image/')) throw new Error('Image data is invalid');

      await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
      toast.success('Image copied');
    } catch (error) {
      console.error('Failed to copy image:', error);
      toast.error("Couldn't copy the image");
    }
  };

  // Deleting is forgiven with Undo rather than guarded by a confirmation dialog.
  const deleteMessage = () => {
    if (!thread) return;

    const threadId = thread.id;
    if (store.get(chatsBusyElsewhereAtom)[threadId]) {
      toast.info(BUSY_ELSEWHERE_REFUSAL);
      return;
    }
    const removed = removeThreadMessage({ threadId, id });
    if (!removed) return;
    // Swapping versions after this would leave Undo putting the message back in the wrong one.
    forgetPreviousReply(threadId);

    toast('Message deleted', {
      action: { label: 'Undo', onClick: () => restoreThreadMessage({ threadId, ...removed }) },
    });
  };

  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const selectFromLongPress = () => {
    clearLongPress();
    suppressNextClick.current = true;
    selectMessage(id);
  };

  /**
   * The model picker opens elsewhere on the page, but React still sends its presses up through the
   * message. They are left alone rather than stopped, or a press outside would not close it.
   */
  const isOutside = ({ currentTarget, target }: SyntheticEvent<HTMLElement>) =>
    !(target instanceof Node && currentTarget.contains(target));

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (isOutside(event)) return;
    isTouchInteraction.current = event.pointerType !== 'mouse';
    // Not every browser follows a long press with a click, so one never swallows the next tap.
    suppressNextClick.current = false;
    // Read before the press moves the selection: a right click on an unselected word selects
    // it on macOS, which must not stand for text the reader chose.
    const selection = window.getSelection();
    pressedOnSelection.current =
      event.pointerType === 'mouse' &&
      !!selection &&
      !selection.isCollapsed &&
      selection.rangeCount > 0 &&
      selection.getRangeAt(0).intersectsNode(event.currentTarget);
    if (
      !isSelectionMode &&
      !isEditing &&
      (isOnLink(event.target) || (isOnPlayer(event.target) && event.pointerType !== 'mouse'))
    ) {
      // Cancelling a touch press also skips the menu trigger's own long-press timer; it keeps
      // the tap and the browser's long-press menu.
      if (event.pointerType !== 'mouse') event.preventDefault();
      return;
    }
    // While editing, a long press belongs to the field: it is how touch users paste. While
    // selecting text, it belongs to the text.
    if (event.pointerType === 'mouse' || isSelectionMode || isEditing || isSelectingText) return;
    longPressTimer.current = setTimeout(selectFromLongPress, 500);
  };

  const handleSelectionClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (!isSelectionMode || isEditing || isOutside(event)) return;

    event.preventDefault();
    event.stopPropagation();

    if (suppressNextClick.current) {
      suppressNextClick.current = false;
      return;
    }

    toggleSelectedMessage(id);
  };

  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (isOutside(event)) return;
    if (suppressNextClick.current) {
      suppressNextClick.current = false;
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest('button, a, input, textarea, select, [role="button"], pre, code')
    ) {
      return;
    }
    if (isSelectionMode && !isEditing) {
      toggleSelectedMessage(id);
      return;
    }
    // A tap on an earlier reply shows its actions; any other tap puts them away.
    if (isTouchInteraction.current && !isEditing && !isSelectingText) {
      setRevealedId(showActions && !isLatest && !isRevealed ? id : null);
    }
  };

  const modelPicker = canPickModel && onRegenerateWith && regenerateModels && (
    <RegenerateWith
      messageId={id}
      type={isImage ? 'image' : 'text'}
      value={model}
      models={regenerateModels}
      open={isPickingModel}
      onOpenChange={setIsPickingModel}
      onPick={onRegenerateWith}
      canResend={canResend}
      trigger={isImage ? 'menus' : 'arrow'}
    />
  );
  const actionButtons = (showActions || showRegenerate) && (
    <span
      className={clsx(
        // After the model name, so buttons hidden until hover leave no gap before it.
        'ml-1 flex items-center',
        isSelectionMode && 'invisible',
        !isLatest &&
          !isRevealed &&
          'hidden opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 focus-within:opacity-100 [@media(hover:hover)]:flex'
      )}>
      {showActions && (
        <CopyButton
          text={answer.text}
          label="Message"
          className="hover:text-foreground pointer-coarse:size-9"
        />
      )}
      {showActions && canShare && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title="Share message"
          className="size-7 text-muted-foreground hover:text-foreground active:scale-[0.95] pointer-coarse:size-9"
          onClick={() => void shareMessage()}>
          <ShareIcon className="size-3.5" />
          <span className="sr-only">Share message</span>
        </Button>
      )}
      {showRegenerate && onRegenerate && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={resendHint ?? 'Regenerate reply'}
          // Pressable while it waits, to say why: a title never shows on touch.
          aria-disabled={!canResend}
          className={clsx(
            'size-7 text-muted-foreground hover:text-foreground active:scale-[0.95] aria-disabled:opacity-50 pointer-coarse:size-9',
            modelPicker && 'rounded-r-none'
          )}
          onClick={() => (canResend ? void onRegenerate(id) : toast.info(waitHint))}>
          <RefreshCwIcon className="size-3.5" />
          <span className="sr-only">Regenerate reply</span>
        </Button>
      )}
      {showRegenerate && modelPicker}
      {/* The least familiar icon here, so its name shows at once rather than after the
          browser's title delay. */}
      {onFork && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground active:scale-[0.95] pointer-coarse:size-9"
              onClick={() => onFork(id)}>
              <GitBranchIcon className="size-3.5" />
              <span className="sr-only">Fork from here</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Fork from here</TooltipContent>
        </Tooltip>
      )}
    </span>
  );

  return (
    <>
      <ContextMenu>
        {/* While editing, right-click and long press open the field's own menu, with Paste. Once a
            long press has selected the message, holding on must not open this menu as well. */}
        <ContextMenuTrigger
          asChild
          disabled={isEditing || isSelectingText || isSelectionMode || isPickingModel}>
          <article
            ref={articleRef}
            className={clsx(
              'chat chat-message-entry relative flex w-full min-w-0 scroll-mb-10 select-none outline-none transition-[background-color,box-shadow,filter] duration-150 data-[state=open]:z-20 data-[state=open]:bg-accent/40 data-[state=open]:blur-[1px] data-[state=open]:ring-1 data-[state=open]:ring-ring/30 data-[state=open]:ring-offset-2 data-[state=open]:ring-offset-background',
              'group/message my-5 rounded-2xl',
              isSelected && 'chat-selection-highlight',
              chatOrigin
            )}
            data-message-id={id}
            aria-label={isUser ? 'Your message' : 'Reply'}
            data-type={type}
            data-selected={isSelected ? 'true' : undefined}
            onPointerDown={handlePointerDown}
            onPointerUp={clearLongPress}
            onPointerCancel={clearLongPress}
            onPointerLeave={clearLongPress}
            onClickCapture={handleSelectionClickCapture}
            onClick={handleClick}
            // A right click on text the reader selected, or a link, opens the browser's menu
            // (Copy, Open in new tab). Stopping it here, before the menu trigger's own handler,
            // leaves that menu closed.
            onContextMenuCapture={(event) => {
              if (isOutside(event)) return;
              if (
                (pressedOnSelection.current || isOnLink(event.target)) &&
                !isSelectionMode &&
                !isEditing
              ) {
                event.stopPropagation();
              }
              pressedOnSelection.current = false;
            }}
            onContextMenu={(event) => {
              // Android raises this on a long press; letting it through keeps the text's own menu.
              if (isSelectingText || isOutside(event)) return;
              if (!isEditing && (isSelectionMode || isTouchInteraction.current)) {
                event.preventDefault();
                event.stopPropagation();
                // Android can raise this before the long press timer ends: same press, same result.
                if (longPressTimer.current !== null) selectFromLongPress();
              }
            }}>
            <div
              className={clsx(
                'w-full min-w-0',
                isUser ? 'ml-auto max-w-[min(92%,46rem)]' : 'w-full max-w-[52rem]'
              )}>
              <div
                className={clsx(
                  // Clip, as hidden would hold a code block's sticky header. It reaches 4px past its
                  // content, so focus rings aren't cut.
                  '-m-1 flex min-w-0 items-start gap-2 overflow-clip p-1 sm:gap-3',
                  isUser && 'flex-row-reverse'
                )}>
                {/* Name and User or Profile Image */}
                {/* Phones skip avatars so the reply gets the whole width. */}
                {!isImage && !isVideo && (
                  <div className="hidden w-14 shrink-0 flex-col items-center justify-center gap-1 sm:flex">
                    {isUser ? (
                      <div className="size-10 overflow-hidden rounded-full border border-border bg-muted">
                        <img
                          className="size-full object-cover"
                          src={avatarImageSrc}
                          alt={name || (isUser ? 'You' : 'Assistant')}
                          height={40}
                          width={40}
                        />
                      </div>
                    ) : (
                      <ProfileAvatar profile={assistantProfile ?? 'normal'} />
                    )}
                    {/* 11px fits every profile's longest word in the column; long names take two lines. */}
                    <span
                      className={clsx(
                        'line-clamp-2 w-14 text-center text-[11px] leading-[14px] text-muted-foreground [overflow-wrap:anywhere]',
                        // An assistant's name shows as it was typed.
                        !assistantName && 'capitalize'
                      )}>
                      {name}
                    </span>
                  </div>
                )}
                {/* Image or Message */}
                {isImage && image && image.size ? (
                  <Image
                    key={image.url || image.fileId}
                    image={image}
                    model={displayModel}
                    onOpen={() => openChatImage?.(chatImageId(id))}
                    onEdit={mainPicture ? getEdit(mainPicture) : undefined}
                    viewerId={chatImageId(id)}
                  />
                ) : isVideo && video ? (
                  <Video
                    id={id}
                    video={video}
                    model={model}
                    isKept={Boolean(thread && !thread.metadata.incognito)}
                    isQueued={isWaitingTurn || requestState === 'unsent'}
                    checksOnOpen={!isBusyElsewhere}
                    onChange={(next, totalMs) =>
                      updateVideoReply({ threadId: thread?.id || '', id, video: next, totalMs })
                    }
                  />
                ) : (
                  <div
                    className={clsx(
                      'flex min-w-0 flex-col gap-2',
                      isUser ? 'items-end' : 'items-start',
                      isUser && imageAttachments?.length
                        ? 'w-fit max-w-full rounded-2xl bg-muted/30 p-1.5 has-[.message_figure]:w-full'
                        : 'w-full'
                    )}>
                    {!isUser && (
                      <ReplySteps
                        key={id}
                        runs={pythonRuns}
                        reasoning={reasoning}
                        reasoningComplete={reasoningComplete}
                        lines={answer.lines}
                        isStreaming={requestState === 'streaming'}
                      />
                    )}
                    {/* Above the answer, which is written after them: the thread follows its end. */}
                    {!isUser && foundImages?.length ? (
                      <FoundImages
                        messageId={id}
                        images={foundImages}
                        eager={isLatest || requestState === 'streaming'}
                      />
                    ) : null}
                    {!isUser && pythonRuns?.length ? (
                      <RunResults runs={pythonRuns} isAnnounced={requestState === 'streaming'} />
                    ) : null}
                    {answer.text &&
                      (isEditing && onEdit ? (
                        <MessageEditor
                          initialValue={content}
                          messagesAfter={messagesAfter}
                          note={editNote}
                          canSend={canResend}
                          waitHint={waitHint}
                          onCancel={() => {
                            returnFocusToEdit.current = true;
                            setIsEditing(false);
                          }}
                          onSend={async (edited) => {
                            const accepted = await onEdit(id, edited);
                            if (accepted) setIsEditing(false);
                            return accepted;
                          }}
                        />
                      ) : (
                        <Text
                          // A new line in the place of the last one fades in from its first word.
                          key={answer.start}
                          isUser={isUser}
                          // Not sent yet: a lighter bubble, which settles once its turn comes.
                          messageClassNames={clsx(
                            messageClassNames,
                            'transition-[background-color,border-color] duration-150',
                            isUser && queued && 'border-primary/60 bg-primary/80'
                          )}
                          message={answer.text}
                          isSelectable={isSelectingText}
                          sources={sources}
                          citations={answer.citations}
                          projectSources={projectSearch?.sources}
                          projectCitations={answer.projectCitations}
                          isStreaming={!isUser && requestState === 'streaming'}
                        />
                      ))}
                    {/* Below any text so far: the model often writes a line, then searches. */}
                    {!isUser && requestState === 'streaming' && webActivity && (
                      <WebActivityStatus
                        activity={webActivity.activity}
                        detail={webActivity.detail}
                      />
                    )}
                    {!isUser && requestState === 'streaming' && projectActivity && (
                      <ProjectSearchStatus activity={projectActivity} />
                    )}
                    {!isUser &&
                      requestState === 'streaming' &&
                      (pythonProgress ||
                        (pythonRuns?.length &&
                          !webActivity &&
                          !projectActivity &&
                          !pendingImages)) && (
                        <ReplyStatus
                          progress={pythonProgress}
                          runs={pythonRuns}
                          isWriting={!isBetweenRuns({ content, pythonRuns })}
                        />
                      )}
                    {imageAttachments?.map((attachment) => (
                      <ImageAttachment
                        key={attachment.id}
                        attachment={attachment}
                        compact
                        onEdit={getEdit(attachment)}
                        onOpen={openAttachment(attachment)}
                        onCheck={openDataCheck && (() => openDataCheck(attachment))}
                        viewerId={chatImageId(id, attachment.id)}
                      />
                    ))}
                    {fileAttachments?.map((attachment) => (
                      <Fragment key={attachment.id}>
                        <ImageAttachment
                          attachment={attachment}
                          onEdit={getEdit(attachment)}
                          onOpen={openAttachment(attachment)}
                          onCheck={openDataCheck && (() => openDataCheck(attachment))}
                          viewerId={chatImageId(id, attachment.id)}
                          // Pictures the assistant made are the answer, so show them full size.
                          compact={isUser || !isDrawableImage(attachment)}
                        />
                        {attachment.madeFrom && (
                          <SourcePictures ids={attachment.madeFrom} label="Made from" />
                        )}
                      </Fragment>
                    ))}
                    {!isUser && pythonRuns?.length && requestState !== 'streaming' ? (
                      <SaveReportButton runs={pythonRuns} messageId={id} />
                    ) : null}
                    {/* Holds the place of each picture the reply's image tool is still making. */}
                    {requestState === 'streaming' &&
                      Array.from({ length: pendingImages }, (_, index) => {
                        const edited = editedPictures?.[index];
                        return edited ? (
                          <Fragment key={index}>
                            <SourcePictures ids={edited} label="Working from" />
                            <ImageGenerating label="Editing image..." />
                          </Fragment>
                        ) : (
                          <ImageGenerating key={index} />
                        );
                      })}
                    {!isUser && requestState === 'streaming' && <PictureQuestion />}
                    {!isUser && (
                      <Sources
                        sources={sources}
                        queries={searchQueries}
                        firecrawlQueries={firecrawlQueries}
                        service={searchService}
                        projectSearch={projectSearch}
                        isSearchingProject={projectActivity?.kind === 'search'}
                      />
                    )}
                    {!isUser && unreadLinks?.length ? (
                      <UnreadLinks urls={unreadLinks} sources={sources} />
                    ) : null}
                    {!isUser && webProblem ? (
                      <WebProblemNotice problem={webProblem} isLatest={isLatest} />
                    ) : null}
                    {!isUser && projectSearch?.problem ? (
                      <ProjectSearchNotice problem={projectSearch.problem} />
                    ) : null}
                    {!isUser && arePicturesLeftOut ? <PicturesLeftOutNotice /> : null}
                    {!isUser && finishReason === 'length' && (
                      <Alert className="w-full max-w-[40rem] border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5">
                        <AlertCircleIcon aria-hidden="true" />
                        <AlertDescription>
                          Reply stopped at the reply limit. Ask to continue, or raise Reply limit in
                          chat settings.
                        </AlertDescription>
                      </Alert>
                    )}
                    {!isUser && finishReason === 'content-filter' && (
                      <Alert className="w-full max-w-[40rem] border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5">
                        <AlertCircleIcon aria-hidden="true" />
                        <AlertDescription>
                          Response shortened by the provider&apos;s safety filter.
                        </AlertDescription>
                      </Alert>
                    )}
                    {!isUser && finishReason === 'error' && (
                      <Alert
                        variant="destructive"
                        className="w-full max-w-[40rem] border-destructive/30 bg-destructive/5 px-3 py-2 text-xs [&>svg]:left-3 [&>svg]:top-2.5 [&>svg]:size-3.5 [&>svg~*]:pl-5">
                        <AlertCircleIcon aria-hidden="true" />
                        <AlertDescription>Response generation failed.</AlertDescription>
                      </Alert>
                    )}
                    {!isUser && !content.trim() && !imageAttachments?.length && emptyResponse && (
                      <Alert className="w-full max-w-[40rem] border-border bg-muted/50">
                        <AlertTitle>No visible answer</AlertTitle>
                        <AlertDescription>
                          The model finished the request but did not return answer text.
                        </AlertDescription>
                      </Alert>
                    )}
                  </div>
                )}
              </div>
              {/* Time */}
              <div
                className={clsx(
                  'flex min-w-0 max-w-full flex-wrap items-center gap-x-1 pt-1.5 text-xs text-muted-foreground',
                  isUser ? 'justify-end' : 'justify-start',
                  !isImage && !isVideo && (isUser ? 'sm:pr-[4.25rem]' : 'sm:pl-[4.25rem]')
                )}>
                {isImage && modelPicker}
                {canEdit && !isEditing && (
                  <span
                    className={clsx(
                      // Always shown on touch screens, which have no hover.
                      'flex transition-opacity duration-150 group-hover/message:opacity-100 focus-within:opacity-100 [@media(hover:hover)]:opacity-0',
                      // While selecting, a tap on it would only select the message.
                      isSelectionMode && 'invisible'
                    )}>
                    <Button
                      ref={editButtonRef}
                      type="button"
                      variant="ghost"
                      size="icon"
                      title={resendHint ?? 'Edit message'}
                      aria-disabled={!canResend}
                      className="size-7 text-muted-foreground hover:text-foreground active:scale-[0.95] aria-disabled:opacity-50 pointer-coarse:size-9"
                      onClick={() => (canResend ? setIsEditing(true) : toast.info(waitHint))}>
                      <PencilIcon className="size-3.5" />
                      <span className="sr-only">Edit message</span>
                    </Button>
                  </span>
                )}
                {/* With detailed usage, the model names the reply first and the chips follow below. */}
                {!isUser && showDetailedUsage && usage && (modelLabel || actionButtons) && (
                  // A row of its own, as tall as the buttons even while they hide, with the
                  // chips' own 6px gap before them so the two groups read apart.
                  <span className="mb-1.5 flex min-h-7 min-w-0 basis-full items-center">
                    {modelLabel}
                    {actionButtons}
                  </span>
                )}
                {!isUser &&
                  (usage || finishReason) &&
                  (usage ? (
                    showDetailedUsage ? (
                      <span className="flex flex-wrap gap-1.5 [&>span]:inline-flex [&>span]:items-center [&>span]:rounded-full [&>span]:border [&>span]:border-border/70 [&>span]:bg-background/70 [&>span]:px-2.5 [&>span]:py-1 [&>span]:font-medium [&>span]:shadow-sm">
                        {usage.totalTokens !== undefined && (
                          <span className="border-primary/20 bg-primary/10 text-foreground">
                            <span className="mr-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                              Total:
                            </span>
                            {usage.totalTokens.toLocaleString()}
                          </span>
                        )}
                        {usage.inputTokens !== undefined && (
                          <span>Input: {usage.inputTokens.toLocaleString()}</span>
                        )}
                        {usage.outputTokens !== undefined && (
                          <span>Output: {usage.outputTokens.toLocaleString()}</span>
                        )}
                        {usage.reasoningTokens !== undefined && (
                          <span className="border-violet-500/20 bg-violet-500/10 text-violet-700 dark:text-violet-300">
                            Thinking: {usage.reasoningTokens.toLocaleString()}
                          </span>
                        )}
                        {usage.cachedInputTokens !== undefined && (
                          <span>Cached: {usage.cachedInputTokens.toLocaleString()}</span>
                        )}
                        {timeChip}
                        {!thread?.metadata.isDemo && <ReplyPrice cost={cost} requests={requests} />}
                        {creditsChip}
                      </span>
                    ) : (
                      <span>Total: {usage.totalTokens ?? 'Unknown'} tokens</span>
                    )
                  ) : (
                    <span>Finish: {finishReason}</span>
                  ))}
                {!isUser && showDetailedUsage && !usage && timeChip}
                {!isUser && showDetailedUsage && !usage && creditsChip}
                {!isUser && usage && imageUsageUnreported && (
                  <span title="The image model did not report its usage, so the total covers the text only.">
                    (image not counted)
                  </span>
                )}
                {!isUser && !showDetailedUsage && usage && displayModel && ' · '}
                {!isUser && !(showDetailedUsage && usage) && (
                  <>
                    {modelLabel}
                    {actionButtons}
                  </>
                )}
                {/* A stopped reply's. It waits for the end, or an open list would close as usage comes. */}
                {!isUser &&
                  showDetailedUsage &&
                  !usage &&
                  requestState !== 'streaming' &&
                  requests?.length && <ReplyPrice cost={cost} requests={requests} />}
                {!isUser && forkLinks?.length ? <ForkVersions links={forkLinks} /> : null}
                {!isUser && cancelled && (
                  <span className="inline-flex items-center rounded-full border border-muted-foreground/20 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    Cancelled
                  </span>
                )}
                {/* A video's card says so itself. */}
                {requestState === 'failed' && !isVideo && (
                  <span className="inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-destructive">
                    Response failed
                  </span>
                )}
                {isUser && (requestState === 'interrupted' || requestState === 'unsent') && (
                  <span
                    title={
                      inAnotherTab
                        ? 'Waiting in another tab'
                        : requestState === 'unsent'
                          ? 'The page closed before this went out'
                          : 'The page closed while the reply was coming in'
                    }
                    className="inline-flex items-center rounded-full border border-muted-foreground/20 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                    {/* Not sent: it waited behind a reply when its page closed, and never went out. */}
                    {inAnotherTab
                      ? 'In another tab'
                      : requestState === 'unsent'
                        ? 'Not sent'
                        : 'Interrupted'}
                  </span>
                )}
                {isUser && queued && (
                  <span className="inline-flex items-center gap-x-1 pointer-coarse:gap-x-2">
                    {queued.paused ? (
                      <span className="inline-flex items-center rounded-full border border-muted-foreground/20 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                        On hold
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-foreground">
                        Queued
                      </span>
                    )}
                    {queued.onSendNow && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title={
                          queued.hasFollowers
                            ? 'Send now - the prompts after it follow'
                            : 'Send now'
                        }
                        className="h-7 gap-1 rounded-full px-2 text-[11px] text-muted-foreground hover:text-foreground pointer-coarse:h-11 pointer-coarse:px-3"
                        onClick={(event) => {
                          queued.onSendNow?.();
                          // This button goes once the queue moves; from the keyboard, focus
                          // goes on to the composer. A tap leaves the phone keyboard closed.
                          if (event.detail === 0) {
                            document.querySelector<HTMLElement>('.composer-editor')?.focus();
                          }
                        }}>
                        <SendHorizonalIcon className="size-3" />
                        Send now
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label="Cancel queued prompt"
                      title="Cancel - the text goes back to the message box"
                      className="h-7 gap-1 rounded-full px-2 text-[11px] text-muted-foreground hover:text-foreground pointer-coarse:h-11 pointer-coarse:px-3"
                      onClick={queued.onCancel}>
                      <XIcon className="size-3" />
                      Cancel
                    </Button>
                  </span>
                )}
                {onRetry && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 rounded-full px-2 text-[11px] text-muted-foreground hover:text-foreground pointer-coarse:h-11 pointer-coarse:px-3"
                    disabled={!canRetry}
                    aria-label={
                      retryFollowers
                        ? `${requestState === 'unsent' ? 'Send' : 'Retry'} this and the ${
                            retryFollowers === 1 ? 'prompt' : `${retryFollowers} prompts`
                          } after it`
                        : undefined
                    }
                    onClick={(event) => {
                      onRetry();
                      // This button goes once it's sent; from the keyboard, focus goes on to
                      // the composer.
                      if (event.detail === 0) {
                        document.querySelector<HTMLElement>('.composer-editor')?.focus();
                      }
                    }}>
                    {requestState === 'unsent' ? (
                      <SendHorizonalIcon className="size-3" />
                    ) : (
                      <RotateCcwIcon className="size-3" />
                    )}
                    {requestState === 'unsent' ? 'Send' : 'Retry'}
                    {retryFollowers ? ' all' : ''}
                    {!retryFollowers && retryPrice && ` - ${retryPrice}`}
                  </Button>
                )}
              </div>
            </div>
          </article>
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={(event) => {
            if (pickModelWhenMenuCloses.current) {
              pickModelWhenMenuCloses.current = false;
              event.preventDefault();
              setIsPickingModel(true);
              return;
            }
            if (!editWhenMenuCloses.current) return;
            editWhenMenuCloses.current = false;
            event.preventDefault();
            setIsEditing(true);
          }}>
          {/* A video has no text to copy; its card shares and downloads the file. */}
          {!isVideo && (
            <>
              <ContextMenuItem
                className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
                disabled={!shareText}
                onSelect={() => void copyMessage()}>
                <CopyIcon />
                Copy message
              </ContextMenuItem>
              <ContextMenuItem
                className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
                disabled={!shareText}
                onSelect={() => void shareMessage()}>
                <ShareIcon />
                Share message
              </ContextMenuItem>
            </>
          )}
          {canEdit && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              disabled={!canResend || isEditing}
              onSelect={() => {
                editWhenMenuCloses.current = true;
              }}>
              <PencilIcon />
              Edit message
            </ContextMenuItem>
          )}
          {onRegenerate && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              disabled={!canResend}
              onSelect={() => void onRegenerate(id)}>
              <RefreshCwIcon />
              {regenerateLabel}
            </ContextMenuItem>
          )}
          {canPickModel && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              disabled={!canResend}
              onSelect={() => {
                pickModelWhenMenuCloses.current = true;
              }}>
              <ReplaceIcon />
              Regenerate with...
            </ContextMenuItem>
          )}
          {onFork && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              onSelect={() => onFork(id)}>
              <GitBranchIcon />
              Fork from here
            </ContextMenuItem>
          )}
          {onFork && canForkIncognito && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              onSelect={() => onFork(id, true)}>
              <HatGlassesIcon />
              Fork incognito
            </ContextMenuItem>
          )}
          {picture && (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              onSelect={() => void copyImage()}>
              <CopyIcon />
              Copy image
            </ContextMenuItem>
          )}
          {/* A waiting prompt is cancelled, not deleted: deleting the message would leave it queued. */}
          {queued ? (
            <ContextMenuItem
              className="gap-2 [&>svg]:size-3.5 [&>svg]:shrink-0"
              onSelect={queued.onCancel}>
              <XIcon />
              Cancel queued prompt
            </ContextMenuItem>
          ) : (
            <ContextMenuItem
              className="gap-2 text-destructive focus:bg-destructive/10 focus:text-destructive [&>svg]:size-3.5 [&>svg]:shrink-0"
              onSelect={deleteMessage}>
              <Trash2Icon />
              Delete message
            </ContextMenuItem>
          )}
        </ContextMenuContent>
      </ContextMenu>
    </>
  );
};

const messageFallbackRender = ({}: FallbackProps) => (
  <Alert role="alert" className="my-5">
    <AlertTitle>Unable to render this message</AlertTitle>
    <AlertDescription>
      This message contains unsupported content. The rest of the chat is still available.
    </AlertDescription>
  </Alert>
);

const Message = (props: MessageProps) => (
  <ErrorBoundary fallbackRender={messageFallbackRender}>
    <MessageContent {...props} />
  </ErrorBoundary>
);

export default memo(Message);
