import type { ImageAttachment, VideoFrameImage, VideoJob } from 'utils';

import type { IBaseModelConfig } from '@/store';
import { finishVideoJob, submitVideoJob } from './video-jobs';

/** Files gone from this browser are named or refused before (`nameMissingFiles`, `readReferences`). */
export const requireContent = (files: readonly { dataUrl: string; name?: string }[]) => {
  const empty = files.find(({ dataUrl }) => !dataUrl);
  if (empty) throw new Error(`${empty.name ?? 'A picture'} has no content to send.`);
};

export const generateByokVideo = async ({
  model,
  apiKey,
  prompt,
  modelConfig,
  inputReferences = [],
  frameImages = [],
  signal,
  submitSignal = signal,
  requestKey,
  sessionId,
  onJob,
}: {
  model: string;
  apiKey: string;
  prompt: string;
  modelConfig?: IBaseModelConfig;
  inputReferences?: ImageAttachment[];
  frameImages?: VideoFrameImage[];
  signal?: AbortSignal;
  /** Ends the request itself. `signal` only ends waiting for the video, once this differs. */
  submitSignal?: AbortSignal;
  /** Asked again with the same one, the provider returns the video it has already taken. */
  requestKey?: string;
  /** As in `streamByokText`. */
  sessionId?: string;
  onJob?: (job: VideoJob, downloading: boolean) => void;
}) => {
  requireContent([...inputReferences, ...frameImages]);
  const job = await submitVideoJob(
    {
      model,
      prompt,
      ...(inputReferences.length
        ? {
            input_references: inputReferences.map((reference) =>
              reference.mediaType.startsWith('video/')
                ? { type: 'video_url', video_url: { url: reference.dataUrl } }
                : { type: 'image_url', image_url: { url: reference.dataUrl } }
            ),
          }
        : {}),
      ...(frameImages.length
        ? {
            frame_images: frameImages.map(({ frameType, dataUrl }) => ({
              type: 'image_url',
              image_url: { url: dataUrl },
              frame_type: frameType,
            })),
          }
        : {}),
      ...(modelConfig?.duration ? { duration: modelConfig.duration } : {}),
      ...(modelConfig?.resolution ? { resolution: modelConfig.resolution } : {}),
      ...(modelConfig?.aspectRatio ? { aspect_ratio: modelConfig.aspectRatio } : {}),
      ...(modelConfig?.generateAudio !== undefined
        ? { generate_audio: modelConfig.generateAudio }
        : {}),
      ...(modelConfig?.seed !== undefined ? { seed: modelConfig.seed } : {}),
    },
    apiKey,
    submitSignal,
    requestKey,
    sessionId
  );
  // Reported even once stopped: the provider has it, so it can be fetched later for free.
  onJob?.(job, false);
  return finishVideoJob(job, apiKey, signal, onJob);
};
