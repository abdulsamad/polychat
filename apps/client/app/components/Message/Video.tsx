import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  DownloadIcon,
  FilmIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  RefreshCwIcon,
  ShareIcon,
} from 'lucide-react';
import { useUser } from '@/hooks/useAccount';
import { useSetAtom } from 'jotai';
import { toast } from 'sonner';
import { fetchVideoApi, VideoApiError, type VideoJob } from 'utils';

import type { IVideoMessage } from '@/store';
import { byokProviderRequestAtom } from '@/store';
import { getAnonymousWorkspaceAccount, getSavedVideo, saveVideo } from '@/utils/storage';
import { getProviderKey, subscribeVault } from '@/utils/byok-vault';
import { canShareFile, shareWithFiles } from '@/utils/share-message';
import { createVideoTimer, finishVideoJob, isVideoJobActive } from '@/utils/video-jobs';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { isHostedClip } from '@/utils/demo-files';
import { getPlayerStyle } from '@/utils/video-settings';
import VideoWaiting from './VideoWaiting';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import useScreenWakeLock, { REPLY_AWAKE_LIMIT_MS } from '@/hooks/useScreenWakeLock';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

interface VideoProps {
  /** The message or compare column the video belongs to. */
  id: string;
  video: IVideoMessage['video_url'];
  model: string;
  /**
   * Persists a status change (resumed, expired, failed) wherever the video is stored. `totalMs` is
   * how long it took to make, when that is known.
   */
  onChange: (next: IVideoMessage['video_url'], totalMs?: number) => void;
  /** Reports the playable blob URL, so a second player can reuse it instead of downloading again. */
  onPlaybackUrlChange?: (url: string | undefined) => void;
  /** Pauses this player while another one takes over, such as the compare viewer. */
  isPaused?: boolean;
  /** Saves the clip in this browser, so it plays again without the provider. */
  isKept?: boolean;
  /** Its prompt still waits in the chat's queue, or never left it. */
  isQueued?: boolean;
  /** Asks after a video that was still being made when the page closed, without a press. */
  checksOnOpen?: boolean;
  /** Leaves out the price and the provider's words, which can give away a blind model. */
  isCostHidden?: boolean;
}

