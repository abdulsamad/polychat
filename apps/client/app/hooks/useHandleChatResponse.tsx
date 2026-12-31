import { useTransition } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { getTime } from 'date-fns';
import { useAuth, useUser } from '@/hooks/useAccount';
import axios from 'axios';
import { toast } from 'sonner';
import useSound from 'use-sound';

import {
  VideoApiError,
  type ReplyProjectSearch,
  type VideoJob,
  modelProviderLabels,
  supportedImageModels,
  usesProjectInstructions,
} from 'utils';
import { providerForModel } from '@/utils/model-provider';
import { ProviderCodeError, waitForProviderCode } from '@/utils/provider-code';
import { getProviderKey, getProviderKeyStatus, isProviderConfigured } from '@/utils/byok-vault';

import {
  byokHintAtom,
  type ChatJob,
  type IMessage,
  moreRunsQuestionsAtom,
  pictureQuestionsAtom,
  removeThreadMessageAtom,
  upsertThreadMessageAtom,
  voiceConversationAtom,
} from '@/store';
import { liveRepliesAtom } from '@/store/chat-usage';
import { readMemoriesToSend } from '@/store/memories';
import {
  ChatStreamPart,
  getGeneratedText,
  getGeneratedImage,
  getGeneratedVideo,
} from '@/utils/api-calls';
import { buildContextMessages, getContextMessageLimit } from '@/utils/chat-context';
import {
  createProjectReader,
  hasProjectToSearch,
  type OpenChat,
} from '@/utils/project-search/scope';
import { sortEarlierFiles, wereItsPagesRefused } from '@/utils/message-actions';
import { getSentThinking } from '@/utils/model-capabilities';
import { describeMissingKey, getJobTools, getMissingKeyProvider } from '@/utils/request-keys';
import { getVideoSettings, getVideoShape } from '@/utils/video-settings';
import { startPythonReply } from '@/utils/python';
import type { ImageToolOptions } from '@/utils/byok-providers';
import { listChatPictures, type ChatPicture } from '@/utils/chat-pictures';
import { askForMoreRuns } from '@/utils/python/more-runs';
import { askInReply } from '@/utils/reply-question';
import { getNoteOnRun, isDocument, isPythonFile } from '@/utils/python/chat-files';
import {
  countPromptChars,
  getHostedProjectChars,
  MIN_PROJECT_CHARS,
  PROJECT_CHARS,
  readProjectFiles,
  untilAborted,
  withProjectFiles,
  writeProjectText,
} from '@/utils/project-files';
import {
  isKeptHere,
  MissingFileError,
  isPointer,
  nameMissingFiles,
  readReferences,
  withFile,
  withFiles,
} from '@/utils/stored-files';
import { DemoFileError } from '@/utils/demo-files';
import { endUnsentRequest, isDiscardedStream } from '@/utils/chat-stream-registry';
import { readDocumentPictures } from '@/utils/document-pictures';
import { getReplyAnswer } from '@/utils/reply-steps';
import { endPythonRuns, toFileAttachment, upsertPythonRun } from '@/utils/reply-parts';
import { createVideoTimer } from '@/utils/video-jobs';
import { getReplyCost, loadReplyPrice, type ReplyCost } from '@/utils/reply-cost';
import { createReplyClock, createReplyTime, type ReplyTiming } from '@/utils/reply-clock';
import { getAnswerMs, toSavedRequest } from '@/utils/reply-requests';
import { readReplyPart, REPLY_IDLE_MESSAGE } from '@/utils/reply-stream';
import { markStartedToastAsSeen } from '@/utils/storage';
import { getAnonymousWorkspaceAccount, saveVideo } from '@/utils/storage';
import { useByokModelAvailability } from './useByokModelAvailability';
import { SPOKEN_REPLY_NOTE } from '@/utils/voice-conversation';
import { getNextWebStatus, NO_WEB_STATUS } from '@/utils/web-status';
import useSpeechSynthesis from './useSpeechSynthesis';

const STREAM_UPDATE_INTERVAL_MS = 60;

/** Free-model failures in plain words: the shared server's own message is about quotas. */
const describeSharedFailure = (message: string, status?: number) => {
  if (status === 429) {
    return 'Free models are busy right now. Try again in a few minutes, or use your own key to keep going.';
  }
  if (status === 404)
    return "This free model isn't available right now. Pick another model, or use your own key.";
  if (status !== undefined && status >= 500) {
    return "Free models couldn't answer right now. Try again, or use your own key to keep going.";
  }
  return message;
};

/** A failed reply, and whether it ran on the free shared server (so the alert can offer a key). */
const failed = (
  message: string,
  isSharedApiRequest: boolean,
  status?: number,
  videoKey?: string
) => {
  // Only quota, missing-model and server failures are helped by the user's own key.
  const sharedServer =
    isSharedApiRequest &&
    (status === undefined || status === 404 || status === 429 || status >= 500);
  return {
    status: 'failed' as const,
    videoKey,
    error: {
      message: isSharedApiRequest ? describeSharedFailure(message, status) : message,
      ...(sharedServer ? { sharedServer } : {}),
    },
  };
};

/** A failure the stream already explained in words for the user, shown as it is. */
class ReplyError extends Error {}

/** A file or code the request needs couldn't be had, so nothing was sent. It says why. */
const isUnsent = (error: unknown) =>
  error instanceof MissingFileError ||
  error instanceof DemoFileError ||
  error instanceof ProviderCodeError;

/** How long a stopped video request may still wait for the provider's answer. */
const STOPPED_REQUEST_LIMIT_MS = 20_000;

interface handleChatResponseProps {
  job: ChatJob;
  signal?: AbortSignal;
}

