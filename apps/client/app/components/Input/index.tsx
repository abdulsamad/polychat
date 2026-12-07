import { useEffect, useRef } from 'react';
import { EditorContent, useEditorState } from '@tiptap/react';
import { ImagePlus, SendHorizonal, Square, VolumeX, XIcon } from 'lucide-react';
import { useAtomValue } from 'jotai';
import { motion, useReducedMotion } from 'motion/react';

import useCustomTiptapEditor from '@/hooks/useCustomEditor';
import { ATTACHMENT_TYPES, IS_SPEECH_RECOGNITION_SUPPORTED } from '@/utils';
import { speechPlaybackAtom, threadAtom } from '@/store';
import { providerForModel } from '@/utils/byok-providers';
import useSpeechSynthesis from '@/hooks/useSpeechSynthesis';
import Voice from '@/components/Input/Voice';
import { Button } from '@/components/ui/button';
import ImageAttachment from '@/components/Message/ImageAttachment';
import ModelPicker from '@/components/Input/ModelPicker';
import FileDropOverlay from '@/components/Input/FileDropOverlay';
import VaultLockedChip from '@/components/Vault/VaultLockedChip';

const Text = () => {
  const {
    editor,
    models,
    selectedModel,
    handleSubmit,
    isChatLoading,
    isQueued,
    stopChat,
    cancelQueued,
    imageAttachments,
    canAttachImages,
    canAttachVideos,
    canAttachFiles,
    addImageFiles,
    removeImageAttachment,
    dropTargetRef,
    fileDrop,
  } = useCustomTiptapEditor();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isSpeaking = useAtomValue(speechPlaybackAtom);
  const thread = useAtomValue(threadAtom);
  const { cancel } = useSpeechSynthesis();
  const hasText = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => Boolean(currentEditor?.getText().trim()),
  });
  const reducedMotion = useReducedMotion();
  // The action button morphs between voice, send and stop, but not on first paint.
  const hasMountedRef = useRef(false);
  useEffect(() => {
    hasMountedRef.current = true;
  }, []);
  const showVoice = !hasText && imageAttachments.length === 0 && IS_SPEECH_RECOGNITION_SUPPORTED();
  const actionKey = isChatLoading ? 'stop' : isQueued ? 'queued' : showVoice ? 'voice' : 'send';
  const acceptedTypes = [
    ...(canAttachImages ? ATTACHMENT_TYPES.image : []),
    ...(canAttachVideos ? ATTACHMENT_TYPES.video : []),
    ...(canAttachFiles ? ATTACHMENT_TYPES.document : []),
  ].join(',');

  return (
    <form
      ref={dropTargetRef}
      data-file-drop={fileDrop ? (fileDrop.refused ? 'refuse' : 'accept') : undefined}
      className="composer-shell file-drop-target relative flex min-w-0 flex-col gap-1 rounded-[1.4rem] border border-input bg-card/95 p-1.5 shadow-[0_12px_36px_hsl(var(--foreground)/0.08)] focus-within:border-ring focus-within:shadow-[0_0_0_3px_hsl(var(--ring)/0.18)] sm:p-2"
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}>
      <EditorContent editor={editor} className="min-w-0" />
      {imageAttachments.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-2 px-1 pb-0.5" aria-label="Attached images">
          {imageAttachments.map((attachment) => (
            <li key={attachment.id} className="composer-attachment-entry min-w-0 max-w-full">
              <ImageAttachment
                attachment={attachment}
                compact
                onRemove={() => removeImageAttachment(attachment.id)}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex min-w-0 items-center gap-1">
        {(canAttachImages || canAttachVideos || canAttachFiles) && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptedTypes}
              multiple
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                if (event.target.files) void addImageFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <Button
              type="button"
              variant="ghost"
              title="Attach files"
              aria-label="Attach files"
              className="size-9 shrink-0 rounded-full p-0 text-muted-foreground hover:text-foreground active:scale-[0.97]"
              onClick={() => fileInputRef.current?.click()}>
              <ImagePlus className="size-5" />
            </Button>
          </>
        )}
        <ModelPicker models={models} selectedModel={selectedModel} />
        {thread && (
          <VaultLockedChip
            providers={[providerForModel(thread.settings.model, thread.settings.modelProvider)]}
          />
        )}
        <div className="ml-auto flex shrink-0 items-center">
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
          {/* Keyed so Stop never becomes the Send element mid-click and submits a typed draft. */}
          <motion.span
            key={actionKey}
            className="flex"
            initial={
              hasMountedRef.current
                ? reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.6, filter: 'blur(4px)' }
                : false
            }
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}>
            {isChatLoading ? (
              // Cancels the active frontend AbortController and closes the frontend stream while
              // keeping any partial response visible. The Pages proxy can close its upstream
              // fetch, but AWS Lambda/provider work may continue because disconnects do not
              // cancel Lambda. This is a current limitation to revisit when cooperative
              // server-side cancellation is added.
              <Button
                id="text-stop-btn"
                type="button"
                title="Stop generating"
                aria-label="Stop generating"
                className="size-10 rounded-full border border-destructive/30 bg-destructive/15 p-0 text-destructive shadow-sm hover:bg-destructive/25 focus-visible:ring-destructive/30 sm:size-11"
                onClick={stopChat}>
                <Square className="size-4 fill-current" />
                <span className="sr-only">Stop generating</span>
              </Button>
            ) : isQueued ? (
              <Button
                type="button"
                title="Cancel queued message"
                aria-label="Cancel queued message"
                className="size-10 rounded-full border border-muted-foreground/30 bg-muted p-0 sm:size-11"
                onClick={(event) => {
                  event.preventDefault();
                  cancelQueued();
                }}>
                <XIcon className="size-4" />
                <span className="sr-only">Cancel queued message</span>
              </Button>
            ) : showVoice ? (
              <Voice />
            ) : (
              <Button
                id="text-submit-btn"
                type="submit"
                title="Send message"
                className="size-10 rounded-full bg-primary p-0 text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground hover:shadow-lg sm:size-11"
                disabled={!hasText && imageAttachments.length === 0}>
                <SendHorizonal className="size-4" />
                <span className="sr-only">Send message</span>
              </Button>
            )}
          </motion.span>
        </div>
      </div>
      <p id="composer-help" className="sr-only">
        Press Enter to send. Press Shift and Enter for a new line.
      </p>
      <FileDropOverlay state={fileDrop} />
    </form>
  );
};

export default Text;
