import { useCallback, useEffect, useRef, useState } from 'react';
import type { ImageAttachment as ImageAttachmentData } from 'utils';
import { EditorContent, useEditorState } from '@tiptap/react';
import {
  AppWindowIcon,
  ImagePlus,
  PaperclipIcon,
  SendHorizonal,
  Square,
  VolumeX,
} from 'lucide-react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useUser } from '@/hooks/useAccount';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

import useCustomTiptapEditor from '@/hooks/useCustomEditor';
import useSpeech from '@/hooks/useSpeech';
import useVoiceConversation from '@/hooks/useVoiceConversation';
import { useCanListen } from '@/hooks/useVoicePacks';
import {
  threadActiveJobAtom,
  editorAtom,
  speechPlaybackAtom,
  threadAtom,
  threadBusyElsewhereAtom,
  threadQueuePausedAtom,
} from '@/store';
import { projectWithFilesAtom } from '@/store/projects';
import clsx from 'clsx';
import { PLAIN_PLACEHOLDER } from '@/utils/composer-hints';
import { appendToDraft, textToEditorHtml } from '@/utils/editor-html';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';
import { getShownKeys } from '@/utils/request-keys';
import { ANY_TASK_FILE, type StarterTask } from '@/utils/starter-tasks';
import { hasWebLink } from '@/utils/web-links';
import { composerAtom } from '@/hooks/useChatTools';
import { useWebNotice } from '@/hooks/useWebSearch';
import useSpeechSynthesis from '@/hooks/useSpeechSynthesis';
import FreeModelNotice from '@/components/FreeModelNotice';
import Glide, { STAYS } from '@/components/Glide';
import ComposerHints from '@/components/Input/ComposerHints';
import Voice from '@/components/Input/Voice';
import DictatedText from '@/components/Input/DictatedText';
import VoiceConversationBar from '@/components/Input/VoiceConversation';
import VoiceBars from '@/components/VoiceBars';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';
import ImageAttachment from '@/components/Message/ImageAttachment';
import ReadingFile from '@/components/ReadingFile';
import AttachmentViewer from '@/components/Message/AttachmentViewer';
import DataCheck, { useCheckedFile } from '@/components/DataCheck';
import ModelPicker from '@/components/Input/ModelPicker';
import VideoSettingsChip from '@/components/Input/VideoSettingsChip';
import WebSearchNotice from '@/components/Input/WebSearchNotice';
import WebSearchToggle from '@/components/Input/WebSearchToggle';
import EarlierFilesNotice from '@/components/Input/EarlierFilesNotice';
import SlashCommands, { type SlashSend } from '@/components/Input/SlashCommands';
import SentDocumentNotice from '@/components/Input/SentDocumentNotice';
import ProjectFilesNotice from '@/components/Projects/ProjectFilesNotice';
import FileDropOverlay from '@/components/Input/FileDropOverlay';
import VaultLockedChip from '@/components/Vault/VaultLockedChip';

const START_TALKING_LABEL = 'Start voice conversation: a pause sends, and replies are read aloud';

