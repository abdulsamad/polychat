import type * as Mediabunny from 'mediabunny';

import { canCopyClips, loudnessGainDb, type MovieClipFormat, type MovieExportPlan } from 'utils';
import { getMovieBlob } from './lforage';
import { drawInsertFrame, outputSize } from './movie-insert';

export interface MovieExportOptions {
  /** Output shape and size when the story has no video takes to take them from. */
  aspectRatio: string;
  resolution: string;
  /** Applies a fixed gain per clip from its measured RMS level. */
  evenLoudness: boolean;
  endCard?: { title: string; durationSec: number };
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface MovieExportResult {
  blob: Blob;
  /** True when clips were joined without re-encoding. */
  copied: boolean;
  width: number;
  height: number;
  durationSec: number;
  hasAudio: boolean;
}

const FPS = 30;
const SAMPLE_RATE = 48000;
const COPYABLE_VIDEO = ['avc', 'hevc', 'vp9', 'av1'];
const COPYABLE_AUDIO = ['aac', 'opus', 'mp3'];

interface OpenClip {
  input: Mediabunny.Input;
  blob: Blob;
  video: Mediabunny.InputVideoTrack;
  audio: Mediabunny.InputAudioTrack | null;
  start: number;
  duration: number;
}

const toHex = (value: AllowSharedBufferSource | undefined) => {
  if (!value) return '';
  const bytes = ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(value);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

const abortIfNeeded = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('Export stopped.', 'AbortError');
};

/** A clip's audio, resampled to the output rate and trimmed or padded to exactly `durationSec`. */
const renderAudio = async (blob: Blob | null, durationSec: number, gainDb: number) => {
  const offline = new OfflineAudioContext(
    2,
    Math.max(1, Math.round(durationSec * SAMPLE_RATE)),
    SAMPLE_RATE
  );
  if (blob) {
    try {
      const decoded = await offline.decodeAudioData(await blob.arrayBuffer());
      const source = offline.createBufferSource();
      source.buffer = decoded;
      const gain = offline.createGain();
      gain.gain.value = 10 ** (gainDb / 20);
      source.connect(gain).connect(offline.destination);
      source.start(0);
    } catch {
      // No audio track: the clip stays silent.
    }
  }
  return offline.startRendering();
};

const drawEndCard = (
  context: CanvasRenderingContext2D,
  title: string,
  width: number,
  height: number
) => {
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#fff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `600 ${Math.round(Math.min(width, height) * 0.07)}px system-ui, sans-serif`;
  context.fillText(title, width / 2, height / 2, width * 0.85);
};

/**
 * Stitches a story's approved takes and inserts, in story order, into one MP4 on this device.
 * Clips are copied without re-encoding when they all share one encoding and nothing has to be
 * drawn or mixed; otherwise every frame is re-encoded with the browser's WebCodecs encoders.
 */
export const exportStory = async (
  plan: MovieExportPlan,
  options: MovieExportOptions
): Promise<MovieExportResult> => {
  if (!plan.segments.length) throw new Error('There is nothing to export yet.');
  if (typeof VideoEncoder === 'undefined')
    throw new Error('This browser cannot encode video. Use a recent Chrome, Edge or Safari.');
  const mb = await import('mediabunny');
  const formats = [mb.MP4, mb.QTFF, mb.WEBM];
  const clips = new Map<string, OpenClip>();

  try {
    for (const segment of plan.segments) {
      if (segment.kind !== 'take' || !segment.take.mediaBlobKey) continue;
      const blob = await getMovieBlob(segment.take.mediaBlobKey);
      if (!blob)
        throw new Error(`The video of scene ${segment.number} is missing from this device.`);
      const input = new mb.Input({ formats, source: new mb.BlobSource(blob) });
      const video = await input.getPrimaryVideoTrack();
      if (!video) throw new Error(`The video of scene ${segment.number} has no picture.`);
      const audio = await input.getPrimaryAudioTrack();
      // The picture decides where a clip starts and ends. Generated clips often carry audio
      // around it (Omni clips start with a 21 ms AAC priming frame and run 43 ms past the last
      // frame), and counting that would hold each shot's last frame on screen at every cut.
      const start = await video.getFirstTimestamp();
      const end = await video.computeDuration();
      clips.set(segment.take.id, {
        input,
        blob,
        video,
        audio,
        start,
        duration: Math.max(0, end - start),
      });
    }

    const ordered = plan.segments.flatMap((segment) =>
      segment.kind === 'take' ? [clips.get(segment.take.id)!] : []
    );
    const clipFormats: MovieClipFormat[] = await Promise.all(
      ordered.map(async (clip) => {
        const [videoCodec, width, height, videoConfig] = await Promise.all([
          clip.video.getCodec(),
          clip.video.getDisplayWidth(),
          clip.video.getDisplayHeight(),
          clip.video.getDecoderConfig(),
        ]);
        const audio = clip.audio
          ? await Promise.all([
              clip.audio.getCodec(),
              clip.audio.getSampleRate(),
              clip.audio.getNumberOfChannels(),
              clip.audio.getDecoderConfig(),
            ])
          : null;
        return {
          video: {
            codec: videoCodec ?? '',
            width,
            height,
            description: toHex(videoConfig?.description),
          },
          audio: audio
            ? {
                codec: audio[0] ?? '',
                sampleRate: audio[1],
                channels: audio[2],
                description: toHex(audio[3]?.description),
              }
            : null,
        };
      })
    );
    const copy =
      canCopyClips(clipFormats, {
        hasInserts: plan.segments.some(({ kind }) => kind === 'insert'),
        evenLoudness: options.evenLoudness,
        endCard: Boolean(options.endCard),
      }) &&
      COPYABLE_VIDEO.includes(clipFormats[0].video?.codec ?? '') &&
      (!clipFormats[0].audio || COPYABLE_AUDIO.includes(clipFormats[0].audio.codec));

    const target = new mb.BufferTarget();
    const output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });
    const total = plan.durationSec + (options.endCard?.durationSec ?? 0);
    const report = (doneSec: number) =>
      options.onProgress?.(Math.min(1, total > 0 ? doneSec / total : 1));