const useHandleChatResponse = () => {
  const upsertThreadMessage = useSetAtom(upsertThreadMessageAtom);
  const removeThreadMessage = useSetAtom(removeThreadMessageAtom);
  const setByokHint = useSetAtom(byokHintAtom);
  const setMoreRunsQuestions = useSetAtom(moreRunsQuestionsAtom);
  const setPictureQuestions = useSetAtom(pictureQuestionsAtom);
  const store = useStore();
  const setLiveReplies = useSetAtom(liveRepliesAtom);
  const [isPending, startTransition] = useTransition();

  const { getToken } = useAuth();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [play] = useSound('notification.mp3');
  const { speak } = useSpeechSynthesis();
  const { findModel, imageModels } = useByokModelAvailability();
  const handleChatResponse = async ({ job, signal }: handleChatResponseProps) => {
    const { prompt, imageAttachments, thread, messages, config } = job;
    const { language } = config;
    const modelConfig = thread.settings.modelConfig;
    const imageSize =
      'size' in modelConfig && typeof modelConfig.size === 'string'
        ? modelConfig.size
        : config.imageSize;
    const quality =
      'quality' in modelConfig &&
      (modelConfig.quality === 'standard' || modelConfig.quality === 'hd')
        ? modelConfig.quality
        : 'standard';
    const style =
      'style' in modelConfig && (modelConfig.style === 'vivid' || modelConfig.style === 'natural')
        ? modelConfig.style
        : 'vivid';
    // A prompt queued before assistants could be saved has its instructions in the settings.
    const customInstructions = job.assistant?.instructions ?? config.customInstructions;
    const assistantName = job.assistant && { assistantName: job.assistant.name };
    const usesProject = usesProjectInstructions(thread.settings.profile);
    const projectInstructions = usesProject ? job.projectInstructions : undefined;
    const projectFiles = (usesProject && job.projectFiles) || [];
    const projectMark = {
      ...(projectInstructions && { hadProjectInstructions: true as const }),
      ...(projectFiles.length && { hadProjectFiles: true as const }),
    };
    const isInConversation = () => store.get(voiceConversationAtom)?.threadId === thread.id;
    const wasInConversation = isInConversation();
    let isSharedApiRequest = true;
    const isImageModel =
      thread.settings.modelType === 'image' ||
      supportedImageModels.some(({ name }) => name === thread.settings.model);
    const isVideoModel = thread.settings.modelType === 'video';
    let videoJob: VideoJob | undefined;
    const videoStartedAt = Date.now();
    // Sent again under its earlier key, a prompt may get a video begun back then, at a time not kept.
    const videoMakingSince = job.videoKey === job.id ? videoStartedAt : undefined;
    let python: ReturnType<typeof startPythonReply> | undefined;

    try {
      if (accountId !== job.accountId) return { status: 'discarded' as const };

      const provider = providerForModel(thread.settings.model, thread.settings.modelProvider);
      const apiKey = getProviderKey(accountId, provider);
      isSharedApiRequest = !apiKey && !isVideoModel;
      if (isVideoModel && !apiKey) {
        throw new Error('Unlock or add your OpenRouter key in Settings.');
      }
      if (isImageModel && !apiKey) {
        isSharedApiRequest = false;
        throw new Error(`Add your ${modelProviderLabels[provider]} key to use this image model.`);
      }
      if (isVideoModel && provider !== 'openrouter') {
        isSharedApiRequest = false;
        throw new Error('Video generation requires the OpenRouter provider.');
      }
      const hasConfiguredProvider = await isProviderConfigured(accountId, provider);
      if (hasConfiguredProvider && !apiKey && !isVideoModel) {
        isSharedApiRequest = false;
        throw new Error(`Unlock your saved ${modelProviderLabels[provider]} key to keep chatting.`);
      }
      // Sending asks for it, so this one went while the prompt waited.
      const missingKey = getMissingKeyProvider(accountId, thread.settings);
      if (missingKey) {
        isSharedApiRequest = false;
        throw new Error(describeMissingKey(missingKey));
      }
      if (signal?.aborted) return endUnsentRequest(job, signal, removeThreadMessage);

      if (isVideoModel) {
        const inputReferences = await readReferences(imageAttachments);
        if (signal?.aborted) return endUnsentRequest(job, signal, removeThreadMessage);
        // Stopped before the provider answers, the request still finishes: it may be billed either
        // way, and only its answer lets the video be fetched later.
        const submit = new AbortController();
        signal?.addEventListener(
          'abort',
          () => {
            if (isDiscardedStream(signal)) submit.abort();
            else if (!videoJob) {
              toast.info('Stopping. Asking the provider if it has the video.');
              // This chat's next prompts wait for this one to end.
              setTimeout(() => submit.abort(), STOPPED_REQUEST_LIMIT_MS);
            }
          },
          { once: true }
        );
        const videoSettings = getVideoSettings(
          modelConfig,
          findModel(thread.settings.model)?.videoCapabilities
        );
        const videoTimer = createVideoTimer(videoMakingSince);
        const videoResponse = await getGeneratedVideo({
          prompt,
          model: thread.settings.model,
          provider,
          apiKey,
          modelConfig: {
            ...modelConfig,
            ...videoSettings,
          },
          inputReferences,
          onJob: (providerJob, downloading) => {
            videoTimer.note(providerJob, downloading);
            if (isDiscardedStream(signal)) return;
            videoJob = providerJob;
            upsertThreadMessage({
              threadId: thread.id,
              message: {
                id: job.assistantMessageId,
                content: '',
                role: 'assistant',
                type: 'video_url',
                video_url: {
                  url: '',
                  mediaType: 'video/mp4',
                  size: 0,
                  status: 'generating',
                  jobId: providerJob.id,
                  ...getVideoShape(videoSettings.aspectRatio),
                  startedAt: videoMakingSince,
                  jobStatus: downloading
                    ? 'completed'
                    : providerJob.status === 'pending'
                      ? 'pending'
                      : 'in_progress',
                },
                metadata: {
                  model: thread.settings.model,
                  profile: thread.settings.profile,
                  timestamp: videoStartedAt,
                  requestId: job.id,
                },
              },
            });
          },
          signal,
          submitSignal: submit.signal,
          requestKey: job.videoKey,
          sessionId: thread.id,
        });
        if (!('url' in videoResponse)) {
          throw Object.assign(new Error(videoResponse.err), { status: videoResponse.status });
        }
        if (signal?.aborted) return { status: 'cancelled' as const };
        const videoMs = videoTimer.getTotalMs();
        // Saved here too, not only by its card: the chat may not be open.
        const { jobId, url } = videoResponse;
        if (jobId && !thread.metadata.incognito) {
          void fetch(url)
            .then((response) => response.blob())
            .then((blob) => saveVideo(jobId, blob))
            .catch((error) => console.error('Failed to save the video', error));
        }
        startTransition(() => {
          upsertThreadMessage({
            threadId: thread.id,
            message: {
              id: job.assistantMessageId,
              content: '',
              video_url: videoResponse,
              role: 'assistant',
              type: 'video_url',
              metadata: {
                model: thread.settings.model,
                profile: thread.settings.profile,
                timestamp: getTime(new Date()),
                requestId: job.id,
                ...(videoMs !== undefined && { timing: { totalMs: videoMs } }),
              },
            },
          });
          navigator.vibrate?.(100);
          play();
        });
        return { status: 'completed' as const };
      } else if (isImageModel) {
        const referenceImages = await readReferences(
          imageAttachments.filter((attachment) => attachment.mediaType.startsWith('image/'))
        );
        if (apiKey) await waitForProviderCode(signal);
        if (signal?.aborted) return endUnsentRequest(job, signal, removeThreadMessage);
        const imageStartedAt = performance.now();
        const imageResponse = await getGeneratedImage({
          prompt,
          model: thread.settings.model,
          provider,
          size: imageSize,
          quality,
          style,
          referenceImages,
          getToken,
          apiKey,
          sessionId: thread.id,
          signal,
        });

        if (!('b64_json' in imageResponse)) {
          throw Object.assign(new Error(imageResponse.err), { status: imageResponse.status });
        }
        if (signal?.aborted) return { status: 'cancelled' as const };

        const imageMs = Math.round(performance.now() - imageStartedAt);
        const { b64_json, revisedPrompt } = imageResponse;
        const imageUsage = imageResponse.usage;
        const hasImageUsage = Boolean(
          imageUsage &&
          [imageUsage.inputTokens, imageUsage.outputTokens, imageUsage.totalTokens].some(
            (value) => typeof value === 'number'
          )
        );

        startTransition(() => {
          upsertThreadMessage({
            threadId: thread.id,
            message: {
              id: job.assistantMessageId,
              content: ``,
              image_url: {
                url: `data:image/png;base64,${b64_json}`,
                alt: revisedPrompt ?? '',
                size: imageSize,
              },
              role: 'assistant',
              type: 'image_url',
              metadata: {
                model: thread.settings.model,
                profile: thread.settings.profile,
                timestamp: getTime(new Date()),
                requestId: job.id,
                ...(hasImageUsage ? { usage: imageUsage } : {}),
                timing: { totalMs: imageMs },
              },
            },
          });
          // Haptic feedback and sound
          navigator.vibrate?.(100);
          play();
        });

        return { status: 'completed' as const };
      } else {
        const [[asked], history] = await Promise.all([
          withFiles<Pick<IMessage, 'content' | 'imageAttachments' | 'fileAttachments'>>([
            { content: prompt, imageAttachments },
          ]),
          // Of earlier files, only what Python opens. The few others that go again are read below.
          withFiles(messages, isPythonFile),
        ]);
        const { content: askedText, imageAttachments: askedFiles = [] } = nameMissingFiles(asked);
        // With the user's own key, a text model can make pictures through the first image model
        // its provider lists, preferring one that accepts the user's attached images.
        const referenceImages = askedFiles.filter((attachment) =>
          attachment.mediaType.startsWith('image/')
        );
        const providerImageModels =
          apiKey && findModel(thread.settings.model)?.supportsTools !== false
            ? imageModels.filter((model) => model.provider === provider && !model.disabled)
            : [];
        const [imageToolModel] = providerImageModels;
        const editModel = providerImageModels.find((model) => model.supportsImageReferences);
        // Without a model that can, one chosen to be changed is still listed, so it's said.
        const canEdit = editModel || askedFiles.some(({ editOf }) => editOf);
        const chatPictures = canEdit
          ? listChatPictures(
              thread.settings.conversationContextMode === 'multi-turn' ? messages : [],
              { content: prompt, imageAttachments: askedFiles }
            )
          : [];

        const option = findModel(thread.settings.model);
        const {
          searchesWithFirecrawl,
          findsImages,
          runsPython,
          searchesProject,
          webSearch,
          webAccess,
        } = getJobTools(accountId, job, option?.supportsTools);
        const firecrawlKey = searchesWithFirecrawl
          ? getProviderKey(accountId, 'firecrawl')
          : undefined;

        const projectReads = projectFiles.length
          ? await untilAborted(readProjectFiles(projectFiles), signal)
          : [];
        if (!projectReads) return endUnsentRequest(job, signal, removeThreadMessage);

        const isMultiTurn = thread.settings.conversationContextMode === 'multi-turn';
        // Named from the whole chat, as Run names them, or a name used twice could open the older file.
        const { notInPython, ...chatFiles } = withProjectFiles(
          [...history, asked],
          projectFiles,
          projectReads.flatMap(({ file, problem }) => (problem === 'missing' ? [file.id] : []))
        );
        const projectNames = new Set(projectFiles.map(({ id }) => chatFiles.names.get(id) ?? ''));
        const ownNames = new Set([
          ...projectNames,
          ...askedFiles.map(({ id }) => chatFiles.names.get(id)),
        ]);
        const pythonFiles =
          apiKey && runsPython
            ? isMultiTurn
              ? chatFiles
              : { ...chatFiles, files: chatFiles.files.filter(({ name }) => ownNames.has(name)) }
            : undefined;

        python =
          pythonFiles &&
          startPythonReply({ threadId: thread.id, files: pythonFiles.files, signal });

        const note =
          // A PDF alone gets none, since these models read it themselves.
          !pythonFiles && thread.settings.profile !== 'grammar-corrector'
            ? getNoteOnRun(askedText.length, chatFiles, askedFiles)
            : '';
        const spokenNote =
          isInConversation() && thread.settings.profile !== 'grammar-corrector'
            ? SPOKEN_REPLY_NOTE
            : '';
        const sentPrompt = `${askedText}${note}${spokenNote}`;

        const projectText = { names: chatFiles.names, notInPython };
        const hostedProjectChars = getHostedProjectChars(
          countPromptChars(askedText),
          `${note}${spokenNote}`,
          askedFiles
        );
        if (projectReads.length && !apiKey && hostedProjectChars < MIN_PROJECT_CHARS) {
          throw new Error(
            "This message is too long to send with the project's files on a free model. Shorten it, or use your own key."
          );
        }

        const textHistory = history.filter(({ type }) => type === 'text');
        let wasRefused = false;
        let arePicturesLeftOut: IMessage['arePicturesLeftOut'];
        let wereRefused: IMessage['wereRefused'];
        const contextWithFiles = isMultiTurn
          ? buildContextMessages(textHistory, sentPrompt, askedFiles, {
              maxMessages: getContextMessageLimit(thread.settings.contextMessageLimit),
              hosted: !apiKey,
              pythonFileNames: pythonFiles?.names,
              pickFilesToSend: (files, message) => {
                wasRefused = wereItsPagesRefused(textHistory, message, thread.settings.model);
                const { sent } = sortEarlierFiles(option, files.filter(isKeptHere), {
                  asked: askedFiles,
                  runsPython: Boolean(pythonFiles),
                  wasRefused,
                });
                if (wasRefused && sent.some(isDocument)) arePicturesLeftOut = true;
                return sent;
              },
            })
          : undefined;
        const { searchedProjectId } = job;
        const openChat: OpenChat = {
          id: thread.id,
          historyIds: new Set(messages.map(({ id }) => id)),
          sentIds: new Set(contextWithFiles?.flatMap(({ id }) => id ?? [])),
        };
        const canSearchProject =
          apiKey && searchesProject && searchedProjectId
            ? // One that can't be read is offered, so that its search says so.
              await untilAborted(
                hasProjectToSearch(store, searchedProjectId, thread.id).catch(() => true),
                signal
              )
            : false;
        const contextWithoutFiles = contextWithFiles?.map(
          ({ id: _id, fileAttachments: _none, ...message }) => message
        );
        const contextMessages =
          contextWithoutFiles && (await withFiles(contextWithoutFiles)).map(nameMissingFiles);
        if (apiKey) await waitForProviderCode(signal);
        const memories = await readMemoriesToSend(thread, !apiKey, signal);
        const sentMark = { ...projectMark, ...(memories && { hadMemories: true as const }) };
        if (signal?.aborted) return endUnsentRequest(job, signal, removeThreadMessage);

        const loadingPrice = apiKey ? loadReplyPrice(thread.settings.model, provider) : undefined;
        let price: Awaited<typeof loadingPrice>;
        void loadingPrice?.then((loaded) => {
          price = loaded;
        });
        // Timing for speed stats, from the request to its first answer token and to its end.
        // Waiting for the person, for sign-in, or for other replies' Python, says nothing about the
        // model's speed.
        const { getElapsedMs, pause } = createReplyTime();
        let ttftMs: number | undefined;
        let endPythonWait: (() => void) | undefined;
        const clock = createReplyClock(getElapsedMs);
        const waitForAnswer = async <T,>(ask: () => Promise<T>) => {
          const endWait = pause();
          navigator.vibrate?.(100);
          play();
          return ask().finally(endWait);
        };
        const askForMore = () =>
          waitForAnswer(() =>
            askForMoreRuns(
              (answer) =>
                setMoreRunsQuestions((questions) => [
                  ...questions.filter(({ threadId }) => threadId !== thread.id),
                  ...(answer ? [{ threadId: thread.id, answer }] : []),
                ]),
              { signal }
            )
          );
        const askAboutPictures: ImageToolOptions['askAboutPictures'] = (asked) => {
          const question = { ...asked, id: crypto.randomUUID(), threadId: thread.id };
          return waitForAnswer(() =>
            askInReply<readonly ChatPicture[] | undefined>(
              (answer) =>
                setPictureQuestions((questions) => [
                  ...questions.filter(({ threadId }) => threadId !== thread.id),
                  ...(answer ? [{ ...question, pictures: chatPictures, answer }] : []),
                ]),
              undefined,
              { signal }
            )
          );
        };
        const stream = await getGeneratedText({
          ...(contextMessages
            ? { messages: contextMessages }
            : { prompt: sentPrompt, imageAttachments: askedFiles }),
          model: thread.settings.model,
          provider,
          profile: thread.settings.profile,
          language,
          customInstructions: thread.settings.profile === 'custom' ? customInstructions : undefined,
          projectInstructions,
          memories,
          ...(projectReads.length &&
            (apiKey
              ? {
                  getProjectText: async (runsPython: boolean) =>
                    (
                      await writeProjectText(projectReads, {
                        ...projectText,
                        limit: PROJECT_CHARS,
                        runsPython,
                      })
                    ).text,
                }
              : {
                  projectText: (
                    await writeProjectText(projectReads, {
                      ...projectText,
                      limit: hostedProjectChars,
                      runsPython: false,
                      isHosted: true,
                    })
                  ).text,
                })),
          modelConfig: apiKey
            ? {
                ...modelConfig,
                webSearch,
                reasoning: getSentThinking(
                  provider,
                  thread.settings.model,
                  option && Boolean(option.supportsReasoning),
                  modelConfig.reasoning
                ),
              }
            : // Free models have no reply limit to choose, so one kept from another model waits.
              { ...modelConfig, maxTokens: undefined },
          maxOutputTokens: findModel(thread.settings.model)?.maxOutputTokens,
          webAccess: apiKey ? webAccess : undefined,
          firecrawlKey,
          imageSearchKey: findsImages ? getProviderKey(accountId, 'firecrawl') : undefined,
          imageTool: imageToolModel && {
            model: imageToolModel.name,
            editModel: editModel?.name,
            referenceImages,
            pictures: chatPictures,
            readPicture: async (file) => {
              const read = await withFile(file);
              return isPointer(read) ? null : read;
            },
            askAboutPictures,
          },
          python: pythonFiles &&
            python && { ...pythonFiles, projectNames, run: python.run, askForMore },
          ...(canSearchProject &&
            searchedProjectId && {
              projectSearch: {
                readProject: createProjectReader(store, searchedProjectId, openChat),
              },
            }),
          readPictures: option?.supportsVision && !wasRefused ? readDocumentPictures : undefined,
          readsPdfs: !wasRefused && (!option || Boolean(option.supportsFiles)),
          getToken: (options) => {
            const endWait = pause();
            return getToken(options).finally(endWait);
          },
          apiKey,
          sessionId: thread.id,
          signal,
        });

        if (!stream) throw new Error();

        // Handle error response
        if ('success' in stream && !stream.success) {
          throw Object.assign(new Error(stream.err), { status: stream.status });
        }

        const reader = (stream as ReadableStream<ChatStreamPart>).getReader();
        const timestamp = getTime(new Date());
        let content = '';
        let reasoning = '';
        let fileAttachments: NonNullable<IMessage['fileAttachments']> = [];
        let pendingImages = 0;
        let editedPictures: IMessage['editedPictures'];
        let pythonRuns: NonNullable<IMessage['pythonRuns']> = [];
        const pythonFileIds = new Set<string>();
        let pythonProgress: IMessage['pythonProgress'];
        let sources: NonNullable<IMessage['sources']> = [];
        let firecrawlCredits = 0;
        let foundImages: NonNullable<IMessage['foundImages']> = [];
        let searchQueries: string[] = [];
        let firecrawlQueries: string[] = [];
        let citations: NonNullable<IMessage['citations']> = [];
        let unreadLinks: string[] = [];
        let projectSearch: ReplyProjectSearch = { queries: [] };
        let projectActivity: IMessage['projectActivity'];
        // Sending asks for the unlock, so a locked key here was locked while the prompt waited.
        let webProblem: IMessage['webProblem'] =
          searchesWithFirecrawl && !firecrawlKey
            ? getProviderKeyStatus(accountId, 'firecrawl') === 'locked'
              ? 'locked'
              : 'no-key'
            : undefined;
        const searchService = firecrawlKey ? ('firecrawl' as const) : undefined;
        let webStatus = NO_WEB_STATUS;
        let wroteStreamingMessage = false;
        let reasoningComplete = false;
        let responseMetadata: Extract<ChatStreamPart, { type: 'metadata' }> | undefined;
        // Ollama is free however the reply ends. Others report no price when stopped.
        let cost: ReplyCost | undefined = provider === 'ollama' ? { usd: 0 } : undefined;
        let requests: (Extract<ChatStreamPart, { type: 'request' }> & { answerMs?: number })[] = [];
        /** Priced when saved, since a reply can stop before the price list is here. */
        const getRequestsMetadata = () =>
          requests.length
            ? {
                requests: requests.map(({ request, costUsd, answerMs }) =>
                  toSavedRequest(request, { costUsd, price, answerMs })
                ),
              }
            : {};
        /** The reply has ended by then, and waiting for its price is not the model's time. */
        let timing: ReplyTiming | undefined;
        const getTiming = () => ({ ttftMs, totalMs: getElapsedMs(), ...clock.read() });
        /** How much of the reply is in the tokens reported so far. */
        let reported = { content: 0, reasoning: 0 };
        setLiveReplies((replies) => ({
          ...replies,
          [thread.id]: {
            id: job.assistantMessageId,
            read: () => ({
              model: thread.settings.model,
              timing: timing ?? getTiming(),
              ...getRequestsMetadata(),
              firecrawlCredits,
              written: content.slice(reported.content),
              thought: reasoning.slice(reported.reasoning),
            }),
          },
        }));
        let updateTimeoutId: ReturnType<typeof setTimeout> | null = null;

        const saveAssistantMessage = (finishReason?: string, cancelled = false) => {
          if (isDiscardedStream(signal)) return;

          if (reasoning) reasoningComplete = true;

          const emptyResponse =
            !content.trim() &&
            !fileAttachments.length &&
            !foundImages.length &&
            !pythonRuns.some(({ charts }) => charts?.length) &&
            Boolean(responseMetadata) &&
            !cancelled &&
            finishReason !== 'error';

          upsertThreadMessage({
            threadId: thread.id,
            message: {
              id: job.assistantMessageId,
              content,
              ...(reasoning ? { reasoning } : {}),
              ...(fileAttachments.length ? { fileAttachments } : {}),
              ...(pythonRuns.length ? { pythonRuns: endPythonRuns(pythonRuns) } : {}),
              ...(sources.length ? { sources } : {}),
              ...(foundImages.length ? { foundImages } : {}),
              ...(searchQueries.length ? { searchQueries } : {}),
              ...(firecrawlQueries.length ? { firecrawlQueries } : {}),
              ...(citations.length ? { citations } : {}),
              ...(unreadLinks.length ? { unreadLinks } : {}),
              ...(searchService && searchQueries.length ? { searchService } : {}),
              ...(webProblem ? { webProblem } : {}),
              ...(arePicturesLeftOut ? { arePicturesLeftOut } : {}),
              ...(wereRefused ? { wereRefused } : {}),
              ...(projectSearch.queries.length ? { projectSearch } : {}),
              metadata: {
                model: thread.settings.model,
                profile: thread.settings.profile,
                ...assistantName,
                ...sentMark,
                ...(projectSearch.queries.length && { hadProjectSearch: true as const }),
                timestamp,
                requestId: job.id,
                ...(finishReason === 'error' ? { requestState: 'failed' as const } : {}),
                ...(responseMetadata
                  ? {
                      usage: responseMetadata.metadata.usage,
                      ...(responseMetadata.metadata.firstInputTokens !== undefined && {
                        firstInputTokens: responseMetadata.metadata.firstInputTokens,
                      }),
                      ...(responseMetadata.metadata.imageUsageUnreported
                        ? { imageUsageUnreported: true }
                        : {}),
                      finishReason: responseMetadata.metadata.finishReason,
                      responseId: responseMetadata.metadata.responseId,
                      responseModelId: responseMetadata.metadata.modelId,
                      responseTimestamp: responseMetadata.metadata.timestamp,
                    }
                  : {}),
                ...(cost ? { cost } : {}),
                ...getRequestsMetadata(),
                ...(firecrawlCredits ? { firecrawlCredits } : {}),
                ...(reasoning ? { reasoningComplete } : {}),
                ...(finishReason ? { finishReason } : {}),
                ...(cancelled ? { cancelled: true } : {}),
                ...(emptyResponse ? { emptyResponse: true } : {}),
                timing: timing ?? getTiming(),
              },
              role: 'assistant',
              type: 'text',
            },
          });
        };

        const updateMessage = () => {
          updateTimeoutId = null;
          if (isDiscardedStream(signal)) return;

          wroteStreamingMessage = true;
          startTransition(() => {
            upsertThreadMessage({
              threadId: thread.id,
              message: {
                id: job.assistantMessageId,
                content,
                ...(reasoning ? { reasoning } : {}),
                ...(fileAttachments.length ? { fileAttachments } : {}),
                ...(pendingImages ? { pendingImages } : {}),
                ...(editedPictures ? { editedPictures } : {}),
                ...(pythonRuns.length ? { pythonRuns } : {}),
                ...(pythonProgress ? { pythonProgress } : {}),
                ...(sources.length ? { sources } : {}),
                ...(foundImages.length ? { foundImages } : {}),
                ...(searchQueries.length ? { searchQueries } : {}),
                ...(firecrawlQueries.length ? { firecrawlQueries } : {}),
                ...(citations.length ? { citations } : {}),
                ...(unreadLinks.length ? { unreadLinks } : {}),
                ...(searchService && searchQueries.length ? { searchService } : {}),
                ...(webProblem ? { webProblem } : {}),
                ...(arePicturesLeftOut ? { arePicturesLeftOut } : {}),
                ...(wereRefused ? { wereRefused } : {}),
                ...(webStatus.shown ? { webActivity: webStatus.shown } : {}),
                ...(projectSearch.queries.length ? { projectSearch } : {}),
                ...(projectActivity ? { projectActivity } : {}),
                metadata: {
                  model: thread.settings.model,
                  timestamp,
                  profile: thread.settings.profile,
                  ...assistantName,
                  ...sentMark,
                  ...(projectSearch.queries.length && { hadProjectSearch: true as const }),
                  requestId: job.id,
                  requestState: 'streaming',
                  // Kept if the page closes before the reply ends.
                  ...(firecrawlCredits ? { firecrawlCredits } : {}),
                  ...getRequestsMetadata(),
                  ...(reasoning ? { reasoningComplete } : {}),
                },
                role: 'assistant',
                type: 'text',
              },
            });
          });
        };

        // Keep network chunks responsive without reparsing Markdown on every
        // chunk. The final update below always flushes the complete response.
        const scheduleMessageUpdate = () => {
          if (updateTimeoutId === null) {
            updateTimeoutId = setTimeout(updateMessage, STREAM_UPDATE_INTERVAL_MS);
          }
        };

        // A reply stopped or failed before producing anything (say, while its picture was still
        // generating) leaves no empty streaming bubble behind.
        const saveOrDiscard = (finishReason: string, cancelled = false) => {
          if (
            content ||
            reasoning ||
            fileAttachments.length ||
            foundImages.length ||
            pythonRuns.length ||
            // Its searches were billed, so the reply stays to show them.
            firecrawlCredits ||
            sources.length ||
            searchQueries.length ||
            requests.length ||
            responseMetadata
          )
            saveAssistantMessage(finishReason, cancelled);
          else if (wroteStreamingMessage && !isDiscardedStream(signal))
            removeThreadMessage({ threadId: thread.id, id: job.assistantMessageId });
        };

        try {
          while (true) {
            // Raced against Stop and an idle limit: a stream that never answers again would
            // otherwise hold the reply open, with Stop doing nothing, until the page reloads.
            const read = await readReplyPart(reader, { signal });

            if (signal?.aborted) {
              if (updateTimeoutId !== null) {
                clearTimeout(updateTimeoutId);
                updateTimeoutId = null;
              }
              // The read may still be waiting on the stream; cancelling ends it and the request.
              void reader.cancel().catch(() => undefined);
              saveOrDiscard('stop', true);
              return { status: 'cancelled' as const };
            }

            if ('stopped' in read) throw new ReplyError(REPLY_IDLE_MESSAGE);
            const { value, done } = read;

            // Stream is completed
            if (done) {
              if (updateTimeoutId !== null) {
                clearTimeout(updateTimeoutId);
                updateTimeoutId = null;
              }

              saveAssistantMessage();

              // Feedback
              navigator.vibrate?.(100);
              // A conversation is saying the reply already.
              if (!isInConversation()) play();
              console.log('%cDONE', 'font-size:12px;font-weight:bold;color:aqua');
              // Only in the chat on screen: speaking cuts off whatever is being read there.
              if (
                thread.settings.isTextToSpeechEnabled &&
                // Ended since, it goes on in silence.
                !wasInConversation &&
                !isInConversation() &&
                window.location.pathname === `/${thread.id}`
              ) {
                speak(
                  getReplyAnswer({ content, pythonRuns, citations, projectSearch }).text,
                  language
                );
              }
              // The first free reply gets a one-time hint about own keys; own-key replies never do.
              if (!apiKey && (await markStartedToastAsSeen().catch(() => false))) {
                setByokHint({ threadId: thread.id, messageId: job.assistantMessageId });
              }
              break;
            }

            const part = value as ChatStreamPart;
            webStatus = getNextWebStatus(webStatus, part);
            if (part.type === 'phase') clock.enter(part.phase);
            else if (part.type === 'reasoning') {
              clock.enter('thinking');
              // Thinking again, after a run or as a new part.
              if (reasoningComplete && reasoning && !reasoning.endsWith('\n')) reasoning += '\n\n';
              reasoningComplete = false;
              reasoning += part.text;
              scheduleMessageUpdate();
            } else if (part.type === 'reasoning-end') {
              clock.endThinking();
              reasoningComplete = true;
              scheduleMessageUpdate();
            } else if (part.type === 'text') {
              clock.enter('writing');
              if (reasoning) reasoningComplete = true;
              ttftMs ??= getElapsedMs();
              content += part.text;
              scheduleMessageUpdate();
            } else if (part.type === 'file') {
              const file = toFileAttachment(part.file);
              fileAttachments = [
                ...fileAttachments.filter(
                  ({ id, name }) =>
                    !(part.fromPython && pythonFileIds.has(id) && name === file.name)
                ),
                file,
              ];
              if (part.fromPython) pythonFileIds.add(file.id);
              scheduleMessageUpdate();
            } else if (part.type === 'image-progress') {
              pendingImages = part.pending;
              editedPictures = part.edited;
              scheduleMessageUpdate();
            } else if (part.type === 'python-progress') {
              pythonProgress = part.progress;
              // Said again and again while it waits.
              if (part.progress?.phase === 'waiting') endPythonWait ??= pause();
              else {
                endPythonWait?.();
                endPythonWait = undefined;
              }
              scheduleMessageUpdate();
            } else if (part.type === 'python-run') {
              const isNew = !pythonRuns.some(({ id }) => id === part.run.id);
              if (reasoning) reasoningComplete = true;
              pythonRuns = upsertPythonRun(pythonRuns, {
                ...part.run,
                ...(isNew && {
                  startedAt: { content: content.length, reasoning: reasoning.length },
                }),
              });
              scheduleMessageUpdate();
            } else if (part.type === 'source') {
              sources = [...sources, part.source];
              scheduleMessageUpdate();
            } else if (part.type === 'found-images') {
              // Two searches can find the same picture; show it once.
              const known = new Set(foundImages.map(({ url }) => url));
              foundImages = [...foundImages, ...part.images.filter(({ url }) => !known.has(url))];
              scheduleMessageUpdate();
            } else if (part.type === 'web-credits') {
              firecrawlCredits += part.credits;
              scheduleMessageUpdate();
            } else if (part.type === 'web-activity') {
              scheduleMessageUpdate();
            } else if (part.type === 'search-query') {
              if (part.service) firecrawlQueries = [...firecrawlQueries, part.query];
              else if (!searchQueries.includes(part.query))
                searchQueries = [...searchQueries, part.query];
              scheduleMessageUpdate();
            } else if (part.type === 'citation') {
              citations = [...citations, part.citation];
              scheduleMessageUpdate();
            } else if (part.type === 'project-search') {
              projectActivity = part.activity;
              scheduleMessageUpdate();
            } else if (part.type === 'project-query') {
              const { queries } = projectSearch;
              if (!queries.includes(part.query)) {
                projectSearch = { ...projectSearch, queries: [...queries, part.query] };
              }
              scheduleMessageUpdate();
            } else if (part.type === 'project-source') {
              const { sources: found = [] } = projectSearch;
              projectSearch = { ...projectSearch, sources: [...found, part.source] };
              scheduleMessageUpdate();
            } else if (part.type === 'project-citation') {
              const { citations: cited = [] } = projectSearch;
              projectSearch = { ...projectSearch, citations: [...cited, part.citation] };
              scheduleMessageUpdate();
            } else if (part.type === 'project-problem') {
              // One that failed says more than one that missed something.
              if (projectSearch.problem !== 'failed') {
                projectSearch = { ...projectSearch, problem: part.problem };
              }
              scheduleMessageUpdate();
            } else if (part.type === 'unread-link') {
              if (!unreadLinks.includes(part.url)) unreadLinks = [...unreadLinks, part.url];
              scheduleMessageUpdate();
            } else if (part.type === 'web-problem') {
              webProblem ??= part.problem;
              scheduleMessageUpdate();
            } else if (part.type === 'document-pictures') {
              if (part.state === 'left-out') {
                arePicturesLeftOut = true;
                if (part.wereRefused) wereRefused = true;
                scheduleMessageUpdate();
              }
            } else if (part.type === 'request') {
              // A picture's comes right after that of the step that asked for it.
              const isPicture = part.request.actions.includes('picture');
              const answerMs = isPicture ? undefined : getAnswerMs(part.request, clock.endStep());
              requests = [...requests, { ...part, answerMs }];
              if (!isPicture && part.request.outputTokens !== undefined) {
                reported = { content: content.length, reasoning: reasoning.length };
              }
              scheduleMessageUpdate();
            } else if (part.type === 'metadata') {
              responseMetadata = part;
              timing = getTiming();
              cost = getReplyCost(part.metadata, {
                isHosted: isSharedApiRequest,
                price: loadingPrice && (await untilAborted(loadingPrice, signal)),
              });
            } else {
              throw new ReplyError(part.error);
            }
          }
        } catch (error) {
          if (updateTimeoutId !== null) {
            clearTimeout(updateTimeoutId);
            updateTimeoutId = null;
          }

          // Not waited for: a stream that stopped answering may never confirm the cancel. It may
          // also have closed already while aborting.
          void reader.cancel().catch(() => undefined);

          if (!signal?.aborted) {
            saveOrDiscard('error');
            throw error;
          }

          // Keep the generated portion visible after Stop. If the provider
          // finished before the abort reached the stream, retain its usage
          // and response details as well.
          saveOrDiscard('stop', true);
        }

        return { status: signal?.aborted ? ('cancelled' as const) : ('completed' as const) };
      }
    } catch (err) {
      const isStopped = Boolean(signal?.aborted);
      if (isStopped && isUnsent(err)) {
        return endUnsentRequest(job, signal, removeThreadMessage);
      }
      if (!isStopped) console.error(err);
      // Unless the provider refused it, it may have the video: sent again, the prompt asks for that.
      const videoKey =
        isVideoModel && !videoJob && !(err instanceof VideoApiError && err.status)
          ? job.videoKey
          : undefined;

      if (isStopped && isDiscardedStream(signal)) return { status: 'cancelled' as const, videoKey };

      // The provider has the job, so its card checks it again for free. Failing the prompt would
      // offer a Retry, which starts and bills another video.
      if (videoJob && (isStopped || !(err instanceof VideoApiError && err.terminal))) {
        upsertThreadMessage({
          threadId: thread.id,
          message: {
            id: job.assistantMessageId,
            content: '',
            role: 'assistant',
            type: 'video_url',
            video_url: {
              url: '',
              mediaType: 'video/mp4',
              size: 0,
              status: 'failed',
              jobId: videoJob.id,
              startedAt: videoMakingSince,
              error:
                !isStopped && err instanceof Error
                  ? err.message
                  : 'You stopped waiting. The provider may still finish and charge for it. Checking is free.',
            },
            metadata: {
              model: thread.settings.model,
              profile: thread.settings.profile,
              timestamp: videoStartedAt,
              requestId: job.id,
            },
          },
        });
        return { status: 'cancelled' as const };
      }

      if (isStopped) {
        // Stopped before the provider answered: there is no job to check, so no card to show.
        if (isVideoModel) {
          removeThreadMessage({ threadId: thread.id, id: job.assistantMessageId });
          toast.info(
            err instanceof VideoApiError && err.status && err.status < 500
              ? 'Stopped. No video was made.'
              : 'Stopped. The provider may still make and charge for this video.'
          );
        }
        return { status: 'cancelled' as const, videoKey };
      }

      if (isVideoModel) {
        upsertThreadMessage({
          threadId: thread.id,
          message: {
            id: job.assistantMessageId,
            content: '',
            role: 'assistant',
            type: 'video_url',
            video_url: {
              url: '',
              mediaType: 'video/mp4',
              size: 0,
              status: 'failed',
              jobId: videoJob?.id,
              startedAt: videoMakingSince,
              error: err instanceof Error ? err.message : 'Video generation failed.',
              terminal: err instanceof VideoApiError && err.terminal,
            },
            metadata: {
              model: thread.settings.model,
              profile: thread.settings.profile,
              timestamp: getTime(new Date()),
              requestId: job.id,
              requestState: 'failed',
            },
          },
        });
      }

      if (axios.isAxiosError(err)) {
        const message =
          err.response?.data.err ||
          (err.request && !err.response
            ? isImageModel
              ? 'Connection closed while generating the image.'
              : 'Connection closed while waiting for the response.'
            : err.message);
        return failed(message, isSharedApiRequest, err.response?.status);
      }

      if (err instanceof ReplyError) return failed(err.message, isSharedApiRequest);
      if (isUnsent(err)) return failed(err.message, false, undefined, videoKey);
      if (err instanceof VideoApiError) {
        return failed(err.message, isSharedApiRequest, err.status, videoKey);
      }

      if (err instanceof Error) {
        const message = /fetch|network|load failed|connection|closed|stream/i.test(err.message)
          ? isImageModel
            ? 'Connection closed while generating the image.'
            : 'Connection closed while waiting for the response.'
          : err.message || 'Something went wrong. Try again.';
        return failed(
          message,
          isSharedApiRequest,
          'status' in err && typeof err.status === 'number' ? err.status : undefined,
          videoKey
        );
      }

      return failed('Something went wrong. Try again.', isSharedApiRequest);
    } finally {
      python?.end();
      setLiveReplies(({ [job.threadId]: reply, ...others }) =>
        reply && reply.id !== job.assistantMessageId ? { ...others, [job.threadId]: reply } : others
      );
    }
  };

  return { handleChatResponse, isPending };
};

export default useHandleChatResponse;
