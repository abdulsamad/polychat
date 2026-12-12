import { useCallback, useEffect, useState } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { SlidersHorizontal } from 'lucide-react';

import { getHostedReasoning, getProfileSampling, profileGroups, profiles, imageSizes } from 'utils';

import {
  byokProviderRequestAtom,
  configAtom,
  threadAtom,
  updateThreadSettingsAtom,
  selectThreadModelAtom,
  threadSettingsOpenAtom,
  userSettingsOpenAtom,
  userSettingsScrollTargetAtom,
  type UserSettingsScrollTarget,
} from '@/store';
import { IS_SPEECH_SYNTHESIS_SUPPORTED } from '@/utils';
import { getVideoSettingOptions } from '@/utils/video-settings';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useIsMobile } from '@/hooks/use-mobile';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ModelCombobox } from '@/components/ModelCombobox';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Popover, PopoverArrow, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { Separator } from '@/components/ui/separator';
import ContextLength from '@/components/ContextLength';
import { getContextMessageLimit } from '@/utils/chat-context';
import {
  getIgnoredSampling,
  getMaxOutputTokens,
  getTemperatureMax,
  getThinkingLevels,
  getThinkingUnavailable,
  getWebAccess,
} from '@/utils/model-capabilities';
import SamplingSlider from '@/components/SamplingSlider';
import ThinkingLevel from '@/components/ThinkingLevel';
import ReplyLimit from '@/components/ReplyLimit';

/** An empty field means "use the default"; 0 is a real value for temperature, top P and seed. */
const optionalNumber = (value: string) => (value === '' ? undefined : Number(value));

