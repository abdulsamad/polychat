import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useEditor, type Editor } from '@tiptap/react';
import { Placeholder } from '@tiptap/extensions';
import { useAtom, useSetAtom, useStore } from 'jotai';
import { useUser } from '@/hooks/useAccount';
import { useLocation } from 'react-router';
import { toast } from 'sonner';

import {
  chatReaderAtom,
  composerAttachmentsAtom,
  earlierFilesAtom,
  editorAtom,
  hasMessagesAtom,
  messagesAtom,
  promptCharsAtom,
  readingFilesAtom,
  threadAssistantAtom,
  threadAtom,
  waitingFilesAtom,
  type ReadingFile,
} from '@/store/index';
import type { ImageAttachment } from 'utils';
import { useAtomValue } from 'jotai';
import {
  ATTACHMENT_TYPES,
  getAttachmentKind,
  getFileMediaType,
  MAX_HOSTED_FILE_BYTES,
  MAX_IMAGE_ATTACHMENTS,
  PDF_MEDIA_TYPE,
} from '@/utils';
import { getProviderKey } from '@/utils/byok-vault';
import { composerKit, composerRules, parsePastedText } from '@/utils/composer-extensions';
import { toMarkdown } from '@/utils/composer-markdown';
import { appendToDraft, putBackDraft, textToEditorHtml } from '@/utils/editor-html';
import { getActiveWorkspaceAccount, getAnonymousWorkspaceAccount } from '@/utils/storage';
import { isReadingFile } from '@/utils/chat-context';
import { canModelReadFiles } from '@/utils/message-actions';
import { getWebAccess } from '@/utils/model-capabilities';
import { readLinkedMessage } from '@/utils/message-link';
import { getOpenedSource } from '@/utils/opened-sources';
import { describeLargePdfs, describePdfPages, getLargePdfs } from '@/utils/pdf';
import { countPromptChars, describeSharesForPerson } from '@/utils/project-files';
import { fitInProject } from '@/utils/projects';
import { DATA_FILE_ACCEPT, DOCUMENT_ACCEPT, isPdf, isPythonFile } from '@/utils/python/chat-files';
import { MAX_EDITED_PICTURES, toPictureToEdit } from '@/utils/chat-pictures';
import {
  attachAgain,
  describeUnsupportedFiles,
  fitInChat,
  getUploadBytes,
  OLD_OFFICE_ACCEPT,
  type FileToAttach,
} from '@/utils/read-attachments';
import { getTaskAccept, getTaskInsert, isTaskFile, type StarterTask } from '@/utils/starter-tasks';
import usePartlyReadNote from './usePartlyReadNote';
import usePicturesNote from './usePicturesNote';
import useChatProjectText from './useChatProjectText';
import useReadFiles, { describeReading } from './useReadFiles';
import useSentDocument from './useSentDocument';
import type useSpeech from './useSpeech';
import { useByokModelAvailability } from './useByokModelAvailability';
import useFileDrop, {
  formatList,
  getOtherFormatDrop,
  summarizeDrop,
  type FileDrag,
  type FileDropState,
} from './useFileDrop';

import useSubmitMessage from './useSubmitMessage';
import { useWebSearch } from './useWebSearch';

// The placeholder reads this on every repaint: who answers, and that a prompt waits for a reply.
const placeholderState = {
  isReplying: false,
  isEditingPicture: false,
  assistantName: '',
  modelType: 'text',
};

/** Those still running, for a task pressed while its file is being read. */
const runningReads = new Set<Promise<ImageAttachment[]>>();