    try {
      if (copy) {
        const [first] = ordered;
        const videoSource = new mb.EncodedVideoPacketSource((await first.video.getCodec())!);
        output.addVideoTrack(videoSource);
        const audioCodec = first.audio ? await first.audio.getCodec() : null;
        const audioSource = audioCodec ? new mb.EncodedAudioPacketSource(audioCodec) : null;
        if (audioSource) output.addAudioTrack(audioSource);
        await output.start();
        let offset = 0;
        let isFirstVideo = true;
        let isFirstAudio = true;
        for (const clip of ordered) {
          const videoConfig = (await clip.video.getDecoderConfig()) ?? undefined;
          for await (const packet of new mb.EncodedPacketSink(clip.video).packets()) {
            abortIfNeeded(options.signal);
            await videoSource.add(
              packet.clone({ timestamp: offset + packet.timestamp - clip.start }),
              isFirstVideo && videoConfig ? { decoderConfig: videoConfig } : undefined
            );
            isFirstVideo = false;
          }
          if (audioSource && clip.audio) {
            const audioConfig = (await clip.audio.getDecoderConfig()) ?? undefined;
            for await (const packet of new mb.EncodedPacketSink(clip.audio).packets()) {
              abortIfNeeded(options.signal);
              // Only the audio under the picture: the rest would overlap the clips around it.
              const at = packet.timestamp - clip.start;
              if (at < 0) continue;
              if (at >= clip.duration) break;
              await audioSource.add(
                packet.clone({ timestamp: offset + packet.timestamp - clip.start }),
                isFirstAudio && audioConfig ? { decoderConfig: audioConfig } : undefined
              );
              isFirstAudio = false;
            }
          }
          offset += clip.duration;
          report(offset);
        }
        await output.finalize();
        return {
          blob: new Blob([target.buffer!], { type: 'video/mp4' }),
          copied: true,
          width: clipFormats[0].video!.width,
          height: clipFormats[0].video!.height,
          durationSec: offset,
          hasAudio: Boolean(audioSource),
        };
      }

      // The largest clip sets the size, so no scene is scaled down; smaller ones are fitted inside.
      const largest = clipFormats
        .flatMap(({ video }) => (video ? [video] : []))
        .reduce<MovieClipFormat['video']>(
          (best, video) =>
            !best || video.width * video.height > best.width * best.height ? video : best,
          null
        );
      const size = largest
        ? { width: Math.round(largest.width / 2) * 2, height: Math.round(largest.height / 2) * 2 }
        : outputSize(options.aspectRatio, options.resolution);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas is not available.');

      const videoCodec = await mb.getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], size);
      if (!videoCodec) throw new Error('This browser cannot encode video at this size.');
      const canvasSource = new mb.CanvasSource(canvas, {
        codec: videoCodec,
        bitrate: mb.QUALITY_HIGH,
      });
      output.addVideoTrack(canvasSource);
      const audioCodec = await mb.getFirstEncodableAudioCodec(['aac', 'opus'], {
        numberOfChannels: 2,
        sampleRate: SAMPLE_RATE,
      });
      const audioSource = audioCodec
        ? new mb.AudioBufferSource({ codec: audioCodec, bitrate: mb.QUALITY_HIGH })
        : null;
      if (audioSource) output.addAudioTrack(audioSource);
      await output.start();

      let offset = 0;
      for (const segment of plan.segments) {
        if (segment.kind === 'take') {
          const clip = clips.get(segment.take.id)!;
          for await (const sample of new mb.VideoSampleSink(clip.video).samples()) {
            try {
              abortIfNeeded(options.signal);
              context.fillStyle = '#000';
              context.fillRect(0, 0, size.width, size.height);
              const scale = Math.min(
                size.width / sample.displayWidth,
                size.height / sample.displayHeight
              );
              const width = sample.displayWidth * scale;
              const height = sample.displayHeight * scale;
              sample.draw(
                context,
                (size.width - width) / 2,
                (size.height - height) / 2,
                width,
                height
              );
              await canvasSource.add(offset + sample.timestamp - clip.start, sample.duration);
            } finally {
              sample.close();
            }
          }
          if (audioSource) {
            const gainDb = options.evenLoudness
              ? loudnessGainDb(segment.take.checks?.audio?.rmsDb)
              : 0;
            await audioSource.add(
              await renderAudio(clip.audio ? clip.blob : null, clip.duration, gainDb)
            );
          }
          offset += clip.duration;
        } else {
          const imageBlob = await getMovieBlob(segment.image.blobKey!);
          if (!imageBlob)
            throw new Error(`The image of scene ${segment.number} is missing from this device.`);
          const image = await createImageBitmap(imageBlob);
          try {
            const frames = Math.max(1, Math.round(segment.durationSec * FPS));
            for (let index = 0; index < frames; index++) {
              abortIfNeeded(options.signal);
              drawInsertFrame(
                context,
                image,
                segment.layout,
                index / frames,
                size.width,
                size.height
              );
              await canvasSource.add(offset + index / FPS, 1 / FPS);
            }
          } finally {
            image.close();
          }
          if (audioSource) {
            const sound = segment.sound?.blobKey ? await getMovieBlob(segment.sound.blobKey) : null;
            await audioSource.add(await renderAudio(sound, segment.durationSec, 0));
          }
          offset += segment.durationSec;
        }
        report(offset);
      }

      if (options.endCard) {
        const frames = Math.max(1, Math.round(options.endCard.durationSec * FPS));
        drawEndCard(context, options.endCard.title, size.width, size.height);
        for (let index = 0; index < frames; index++) {
          abortIfNeeded(options.signal);
          await canvasSource.add(offset + index / FPS, 1 / FPS);
        }
        if (audioSource)
          await audioSource.add(await renderAudio(null, options.endCard.durationSec, 0));
        offset += options.endCard.durationSec;
        report(offset);
      }

      await output.finalize();
      return {
        blob: new Blob([target.buffer!], { type: 'video/mp4' }),
        copied: false,
        width: size.width,
        height: size.height,
        durationSec: offset,
        hasAudio: Boolean(audioSource),
      };
    } catch (error) {
      if (output.state === 'started' || output.state === 'pending')
        await output.cancel().catch(() => undefined);
      throw error;
    }
  } finally {
    for (const clip of clips.values()) clip.input.dispose();
  }
};
