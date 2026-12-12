import { useTransition } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { getTime } from 'date-fns';
import { useAuth, useUser } from '@clerk/react-router';
import { toast } from 'sonner';
import axios from 'axios';
import useSound from 'use-sound';

import { VideoApiError, type VideoJob, supportedImageModels } from 'utils';
import { providerForModel } from '@/utils/byok-providers';
import { getProviderKey, isProviderConfigured } from '@/utils/byok-vault';

import {
  type ChatJob,
  type IMessage,
  removeThreadMessageAtom,
  upsertThreadMessageAtom,
  userSettingsOpenAtom,
  userSettingsScrollTargetAtom,
} from '@/store';
import {
  ChatStreamPart,
  getGeneratedText,
  getGeneratedImage,
  getGeneratedVideo,
} from '@/utils/api-calls';
import { buildContextMessages, getContextMessageLimit } from '@/utils/chat-context';
import { getWebAccess } from '@/utils/model-capabilities';
import { isDiscardedStream } from '@/utils/chat-stream-registry';
import { markStartedToastAsSeen } from '@/utils/lforage';
import { getAnonymousWorkspaceAccount } from '@/utils/lforage';
import { Button } from '@/components/ui/button';
import { useByokModelAvailability } from './useByokModelAvailability';
import useSpeechSynthesis from './useSpeechSynthesis';

const STREAM_UPDATE_INTERVAL_MS = 60;

const showResponseErrorToast = (
  message: string,
  isSharedApiRequest: boolean,
  openSettings: () => void,
  status?: number
) => {
  const shouldSuggestByok =
    isSharedApiRequest &&
    (status === undefined || status === 404 || status === 429 || status >= 500);

  if (!shouldSuggestByok) {
    toast.error(message);
    return;
  }

  toast.error('The shared server is for testing only', {
    description: (
      <>
        {message} Add your own key in{' '}
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-inherit underline underline-offset-2"
          onClick={openSettings}>
          Settings
        </Button>{' '}
        to keep going.
      </>
    ),
    action: { label: 'Open settings', onClick: openSettings },
    duration: 12000,
  });
};

const showStartedToastOnce = async (openSettings: () => void) => {
  try {
    if (await markStartedToastAsSeen()) {
      toast.info('Unlock more models and capabilities', {
        description: (
          <>
            Add a provider key in{' '}
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-inherit underline underline-offset-2"
              onClick={openSettings}>
              Settings
            </Button>{' '}
            to access more models, image generation, vision, and file analysis.
          </>
        ),
        action: { label: 'Open settings', onClick: openSettings },
        duration: 10000,
      });
    }
  } catch (error) {
    console.error('Failed to save started toast state', error);
  }
};

interface handleChatResponseProps {
  job: ChatJob;
  signal?: AbortSignal;
}

