import { useId, type ReactNode } from 'react';

import { useAtomValue } from 'jotai';
import { GlobeIcon, ImagesIcon, TerminalIcon, type LucideIcon } from 'lucide-react';

import type { enabledModelsType, profilesType } from 'utils';
import { getHostedReasoning, getProfileSampling, imageSizes, profileGroups, profiles } from 'utils';

import {
  assistantsAtom,
  workspaceReadyAtom,
  type AssistantNotice,
  type IThreadSettings,
  type UserSettingsScrollTarget,
} from '@/store';
import { projectWithFilesAtom } from '@/store/projects';
import {
  findAssistant,
  getActiveProfile,
  getDeletedAssistantName,
  type Assistant,
} from '@/utils/assistants';
import { cn, IS_SPEECH_SYNTHESIS_SUPPORTED } from '@/utils';
import { forgetSearchRefusals } from '@/utils/byok-providers';
import type { ByokProvider } from '@/utils/byok-vault';
import { getContextMessageLimit } from '@/utils/chat-context';
import {
  describeWebHeldBack,
  getIgnoredSampling,
  getImageSearchUnavailable,
  getMaxOutputTokens,
  getPythonUnavailable,
  getSearchUnavailable,
  getSentThinking,
  getTemperatureMax,
  getThinkingLevels,
  getThinkingUnavailable,
  getWebAccess,
  getWebSearchService,
  imageSearchUnavailableText,
  isWebHeldBack,
  isWebSearchOn,
  pythonUnavailableText,
  searchUnavailableText,
  sendsProjectFiles,
  toImageSearchChange,
  toPythonChange,
  toWebSearchChange,
} from '@/utils/model-capabilities';
import { getVideoPrice, getVideoSettingOptions, getVideoSettings } from '@/utils/video-settings';
import { useHasProviderKey, useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import InfoBox from '@/components/InfoBox';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import AssistantNoticeText from '@/components/AssistantNoticeText';
import ContextLength from '@/components/ContextLength';
import { ModelCombobox } from '@/components/ModelCombobox';
import ReplyLimit from '@/components/ReplyLimit';
import SamplingSlider from '@/components/SamplingSlider';
import SettingsCard from '@/components/SettingsCard';
import ThinkingLevel from '@/components/ThinkingLevel';
import VaultLockedNotice from '@/components/Vault/VaultLockedNotice';

type ModelAvailability = ReturnType<typeof useByokModelAvailability>;
type ThreadSettings = IThreadSettings<enabledModelsType>;

/** An empty field means "use the default"; 0 is a real value for temperature, top P and seed. */
const optionalNumber = (value: string) => (value === '' ? undefined : Number(value));

/** Tells a saved assistant's id from a built-in profile's code in the picker. */
const ASSISTANT_VALUE = 'assistant:';
/** Custom only carries a saved assistant's instructions. */
const builtInGroups = profileGroups.filter(([category]) => category !== 'personal');

const fieldLabel =
  'ml-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground';

interface ThreadSettingsFieldsProps {
  settings: ThreadSettings;
  /** One chat's settings, or the defaults that new chats start from. */
  scope: 'chat' | 'defaults';
  /** Locks the model and profile while saved defaults load. */
  disabled?: boolean;
  /** A line under the model, e.g. why a saved default isn't shown. */
  modelNotice?: ReactNode;
  availability: Pick<ModelAvailability, 'models' | 'findModel'>;
  /** What the last pick did to the model. */
  assistantNotice?: AssistantNotice | null;
  onPickAssistant: (assistant: Assistant) => void;
  onPickProfile: (profile: profilesType) => void;
  /** Opens the form for `id`, or for a new assistant. */
  onOpenAssistantForm: (id?: string) => void;
  onModelChange: (model: string) => void;
  onChange: (update: Partial<ThreadSettings>) => void;
  onOpenSettings: (target: UserSettingsScrollTarget) => void;
  onAddProviderKey: (provider: ByokProvider) => void;
}

/**
 * The settings a chat runs with, shared by the chat settings menu and Chat defaults so both
 * follow the same model rules: every control either changes the request for the selected model
 * or says why it cannot.
 */
const ThreadSettingsFields = ({
  settings,
  scope,
  disabled = false,
  modelNotice,
  availability: { models, findModel },
  assistantNotice,
  onPickAssistant,
  onPickProfile,
  onOpenAssistantForm,
  onModelChange,
  onChange,
  onOpenSettings,
  onAddProviderKey,
}: ThreadSettingsFieldsProps) => {
  const idPrefix = useId();
  const id = (name: string) => `${idPrefix}-${name}`;
  const {
    model,
    conversationContextMode,
    contextMessageLimit,
    isTextToSpeechEnabled,
    showDetailedUsage,
    modelConfig,
  } = settings;
  const assistants = useAtomValue(assistantsAtom);
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const assistant = findAssistant(assistants, settings);
  const profile = getActiveProfile(assistants, settings);
  const deletedAssistantName = getDeletedAssistantName(assistants, settings);
  const isDefaults = scope === 'defaults';
  const selectedModel = findModel(model);
  const modelType = selectedModel?.type || settings.modelType || 'text';
  const isImageModelSelected = modelType === 'image';
  const isVideoModelSelected = modelType === 'video';
  const isTextModelSelected = modelType === 'text';
  const isDallE3Selected = model === 'dall-e-3';
  const imageSize =
    'size' in modelConfig && typeof modelConfig.size === 'string' ? modelConfig.size : undefined;
  const imageSizeConfig = imageSizes(model, selectedModel?.imageCapabilities);
  const selectedImageSize = imageSizeConfig.options.includes(imageSize || '')
    ? imageSize
    : imageSizeConfig.default;
  const videoCapabilities = selectedModel?.videoCapabilities;
  // An empty field answers with the profile's value, so the field shows it as its placeholder.
  const profileSampling = getProfileSampling(profile);
  const profileSource =
    assistant?.name ?? `${profiles.find(({ code }) => code === profile)?.text ?? 'Normal'} profile`;
  const modelProvider = selectedModel?.provider ?? settings.modelProvider;
  const getKeyStatus = useProviderKeyStatus();
  const modelKeyStatus = modelProvider ? getKeyStatus(modelProvider) : 'missing';
  // A locked key counts as the person's own: Send unlocks it first. Its models aren't listed until
  // then, so this can't wait for `selectedModel`.
  const isByokModelAvailable = modelKeyStatus !== 'missing';
  const thinkingLevels = modelProvider
    ? getThinkingLevels(modelProvider, model, selectedModel?.supportsReasoning)
    : [];
  const thinkingUnavailable = modelProvider
    ? getThinkingUnavailable(modelProvider, model)
    : undefined;
  // What the request carries: free models think at Low at most.
  const sentReasoning = !modelProvider
    ? undefined
    : isByokModelAvailable
      ? // Not listed while its key is locked, the model is known by its id, as when sending.
        getSentThinking(
          modelProvider,
          model,
          selectedModel && Boolean(selectedModel.supportsReasoning),
          modelConfig.reasoning
        )
      : thinkingLevels.length && !thinkingUnavailable
        ? getHostedReasoning(modelConfig.reasoning)
        : undefined;
  const ignoredSampling = modelProvider
    ? getIgnoredSampling(modelProvider, model, sentReasoning, {
        supportedParameters: selectedModel?.supportedParameters,
      })
    : {};
  // Web search and link reading run on the provider's own tools or on Firecrawl, billed to the
  // user's key for whichever one it is.
  const webAccess = modelProvider
    ? getWebAccess(modelProvider, model, selectedModel?.supportsTools)
    : { search: false, links: false };
  const searchService = getWebSearchService(
    webAccess,
    modelConfig.searchWith,
    selectedModel?.supportsTools
  );
  const hasAnyKey = useHasProviderKey();
  const hasFirecrawlKey = getKeyStatus('firecrawl') !== 'missing';
  const usesFirecrawl = isByokModelAvailable && searchService === 'firecrawl';
  const canSearch =
    isByokModelAvailable && (searchService === 'built-in' || (usesFirecrawl && hasFirecrawlKey));
  const openProjectWithFiles = useAtomValue(projectWithFilesAtom);
  const projectWithFiles = isDefaults ? undefined : openProjectWithFiles;
  const isHeldBack = isWebHeldBack(modelConfig, profile, projectWithFiles);
  // Beside a project's files a link waits for search too, whichever model reads it.
  const opensLinksAnyway = webAccess.links && !sendsProjectFiles(profile, projectWithFiles);
  const searchUnavailable = getSearchUnavailable({
    hasOwnKey: isByokModelAvailable,
    webAccess,
    service: searchService,
    hasFirecrawlKey,
  });
  const alwaysSearches = isByokModelAvailable && Boolean(webAccess.alwaysSearches);
  // On is only ever saved for a model without its own search when Firecrawl does it.
  const isFirecrawlPicked =
    modelConfig.searchWith === 'firecrawl' || (!webAccess.search && modelConfig.webSearch === true);
  // The default model may not search, but its new chats can move to one that does.
  const setsSearchForLater =
    isDefaults && (!isByokModelAvailable || (!webAccess.search && !isFirecrawlPicked));
  // Still on after its key is gone, and each reply says so: it can be turned off here.
  const isSearchOn = setsSearchForLater
    ? modelConfig.webSearch !== false
    : (canSearch || usesFirecrawl) &&
      isWebSearchOn(modelConfig, webAccess, profile, projectWithFiles);
  const setSearch = (webSearch: boolean) => {
    if (webSearch) forgetSearchRefusals();
    updateModelConfig(
      setsSearchForLater
        ? { webSearch: webSearch ? undefined : false }
        : {
            ...toWebSearchChange(webSearch, profile, projectWithFiles),
            // Kept with the chat, so its next model doesn't hand the queries to another company.
            ...(webSearch && usesFirecrawl && { searchWith: 'firecrawl' }),
          }
    );
  };
  // Stays while Firecrawl is picked, so the chat can go back after its key is removed.
  // Hidden while search is off, where picking a service would look like turning it on.
  const canPickSearchService =
    isByokModelAvailable &&
    (webAccess.search || isDefaults) &&
    selectedModel?.supportsTools !== false &&
    (hasFirecrawlKey ? isSearchOn : modelConfig.searchWith === 'firecrawl');
  const pythonUnavailable = getPythonUnavailable({
    hasOwnKey: isByokModelAvailable,
    webAccess,
    supportsTools: selectedModel?.supportsTools,
    profile,
    webSearch: isSearchOn && !setsSearchForLater,
    searchWith: modelConfig.searchWith,
  });
  const imageSearchUnavailable = getImageSearchUnavailable({
    hasOwnKey: isByokModelAvailable,
    webAccess,
    supportsTools: selectedModel?.supportsTools,
    profile,
    webSearch: isSearchOn && !setsSearchForLater,
    searchWith: modelConfig.searchWith,
    hasFirecrawlKey,
    isHeldBack,
  });
  const findsImages = !imageSearchUnavailable && modelConfig.imageSearch !== false;
  const isLocked =
    modelKeyStatus === 'locked' ||
    (((usesFirecrawl && isSearchOn) || findsImages) && getKeyStatus('firecrawl') === 'locked');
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
  const videoSettings = getVideoSettings(modelConfig, videoCapabilities);
  const videoPrice = getVideoPrice(modelConfig, videoCapabilities);
  const updateModelConfig = (update: Record<string, unknown>) =>
    onChange({ modelConfig: { ...modelConfig, ...update } } as Partial<ThreadSettings>);
  // Model settings reset when the model changes, so defaults name the model they are for.
  const modelName = selectedModel?.text ?? 'this model';
  const generationDescription = isDefaults
    ? `Applies to ${modelName}. Changing the model resets Temperature and Top P.`
    : 'Control the response in this chat';
  const fieldClassName = cn('pointer-coarse:h-11', isDefaults && 'bg-background/70');
  const infoBox = (label: string, rows: [term: string, text: string][]) => (
    <InfoBox label={label}>
      <dl className="grid gap-2.5 [&_dd]:text-muted-foreground [&_dt]:font-medium">
        {rows.map(([term, text]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </InfoBox>
  );
  // The whole row toggles the switch; the title names it and the line below describes it.
  const toggleRow = (
    name: string,
    title: string,
    description: string,
    checked: boolean,
    onCheckedChange: (checked: boolean) => void,
    isDisabled = false,
    more?: ReactNode,
    Icon?: LucideIcon
  ) => (
    <label
      htmlFor={id(name)}
      className={cn(
        'flex items-center justify-between gap-3',
        isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
      )}>
      {Icon && (
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center self-start rounded-lg transition-colors duration-200 ease-[var(--ease-out)]',
            checked ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
          )}>
          <Icon aria-hidden="true" className="size-4" />
        </span>
      )}
      <span className="grid flex-1 gap-1">
        <span className="flex items-center gap-1">
          <span id={id(`${name}-title`)} className="text-sm font-medium leading-none">
            {title}
          </span>
          {more}
        </span>
        <span id={id(`${name}-description`)} className="text-xs text-muted-foreground">
          {description}
        </span>
      </span>
      <Switch
        id={id(name)}
        aria-labelledby={id(`${name}-title`)}
        aria-describedby={id(`${name}-description`)}
        checked={checked}
        disabled={isDisabled}
        onCheckedChange={onCheckedChange}
      />
    </label>
  );

  return (
    // Two columns when the container is wide enough (the Settings dialog), one in the chat menu.
    <div className="@container">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {isLocked && <VaultLockedNotice />}
        <SettingsCard
          name="model"
          title={isTextModelSelected ? 'Model & assistant' : 'Model'}
          className="grid gap-5 @md:grid-cols-2 @md:gap-x-4">
          <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-2">
            <label htmlFor={id('model')} className={fieldLabel}>
              Model
            </label>
            <ModelCombobox
              id={id('model')}
              models={models}
              value={model}
              disabled={disabled}
              className={fieldClassName}
              onValueChange={onModelChange}
              onAddProviderKey={onAddProviderKey}
              // Not listed while its key is locked: named by its id, as in the composer.
              placeholder={model}
            />
            {modelNotice && <p className="px-1 text-xs text-muted-foreground">{modelNotice}</p>}
          </div>
          {isTextModelSelected && (
            <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-2 [&>p:empty]:absolute">
              <label htmlFor={id('profile')} className={fieldLabel}>
                Assistant
              </label>
              <Select
                disabled={disabled}
                value={assistant ? `${ASSISTANT_VALUE}${assistant.id}` : profile}
                onValueChange={(value) => {
                  const picked = assistants.find(({ id }) => `${ASSISTANT_VALUE}${id}` === value);
                  if (picked) onPickAssistant(picked);
                  else onPickProfile(value as profilesType);
                }}>
                <SelectTrigger id={id('profile')} className={fieldClassName}>
                  <SelectValue placeholder="Assistant" />
                </SelectTrigger>
                <SelectContent>
                  {assistants.length > 0 && (
                    <SelectGroup>
                      <SelectLabel className="text-muted-foreground">Your assistants</SelectLabel>
                      {assistants.map(({ id, name }) => (
                        <SelectItem key={id} value={`${ASSISTANT_VALUE}${id}`}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                  {builtInGroups.map(([category, items]) => (
                    <SelectGroup key={category}>
                      <SelectLabel className="text-muted-foreground capitalize">
                        {category}
                      </SelectLabel>
                      {items.map(({ code, text }) => (
                        <SelectItem key={code} value={code}>
                          {text}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {workspaceReady && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 px-1">
                  {assistant && (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto min-w-0 max-w-full p-0 text-xs font-medium pointer-coarse:min-h-11"
                      onClick={() => onOpenAssistantForm(assistant.id)}>
                      <span className="truncate">Edit {assistant.name}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-xs font-medium pointer-coarse:min-h-11"
                    onClick={() => onOpenAssistantForm()}>
                    New assistant
                  </Button>
                </div>
              )}
              <AssistantNoticeText
                className="px-1"
                notice={
                  deletedAssistantName
                    ? {
                        text: `${deletedAssistantName} was deleted, so ${isDefaults ? 'new chats use' : 'this chat uses'} Normal.`,
                      }
                    : assistantNotice
                }
                onAddProviderKey={onAddProviderKey}
              />
            </div>
          )}
          {isImageModelSelected && (
            <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-2">
              <label htmlFor={id('image-size')} className={fieldLabel}>
                Image size
              </label>
              <Select
                value={selectedImageSize}
                onValueChange={(value) => updateModelConfig({ size: value })}>
                <SelectTrigger id={id('image-size')} className={fieldClassName}>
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
          )}
          {isDallE3Selected && (
            <>
              <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-2">
                <label htmlFor={id('quality')} className={fieldLabel}>
                  Quality
                </label>
                <Select
                  value={
                    'quality' in modelConfig && typeof modelConfig.quality === 'string'
                      ? modelConfig.quality
                      : 'standard'
                  }
                  onValueChange={(value) => updateModelConfig({ quality: value })}>
                  <SelectTrigger id={id('quality')} className={fieldClassName}>
                    <SelectValue placeholder="Quality" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="standard">Standard</SelectItem>
                    <SelectItem value="hd">HD</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-2">
                <label htmlFor={id('style')} className={fieldLabel}>
                  Style
                </label>
                <Select
                  value={
                    'style' in modelConfig && typeof modelConfig.style === 'string'
                      ? modelConfig.style
                      : 'vivid'
                  }
                  onValueChange={(value) => updateModelConfig({ style: value })}>
                  <SelectTrigger id={id('style')} className={fieldClassName}>
                    <SelectValue placeholder="Style" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="vivid">Vivid</SelectItem>
                    <SelectItem value="natural">Natural</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </SettingsCard>

        {isVideoModelSelected && (
          <SettingsCard
            title="Video output"
            description={
              videoPrice ? `This clip: ${videoPrice}.` : 'This model lists no price for this clip.'
            }>
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="grid gap-1 text-xs text-muted-foreground">
                  Duration
                  <Select
                    value={String(videoSettings.duration)}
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
                    value={videoSettings.resolution}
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
                  value={videoSettings.aspectRatio}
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
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs text-muted-foreground">
                Generate audio
                <Switch
                  checked={videoSettings.generateAudio}
                  disabled={videoCapabilities?.generateAudio === false}
                  onCheckedChange={(generateAudio) => updateModelConfig({ generateAudio })}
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
          </SettingsCard>
        )}

        {/* Settings tied to the model sit together, right after it. */}
        {isTextModelSelected && (
          <>
            <SettingsCard
              name="generation"
              title="Generation"
              description={generationDescription}
              hasRows>
              {thinkingLevels.length > 0 && (
                <ThinkingLevel
                  levels={thinkingLevels}
                  value={sentReasoning}
                  freeModel={!isByokModelAvailable}
                  unavailable={thinkingUnavailable}
                  offMayBeLowest={modelProvider === 'openrouter'}
                  onChange={(reasoning) => updateModelConfig({ reasoning })}
                />
              )}
              <div className="grid gap-2">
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
                {temperatureNote && (
                  <p className="text-xs text-muted-foreground">{temperatureNote}</p>
                )}
              </div>
              <div className="grid gap-2">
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
              </div>
              {isByokModelAvailable && (
                <ReplyLimit
                  value={modelConfig.maxTokens}
                  thinking={Boolean(sentReasoning && sentReasoning !== 'none')}
                  maxOutputTokens={maxOutputTokens}
                  onChange={(maxTokens) => updateModelConfig({ maxTokens })}
                />
              )}
            </SettingsCard>
            <SettingsCard name="earlier-messages" title="Earlier messages">
              {toggleRow(
                'preserve-context',
                'Remember the chat',
                'Replies remember the earlier messages of the chat.',
                conversationContextMode === 'multi-turn',
                (checked) =>
                  onChange({ conversationContextMode: checked ? 'multi-turn' : 'single-turn' }),
                false,
                infoBox('What remembering the chat does', [
                  [
                    'What is sent',
                    'Earlier messages, up to the number chosen below, and on your own key your latest document too.',
                  ],
                  ['Cost', 'Each message uses more tokens.'],
                  ['When off', 'Each message is answered without the earlier ones.'],
                ])
              )}
              <ContextLength
                open={conversationContextMode === 'multi-turn'}
                value={getContextMessageLimit(contextMessageLimit)}
                onChange={(value) => onChange({ contextMessageLimit: value })}
                freeModel={!isByokModelAvailable}
              />
            </SettingsCard>
            <SettingsCard name="tools" title="Tools" hasRows>
              <div className="grid gap-2">
                {toggleRow(
                  'web-search',
                  'Web search',
                  setsSearchForLater
                    ? alwaysSearches
                      ? 'For new chats that use another model. This one always searches the web, and the provider may charge for each search.'
                      : isByokModelAvailable
                        ? 'For new chats that use a model with its own search, which this one lacks. The provider may charge for each search.'
                        : "For new chats that use a model on your own key. The provider may charge for each search. Free models don't search."
                    : searchUnavailable
                      ? searchUnavailableText[searchUnavailable]
                      : usesFirecrawl
                        ? 'Searches the web and opens links with Firecrawl, using your Firecrawl credits.'
                        : webAccess.mayLackSources
                          ? 'Finds current information. The provider may charge for each search.'
                          : 'Finds current information and lists its sources. The provider may charge for each search.',
                  isSearchOn || (alwaysSearches && !setsSearchForLater),
                  setSearch,
                  !setsSearchForLater && !canSearch && !isSearchOn,
                  undefined,
                  GlobeIcon
                )}
                {!isByokModelAvailable && !(isDefaults && hasAnyKey) && (
                  <Button
                    type="button"
                    variant="link"
                    className="ml-11 h-auto justify-start p-0 text-xs pointer-coarse:min-h-11"
                    onClick={() => onOpenSettings('byok')}>
                    Add your own key to search the web
                  </Button>
                )}
                {usesFirecrawl && !hasFirecrawlKey && (
                  <Button
                    type="button"
                    variant="link"
                    className="ml-11 h-auto justify-start p-0 text-xs pointer-coarse:min-h-11"
                    onClick={() => onOpenSettings('tools')}>
                    Add a Firecrawl key
                  </Button>
                )}
                {canPickSearchService && (
                  <div className="ml-11 flex items-center justify-between gap-3">
                    <span id={id('search-with')} className="text-xs text-muted-foreground">
                      Search with
                    </span>
                    <Select
                      value={usesFirecrawl && isFirecrawlPicked ? 'firecrawl' : 'built-in'}
                      onValueChange={(value) =>
                        updateModelConfig({
                          searchWith: value === 'firecrawl' ? value : undefined,
                          // Without a search of its own, on would still mean Firecrawl.
                          ...(value !== 'firecrawl' &&
                            !webAccess.search && { webSearch: undefined }),
                        })
                      }>
                      <SelectTrigger
                        aria-labelledby={id('search-with')}
                        className={cn('h-9 w-36 pointer-coarse:h-11', fieldClassName)}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="built-in">Built-in</SelectItem>
                        <SelectItem value="firecrawl">Firecrawl</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {canSearch && isHeldBack && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    {describeWebHeldBack(webAccess, searchService)}
                  </p>
                )}
                {canSearch && !isHeldBack && usesFirecrawl && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    {opensLinksAnyway
                      ? 'With search off, the provider still opens links in your message.'
                      : 'Links in your message are opened only with search on.'}
                  </p>
                )}
                {canSearch && !isHeldBack && !usesFirecrawl && webAccess.links && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    {opensLinksAnyway
                      ? 'Links in your message are opened even with search off.'
                      : 'Links in your message are opened only with search on.'}
                  </p>
                )}
                {canSearch && !isHeldBack && !usesFirecrawl && webAccess.searchOpensLinks && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    On this model, links in your message are opened only with search on.
                  </p>
                )}
                {canSearch && !usesFirecrawl && webAccess.replacesImageTool && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    On this model, replies that search the web or open a link can&apos;t make
                    pictures.
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                {toggleRow(
                  'image-search',
                  'Find pictures',
                  imageSearchUnavailable
                    ? imageSearchUnavailableText[imageSearchUnavailable]
                    : 'Shows pictures from the web in replies when you ask for them, also with web search off. Uses your Firecrawl credits.',
                  findsImages,
                  (checked) => updateModelConfig(toImageSearchChange(checked)),
                  Boolean(imageSearchUnavailable),
                  undefined,
                  ImagesIcon
                )}
                {imageSearchUnavailable === 'firecrawl-key' && (
                  <Button
                    type="button"
                    variant="link"
                    className="ml-11 h-auto justify-start p-0 text-xs pointer-coarse:min-h-11"
                    onClick={() => onOpenSettings('tools')}>
                    Add a Firecrawl key
                  </Button>
                )}
                {!imageSearchUnavailable && webAccess.replacesImageTool && (
                  <p className="ml-11 text-xs text-muted-foreground">
                    On this model, replies that open a link can&apos;t find pictures.
                  </p>
                )}
              </div>
              <div>
                {toggleRow(
                  'python',
                  'Run Python',
                  pythonUnavailable
                    ? pythonUnavailableText[pythonUnavailable]
                    : 'Works out numbers, reads your files and makes charts and documents, in your browser.',
                  !pythonUnavailable && modelConfig.pythonTool !== false,
                  (checked) => updateModelConfig(toPythonChange(checked)),
                  Boolean(pythonUnavailable),
                  !pythonUnavailable &&
                    infoBox('What Python can do', [
                      ['Files it reads', 'CSV, Excel, JSON, Parquet, Word, PowerPoint and PDF'],
                      ['Libraries', 'NumPy, pandas, SciPy, scikit-learn, statsmodels and SymPy'],
                      [
                        'Where it runs',
                        'In your browser, with no internet access. The first use downloads about 21 MB, and some libraries add more when first used.',
                      ],
                    ]),
                  TerminalIcon
                )}
                {!pythonUnavailable && webAccess.replacesImageTool && (
                  <p className="mt-2 ml-11 text-xs text-muted-foreground">
                    On this model, replies that open a link can&apos;t run Python.
                  </p>
                )}
              </div>
            </SettingsCard>
          </>
        )}
        <SettingsCard name="preferences" title="Preferences" hasRows>
          {IS_SPEECH_SYNTHESIS_SUPPORTED() && isTextModelSelected && (
            <div>
              {toggleRow(
                'speech',
                'Speak results',
                'Read assistant replies aloud',
                isTextToSpeechEnabled,
                (checked) => onChange({ isTextToSpeechEnabled: checked })
              )}
            </div>
          )}
          <div>
            {toggleRow(
              'usage',
              'Detailed usage',
              "Show what the chat used in a bar above it. Press the bar or a reply's token count for prices and times",
              showDetailedUsage,
              (checked) => onChange({ showDetailedUsage: checked })
            )}
          </div>
        </SettingsCard>
      </div>
    </div>
  );
};

export default ThreadSettingsFields;