const Video = ({
  id,
  video,
  onChange: save,
  onPlaybackUrlChange,
  isPaused,
  isKept = false,
  isQueued = false,
  checksOnOpen = false,
  isCostHidden,
}: VideoProps) => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const apiKey = useSyncExternalStore(
    subscribeVault,
    () => getProviderKey(accountId, 'openrouter') || '',
    () => ''
  );
  const { openSettings: openSettingsAt } = useSettingsPanel();
  const setProviderRequest = useSetAtom(byokProviderRequestAtom);
  const getKeyStatus = useProviderKeyStatus();
  const { unlockProviders } = useVaultUnlock();
  const [measuredRatio, setMeasuredRatio] = useState<number>();
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);
  useScreenWakeLock(checking, REPLY_AWAKE_LIMIT_MS);
  const [reload, setReload] = useState(0);
  const [savedState, setSavedState] = useState<Awaited<ReturnType<typeof saveVideo>>>();
  /** Players fail for passing reasons too, so only a second failure doubts the saved copy. */
  const savedCopyFailures = useRef(0);
  const [didPlayerFail, setDidPlayerFail] = useState(false);
  const resumeController = useRef<AbortController | null>(null);
  const playerRef = useRef<HTMLVideoElement>(null);

  const openSettings = () => {
    setProviderRequest('openrouter');
    openSettingsAt('byok');
  };

  useEffect(() => () => resumeController.current?.abort(), [accountId, id]);

  useEffect(() => {
    setPlaybackUrl(null);
    setError(undefined);
    setSavedState(undefined);
    setDidPlayerFail(false);
    if (video.status === 'generating' || video.status === 'failed') return;
    if (isHostedClip(video.url)) {
      setPlaybackUrl(video.url);
      return;
    }
    const controller = new AbortController();
    let localUrl: string | undefined;
    const load = async () => {
      try {
        const saved =
          video.jobId && savedCopyFailures.current < 2
            ? await getSavedVideo(video.jobId).catch(() => null)
            : null;
        controller.signal.throwIfAborted();
        if (video.status === 'expired') {
          // Marked before its saved copy could be read: the copy plays all the same.
          if (saved) save({ ...video, status: 'ready' });
          return;
        }
        if (saved) {
          localUrl = URL.createObjectURL(saved);
          setPlaybackUrl(localUrl);
          setSavedState('saved');
          return;
        }
        let response: Response;
        if (video.url.startsWith('blob:')) {
          try {
            response = await fetch(video.url, { signal: controller.signal });
          } catch (error) {
            if (controller.signal.aborted || !video.sourceUrl) throw error;
            response = await fetchVideoApi(video.sourceUrl, apiKey, { signal: controller.signal });
          }
        } else {
          response = await fetchVideoApi(video.sourceUrl || video.url, apiKey, {
            signal: controller.signal,
          });
        }
        const blob = await response.blob();
        controller.signal.throwIfAborted();
        if (!blob.type.startsWith('video/'))
          throw new Error('This file could not be played as a video.');
        localUrl = URL.createObjectURL(blob);
        setPlaybackUrl(localUrl);
        if (!isKept || !video.jobId) return;
        const result = await saveVideo(video.jobId, blob);
        if (!controller.signal.aborted) setSavedState(result);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof VideoApiError && (error.status === 404 || error.status === 410)) {
          // Gone from the provider only: a copy that is here, or can't be ruled out, may still play.
          const hasCopy =
            video.jobId && (await getSavedVideo(video.jobId).then(Boolean, () => true));
          if (controller.signal.aborted) return;
          if (hasCopy) {
            savedCopyFailures.current = 0;
            setDidPlayerFail(true);
            setError('Your browser could not play this video. Try loading it again.');
          } else save({ ...video, status: 'expired' });
        } else {
          setError(error instanceof Error ? error.message : 'Could not load the video. Try again.');
        }
      }
    };
    void load();
    return () => {
      controller.abort();
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
  }, [
    video.url,
    video.sourceUrl,
    video.status,
    video.jobId,
    apiKey,
    isKept,
    reload,
    accountId,
    id,
  ]);

  useEffect(() => {
    onPlaybackUrlChange?.(playbackUrl ?? undefined);
    return () => onPlaybackUrlChange?.(undefined);
  }, [playbackUrl, onPlaybackUrlChange]);

  useEffect(() => {
    if (isPaused) playerRef.current?.pause();
  }, [isPaused]);

  const resume = async () => {
    if (!video.jobId || checking || isVideoJobActive(video.jobId)) return;
    const controller = new AbortController();
    resumeController.current = controller;
    setChecking(true);
    setError(undefined);
    try {
      const savedJob: VideoJob = { id: video.jobId, status: 'pending' };
      const timer = createVideoTimer(video.startedAt, savedJob);
      const result = await finishVideoJob(savedJob, apiKey, controller.signal, timer.note);
      save({ ...result, startedAt: video.startedAt }, timer.getTotalMs());
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = error instanceof Error ? error.message : 'Could not check the video.';
        setError(message);
        save({
          ...video,
          status: 'failed',
          error: message,
          terminal: error instanceof VideoApiError && error.terminal,
        });
      }
    } finally {
      if (resumeController.current === controller) {
        resumeController.current = null;
        setChecking(false);
      }
    }
  };

  // A video left being made when the page closed: asking after it is free, so it isn't a chore.
  const checksNext = useRef(video.status === 'generating');
  useEffect(() => {
    if (!checksOnOpen) {
      // Another tab is using the chat, and asks for itself.
      resumeController.current?.abort();
      return;
    }
    if (!checksNext.current || !apiKey) return;
    checksNext.current = false;
    void resume();
  }, [apiKey, checksOnOpen]);

  const isHosted = isHostedClip(video.url);
  const generating = video.status === 'generating';
  const expired = video.status === 'expired';
  const failed = video.status === 'failed';
  const active = checking || !!(video.jobId && isVideoJobActive(video.jobId));
  const canResume = !!video.jobId && !video.terminal && !active && (generating || failed);
  const needsKey = !apiKey && !isHosted && !didPlayerFail && (canResume || !!error);
  const isLocked = getKeyStatus('openrouter') === 'locked';
  const isMaking = generating && !canResume && !checking;
  const isWaiting = isMaking || checking;
  // Asked after soon enough that it is most likely still being made, not just being fetched.
  const isCheckingNew =
    checking && generating && Date.now() - (video.startedAt ?? 0) < 15 * 60 * 1000;
  const [hasWaited, setHasWaited] = useState(false);
  useEffect(() => {
    if (isWaiting) setHasWaited(true);
  }, [isWaiting]);

  const title = isMaking
    ? isQueued
      ? 'Your video is waiting its turn'
      : video.jobStatus === 'completed'
        ? 'Downloading your video'
        : 'Making your video'
    : isCheckingNew
      ? 'Making your video'
      : checking
        ? 'Checking your video'
        : expired
          ? 'This video is no longer available'
          : needsKey || (canResume && !failed)
            ? canResume
              ? 'Your video may be ready'
              : 'Your video is with the provider'
            : failed
              ? canResume
                ? "Your video isn't here yet"
                : "Your video couldn't be made"
              : 'Could not load the video';
  const detail = expired
    ? 'Download completed videos to keep a permanent copy.'
    : checking
      ? 'Checking is free.'
      : needsKey
        ? isLocked
          ? 'Unlock your API key to watch this video.'
          : 'Add your OpenRouter key to watch this video.'
        : isCostHidden
          ? // The provider's own words can name a blind model.
            video.terminal
            ? 'The provider could not make this video.'
            : canResume
              ? 'Checking is free.'
              : 'Try loading it again.'
          : error || video.error || 'Checking is free.';
  const isPlayer = !(generating || failed || expired || error);
  const announcement = !isPlayer ? title : hasWaited && playbackUrl ? 'Your video is ready.' : '';

  const ratio =
    video.width && video.height ? video.width / video.height : (measuredRatio ?? 16 / 9);
  const playerStyle = getPlayerStyle(ratio);
  const file = {
    id,
    name: `polychat-video-${id}.${video.mediaType === 'video/webm' ? 'webm' : 'mp4'}`,
    mediaType: video.mediaType,
    size: video.size,
  };
  const canShare = playbackUrl && canShareFile(file.name, file.mediaType);
  const share = async (dataUrl: string) => {
    try {
      await shareWithFiles('', [{ ...file, dataUrl }], file.name);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      console.error('Failed to share the video:', error);
      toast.error("Couldn't share the video. Download it instead.");
    }
  };

  const stopChecking = (
    <Button
      variant="ghost"
      size="sm"
      className="pointer-coarse:h-11"
      onClick={() => resumeController.current?.abort()}>
      Stop checking
    </Button>
  );
  // Only a clip that can still be lost needs to stand out.
  const [keepWarning, keepNote] =
    savedState === 'saved'
      ? ['', 'Saved in this browser only. Download it to keep it safe.']
      : savedState === 'full'
        ? ['Not saved.', "There's no room left for videos, so download it now to keep it."]
        : savedState === 'failed'
          ? ['Not saved.', 'Download it now to keep it.']
          : isKept
            ? ['', '']
            : ["This video isn't saved.", 'Download it now to keep it.'];
  const cost =
    !isCostHidden && typeof video.cost === 'number'
      ? `Cost: $${video.cost.toFixed(video.cost < 0.01 ? 4 : 2)}.`
      : '';

  return (
    <section
      className="relative flex w-full min-w-0 max-w-[52rem] flex-col gap-2"
      aria-label="Generated video">
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {isMaking && isQueued ? (
        <Card className="bg-muted shadow-none" style={playerStyle}>
          <CardContent className="flex h-full items-center justify-center p-5 text-center text-sm font-medium">
            {title}
          </CardContent>
        </Card>
      ) : isMaking || isCheckingNew ? (
        <VideoWaiting
          title={title}
          note={
            checking
              ? 'Checking is free.'
              : video.jobStatus === 'completed'
                ? undefined
                : 'This can take a few minutes.'
          }
          startedAt={video.startedAt}
          ratio={ratio}>
          {checking && stopChecking}
        </VideoWaiting>
      ) : !isPlayer ? (
        <Card className="w-full min-w-0 bg-muted shadow-none">
          <CardContent className="flex min-h-48 flex-col items-center justify-center gap-3 p-5 text-center">
            {(expired || needsKey) && video.thumbnail ? (
              <img
                src={video.thumbnail}
                alt="First picture of the video"
                className="max-h-40 max-w-full rounded-lg object-contain"
              />
            ) : checking ? (
              <Spinner className="size-7 text-primary" aria-hidden="true" />
            ) : (
              <FilmIcon className="size-7 text-muted-foreground" aria-hidden="true" />
            )}
            <p className="text-sm font-medium">{title}</p>
            <p className="max-w-md text-xs text-muted-foreground break-words">{detail}</p>
            {checking ? (
              stopChecking
            ) : needsKey ? (
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:h-11"
                onClick={() => {
                  // The key was asked for to get this video, so it goes on by itself.
                  checksNext.current = canResume;
                  if (isLocked) void unlockProviders(['openrouter']);
                  else openSettings();
                }}>
                {isLocked ? (
                  <LockKeyholeIcon aria-hidden="true" />
                ) : (
                  <KeyRoundIcon aria-hidden="true" />
                )}
                {isLocked ? 'Unlock' : 'Add key'}
              </Button>
            ) : canResume ? (
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:h-11"
                onClick={() => void resume()}>
                <RefreshCwIcon aria-hidden="true" />
                Check now
              </Button>
            ) : error && !failed && !expired ? (
              <Button
                variant="outline"
                size="sm"
                className="pointer-coarse:h-11"
                onClick={() => setReload((value) => value + 1)}>
                Retry loading
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : playbackUrl ? (
        <video
          ref={playerRef}
          className="video-playback-entry rounded-xl border border-border bg-muted object-contain"
          style={playerStyle}
          src={playbackUrl}
          poster={video.thumbnail}
          controls
          playsInline
          // The example loads its clip only when played.
          preload={isHosted ? 'none' : 'metadata'}
          onLoadedMetadata={({ currentTarget: { videoWidth, videoHeight } }) => {
            if (videoWidth && videoHeight) setMeasuredRatio(videoWidth / videoHeight);
          }}
          onError={() => {
            if (savedState === 'saved') savedCopyFailures.current += 1;
            setDidPlayerFail(true);
            setError('Your browser could not play this video. Try loading it again.');
          }}
        />
      ) : (
        <div
          className="relative flex items-center justify-center overflow-hidden rounded-xl border border-border bg-muted"
          style={playerStyle}
          role="status"
          aria-label="Loading video">
          {video.thumbnail && (
            <img
              src={video.thumbnail}
              alt=""
              className="absolute inset-0 size-full object-contain"
            />
          )}
          <Spinner className="relative size-6 text-primary" aria-hidden="true" />
        </div>
      )}
      {isPlayer && playbackUrl && (
        <div className="video-playback-entry flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className="pointer-coarse:h-11" asChild>
            <a href={playbackUrl} download={file.name}>
              <DownloadIcon aria-hidden="true" />
              Download
            </a>
          </Button>
          {canShare && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              onClick={() => void share(playbackUrl)}>
              <ShareIcon aria-hidden="true" />
              Share
            </Button>
          )}
        </div>
      )}
      {isPlayer && !isHosted && (
        <p className="min-h-4 text-xs text-muted-foreground">
          {keepWarning ? (
            <span className="text-foreground">
              <strong className="font-semibold">{keepWarning}</strong> {keepNote}
            </span>
          ) : (
            keepNote
          )}
          {cost && ` ${cost}`}
        </p>
      )}
    </section>
  );
};
export default Video;