const useHandleChatResponse = () => {
  const upsertThreadMessage = useSetAtom(upsertThreadMessageAtom);
  const removeThreadMessage = useSetAtom(removeThreadMessageAtom);
  const setSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const [isPending, startTransition] = useTransition();

  const { getToken } = useAuth();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const [play] = useSound('notification.mp3');
  const { speak } = useSpeechSynthesis();
  const { findModel, imageModels } = useByokModelAvailability();
  const openByokSettings = () => {
    setSettingsScrollTarget('byok');
    setSettingsOpen(true);
  };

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
    const customInstructions = config.customInstructions || '';
    let isSharedApiRequest = true;
    const isImageModel =
      thread.settings.modelType === 'image' ||
      supportedImageModels.some(({ name }) => name === thread.settings.model);
    const isVideoModel = thread.settings.modelType === 'video';
    let videoJob: VideoJob | undefined;
    const videoStartedAt = Date.now();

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
        throw new Error(`Add your ${provider} key before using this image model.`);
      }
      if (isVideoModel && provider !== 'openrouter') {
        isSharedApiRequest = false;
        throw new Error('Video generation requires the OpenRouter provider.');
      }
      const hasConfiguredProvider = await isProviderConfigured(accountId, provider);
      if (hasConfiguredProvider && !apiKey && !isVideoModel) {
        isSharedApiRequest = false;
        throw new Error(`Unlock your saved ${provider} key before chatting.`);
      }
      if (signal?.aborted) return { status: 'cancelled' as const };

      if (isVideoModel) {
        const videoResponse = await getGeneratedVideo({
          prompt,
          model: thread.settings.model,
          provider,
          apiKey,
          modelConfig,
          inputReferences: imageAttachments,
          onJob: (providerJob, downloading) => {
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
                  startedAt: videoStartedAt,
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
        });
        if (!('url' in videoResponse)) {
          throw Object.assign(new Error(videoResponse.err), { status: videoResponse.status });
        }
        if (signal?.aborted) return { status: 'cancelled' as const };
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
              },
            },
          });
          navigator.vibrate(100);
          play();
        });
        return { status: 'completed' as const };
      } else if (isImageModel) {
        const imageResponse = await getGeneratedImage({
          prompt,
          model: thread.settings.model,
          provider,
          size: imageSize,
          quality,
          style,
          referenceImages: imageAttachments.filter((attachment) =>
            attachment.mediaType.startsWith('image/')
          ),
          getToken,
          apiKey,
          signal,
        });

        if (!('b64_json' in imageResponse)) {
          throw Object.assign(new Error(imageResponse.err), { status: imageResponse.status });
        }
        if (signal?.aborted) return { status: 'cancelled' as const };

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
              },
            },
          });
          // Haptic feedback and sound
          navigator.vibrate(100);
          play();
        });

        await showStartedToastOnce(openByokSettings);

        return { status: 'completed' as const };
      } else {
        // With the user's own key, a text model can make pictures through the first image model
        // its provider lists, preferring one that accepts the user's attached images.
        const referenceImages = imageAttachments.filter((attachment) =>
          attachment.mediaType.startsWith('image/')
        );
        const providerImageModels =
          apiKey && findModel(thread.settings.model)?.supportsTools !== false
            ? imageModels.filter((model) => model.provider === provider && !model.disabled)
            : [];
        const imageToolModel =
          providerImageModels.find(
            (model) => !referenceImages.length || model.supportsImageReferences
          ) ?? providerImageModels[0];

        // Timing for speed stats, from the request to its first answer token and to its end.
        const requestStartedAt = performance.now();
        let ttftMs: number | undefined;
        const stream = await getGeneratedText({
          ...(thread.settings.conversationContextMode === 'multi-turn'
            ? {
                messages: buildContextMessages(
                  messages.filter(({ type }) => type === 'text'),
                  prompt,
                  imageAttachments,
                  {
                    maxMessages: getContextMessageLimit(thread.settings.contextMessageLimit),
                    hosted: !apiKey,
                  }
                ),
              }
            : { prompt, imageAttachments }),
          model: thread.settings.model,
          provider,
          profile: thread.settings.profile,
          language,
          customInstructions: thread.settings.profile === 'custom' ? customInstructions : undefined,
          modelConfig,
          maxOutputTokens: findModel(thread.settings.model)?.maxOutputTokens,
          webAccess: apiKey
            ? getWebAccess(
                provider,
                thread.settings.model,
                findModel(thread.settings.model)?.supportsTools
              )
            : undefined,
          imageTool: imageToolModel && {
            model: imageToolModel.name,
            referenceImages:
              imageToolModel.supportsImageReferences && referenceImages.length
                ? referenceImages
                : undefined,
          },
          getToken,
          apiKey,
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
        let sources: NonNullable<IMessage['sources']> = [];
        let unreadLinks: string[] = [];
        let webActivity: IMessage['webActivity'];
        let wroteStreamingMessage = false;
        let reasoningComplete = false;
        let responseMetadata: Extract<ChatStreamPart, { type: 'metadata' }> | undefined;
        let updateTimeoutId: ReturnType<typeof setTimeout> | null = null;

        const saveAssistantMessage = (finishReason?: string, cancelled = false) => {
          if (isDiscardedStream(signal)) return;

          if (reasoning) reasoningComplete = true;

          const emptyResponse =
            !content.trim() &&
            !fileAttachments.length &&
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
              ...(sources.length ? { sources } : {}),
              ...(unreadLinks.length ? { unreadLinks } : {}),
              metadata: {
                model: thread.settings.model,
                profile: thread.settings.profile,
                timestamp,
                requestId: job.id,
                ...(finishReason === 'error' ? { requestState: 'failed' as const } : {}),
                ...(responseMetadata
                  ? {
                      usage: responseMetadata.metadata.usage,
                      ...(responseMetadata.metadata.imageUsageUnreported
                        ? { imageUsageUnreported: true }
                        : {}),
                      finishReason: responseMetadata.metadata.finishReason,
                      responseId: responseMetadata.metadata.responseId,
                      responseModelId: responseMetadata.metadata.modelId,
                      responseTimestamp: responseMetadata.metadata.timestamp,
                    }
                  : {}),
                ...(reasoning ? { reasoningComplete } : {}),
                ...(finishReason ? { finishReason } : {}),
                ...(cancelled ? { cancelled: true } : {}),
                ...(emptyResponse ? { emptyResponse: true } : {}),
                timing: { ttftMs, totalMs: Math.round(performance.now() - requestStartedAt) },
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
                ...(sources.length ? { sources } : {}),
                ...(unreadLinks.length ? { unreadLinks } : {}),
                ...(webActivity ? { webActivity } : {}),
                metadata: {
                  model: thread.settings.model,
                  timestamp,
                  profile: thread.settings.profile,
                  requestId: job.id,
                  requestState: 'streaming',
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
          if (content || reasoning || fileAttachments.length || responseMetadata)
            saveAssistantMessage(finishReason, cancelled);
          else if (wroteStreamingMessage && !isDiscardedStream(signal))
            removeThreadMessage({ threadId: thread.id, id: job.assistantMessageId });
        };

        try {
          while (true) {
            const { value, done } = await reader.read();

            if (signal?.aborted) {
              if (updateTimeoutId !== null) {
                clearTimeout(updateTimeoutId);
                updateTimeoutId = null;
              }
              saveOrDiscard('stop', true);
              return { status: 'cancelled' as const };
            }

            // Stream is completed
            if (done) {
              if (updateTimeoutId !== null) {
                clearTimeout(updateTimeoutId);
                updateTimeoutId = null;
              }

              saveAssistantMessage();

              // Feedback
              navigator.vibrate(100);
              play();
              console.log('%cDONE', 'font-size:12px;font-weight:bold;color:aqua');
              if (thread.settings.isTextToSpeechEnabled) {
                speak(content, language);
              }
              await showStartedToastOnce(openByokSettings);
              break;
            }

            const part = value as ChatStreamPart;
            if (part.type === 'reasoning') {
              reasoning += part.text;
              scheduleMessageUpdate();
            } else if (part.type === 'reasoning-end') {
              reasoningComplete = true;
              scheduleMessageUpdate();
            } else if (part.type === 'text') {
              if (reasoning) reasoningComplete = true;
              webActivity = undefined;
              ttftMs ??= Math.round(performance.now() - requestStartedAt);
              content += part.text;
              scheduleMessageUpdate();
            } else if (part.type === 'file') {
              const dataUrl = `data:${part.file.mediaType};base64,${part.file.base64}`;
              const encodedSize = part.file.base64.length;
              const padding = part.file.base64.endsWith('==')
                ? 2
                : part.file.base64.endsWith('=')
                  ? 1
                  : 0;
              fileAttachments = [
                ...fileAttachments,
                {
                  id: crypto.randomUUID(),
                  name: part.file.name || 'generated-file',
                  mediaType: part.file.mediaType,
                  size: Math.max(0, Math.floor((encodedSize * 3) / 4) - padding),
                  dataUrl,
                },
              ];
              scheduleMessageUpdate();
            } else if (part.type === 'image-progress') {
              pendingImages = part.pending;
              scheduleMessageUpdate();
            } else if (part.type === 'source') {
              sources = [...sources, part.source];
              scheduleMessageUpdate();
            } else if (part.type === 'web-activity') {
              webActivity = part.activity && { activity: part.activity, detail: part.detail };
              scheduleMessageUpdate();
            } else if (part.type === 'unread-link') {
              if (!unreadLinks.includes(part.url)) unreadLinks = [...unreadLinks, part.url];
              scheduleMessageUpdate();
            } else if (part.type === 'metadata') {
              responseMetadata = part;
            } else {
              throw new Error(part.error);
            }
          }
        } catch (error) {
          if (updateTimeoutId !== null) {
            clearTimeout(updateTimeoutId);
            updateTimeoutId = null;
          }

          try {
            await reader.cancel();
          } catch {
            // The request may already have closed the reader while aborting.
          }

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
      if (signal?.aborted) {
        if (isVideoModel && videoJob) {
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
                startedAt: videoStartedAt,
                error: 'Stopped checking. The provider may still be generating your video.',
              },
              metadata: {
                model: thread.settings.model,
                profile: thread.settings.profile,
                timestamp: videoStartedAt,
                requestId: job.id,
              },
            },
          });
        }
        return { status: 'cancelled' as const };
      }

      console.error(err);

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
              startedAt: videoStartedAt,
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
        showResponseErrorToast(message, isSharedApiRequest, openByokSettings, err.response?.status);
        return { status: 'failed' as const, error: message };
      }

      if (err instanceof Error) {
        const message = /fetch|network|load failed|connection|closed|stream/i.test(err.message)
          ? isImageModel
            ? 'Connection closed while generating the image.'
            : 'Connection closed while waiting for the response.'
          : err.message || 'Something went Wrong!';
        showResponseErrorToast(
          message,
          isSharedApiRequest,
          openByokSettings,
          'status' in err && typeof err.status === 'number' ? err.status : undefined
        );
        return { status: 'failed' as const, error: message };
      }

      showResponseErrorToast('Something went Wrong!', isSharedApiRequest, openByokSettings);
      return { status: 'failed' as const, error: 'Something went Wrong!' };
    }
  };

  return { handleChatResponse, isPending };
};

export default useHandleChatResponse;
