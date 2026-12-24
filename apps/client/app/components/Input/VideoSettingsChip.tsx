import { useSetAtom } from 'jotai';
import { ClapperboardIcon } from 'lucide-react';
import type { ImageAttachment } from 'utils';

import { threadSettingsOpenAtom, type IBaseModelConfig } from '@/store';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { getVideoPrice, getVideoSettings } from '@/utils/video-settings';
import { Button } from '@/components/ui/button';

interface VideoSettingsChipProps {
  model: ModelOption;
  modelConfig: IBaseModelConfig;
  attachments: readonly ImageAttachment[];
}

/** The clip the next prompt makes and what it should cost, read before it is sent. */
const VideoSettingsChip = ({
  model: { videoCapabilities },
  modelConfig,
  attachments,
}: VideoSettingsChipProps) => {
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const settings = getVideoSettings(modelConfig, videoCapabilities);
  const { duration, resolution, aspectRatio, generateAudio } = settings;
  const price = getVideoPrice(modelConfig, videoCapabilities, attachments);

  return (
    <Button
      type="button"
      variant="ghost"
      title="Change the video settings"
      className="h-9 min-w-0 max-w-full shrink justify-start gap-1.5 rounded-full px-3 text-sm font-medium text-muted-foreground hover:text-foreground active:scale-[0.97]"
      onClick={() => setThreadSettingsOpen(true)}>
      <ClapperboardIcon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 truncate">
        {/* Widescreen goes without saying; a wrong shape wastes the clip. */}
        {[
          `${duration}s`,
          ...(aspectRatio === '16:9' ? [] : [aspectRatio]),
          resolution,
          generateAudio ? 'sound' : 'no sound',
        ].join(', ')}
      </span>
      {/* Never cut short: it is what pressing Send agrees to. */}
      <span className="shrink-0 whitespace-nowrap text-foreground tabular-nums">
        {price ?? 'no price listed'}
      </span>
      <span className="sr-only">, change video settings</span>
    </Button>
  );
};

export default VideoSettingsChip;