const extensions = [
  composerKit,
  Placeholder.configure({
    placeholder: () =>
      placeholderState.isReplying
        ? 'Add a follow-up - it sends after this reply'
        : placeholderState.isEditingPicture
          ? 'Describe the change...'
          : placeholderState.assistantName
            ? `Message ${placeholderState.assistantName}...`
            : placeholderState.modelType !== 'text'
              ? `Describe the ${placeholderState.modelType}...`
              : 'Ask anything...',
  }),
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

const getPrompt = (editor: Editor | null) =>
  // An empty list or heading is nothing to send.
  !editor || editor.isDestroyed || !editor.getText().trim()
    ? ''
    : toMarkdown(editor.state.doc).trim();

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const useCustomEditor = (speech: ReturnType<typeof useSpeech>) => {
  const [editorState, setEditorState] = useAtom(editorAtom);
  const thread = useAtomValue(threadAtom);
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { models, findModel, isListing, isListIncomplete } = useByokModelAvailability();
  const [imageAttachments, setImageAttachments] = useAtom(composerAttachmentsAtom);
  const setWaitingFiles = useSetAtom(waitingFilesAtom);
  const setPromptChars = useSetAtom(promptCharsAtom);
  const isUnlocking = useRef(false);
  /** Set by the composer's conversation: sends what is being said, if anything. */
  const sendSpeechNowRef = useRef<() => boolean>(() => false);
  /** Slash commands get a key first. */
  const handleKeyRef = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const store = useStore();
  const { readingFiles, readFiles, cancelReading } = useReadFiles(readingFilesAtom);
  const { isChatLoading, submitMessage, unlockThreadKey, stopChat } = useSubmitMessage();

  const selectedModel = thread ? findModel(thread.settings.model) : undefined;
  const assistant = useAtomValue(threadAssistantAtom);
  // Image and video models take no instructions.
  const modelType = selectedModel?.type ?? thread?.settings.modelType ?? 'text';
  const isTextModel = modelType === 'text';
  const assistantName = isTextModel ? (assistant?.name ?? '') : '';
  const canAttachImages = Boolean(
    selectedModel?.type === 'text'
      ? selectedModel.supportsVision
      : selectedModel?.supportsImageReferences
  );
  const canAttachVideos = Boolean(
    selectedModel?.type === 'video' && selectedModel.supportsVideoReferences
  );
  const canAttachFiles = Boolean(selectedModel?.type === 'text' && selectedModel.supportsFiles);
  const project = useChatProjectText(selectedModel);
  const { runsPython, isFree: isFreeModel } = project;
  const setChatReader = useSetAtom(chatReaderAtom);
  useEffect(() => {
    setChatReader(selectedModel && { model: selectedModel, isFree: isFreeModel, runsPython });
    return () => setChatReader(undefined);
  }, [selectedModel, isFreeModel, runsPython, setChatReader]);
  const canAttachData = canAttachFiles || runsPython;
  const isByok = Boolean(
    selectedModel?.provider && getProviderKey(accountId, selectedModel.provider)
  );
  const canAttachDocuments = selectedModel?.type === 'text';
  const canAttach = canAttachImages || canAttachVideos || canAttachDocuments;
  const canAttachType = useCallback(
    (mediaType: string) =>
      Boolean(getAttachmentKind(mediaType)) &&
      canModelReadFiles(selectedModel, [{ mediaType }], canAttachData),
    [canAttachData, selectedModel]
  );

  /** What Python would open, with the files it made. */
  const getChatFiles = useCallback(
    () =>
      store
        .get(messagesAtom)
        .flatMap(({ imageAttachments: files = [], fileAttachments = [] }) => [
          ...files,
          ...fileAttachments,
        ]),
    [store]
  );

  const attachFiles = useCallback(
    async (files: FileToAttach[] | FileList): Promise<ImageAttachment[]> => {
      if (!canAttach) {
        toast.error('This model does not accept attachments.');
        return [];
      }

      const selectedFiles: FileToAttach[] = Array.from(files);
      const held = [...store.get(composerAttachmentsAtom), ...store.get(readingFilesAtom)];
      const remainingSlots = isByok
        ? Number.POSITIVE_INFINITY
        : MAX_IMAGE_ATTACHMENTS - held.length;
      if (!isByok && remainingSlots <= 0) {
        toast.error(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`);
        return [];
      }

      const supportedFiles = selectedFiles.filter((file) =>
        getAttachmentKind(getFileMediaType(file))
      );
      if (supportedFiles.length !== selectedFiles.length)
        toast.error(describeUnsupportedFiles(selectedFiles, "That file type isn't supported."), {
          duration: 8000,
        });
      const filesToUse = supportedFiles.filter((file) => canAttachType(getFileMediaType(file)));
      if (filesToUse.length < supportedFiles.length) {
        toast.error(
          "This model can't read some of these files. Remove them or pick a model that can."
        );
      }

      const filesToAdd = isByok ? filesToUse : filesToUse.slice(0, remainingSlots);
      if (!isByok && filesToAdd.length < filesToUse.length) {
        toast.error(`You can attach up to ${MAX_IMAGE_ATTACHMENTS} files.`);
      }

      const currentBytes = held.reduce((total, file) => total + getUploadBytes(file), 0);
      let acceptedBytes = currentBytes;
      const acceptedFiles = filesToAdd.filter((file) => {
        if (isByok) return true;
        const bytes = getUploadBytes({ size: file.size, mediaType: getFileMediaType(file) });
        if (acceptedBytes + bytes > MAX_HOSTED_FILE_BYTES) return false;
        acceptedBytes += bytes;
        return true;
      });

      if (!isByok && acceptedFiles.length < filesToAdd.length) {
        toast.error(
          'Free models take up to 2 MB of files per message. Remove some, or use your own key.'
        );
      }

      const { fitting, problem } = fitInChat(acceptedFiles, [...getChatFiles(), ...held]);
      if (problem) toast.error(problem, { duration: 8000 });

      const attachments = await readFiles(fitting);
      setImageAttachments((current) => [...current, ...attachments]);
      return attachments;
    },
    [canAttach, canAttachType, getChatFiles, isByok, readFiles, setImageAttachments, store]
  );

  /** Resolves to those that were attached. */
  const addImageFiles = useCallback(
    (files: FileToAttach[] | FileList) => {
      const read = attachFiles(files);
      const forget = () => runningReads.delete(read);
      runningReads.add(read);
      read.then(forget, forget);
      return read;
    },
    [attachFiles]
  );

  const attachableKinds = [
    canAttachImages && 'images',
    canAttachVideos && 'videos',
    ...(canAttachFiles
      ? ['documents']
      : canAttachDocuments
        ? [
            ...(canAttachData ? ['PDF', 'CSV', 'Excel', 'JSON', 'Parquet'] : []),
            'Word',
            'PowerPoint files',
          ]
        : []),
  ].filter((kind): kind is string => Boolean(kind));

  // What a file dragged over the page would do here: attach, partly attach, or nothing.
  const getDropState = ({ mediaTypes }: FileDrag): FileDropState => {
    const modelName = selectedModel?.text ?? 'This model';
    if (!attachableKinds.length) {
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
      return {
        refused: false,
        title: 'Drop to attach',
        detail: capitalize(formatList(attachableKinds)),
      };
    }
    const { usable, detail } = summarizeDrop(mediaTypes, canAttachType, room);
    if (usable.length) return { refused: false, title: 'Drop to attach', detail };
    const otherFormat = getOtherFormatDrop(mediaTypes, canAttachType);
    if (otherFormat) return otherFormat;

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
                ? `${modelName} can't read ${canAttachDocuments ? 'this type of file' : 'documents'}`
                : "This file type isn't supported";
    return { refused: true, title, detail: `${modelName} accepts ${formatList(attachableKinds)}.` };
  };

  const dropTargetRef = useRef<HTMLFormElement>(null);
  const fileDrag = useFileDrop(dropTargetRef, {
    canDrop: (drag) => !getDropState(drag).refused,
    onDrop: (files) => void addImageFiles(files),
  });

  const taskAccept = useMemo(
    () => (selectedModel || !isListing ? getTaskAccept(canAttachType) : undefined),
    [canAttachType, isListing, selectedModel]
  );

  const isEditingPicture = imageAttachments.some(({ editOf }) => editOf);
  const removeImageAttachment = useCallback((id: string) => {
    setImageAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }, []);

  const editor = useEditor({
    extensions,
    ...composerRules,
    content: editorState,
    // Pasted-in Python output keeps its columns.
    parseOptions: { preserveWhitespace: 'full' },
    immediatelyRender: false,
    editorProps: {
      clipboardTextParser: parsePastedText,
      attributes: {
        'aria-label': 'Message',
        'aria-describedby': 'composer-help',
        'aria-multiline': 'true',
        enterkeyhint: 'send',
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
          if (handleKeyRef.current(event)) return true;
          const shouldSubmit =
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.metaKey &&
            !event.isComposing &&
            // Safari's Enter that confirms an input method's text comes after it has composed.
            event.keyCode !== 229;

          if (!shouldSubmit) return false;

          event.preventDefault();

          // During a reply too: the prompt waits in the chat's queue and goes out after it.
          void handleSubmit();

          return true;
        },
      },
    },
    onUpdate({ editor }) {
      setEditorState(editor.getHTML());
    },
  });

  /** What the composer holds now, or nothing if it can't go, which it says. */
  const readMessage = useCallback(() => {
    if (!editor || editor.isDestroyed) return undefined;
    // The message would go without the file.
    const reading = store.get(readingFilesAtom);
    if (reading.length) {
      toast.info(describeReading(reading));
      return undefined;
    }

    const prompt = getPrompt(editor);
    const files = store.get(composerAttachmentsAtom);
    if (!prompt && !files.length) return undefined;
    // They may have been attached in another chat, which had more room.
    const { problem } = fitInChat(
      files.map(({ name, size, mediaType }) => ({ name, size, type: mediaType })),
      getChatFiles()
    );
    if (problem) {
      toast.error(problem, { duration: 8000 });
      return undefined;
    }
    return { prompt, html: editor.isEmpty ? '' : editor.getHTML(), files };
  }, [editor, getChatFiles, store]);

  /** Adds a task's text, `isLate` when its file took a while to read and the person went on. */
  const addTaskText = useCallback(
    (text: string, isLate = false) => {
      if (!editor || editor.isDestroyed) {
        setEditorState((draft) => {
          const insert = getTaskInsert(draft, text);
          return insert ? (insert.isAfter ? draft : '') + insert.html : draft;
        });
        return;
      }
      const insert = getTaskInsert(editor.getHTML(), text);
      const parseOptions = { preserveWhitespace: 'full' } as const;
      if (insert?.isAfter) {
        editor.commands.insertContentAt(editor.state.doc.content.size, insert.html, {
          updateSelection: false,
          parseOptions,
        });
      } else if (insert) {
        editor.commands.setContent(insert.html, { emitUpdate: true, parseOptions });
      }
      if (!isLate) {
        editor.commands.focus(insert ? 'end' : null);
        return;
      }
      // The cursor stays with someone who is writing, here or anywhere else.
      const isWriting =
        (editor.isFocused && insert?.isAfter) ||
        document.activeElement?.closest('input, textarea, [role="dialog"], [role="alertdialog"]');
      if (insert && !isWriting) editor.commands.focus('end');
    },
    [editor, setEditorState]
  );

  /** Files picked for a task before the model was known. They show as being read until it is. */
  const earlyPicks = useRef<{ entry: ReadingFile; file: File; text: string }[]>([]);
  const addTaskFiles = useCallback(
    (files: File[], text: string) => {
      if (taskAccept) {
        void addImageFiles(files).then((attached) => {
          if (attached.length) addTaskText(text, true);
        });
        return;
      }
      const picks = files.map((file) => ({
        entry: {
          id: crypto.randomUUID(),
          name: file.name,
          size: file.size,
          mediaType: getFileMediaType(file),
        },
        file,
        text,
      }));
      earlyPicks.current.push(...picks);
      store.set(readingFilesAtom, (current) => [...current, ...picks.map(({ entry }) => entry)]);
    },
    [addImageFiles, addTaskText, store, taskAccept]
  );
  useEffect(() => {
    if (!taskAccept) return;
    for (const { entry, file, text } of earlyPicks.current.splice(0)) {
      // Taken out by the person while it waited.
      if (!store.get(readingFilesAtom).includes(entry)) continue;
      cancelReading(entry.id);
      addTaskFiles([file], text);
    }
  }, [addTaskFiles, cancelReading, store, taskAccept]);
  useEffect(
    () => () => {
      for (const { entry } of earlyPicks.current.splice(0)) cancelReading(entry.id);
    },
    [cancelReading]
  );

  /** Starts a task whose file is here or being read, or that needs none. False if it has to be picked. */
  const beginTask = useCallback(
    ({ file: kind, text }: StarterTask) => {
      if (!kind || store.get(composerAttachmentsAtom).some((file) => isTaskFile(kind, file))) {
        addTaskText(text);
        return true;
      }
      if (!store.get(readingFilesAtom).some((file) => isTaskFile(kind, file))) return false;
      for (const read of runningReads) {
        void read.then((attached) => {
          if (attached.some((file) => isTaskFile(kind, file))) addTaskText(text, true);
        });
      }
      return true;
    },
    [addTaskText, store]
  );

  const { status: speechStatus, stop: stopSpeech } = speech;
  const handleSubmit = useCallback(
    async ({ takesFocus = true } = {}) => {
      // What is being said belongs to this message, so it is added first and Enter then sends it.
      if (speechStatus !== 'idle') {
        stopSpeech();
        return false;
      }
      // The same in a conversation, which then sends it itself.
      if (sendSpeechNowRef.current()) return false;
      // Enter pressed again during the unlock would send the message twice once it is done.
      if (!editor || isUnlocking.current || !readMessage()) return false;
      const chatId = store.get(threadAtom)?.id;
      // A locked key: Send opens the unlock prompt, then the message goes as it is by then.
      isUnlocking.current = true;
      const isUnlocked = await unlockThreadKey().finally(() => (isUnlocking.current = false));
      if (!isUnlocked || store.get(threadAtom)?.id !== chatId) return false;
      const message = readMessage();
      if (!message) return false;

      const { prompt, html, files } = message;
      let isTaken = false;
      const takeOut = () => {
        isTaken = true;
        editor.commands.clearContent(true);
        setImageAttachments([]);
        setEditorState('');
        if (takesFocus) editor.commands.focus('end');
      };
      // If it has to wait, it leaves the composer first: what is there after that was added since.
      const account = getActiveWorkspaceAccount();
      let didSubmit = false;
      try {
        didSubmit = await submitMessage(prompt, files, () => {
          takeOut();
          setWaitingFiles((current) => [...current, ...files]);
        });
      } finally {
        if (isTaken) {
          setWaitingFiles((current) => current.filter((file) => !files.includes(file)));
          if (!didSubmit && getActiveWorkspaceAccount() === account) {
            const draft = putBackDraft(html, store.get(editorAtom));
            setEditorState(draft);
            setImageAttachments((current) => [...files, ...current]);
            // Here too: refused at once, the atom may never have been drawn empty.
            if (!editor.isDestroyed) {
              editor.commands.setContent(draft, {
                emitUpdate: false,
                parseOptions: { preserveWhitespace: 'full' },
              });
              if (editor.isFocused) editor.commands.focus('end');
            }
          }
        } else if (didSubmit) takeOut();
      }
      return didSubmit;
    },
    [
      editor,
      readMessage,
      setEditorState,
      setImageAttachments,
      setWaitingFiles,
      store,
      speechStatus,
      stopSpeech,
      submitMessage,
      unlockThreadKey,
    ]
  );

  /** Puts spoken words before what is being typed, without moving the caret from it. */
  const keepSpoken = useCallback(
    (text: string) => {
      if (!editor || editor.isDestroyed) return;
      const isInline = editor.state.doc.firstChild?.type.name === 'paragraph';
      editor.commands.insertContentAt(
        isInline ? 1 : 0,
        isInline
          ? { type: 'text', text: `${text} ` }
          : { type: 'paragraph', content: [{ type: 'text', text }] },
        { updateSelection: false }
      );
    },
    [editor]
  );

  /** Sends what the composer holds with this after it. It stays there if it can't go. */
  const sendSpoken = useCallback(
    async (text: string) => {
      if (!editor || editor.isDestroyed) return false;
      const draft = appendToDraft(store.get(editorAtom), textToEditorHtml(text));
      setEditorState(draft);
      editor.commands.setContent(draft, {
        emitUpdate: false,
        parseOptions: { preserveWhitespace: 'full' },
      });
      // Taking the focus would open the keyboard on phones.
      return handleSubmit({ takesFocus: false });
    },
    [editor, handleSubmit, setEditorState, store]
  );

  useEffect(() => {
    placeholderState.isReplying = isChatLoading;
    placeholderState.assistantName = assistantName;
    placeholderState.isEditingPicture = isEditingPicture;
    placeholderState.modelType = modelType;
    // An empty transaction repaints the placeholder; nothing in the document changes.
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr);
  }, [assistantName, editor, isChatLoading, isEditingPicture, modelType]);

  // Gemini before 3 drops the image tool while it searches.
  const webSearch = useWebSearch(selectedModel);
  const isToolReplaced = Boolean(
    webSearch?.isOn &&
    webSearch.service !== 'firecrawl' &&
    selectedModel?.provider &&
    getWebAccess(selectedModel.provider, selectedModel.name, selectedModel.supportsTools)
      .replacesImageTool
  );
  /** Whether a picture sent with the next message can be changed, by the chat's model or its tool. */
  const canEditPictures =
    isByok &&
    canAttachImages &&
    (selectedModel?.type === 'image' ||
      (selectedModel?.type === 'text' &&
        selectedModel.supportsTools !== false &&
        thread?.settings.profile !== 'grammar-corrector' &&
        !isToolReplaced &&
        models.some(
          ({ type, provider, disabled, supportsImageReferences }) =>
            type === 'image' &&
            provider === selectedModel.provider &&
            !disabled &&
            supportsImageReferences
        )));
  /** The originals of the copies still being read. */
  const readingCopies = useRef(new Set<string>());
  const editPicture = useCallback(
    async (picture: ImageAttachment) => {
      editor?.commands.focus('end');
      const copy = toPictureToEdit(picture);
      const original = copy.editOf ?? copy.id;
      const originals = new Set([
        ...store.get(composerAttachmentsAtom).flatMap(({ editOf }) => editOf ?? []),
        ...readingCopies.current,
      ]);
      if (originals.has(original)) return;
      if (originals.size >= MAX_EDITED_PICTURES) {
        toast.error(`You can edit up to ${MAX_EDITED_PICTURES} pictures at once.`);
        return;
      }
      readingCopies.current.add(original);
      try {
        await addImageFiles([attachAgain(copy)]);
      } finally {
        readingCopies.current.delete(original);
      }
    },
    [addImageFiles, editor, store]
  );

  // On a desktop, the composer is ready to type in when the page loads and when a chat opens. Not
  // on touch screens, where focusing it would open the keyboard over the chat.
  const threadId = thread?.id;
  // The message a link opens the chat at gets the focus, unless it turns out not to be there, and so
  // does the source that Back returns to.
  const { search, key } = useLocation();
  const isJumping = readLinkedMessage(search) !== null || getOpenedSource(key) !== undefined;
  useEffect(() => {
    if (!editor || editor.isDestroyed || isJumping) return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed || editor.isFocused) return;
      const active = document.activeElement;
      // Not away from a dialog, another field, what a link or Back led to, or text being selected.
      if (active?.closest('[role="dialog"], [role="alertdialog"]')) return;
      if (
        active instanceof HTMLElement &&
        (active.isContentEditable ||
          active.matches('input, textarea, select') ||
          active.closest('[data-message-id]'))
      ) {
        return;
      }
      if (window.getSelection()?.isCollapsed === false) return;
      editor.commands.focus('end', { scrollIntoView: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, isJumping, threadId]);

  // Typing right after a link opened a message goes to the composer, as it does in any other chat.
  useEffect(() => {
    if (!editor) return;
    const typeInComposer = (event: KeyboardEvent) => {
      const { key, ctrlKey, metaKey, altKey, isComposing, keyCode, defaultPrevented } = event;
      if (ctrlKey || metaKey || altKey || defaultPrevented) return;
      // Space scrolls. 229 is a key an input method takes.
      if ([...key].length !== 1 || key === ' ' || isComposing || keyCode === 229) return;
      if (!document.activeElement?.matches('[data-message-id]')) return;
      if (editor.isDestroyed || !editor.isEditable) return;
      editor.commands.focus('end', { scrollIntoView: false });
      // The command waits for a frame, by when the key has been typed.
      editor.view.focus();
    };
    document.addEventListener('keydown', typeInComposer);
    return () => document.removeEventListener('keydown', typeInComposer);
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    // The draft changed after this render, whose text would undo that and move the cursor.
    if (store.get(editorAtom) !== editorState) return;
    // An empty list has no text, but it isn't nothing: put in again, it would lose the cursor.
    if (editor.getHTML() === editorState || (editor.isEmpty && !editorState)) return;

    editor.commands.setContent(editorState, {
      emitUpdate: false,
      parseOptions: { preserveWhitespace: 'full' },
    });
    // A draft is restored when the composer mounts again, which Edit in the selection bar causes:
    // focus stays in the message being edited.
    if (document.activeElement?.matches('input, textarea')) return;
    editor.commands.focus('end');
  }, [editor, editorState, store]);

  // After the above, which can change what the composer holds.
  useEffect(() => {
    setPromptChars(countPromptChars(getPrompt(editor)));
  }, [editor, editorState, setPromptChars]);

  // Kept, not dropped, when the model or a setting changes: Send refuses them until it is sorted.
  const hasUnreadableFiles = Boolean(
    selectedModel && imageAttachments.some(({ mediaType }) => !canAttachType(mediaType))
  );

  // The project's text goes with the first message sent, which is this one then.
  const isSentFirst =
    !useAtomValue(hasMessagesAtom) || thread?.settings.conversationContextMode !== 'multi-turn';

  const { partlyReadNote, isAdviceGiven } = usePartlyReadNote(
    imageAttachments.filter(({ mediaType }) => canAttachType(mediaType)),
    {
      isFree: isFreeModel,
      runsPython,
      reserved: isSentFirst ? project.freeChars : 0,
    }
  );
  const provider = selectedModel?.provider;
  const pdfProblem =
    canAttachFiles && !runsPython
      ? describeLargePdfs(getLargePdfs(imageAttachments, provider), provider)
      : undefined;
  const { picturesNote } = usePicturesNote(imageAttachments, {
    count: canAttachDocuments ? 1 : 0,
    seeing: canAttachImages ? 1 : 0,
    areFree: isFreeModel,
    isAdviceGiven,
    runsPython,
  });
  const projectNote = project.isPromptTooLong
    ? "Too long to send with this project's files."
    : project.shares &&
      describeSharesForPerson(project.shares, {
        isHosted: isFreeModel,
        isBeyondPython:
          runsPython &&
          fitInProject(
            project.files.filter(isPythonFile),
            [...getChatFiles(), ...imageAttachments].filter(isPythonFile)
          ).leftOut.length > 0,
      });
  // Python opens files from earlier, where the chat sends its history. Nothing else reaches them.
  const canOpenEarlier = runsPython && thread?.settings.conversationContextMode === 'multi-turn';
  const earlierFiles = useAtomValue(earlierFilesAtom).filter(
    (file) =>
      canAttachType(file.mediaType) &&
      !getLargePdfs([file], provider).length &&
      ![...imageAttachments, ...readingFiles].some(({ name }) => name === file.name)
  );
  const sentDocument = useSentDocument({
    model: selectedModel,
    isOwnKey: Boolean(selectedModel) && !isFreeModel,
    runsPython,
    attached: imageAttachments,
    reading: readingFiles,
  });
  const areFilesReplaced =
    [...imageAttachments, ...readingFiles].some(isReadingFile) || Boolean(sentDocument?.isPending);
  // An earlier PDF that only Python opens is no different from one attached now.
  const pagesNote = runsPython
    ? describePdfPages([...(sentDocument?.kept ?? []), ...imageAttachments], {
        count: 1,
        seeing: canAttachFiles ? 1 : 0,
        provider,
      })
    : undefined;
  const isOpenedByPython = (file: ImageAttachment) => canOpenEarlier && isPythonFile(file);
  const unreachedFiles = earlierFiles.filter(
    (file) =>
      !isOpenedByPython(file) &&
      ![
        ...(sentDocument?.files ?? []),
        ...(sentDocument?.missing ?? []),
        ...(sentDocument?.refused ?? []),
      ].some(({ id }) => id === file.id)
  );
  // Python reads the text of a PDF, but only a model sees its pages, and those of the newest one.
  const areOnlyPagesLeftOut = !unreachedFiles.length;
  const filesLeftOut = areOnlyPagesLeftOut
    ? earlierFiles.filter(
        (file) => areFilesReplaced && canAttachFiles && isPdf(file) && isOpenedByPython(file)
      )
    : unreachedFiles;

  return {
    editor,
    handleKeyRef,
    sendSpeechNowRef,
    // The composer's model picker reads these, so the page runs one fewer model discovery.
    models,
    isListing,
    isListIncomplete,
    selectedModel,
    isTextModel,
    isFreeModel,
    handleSubmit,
    sendSpoken,
    keepSpoken,
    unlockThreadKey,
    isChatLoading,
    stopChat,
    imageAttachments,
    readingFiles,
    cancelReading,
    hasUnreadableFiles,
    pdfProblem,
    pagesNote,
    partlyReadNote,
    picturesNote,
    projectNote,
    filesLeftOut,
    areFilesReplaced,
    areOnlyPagesLeftOut,
    // While a new document waits for its answer, the line about the earlier files says enough.
    sentDocument: sentDocument?.isPending && filesLeftOut.length ? undefined : sentDocument,
    canAttach,
    canAttachPictures: canAttachImages || canAttachVideos,
    attachLabel: `Attach ${formatList(attachableKinds)}`,
    acceptedTypes: [
      ...(canAttachImages ? ATTACHMENT_TYPES.image : []),
      ...(canAttachVideos ? ATTACHMENT_TYPES.video : []),
      ...(canAttachFiles ? [...ATTACHMENT_TYPES.document, '.md'] : []),
      ...(canAttachData ? [PDF_MEDIA_TYPE, ...DATA_FILE_ACCEPT] : []),
      ...(canAttachDocuments ? [...DOCUMENT_ACCEPT, ...OLD_OFFICE_ACCEPT] : []),
    ].join(','),
    addImageFiles,
    taskAccept,
    addTaskFiles,
    beginTask,
    editPicture: canEditPictures ? editPicture : undefined,
    removeImageAttachment,
    dropTargetRef,
    fileDrop: fileDrag && getDropState(fileDrag),
  };
};

export default useCustomEditor;
