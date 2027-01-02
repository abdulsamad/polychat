import { useId, type ReactElement } from 'react';
import { SlidersHorizontalIcon } from 'lucide-react';

import { profiles, type profilesType } from 'utils';
import { cn } from '@/utils';
import {
  compareProfiles,
  DEFAULT_MAX_TOKENS,
  DEFAULT_PROFILE,
  formatLimit,
  getDefaultTemperature,
  getMediaDefaults,
  getMediaSettingOptions,
  hasCustomSettings,
  maxTokenOptions,
  normalizeSettings,
  type SlotModel,
} from '@/utils/compare-settings';
import type { CompareSlotSettings } from '@/utils/storage';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import {
  getIgnoredSampling,
  ignoredSamplingText,
  pythonUnavailableText,
  type PythonUnavailable,
} from '@/utils/model-capabilities';
import SamplingSlider from '@/components/SamplingSlider';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

export const MAX_SAMPLES = 3;

interface SlotSettingsPopoverProps {
  label: string;
  /** The slot's model, which decides the settings shown; text settings when unknown. */
  model?: SlotModel & Partial<Pick<ModelOption, 'provider'>>;
  settings?: CompareSlotSettings;
  samples: number;
  /** Highest sample count that still fits in the column budget. */
  maxSamples: number;
  /** Runs on the shared keys, which have a limit of their own. */
  isShared: boolean;
  /** Why this configuration can't run Python, when it can't. */
  pythonUnavailable?: PythonUnavailable;
  disabled?: boolean;
  /** Replaces the icon button, e.g. a settings chip on a compare pane. Must forward its ref. */
  trigger?: ReactElement;
  onChange: (next: { settings: CompareSlotSettings; samples: number }) => void;
}

const segmentClass = (isSelected: boolean) =>
  cn(
    'h-8 rounded-full px-0 tabular-nums pointer-coarse:h-11 text-muted-foreground hover:bg-background/60 hover:text-foreground',
    isSelected &&
      'bg-background text-foreground shadow-sm hover:bg-background dark:bg-accent dark:text-accent-foreground dark:hover:bg-accent'
  );

/** A labeled pill group for a setting with a few fixed choices. */
const SegmentedSetting = <T extends string>({
  label,
  value,
  options,
  onSelect,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; text: string }>;
  onSelect: (value: T) => void;
}) => (
  <div className="flex flex-col gap-1 px-1">
    <p className="text-xs font-medium text-foreground">{label}</p>
    <div
      role="group"
      aria-label={label}
      className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-full bg-muted p-0.5">
      {options.map((option) => (
        <Button
          key={String(option.value)}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={value === option.value}
          className={segmentClass(value === option.value)}
          onClick={() => onSelect(option.value)}>
          {option.text}
        </Button>
      ))}
    </div>
  </div>
);