const Text = () => {
  const store = useStore();
  /**
   * The reply a Stop press began on: if another started by the click, the press is dropped. Only
   * for a moment, so a press that was cancelled can't hold back a later keyboard Stop.
   */
  const aimedJobRef = useRef<{ jobId?: string; at: number } | undefined>(undefined);
  const speech = useSpeech();
  const {
    editor,
    placeholder,
    searchesWeb,
    handleKeyRef,
    models,
    isListing,
    isListIncomplete,
    selectedModel,
    isFreeModel,
    handleSubmit,
    isTextModel,
    sendSpoken,
    keepSpoken,
    sendSpeechNowRef,
    unlockThreadKey,
    isChatLoading,
    stopChat,
    imageAttachments,
    readingFiles,
    cancelReading,
    hasUnreadableFiles,
    partlyReadNote,
    pdfProblem,
    pagesNote,
    picturesNote,
    filesLeftOut,
    areFilesReplaced,
    areOnlyPagesLeftOut,
    projectNote,
    sentDocument,
    canAttach,
    canAttachPictures,
    attachLabel,
    acceptedTypes,
    addImageFiles,
    taskAccept,
    addTaskFiles,
    beginTask,
    removeImageAttachment,
    editPicture,
    dropTargetRef,
    fileDrop,
  } = useCustomTiptapEditor(speech);
  const talk = useVoiceConversation({
    isTextModel,
    send: sendSpoken,
    unlock: unlockThreadKey,
    stopReply: stopChat,
    keep: keepSpoken,
  });
  useEffect(() => {
    sendSpeechNowRef.current = talk.sendNow;
  }, [sendSpeechNowRef, talk.sendNow]);
  const canSendSpeech =
    talk.conversation?.phase === 'listening' && Boolean(talk.conversation.heard);
  const { isAvailable: canTalk, isOn: isTalking, start: startTalking, end: endTalking } = talk;
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** The message a starter task adds once its file is attached. Every opening of the picker sets it. */
  const fileTaskRef = useRef<StarterTask | undefined>(undefined);
  const openFiles = useCallback((accept: string, task?: StarterTask) => {
    const input = fileInputRef.current;
    if (!input) return;
    fileTaskRef.current = task;
    input.accept = accept;
    // A task is about one file.
    input.multiple = !task;
    input.click();
  }, []);
  const startTask = useCallback(
    (task: StarterTask) => {
      if (!beginTask(task) && task.file) openFiles((taskAccept ?? ANY_TASK_FILE)[task.file], task);
    },
    [beginTask, openFiles, taskAccept]
  );
  const setComposer = useSetAtom(composerAtom);
  useEffect(() => {
    const composer = {
      model: selectedModel,
      taskAccept,
      startTask,
      editPicture: editPicture && ((picture: ImageAttachmentData) => void editPicture(picture)),
      conversation:
        canTalk && speech.status === 'idle'
          ? { isOn: isTalking, toggle: () => (isTalking ? endTalking() : void startTalking()) }
          : undefined,
    };
    setComposer(composer);
    return () => setComposer((current) => (current === composer ? null : current));
  }, [
    canTalk,
    editPicture,
    endTalking,
    isTalking,
    selectedModel,
    setComposer,
    speech.status,
    startTalking,
    startTask,
    taskAccept,
  ]);
  const slashSendRef = useRef<SlashSend>({ isOpen: false, run: () => false });
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const endButtonRef = useRef<HTMLButtonElement>(null);
  const [previewAttachment, setPreviewAttachment] = useState<ImageAttachmentData>();
  const [checkedAttachment, setCheckedAttachment] = useCheckedFile(({ id }) =>
    imageAttachments.some((file) => file.id === id)
  );
  const isSpeaking = useAtomValue(speechPlaybackAtom);
  const thread = useAtomValue(threadAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const projectWithFiles = useAtomValue(projectWithFilesAtom);
  const { cancel } = useSpeechSynthesis();
  const hasText = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => Boolean(currentEditor?.getText().trim()),
  });
  const hasLink = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => hasWebLink(currentEditor?.getText() ?? ''),
  });
  const webNotice = useWebNotice(selectedModel, {
    hasLink: Boolean(hasLink),
    hasProjectNote: Boolean(projectNote),
  });
  const reducedMotion = useReducedMotion();
  // The action buttons animate in and out, but not on first paint.
  const hasMountedRef = useRef(false);
  useEffect(() => {
    hasMountedRef.current = true;
  }, []);
  const isReading = readingFiles.length > 0;
  const hasDraft = hasText || isReading || imageAttachments.length > 0;
  const canListen = useCanListen();
  // Stays while it is in use, so typing meanwhile doesn't lose what is being said.
  const showVoice = speech.status !== 'idle' || (!hasDraft && !isTalking && canListen);
  const showTalk =
    canTalk && !isTalking && !hasText && !isReading && !isChatLoading && speech.status === 'idle';
  const isQueuePaused = useAtomValue(threadQueuePausedAtom);
  const isBusyElsewhere = useAtomValue(threadBusyElsewhereAtom);
  // It can't stop the provider, which finishes and charges for the video either way.
  const stopLabel =
    useAtomValue(threadActiveJobAtom)?.thread.settings.modelType === 'video'
      ? 'Stop waiting'
      : 'Stop generating';
  const sendLabel = isBusyElsewhere
    ? 'In use in another tab'
    : isChatLoading
      ? 'Send after this reply'
      : isQueuePaused
        ? 'Send - prompts on hold go first'
        : 'Send message';
  const actionMotion = {
    initial: hasMountedRef.current
      ? reducedMotion
        ? { opacity: 0 }
        : { opacity: 0, scale: 0.6, filter: 'blur(4px)' }
      : false,
    animate: { opacity: 1, scale: 1, filter: 'blur(0px)' },
    transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] },
  } as const;
  const videoSettings = thread && selectedModel?.type === 'video' && (
    <VideoSettingsChip
      model={selectedModel}
      modelConfig={thread.settings.modelConfig}
      attachments={imageAttachments}
    />
  );

  return (
    <>
      {/* Above the message box, which stays where it is as these come and go. */}
      <Collapsible open={isFreeModel}>
        <CollapsibleContent>
          <FreeModelNotice className="pt-0 pb-1.5" />
        </CollapsibleContent>
      </Collapsible>
      {/* One line at most from these two. */}
      <WebSearchNotice notice={webNotice} />
      <ProjectFilesNotice note={webNotice ? undefined : projectNote} />
      <SentDocumentNotice sent={sentDocument} />
      <EarlierFilesNotice
        files={filesLeftOut}
        areReplaced={areFilesReplaced}
        areOnlyPages={areOnlyPagesLeftOut}
        onAttach={(files) => {
          editor?.commands.focus('end');
          void addImageFiles(files);
        }}
      />
      <form
        ref={dropTargetRef}
        data-file-drop={fileDrop ? (fileDrop.refused ? 'refuse' : 'accept') : undefined}
        data-shell-box
        className="composer-shell @container relative flex min-w-0 flex-col gap-1 rounded-[1.4rem] border border-transparent p-1.5 sm:p-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!slashSendRef.current.run()) void handleSubmit();
        }}>
        <SlashCommands
          editor={editor}
          models={models}
          isListing={isListing}
          isListIncomplete={isListIncomplete}
          selectedModel={selectedModel}
          handleKeyRef={handleKeyRef}
          sendRef={slashSendRef}
        />
        <VoiceConversationBar
          conversation={talk.conversation}
          onInterrupt={(button) => {
            // It may go away, and with it the place of someone using the keyboard.
            if (button.matches(':focus-visible')) endButtonRef.current?.focus();
            talk.interrupt();
          }}
          onEnd={() => {
            const hadFocus = endButtonRef.current?.matches(':focus-visible');
            endTalking();
            if (hadFocus) editor?.commands.focus('end');
          }}
          endButtonRef={endButtonRef}
        />
        <ComposerHints
          editor={editor}
          isIdle={
            placeholder === PLAIN_PLACEHOLDER &&
            !isReading &&
            imageAttachments.length === 0 &&
            speech.status === 'idle' &&
            !isTalking
          }
          searchesWeb={searchesWeb}>
          <DictatedText>
            <EditorContent editor={editor} className="min-w-0" />
          </DictatedText>
        </ComposerHints>
        {(imageAttachments.length > 0 || isReading) && (
          <ul className="flex min-w-0 flex-wrap gap-2 px-1 pb-0.5" aria-label="Attached files">
            {imageAttachments.map((attachment) => (
              <li key={attachment.id} className="composer-attachment-entry min-w-0 max-w-full">
                <ImageAttachment
                  attachment={attachment}
                  compact
                  onOpen={() => setPreviewAttachment(attachment)}
                  onCheck={() => setCheckedAttachment(attachment)}
                  onRemove={() => {
                    // Not the message, which would open the keyboard on phones.
                    attachButtonRef.current?.focus();
                    removeImageAttachment(attachment.id);
                  }}
                />
              </li>
            ))}
            {readingFiles.map(({ id, name }) => (
              <li key={id} className="w-full min-w-0 max-w-[22rem]">
                <ReadingFile
                  name={name}
                  onCancel={() => {
                    attachButtonRef.current?.focus();
                    cancelReading(id);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {hasUnreadableFiles && (
          <p role="status" className="px-2 pb-0.5 text-xs text-destructive">
            This chat can&apos;t read some of these files. Remove them, or change the model or
            settings.
          </p>
        )}
        {pdfProblem && (
          <p
            role="status"
            className="px-2 pb-0.5 text-xs text-destructive [overflow-wrap:anywhere]">
            {pdfProblem}
          </p>
        )}
        {pagesNote && (
          <p
            role="status"
            className="px-2 pb-0.5 text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">
            {pagesNote}
          </p>
        )}
        {partlyReadNote && (
          <p role="status" className="px-2 pb-0.5 text-xs text-pretty text-muted-foreground">
            {partlyReadNote}
          </p>
        )}
        {picturesNote && (
          <p
            role="status"
            className="px-2 pb-0.5 text-xs text-pretty text-muted-foreground [overflow-wrap:anywhere]">
            {picturesNote}
          </p>
        )}
        <p role="status" className="sr-only">
          {isReading
            ? `Reading ${readingFiles.map(({ name }) => name).join(', ')}`
            : imageAttachments.length > 0 &&
              `Attached: ${imageAttachments.map(({ name }) => name).join(', ')}`}
        </p>
        {/* A row of its own where the composer has no room for it beside the model. */}
        {videoSettings && <div className="flex min-w-0 @2xl:hidden">{videoSettings}</div>}
        <div className="relative flex min-w-0 items-center gap-1">
          {/* Here before the model is known too: a task can already open it. */}
          <input
            ref={fileInputRef}
            type="file"
            accept={acceptedTypes}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const task = fileTaskRef.current;
              const files = Array.from(event.target.files ?? []);
              if (task) addTaskFiles(files, task.text);
              else if (files.length) void addImageFiles(files);
              event.target.value = '';
            }}
          />
          <AnimatePresence initial={false} mode="popLayout">
            {canAttach && (
              <Glide key="attach" className="flex">
                <Button
                  ref={attachButtonRef}
                  type="button"
                  variant="ghost"
                  title={attachLabel}
                  aria-label={attachLabel}
                  className="size-9 shrink-0 rounded-full p-0 text-muted-foreground hover:text-foreground active:scale-[0.97]"
                  onClick={() => openFiles(acceptedTypes)}>
                  {canAttachPictures ? (
                    <ImagePlus className="icon-move size-5 pointed:scale-110 pointed:-rotate-6" />
                  ) : (
                    <PaperclipIcon className="icon-move size-5 pointed:scale-110 pointed:-rotate-6" />
                  )}
                </Button>
              </Glide>
            )}
          </AnimatePresence>
          <Glide {...STAYS} className="flex min-w-0 shrink">
            <ModelPicker models={models} selectedModel={selectedModel} />
          </Glide>
          <WebSearchToggle model={selectedModel} />
          <AnimatePresence initial={false} mode="popLayout">
            {videoSettings && (
              <Glide key="video" className="hidden min-w-0 shrink @2xl:flex">
                {videoSettings}
              </Glide>
            )}
            {/* Said before typing a long prompt, not only once Send is refused. */}
            {isBusyElsewhere && (
              <Glide
                key="busy"
                title="This chat is in use in another tab. It updates here when that tab is done."
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-muted-foreground">
                <AppWindowIcon aria-hidden="true" className="size-4" />
                <span className="hidden sm:inline">In another tab</span>
                <span className="sr-only sm:hidden">In use in another tab</span>
              </Glide>
            )}
          </AnimatePresence>
          {thread && (
            <VaultLockedChip
              providers={getShownKeys(
                accountId,
                thread.settings,
                selectedModel?.supportsTools,
                projectWithFiles
              )}
            />
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1 @sm:gap-2">
            {isSpeaking && (
              <Button
                type="button"
                variant="secondary"
                title="Stop speaking"
                aria-label="Stop speaking"
                className="mr-1 h-10 rounded-full px-3 sm:h-11"
                onClick={cancel}>
                <VolumeX className="size-4 sm:mr-1.5" />
                <span className="hidden text-xs sm:inline">Stop speaking</span>
              </Button>
            )}
            {/* Stop comes and goes on the left; the send slot never moves, so a reply ending
              under the pointer can't swap what a tap lands on. */}
            <AnimatePresence initial={false} mode="popLayout">
              {isChatLoading && (
                <motion.span
                  key="stop"
                  className="flex"
                  {...actionMotion}
                  // Leaves faster than it came, so the send slot settles at once.
                  exit={{
                    opacity: 0,
                    ...(reducedMotion ? {} : { scale: 0.9 }),
                    transition: { duration: 0.12, ease: [0.23, 1, 0.32, 1] },
                  }}>
                  {/* Cancels the active frontend AbortController and closes the frontend stream
                    while keeping any partial response visible. The Pages proxy can close its
                    upstream fetch, but AWS Lambda/provider work may continue because disconnects
                    do not cancel Lambda. This is a current limitation to revisit when cooperative
                    server-side cancellation is added. */}
                  <Button
                    id="text-stop-btn"
                    type="button"
                    title={stopLabel}
                    aria-label={stopLabel}
                    className="size-10 rounded-full border border-destructive/30 bg-destructive/15 p-0 text-destructive shadow-sm hover:bg-destructive/25 focus-visible:ring-destructive/30 sm:size-11"
                    onPointerDown={() => {
                      aimedJobRef.current = {
                        jobId: store.get(threadActiveJobAtom)?.id,
                        at: performance.now(),
                      };
                    }}
                    onClick={() => {
                      // A reply that ends under the finger lets the next queued one start; the tap
                      // was meant for the one that ended, so it doesn't stop the new one.
                      const aimed = aimedJobRef.current;
                      aimedJobRef.current = undefined;
                      if (
                        aimed?.jobId &&
                        performance.now() - aimed.at < 1000 &&
                        aimed.jobId !== store.get(threadActiveJobAtom)?.id
                      ) {
                        return;
                      }
                      // In a conversation, what is being said ends with it.
                      if (isTalking) talk.stop();
                      else stopChat();
                    }}>
                    <Square className="size-4 fill-current" />
                    <span className="sr-only">{stopLabel}</span>
                  </Button>
                </motion.span>
              )}
            </AnimatePresence>
            <AnimatePresence initial={false} mode="popLayout">
              {showTalk && (
                <Glide key="talk" className="flex">
                  <Button
                    type="button"
                    variant="ghost"
                    title={START_TALKING_LABEL}
                    aria-label={START_TALKING_LABEL}
                    className="size-10 rounded-full p-0 text-muted-foreground hover:text-foreground active:scale-[0.97] sm:size-11 [&_svg]:size-5"
                    onClick={({ currentTarget }) => {
                      // It goes away, and with it the place of someone using the keyboard.
                      const hadFocus = currentTarget.matches(':focus-visible');
                      void startTalking().then(() => {
                        if (hadFocus) requestAnimationFrame(() => endButtonRef.current?.focus());
                      });
                    }}>
                    <VoiceBars />
                  </Button>
                </Glide>
              )}
            </AnimatePresence>
            {/* Keyed apart from Stop, so a Stop click can never become a submit. During a reply,
              Send queues the prompt to go out after it. */}
            <motion.span key={showVoice ? 'voice' : 'send'} className="flex" {...actionMotion}>
              {showVoice ? (
                <Voice
                  {...speech}
                  start={() => {
                    // Or the microphone hears the app read aloud.
                    cancel();
                    void speech.start();
                  }}
                />
              ) : (
                <Button
                  id="text-submit-btn"
                  type="submit"
                  title={sendLabel}
                  // The message keeps the focus, or the commands would close before the press.
                  onMouseDown={(event) => slashSendRef.current.isOpen && event.preventDefault()}
                  className={clsx(
                    'group size-10 rounded-full bg-primary p-0 text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground hover:shadow-lg sm:size-11',
                    // Looks unavailable but still presses, so the refusal can say why.
                    (isBusyElsewhere || isReading) && 'opacity-50'
                  )}
                  disabled={!hasDraft && !canSendSpeech}>
                  <SendHorizonal className="icon-move size-4 pointed:translate-x-0.5 motion-safe:group-active:translate-x-1" />
                  <span className="sr-only">{sendLabel}</span>
                </Button>
              )}
            </motion.span>
          </div>
        </div>
        <p id="composer-help" className="sr-only">
          {speech.status !== 'idle'
            ? 'Press Enter to finish voice input.'
            : canSendSpeech
              ? 'Press Enter to send what you said.'
              : isChatLoading
                ? 'Press Enter to send after this reply.'
                : 'Press Enter to send.'}{' '}
          Press Shift and Enter for a new line. Type a slash for commands.
        </p>
        <FileDropOverlay state={fileDrop} />
      </form>
      <AttachmentViewer
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(undefined)}
      />
      <DataCheck
        attachment={checkedAttachment}
        onClose={() => setCheckedAttachment(undefined)}
        onAsk={(text) =>
          store.set(editorAtom, (draft) => appendToDraft(draft, textToEditorHtml(text)))
        }
      />
    </>
  );
};

export default Text;
