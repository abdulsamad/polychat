import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extensions';
import { useAtom } from 'jotai';
import { useUser } from '@clerk/react-router';
import { toast } from 'sonner';

import { editorAtom, threadAtom } from '@/store/index';
import type { ImageAttachment } from 'utils';
import { useAtomValue } from 'jotai';
import {
  getAttachmentKind,
  MAX_HOSTED_FILE_BYTES,
  MAX_IMAGE_ATTACHMENTS,
  readFileAsDataUrl,
} from '@/utils';
import { getProviderKey } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { useByokModelAvailability } from './useByokModelAvailability';
import useFileDrop, {
  formatList,
  summarizeDrop,
  type FileDrag,
  type FileDropState,
} from './useFileDrop';

import useSubmitMessage from './useSubmitMessage';

const extensions = [
  StarterKit.configure({
    undoRedo: false,
    heading: { levels: [1, 2, 3, 4, 5, 6], HTMLAttributes: { class: 'heading' } },
    paragraph: { HTMLAttributes: { class: 'paragraph' } },
  }),
  Placeholder.configure({ placeholder: 'Ask anything...' }),
];

// Screenshots and files copied in Finder or Explorer both arrive as file items.
const getClipboardFiles = (clipboardData: DataTransfer | null) => {
  if (!clipboardData) return [];

  const itemFiles = Array.from(clipboardData.items)
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));

  return itemFiles.length ? itemFiles : Array.from(clipboardData.files);
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const useCustomEditor = () => {
  const [editorState, setEditorState] = useAtom(editorAtom);
  const thread = useAtomValue(threadAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { models, findModel } = useByokModelAvailability();
  const [imageAttachments, setImageAttachments] = useState<ImageAttachment[]>([]);
  const { isChatLoading, isQueued, submitMessage, unlockThreadKey, stopChat, cancelQueuedMessage } =
    useSubmitMessage();

  const selectedModel = thread ? findModel(thread.settings.model) : undefined;
  const canAttachImages = Boolean(
    selectedModel?.type === 'text'
      ? selectedModel.supportsVision
      : selectedModel?.supportsImageReferences
  );
  const canAttachVideos = Boolean(
    selectedModel?.type === 'video' && selectedModel.supportsVideoReferences
  );
  const canAttachFiles = Boolean(selectedModel?.type === 'text' && selectedModel.supportsFiles);
  const isByok = Boolean(
    selectedModel?.provider && getProviderKey(accountId, selectedModel.provider)
  );
  const canAttachType = useCallback(
    (mediaType: string) => {
      const kind = getAttachmentKind(mediaType);
      return kind === 'image'
        ? canAttachImages
        : kind === 'video'
          ? canAttachVideos
          : kind === 'document' && canAttachFiles;
    },
    [canAttachFiles, canAttachImages, canAttachVideos]
  );

  const addImageFiles = useCallback(
    async (files: File[] | FileList) => {
      if (!canAttachImages && !canAttachVideos && !canAttachFiles) {
        toast.error('This model does not accept attachments.');
        return;
      }

      const selectedFiles = Array.from(files);
      const remainingSlots = isByok
        ? Number.POSITIVE_INFINITY
        : MAX_IMAGE_ATTACHMENTS - imageAttachments.length;
      if (!isByok && remainingSlots <= 0) {
        toast.error(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`);
        return;
      }

      const supportedFiles = selectedFiles.filter((file) => getAttachmentKind(file.type));
      if (supportedFiles.length !== selectedFiles.length)
        toast.error("That file type isn't supported.");
      const filesToUse = supportedFiles.filter((file) => canAttachType(file.type));
      if (filesToUse.length < supportedFiles.length) {
        toast.error(
          "This model can't read some of these files. Remove them or pick a model that can."
        );
      }

      const filesToAdd = isByok ? filesToUse : filesToUse.slice(0, remainingSlots);
      if (!isByok && filesToAdd.length < filesToUse.length) {
        toast.error(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`);
      }

      const currentBytes = imageAttachments.reduce(
        (total, attachment) => total + attachment.size,
        0
      );
      let acceptedBytes = currentBytes;
      const acceptedFiles = filesToAdd.filter((file) => {
        if (isByok) return true;
        if (acceptedBytes + file.size > MAX_HOSTED_FILE_BYTES) return false;
        acceptedBytes += file.size;
        return true;
      });

      if (!isByok && acceptedFiles.length < filesToAdd.length) {
        toast.error(
          'Free models take up to 2 MB of files per message. Remove some, or use your own key.'
        );
      }

      const attachments = await Promise.all(
        acceptedFiles.map(async (file) => ({
          id: crypto.randomUUID(),
          name: file.name,
          mediaType: file.type,
          size: file.size,
          dataUrl: await readFileAsDataUrl(file),
        }))
      );
      setImageAttachments((current) => [...current, ...attachments]);
    },
    [canAttachFiles, canAttachImages, canAttachType, canAttachVideos, imageAttachments, isByok]
  );

  // What a file dragged over the page would do here: attach, partly attach, or nothing.
  const getDropState = ({ mediaTypes }: FileDrag): FileDropState => {
    const modelName = selectedModel?.text ?? 'This model';
    const kinds = [
      canAttachImages && 'images',
      canAttachVideos && 'videos',
      canAttachFiles && 'documents',
    ].filter((kind): kind is string => Boolean(kind));
    if (!kinds.length) {
      return {
        refused: true,
        title: `${modelName} can't take attachments`,
        detail: 'Switch to a model that accepts images or documents.',
      };
    }

    const room = isByok
      ? Number.POSITIVE_INFINITY
      : MAX_IMAGE_ATTACHMENTS - imageAttachments.length;
    if (room <= 0) {
      return {
        refused: true,
        title: 'Attachment limit reached',
        detail: `You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`,
      };
    }

    if (!mediaTypes) {
      return { refused: false, title: 'Drop to attach', detail: capitalize(formatList(kinds)) };
    }
    const { usable, detail } = summarizeDrop(mediaTypes, canAttachType, room);
    if (usable.length) return { refused: false, title: 'Drop to attach', detail };

    const draggedKinds = new Set(
      mediaTypes.map((mediaType) =>
        mediaType === 'application/pdf' ? 'pdf' : getAttachmentKind(mediaType)
      )
    );
    const [onlyKind] = draggedKinds;
    const title =
      draggedKinds.size > 1
        ? "These files can't be attached"
        : onlyKind === 'image'
          ? `${modelName} can't see images`
          : onlyKind === 'video'
            ? `${modelName} can't take videos`
            : onlyKind === 'pdf'
              ? `${modelName} can't read PDFs`
              : onlyKind === 'document'
                ? `${modelName} can't read documents`
                : "This file type isn't supported";
    return { refused: true, title, detail: `${modelName} accepts ${formatList(kinds)}.` };
  };

  const dropTargetRef = useRef<HTMLFormElement>(null);
  const fileDrag = useFileDrop(dropTargetRef, {
    canDrop: (drag) => !getDropState(drag).refused,
    onDrop: (files) => void addImageFiles(files),
  });

  const removeImageAttachment = useCallback((id: string) => {
    setImageAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }, []);

  const editor = useEditor({
    extensions,
    content: editorState,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        'aria-label': 'Message',
        'aria-describedby': 'composer-help',
        'aria-multiline': 'true',
        class: 'composer-editor',
        role: 'textbox',
      },
      handleDOMEvents: {
        paste: (_view, event) => {
          const clipboardEvent = event as ClipboardEvent;
          const files = getClipboardFiles(clipboardEvent.clipboardData);

          if (!files.length) return false;

          clipboardEvent.preventDefault();
          void addImageFiles(files);
          return true;
        },
        keydown: (_view, event) => {
          const shouldSubmit =
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.isComposing;

          if (!shouldSubmit) return false;

          event.preventDefault();

          if (!isChatLoading) void handleSubmit();

          return true;
        },
      },
    },
    onUpdate({ editor }) {
      setEditorState(editor.getHTML());
    },
  });

  const handleSubmit = useCallback(async () => {
    if (!editor) return false;

    const prompt = editor.getText({ blockSeparator: '\n' }).trim();
    if (!prompt && imageAttachments.length === 0) return false;
    // A locked key: Send opens the unlock prompt, then the message goes as written.
    if (!(await unlockThreadKey())) return false;

    const didSubmit = submitMessage(prompt, imageAttachments);
    if (!didSubmit) return false;

    editor.commands.clearContent(true);
    setImageAttachments([]);
    setEditorState('');
    editor.commands.focus('end');

    return true;
  }, [editor, imageAttachments, setEditorState, submitMessage, unlockThreadKey]);

  const cancelQueued = useCallback(() => {
    const prompt = cancelQueuedMessage();
    if (!prompt || !editor) return;

    const promptContent = prompt.split('\n').map((line) => ({
      type: 'paragraph',
      ...(line ? { content: [{ type: 'text', text: line }] } : {}),
    }));
    const draftContent = editor.isEmpty ? [] : editor.getJSON().content || [];

    editor.commands.setContent(
      {
        type: 'doc',
        content: [
          ...promptContent,
          ...(draftContent.length ? [{ type: 'paragraph' }, ...draftContent] : []),
        ],
      },
      { emitUpdate: false }
    );
    setEditorState(editor.getHTML());
    editor.commands.focus('end');
  }, [cancelQueuedMessage, editor, setEditorState]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const currentContent = editor.isEmpty ? '' : editor.getHTML();
    if (currentContent === editorState) return;

    editor.commands.setContent(editorState, { emitUpdate: false });
    editor.commands.focus('end');
  }, [editor, editorState]);

  useEffect(() => {
    if (!canAttachImages && !canAttachVideos && !canAttachFiles && imageAttachments.length) {
      setImageAttachments([]);
    }
  }, [canAttachFiles, canAttachImages, canAttachVideos, imageAttachments.length]);

  return {
    editor,
    // The composer's model picker reads these, so the page runs one fewer model discovery.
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
    fileDrop: fileDrag && getDropState(fileDrag),
  };
};

export default useCustomEditor;