const SwitchSetting = ({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) => (
  <label className="flex cursor-pointer items-center justify-between gap-3 px-1 text-xs font-medium text-foreground pointer-coarse:min-h-11">
    {label}
    <Switch checked={checked} onCheckedChange={onCheckedChange} />
  </label>
);

/** A labeled select for a setting whose choices depend on the model. */
const SelectSetting = ({
  label,
  value,
  options,
  format = (option) => option,
  onSelect,
}: {
  label: string;
  value: string;
  options: readonly string[];
  format?: (option: string) => string;
  onSelect: (value: string) => void;
}) => {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 px-1">
      <label htmlFor={id} className="text-xs font-medium text-foreground">
        {label}
      </label>
      <Select value={value} onValueChange={onSelect}>
        <SelectTrigger id={id} className="h-9 rounded-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option} value={option}>
              {format(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

/**
 * Per-slot overrides and how many samples to run. Text models tune temperature, output limit
 * and profile; image and video models choose their output, matching the chat thread settings.
 */
const SlotSettingsPopover = ({
  label,
  model,
  settings,
  samples,
  maxSamples,
  isShared,
  pythonUnavailable,
  disabled,
  trigger,
  onChange,
}: SlotSettingsPopoverProps) => {
  const profileId = useId();
  const type = model?.type ?? 'text';
  const profile = settings?.profile ?? DEFAULT_PROFILE;
  const isUnlimited = settings?.maxTokens === null;
  const maxTokens = isUnlimited ? null : (settings?.maxTokens ?? DEFAULT_MAX_TOKENS);
  const ignoredTemperature =
    model?.provider && getIgnoredSampling(model.provider, model.name).temperature;
  const mediaDefaults = model ? getMediaDefaults(model) : {};
  const mediaOptions = model && type !== 'text' ? getMediaSettingOptions(model) : undefined;
  const media = { ...mediaDefaults, ...settings };
  const isCustomized = hasCustomSettings(settings) || samples > 1;
  const update = (patch: Partial<CompareSlotSettings>, nextSamples = samples) =>
    onChange({
      settings: normalizeSettings({ ...settings, ...patch }, model),
      samples: nextSamples,
    });

  return (
    <Popover>
      <PopoverTrigger asChild>
        {trigger ?? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={disabled}
            aria-label={`Settings for ${label}${isCustomized ? ' (customized)' : ''}`}
            title="Model settings"
            className={cn(
              'relative size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground',
              isCustomized && 'text-primary'
            )}>
            <SlidersHorizontalIcon className="size-4" />
            {isCustomized && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary duration-150 ease-[var(--ease-out)] animate-in fade-in-0 motion-safe:zoom-in-90"
              />
            )}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent
        align={trigger ? 'center' : 'start'}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-72 flex-col gap-3 overflow-y-auto rounded-2xl p-3">
        <div className="px-1">
          <p className="truncate text-sm font-semibold tracking-tight text-foreground">{label}</p>
          <p className="text-xs text-muted-foreground">Applies to this model only.</p>
        </div>

        {type === 'text' && (
          <>
            <div className="grid gap-2 px-1">
              <SamplingSlider
                label="Temperature"
                value={settings?.temperature}
                autoValue={getDefaultTemperature(profile)}
                autoSource={`${profiles.find(({ code }) => code === profile)?.text ?? 'Normal'} profile`}
                min={0}
                max={2}
                step={0.1}
                decimals={1}
                ends={['Focused', 'Creative']}
                ignored={Boolean(ignoredTemperature)}
                onChange={(temperature) => update({ temperature })}
              />
              {ignoredTemperature && (
                <p className="text-[0.6875rem] text-muted-foreground">
                  {ignoredSamplingText[ignoredTemperature]}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-1 px-1">
              <p className="text-xs font-medium text-foreground">Max output tokens</p>
              <div
                role="group"
                aria-label="Max output tokens"
                className="grid auto-cols-fr grid-flow-col gap-0.5 rounded-full bg-muted p-0.5">
                {maxTokenOptions.map((option) => (
                  <Button
                    key={option}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={maxTokens === option}
                    className={segmentClass(maxTokens === option)}
                    onClick={() => update({ maxTokens: option })}>
                    {formatLimit(option)}
                  </Button>
                ))}
                {(!isShared || isUnlimited) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={isUnlimited}
                    className={segmentClass(isUnlimited)}
                    onClick={() => update({ maxTokens: null })}>
                    {formatLimit(null)}
                  </Button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1 px-1">
              <label htmlFor={profileId} className="text-xs font-medium text-foreground">
                Assistant
              </label>
              <Select
                value={profile}
                onValueChange={(value) => update({ profile: value as profilesType })}>
                <SelectTrigger id={profileId} className="h-9 rounded-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {compareProfiles.map(({ code, text }) => (
                    <SelectItem key={code} value={code}>
                      {text}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {pythonUnavailable ? (
              <div className="flex flex-col gap-1 px-1">
                <p className="text-xs font-medium text-foreground">Run Python</p>
                <p className="text-[0.6875rem] text-pretty text-muted-foreground">
                  {pythonUnavailableText[pythonUnavailable]}
                </p>
              </div>
            ) : (
              <SwitchSetting
                label="Run Python"
                checked={settings?.pythonTool !== false}
                onCheckedChange={(isOn) => update({ pythonTool: isOn ? undefined : false })}
              />
            )}
          </>
        )}

        {type === 'image' && mediaOptions && (
          <>
            {mediaOptions.sizes.length > 0 && (
              <SelectSetting
                label="Image size"
                value={media.size ?? mediaOptions.sizes[0]}
                options={mediaOptions.sizes}
                onSelect={(size) => update({ size })}
              />
            )}
            {mediaOptions.hasQualityAndStyle && (
              <>
                <SegmentedSetting
                  label="Quality"
                  value={media.quality ?? 'standard'}
                  options={[
                    { value: 'standard', text: 'Standard' },
                    { value: 'hd', text: 'HD' },
                  ]}
                  onSelect={(quality) => update({ quality })}
                />
                <SegmentedSetting
                  label="Style"
                  value={media.style ?? 'vivid'}
                  options={[
                    { value: 'vivid', text: 'Vivid' },
                    { value: 'natural', text: 'Natural' },
                  ]}
                  onSelect={(style) => update({ style })}
                />
              </>
            )}
          </>
        )}

        {type === 'video' && mediaOptions && (
          <>
            <div className="grid grid-cols-2 gap-2">
              <SelectSetting
                label="Duration"
                value={String(media.duration ?? mediaOptions.durations[0])}
                options={mediaOptions.durations.map(String)}
                format={(value) => `${value}s`}
                onSelect={(value) => update({ duration: Number(value) })}
              />
              <SelectSetting
                label="Resolution"
                value={media.resolution ?? mediaOptions.resolutions[0]}
                options={mediaOptions.resolutions}
                onSelect={(resolution) => update({ resolution })}
              />
            </div>
            <SelectSetting
              label="Aspect ratio"
              value={media.aspectRatio ?? mediaOptions.aspectRatios[0]}
              options={mediaOptions.aspectRatios}
              onSelect={(aspectRatio) => update({ aspectRatio })}
            />
            {mediaOptions.canGenerateAudio && (
              <SwitchSetting
                label="Audio"
                checked={media.generateAudio ?? false}
                onCheckedChange={(generateAudio) => update({ generateAudio })}
              />
            )}
          </>
        )}

        <div className="flex flex-col gap-1 px-1">
          <p className="text-xs font-medium text-foreground">Samples</p>
          <div
            role="group"
            aria-label="Samples"
            className="grid grid-cols-3 gap-0.5 rounded-full bg-muted p-0.5">
            {Array.from({ length: MAX_SAMPLES }, (_, index) => index + 1).map((count) => (
              <Button
                key={count}
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={samples === count}
                disabled={count > maxSamples}
                className={segmentClass(samples === count)}
                onClick={() => update({}, count)}>
                {count === 1 ? 'Once' : `x${count}`}
              </Button>
            ))}
          </div>
          <p className="text-[0.6875rem] text-pretty text-muted-foreground">
            Runs this configuration in several panes to check consistency. Up to 8 panes in total, 4
            of them on free models.
          </p>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!isCustomized}
          className="h-9 self-end rounded-full px-3 text-muted-foreground hover:text-foreground"
          onClick={() => onChange({ settings: {}, samples: 1 })}>
          Reset to defaults
        </Button>
      </PopoverContent>
    </Popover>
  );
};

export default SlotSettingsPopover;