const SettingsDropdown = () => {
  const [config, setConfig] = useAtom(configAtom);
  const thread = useAtomValue(threadAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const [isThreadSettingsOpen, setThreadSettingsOpen] = useAtom(threadSettingsOpenAtom);
  const setUserSettingsOpen = useSetAtom(userSettingsOpenAtom);
  const setUserSettingsScrollTarget = useSetAtom(userSettingsScrollTargetAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { models, findModel, isProviderAvailable } = useByokModelAvailability();
  const isMobile = useIsMobile();
  const [pendingUserSettingsTarget, setPendingUserSettingsTarget] =
    useState<UserSettingsScrollTarget | null>(null);

  const customInstructions = config.customInstructions || '';

  const openUserSettings = useCallback(
    (target: UserSettingsScrollTarget) => {
      setThreadSettingsOpen(false);
      setPendingUserSettingsTarget(target);
    },
    [setThreadSettingsOpen]
  );

  useEffect(() => {
    if (isThreadSettingsOpen || !pendingUserSettingsTarget) return;

    const frame = requestAnimationFrame(() => {
      setUserSettingsScrollTarget(pendingUserSettingsTarget);
      setUserSettingsOpen(true);
      setPendingUserSettingsTarget(null);
    });

    return () => cancelAnimationFrame(frame);
  }, [
    isThreadSettingsOpen,
    pendingUserSettingsTarget,
    setUserSettingsOpen,
    setUserSettingsScrollTarget,
  ]);

  const updateSetting = useCallback(
    (name: string, value: string) => {
      if (!thread) return null;

      if (name === 'model') {
        selectThreadModel({ name: value, option: findModel(value) });
      } else if (name === 'profile') {
        updateThreadSettings({ profile: value } as Parameters<typeof updateThreadSettings>[0]);
      } else {
        setConfig({ ...config, [name]: value } as typeof config);
      }
    },
    [config, findModel, selectThreadModel, setConfig, thread, updateThreadSettings]
  );

  const updateCheckSetting = useCallback(
    (name: string, checked: boolean) => {
      if (!thread) return null;

      updateThreadSettings({ [name]: checked });
    },
    [thread, updateThreadSettings]
  );

  if (!thread) return null;

  const {
    settings: {
      model,
      profile,
      conversationContextMode,
      contextMessageLimit,
      isTextToSpeechEnabled,
      showDetailedUsage,
      modelConfig,
    },
  } = thread!;
  const selectedModel = findModel(model);
  const modelType = selectedModel?.type || thread.settings.modelType || 'text';
  const isImageModelSelected = modelType === 'image';
  const isVideoModelSelected = modelType === 'video';
  const isTextModelSelected = modelType === 'text';
  const isDallE3Selected = model === 'dall-e-3';
  const isByokModelAvailable = Boolean(
    selectedModel && isProviderAvailable(selectedModel.provider)
  );
  const imageSize =
    'size' in modelConfig && typeof modelConfig.size === 'string' ? modelConfig.size : undefined;
  const imageSizeConfig = imageSizes(model, selectedModel?.imageCapabilities);
  const selectedImageSize = imageSizeConfig.options.includes(imageSize || '')
    ? imageSize
    : imageSizeConfig.default;
  const videoCapabilities = selectedModel?.videoCapabilities;
  // An empty field answers with the profile's value, so the field shows it as its placeholder.
  const profileSampling = getProfileSampling(profile);
  const profileSource = `${profiles.find(({ code }) => code === profile)?.text ?? 'Normal'} profile`;
  const modelProvider = selectedModel?.provider ?? thread.settings.modelProvider;
  // Every control below either changes the request for this model or says why it cannot.
  const thinkingLevels = modelProvider
    ? getThinkingLevels(modelProvider, model, selectedModel?.supportsReasoning)
    : [];
  const thinkingUnavailable = modelProvider
    ? getThinkingUnavailable(modelProvider, model)
    : undefined;
  // What the request carries: free models think at Low at most.
  const sentReasoning =
    !thinkingLevels.length || thinkingUnavailable
      ? undefined
      : isByokModelAvailable
        ? modelConfig.reasoning
        : getHostedReasoning(modelConfig.reasoning);
  const ignoredSampling = modelProvider
    ? getIgnoredSampling(modelProvider, model, sentReasoning, {
        supportedParameters: selectedModel?.supportedParameters,
      })
    : {};
  // Web search and link reading run on the provider's own tools, billed to the user's key.
  const webAccess = modelProvider
    ? getWebAccess(modelProvider, model, selectedModel?.supportsTools)
    : { search: false, links: false };
  const canSearch = isByokModelAvailable && webAccess.search;
  const maxOutputTokens = modelProvider
    ? getMaxOutputTokens(modelProvider, model, selectedModel?.maxOutputTokens)
    : undefined;
  // Each reason sits under the control it explains; one reason for both goes under Top P.
  const temperatureNote =
    ignoredSampling.temperature !== ignoredSampling.topP ? ignoredSampling.temperature : undefined;
  const topPNote = ignoredSampling.topP;
  const {
    durations: durationOptions,
    resolutions: resolutionOptions,
    aspectRatios: aspectRatioOptions,
  } = getVideoSettingOptions(videoCapabilities);
  const updateModelConfig = (update: Record<string, unknown>) =>
    updateThreadSettings({ modelConfig: { ...modelConfig, ...update } } as Parameters<
      typeof updateThreadSettings
    >[0]);

  const trigger = (
    <Button variant="ghost" size="icon">
      <SlidersHorizontal className="size-[18px]" />
      <span className="sr-only">Open chat settings</span>
    </Button>
  );
  const settingsHeader = (
    <div className="flex items-center gap-3 border-b border-border/60 px-4 py-3.5">
      <span className="flex size-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <SlidersHorizontal className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold">Chat settings</p>
        <p className="truncate text-xs text-muted-foreground">Tune how this chat responds</p>
      </div>
    </div>
  );
  const settingsList = (
    <ul className="space-y-5 p-4">
      <li>
        <div className="flex flex-col space-y-2">
          <label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            Model
          </label>
          <ModelCombobox
            models={models}
            value={model}
            onValueChange={(value) => updateSetting('model', value)}
            onAddProviderKey={(provider) => {
              setByokProviderRequest(provider);
              openUserSettings('byok');
            }}
            placeholder="Model"
          />
        </div>
      </li>
      {isTextModelSelected && (
        <>
          <li>
            <div className="flex flex-col space-y-2">
              <label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Assistant profile
              </label>
              <Select value={profile} onValueChange={(value) => updateSetting('profile', value)}>
                <SelectTrigger>
                  <SelectValue placeholder="Assistant profile" />
                </SelectTrigger>
                <SelectContent>
                  {profileGroups.map(([category, items]) => (
                    <SelectGroup key={category}>
                      <SelectLabel className="text-muted-foreground capitalize">
                        {category}
                      </SelectLabel>
                      {items.map(({ code, text }) => (
                        <SelectItem
                          key={code}
                          value={code}
                          disabled={code === 'custom' && !customInstructions.trim()}>
                          {text}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {!customInstructions.trim() || profile === 'custom' ? (
                <p className="px-1 text-xs text-muted-foreground">
                  {customInstructions.trim()
                    ? 'Custom instructions are managed in '
                    : 'Custom profile is disabled until you add instructions in '}
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-xs font-medium"
                    onClick={() => openUserSettings('custom-instructions')}>
                    Settings
                  </Button>
                  .
                </p>
              ) : null}
            </div>
          </li>
          <li>
            <div className="rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="grid gap-1">
                  <label
                    htmlFor="conversation-context-mode"
                    className="text-sm font-medium leading-none">
                    Context
                  </label>
                  <span className="text-xs text-muted-foreground">
                    Sends recent messages so replies follow the chat. Uses more tokens.
                  </span>
                </div>
                <Checkbox
                  id="conversation-context-mode"
                  checked={conversationContextMode === 'multi-turn'}
                  onCheckedChange={(value) =>
                    updateThreadSettings({
                      conversationContextMode: value ? 'multi-turn' : 'single-turn',
                    })
                  }
                />
              </div>
              <ContextLength
                open={conversationContextMode === 'multi-turn'}
                value={getContextMessageLimit(contextMessageLimit)}
                onChange={(value) => updateThreadSettings({ contextMessageLimit: value })}
                freeModel={!isByokModelAvailable}
              />
            </div>
          </li>
        </>
      )}
      {isImageModelSelected && (
        <li>
          <div className="flex flex-col space-y-2">
            <label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Image size
            </label>
            <Select
              value={selectedImageSize}
              onValueChange={(value) => updateModelConfig({ size: value })}>
              <SelectTrigger>
                <SelectValue placeholder="Image Size" />
              </SelectTrigger>
              <SelectContent>
                {imageSizeConfig.options.map((size) => (
                  <SelectItem key={size} value={size}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </li>
      )}
      {isDallE3Selected && (
        <>
          <li>
            <div className="flex flex-col space-y-2">
              <label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Quality
              </label>
              <Select
                value={
                  'quality' in modelConfig && typeof modelConfig.quality === 'string'
                    ? modelConfig.quality
                    : 'standard'
                }
                onValueChange={(value) => updateModelConfig({ quality: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Quality" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="hd">HD</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </li>
          <li>
            <div className="flex flex-col space-y-2">
              <label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Style
              </label>
              <Select
                value={
                  'style' in modelConfig && typeof modelConfig.style === 'string'
                    ? modelConfig.style
                    : 'vivid'
                }
                onValueChange={(value) => updateModelConfig({ style: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Style" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="vivid">Vivid</SelectItem>
                  <SelectItem value="natural">Natural</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </li>
        </>
      )}

      {isVideoModelSelected && (
        <li>
          <div className="grid gap-3 rounded-xl border border-border/60 bg-muted/30 px-3 py-3">
            <div className="grid gap-1">
              <p className="text-sm font-medium">Video output</p>
              <p className="text-xs text-muted-foreground">
                Choose the clip settings supported by this model.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1 text-xs text-muted-foreground">
                Duration
                <Select
                  value={String(modelConfig.duration ?? durationOptions[0])}
                  onValueChange={(value) => updateModelConfig({ duration: Number(value) })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {durationOptions.map((value) => (
                      <SelectItem key={value} value={String(value)}>
                        {value}s
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid gap-1 text-xs text-muted-foreground">
                Resolution
                <Select
                  value={modelConfig.resolution ?? resolutionOptions[0]}
                  onValueChange={(value) => updateModelConfig({ resolution: value })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {resolutionOptions.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            </div>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Aspect ratio
              <Select
                value={modelConfig.aspectRatio ?? aspectRatioOptions[0]}
                onValueChange={(value) => updateModelConfig({ aspectRatio: value })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {aspectRatioOptions.map((value) => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs text-muted-foreground">
              Generate audio
              <Checkbox
                checked={modelConfig.generateAudio ?? videoCapabilities?.generateAudio ?? false}
                disabled={videoCapabilities?.generateAudio === false}
                onCheckedChange={(value) => updateModelConfig({ generateAudio: value === true })}
              />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              Seed (optional)
              <Input
                type="number"
                min={0}
                step={1}
                value={modelConfig.seed ?? ''}
                onWheel={(event) => event.currentTarget.blur()}
                onChange={(event) =>
                  updateModelConfig({ seed: optionalNumber(event.target.value) })
                }
              />
            </label>
          </div>
        </li>
      )}

      {isTextModelSelected && (
        <li>
          <div className="grid gap-3 rounded-xl border border-border/60 bg-muted/30 px-3 py-3">
            <div className="grid gap-1">
              <p className="text-sm font-medium">Generation</p>
              <p className="text-xs text-muted-foreground">Control the response in this chat</p>
            </div>
            {thinkingLevels.length > 0 && (
              <ThinkingLevel
                levels={thinkingLevels}
                value={modelConfig.reasoning}
                freeModel={!isByokModelAvailable}
                unavailable={thinkingUnavailable}
                offMayBeLowest={modelProvider === 'openrouter'}
                onChange={(reasoning) => updateModelConfig({ reasoning })}
              />
            )}
            <SamplingSlider
              label="Temperature"
              value={modelConfig.temperature}
              autoValue={profileSampling.temperature}
              autoSource={profileSource}
              min={0}
              max={getTemperatureMax(modelProvider)}
              step={0.1}
              decimals={1}
              ends={['Focused', 'Creative']}
              ignored={Boolean(ignoredSampling.temperature)}
              onChange={(temperature) => updateModelConfig({ temperature })}
            />
            {temperatureNote && <p className="text-xs text-muted-foreground">{temperatureNote}</p>}
            <SamplingSlider
              label="Top P"
              value={modelConfig.topP}
              autoValue={profileSampling.topP}
              autoSource={profileSource}
              min={0}
              max={1}
              step={0.05}
              decimals={2}
              ignored={Boolean(ignoredSampling.topP)}
              onChange={(topP) => updateModelConfig({ topP })}
            />
            {topPNote && <p className="text-xs text-muted-foreground">{topPNote}</p>}
            {isByokModelAvailable && (
              <ReplyLimit
                value={modelConfig.maxTokens}
                thinking={Boolean(sentReasoning && sentReasoning !== 'none')}
                maxOutputTokens={maxOutputTokens}
                onChange={(maxTokens) => updateModelConfig({ maxTokens })}
              />
            )}
          </div>
        </li>
      )}

      {isTextModelSelected && webAccess.search && (
        <li>
          <div className="grid gap-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="grid gap-1">
                <label htmlFor="web-search-enabled" className="text-sm font-medium leading-none">
                  Web search
                </label>
                <span id="web-search-description" className="text-xs text-muted-foreground">
                  {!isByokModelAvailable
                    ? "Free models answer from what they already know and can't open links."
                    : webAccess.mayLackSources
                      ? 'Finds current information. The provider may charge for each search.'
                      : 'Finds current information and lists its sources. The provider may charge for each search.'}
                </span>
              </div>
              <Checkbox
                id="web-search-enabled"
                aria-describedby="web-search-description"
                checked={canSearch && modelConfig.webSearch === true}
                disabled={!canSearch}
                onCheckedChange={(value) => updateModelConfig({ webSearch: value === true })}
              />
            </div>
            {!isByokModelAvailable && (
              <Button
                type="button"
                variant="link"
                className="h-auto justify-start p-0 text-xs"
                onClick={() => openUserSettings('byok')}>
                Add your own key to search the web
              </Button>
            )}
            {canSearch && webAccess.links && (
              <p className="text-xs text-muted-foreground">
                Links in your message are opened even with search off.
              </p>
            )}
            {canSearch && webAccess.searchOpensLinks && (
              <p className="text-xs text-muted-foreground">
                On this model, links in your message are opened only with search on.
              </p>
            )}
            {canSearch && webAccess.replacesImageTool && (
              <p className="text-xs text-muted-foreground">
                On this model, replies that search the web or open a link can&apos;t make pictures.
              </p>
            )}
          </div>
        </li>
      )}

      {IS_SPEECH_SYNTHESIS_SUPPORTED() && isTextModelSelected && (
        <li>
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5">
            <div className="grid gap-1">
              <label
                htmlFor="is-text-to-speech-enabled"
                className="text-sm font-medium leading-none">
                Speak results
              </label>
              <span className="text-xs text-muted-foreground">Read assistant replies aloud</span>
            </div>
            <Checkbox
              id="is-text-to-speech-enabled"
              checked={isTextToSpeechEnabled}
              onCheckedChange={(value) =>
                updateCheckSetting('isTextToSpeechEnabled', value as boolean)
              }
            />
          </div>
        </li>
      )}
      {isTextModelSelected && (
        <>
          <Separator className="bg-border/60" />
          <li>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/[0.04] px-3 py-2.5">
              <div className="grid gap-1">
                <label htmlFor="show-detailed-usage" className="text-sm font-medium leading-none">
                  Detailed usage
                </label>
                <span className="text-xs text-muted-foreground">
                  Show detailed token counts in messages and the chat
                </span>
              </div>
              <Checkbox
                id="show-detailed-usage"
                checked={showDetailedUsage}
                onCheckedChange={(value) =>
                  updateCheckSetting('showDetailedUsage', value as boolean)
                }
              />
            </div>
          </li>
        </>
      )}
    </ul>
  );

  // Phones get a bottom sheet: swipe down, tap outside or Escape all close it, and the content
  // scrolls inside the sheet. Desktop keeps the anchored dropdown.
  if (isMobile) {
    return (
      <Drawer
        open={isThreadSettingsOpen}
        onOpenChange={setThreadSettingsOpen}
        shouldScaleBackground={false}>
        <DrawerTrigger asChild>{trigger}</DrawerTrigger>
        <DrawerContent className="max-h-[88dvh] rounded-t-2xl border-t border-border/70 bg-background p-0 [&>div:first-child]:mt-3 [&>div:first-child]:mb-1 [&>div:first-child]:h-1.5 [&>div:first-child]:w-10">
          <DrawerHeader className="sr-only">
            <DrawerTitle>Chat settings</DrawerTitle>
            <DrawerDescription>Tune how this chat responds</DrawerDescription>
          </DrawerHeader>
          {settingsHeader}
          <div className="min-h-0 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">
            {settingsList}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }

  // A popover, not a menu: it holds form fields, so Tab must move between them.
  return (
    <Popover open={isThreadSettingsOpen} onOpenChange={setThreadSettingsOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        aria-label="Chat settings"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[calc(100vw-1rem)] max-w-sm flex-col rounded-2xl border-border/70 bg-popover/95 p-0 shadow-xl backdrop-blur"
        align="end"
        sideOffset={4}
        // Keeps the box 8px inside the window and the tail off the rounded corner. Radix hides a
        // tail it cannot center on the button: the button's center sits 26px from the box's
        // furthest right edge, so a 20px tail allows at most 16, and 14 leaves room for rounding.
        arrowPadding={14}
        collisionPadding={8}
        onPointerDownOutside={(event) => {
          if ((event.target as HTMLElement).closest('[data-model-combobox-popover]')) {
            event.preventDefault();
          }
        }}>
        {/* A tail pointing at the settings button. It sits outside the box, so the box must not
            clip: only the inner wrapper scrolls. The tail starts inside the border and its open
            path outlines just the two sides, so the box's outline runs into the tail. */}
        <PopoverArrow asChild width={20} height={10}>
          <svg viewBox="0 0 20 10" aria-hidden="true" className="overflow-visible">
            <path d="M0 0 L10 10 L20 0" className="fill-popover stroke-border/70" />
          </svg>
        </PopoverArrow>
        <div className="min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-2xl">
          {settingsHeader}
          {settingsList}
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default SettingsDropdown;
