import { useId, type ReactNode } from 'react';

import { useAtomValue } from 'jotai';
import { GlobeIcon, ImagesIcon, PlusIcon, TerminalIcon, type LucideIcon } from 'lucide-react';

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
import { getContextMessageLimit, HOSTED_CONTEXT_MESSAGES } from '@/utils/chat-context';
import {
  describeWebBesideFiles,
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
  ignoredSamplingShort,
  ignoredSamplingText,
  imageSearchUnavailableShort,
  imageSearchUnavailableText,
  isWebHeldBack,
  isWebSearchOn,
  pythonShort,
  pythonUnavailableShort,
  pythonUnavailableText,
  searchUnavailableShort,
  searchUnavailableText,
  sendsProjectFiles,
  toImageSearchChange,
  toPythonChange,
  toWebSearchChange,
} from '@/utils/model-capabilities';
import { getVideoPrice, getVideoSettingOptions, getVideoSettings } from '@/utils/video-settings';
import { useHasProviderKey, useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import type { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { Badge } from '@/components/ui/badge';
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
import SettingInfo from '@/components/SettingInfo';
import SettingsCard, { flatTitle } from '@/components/SettingsCard';
import SteadyText from '@/components/SteadyText';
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

const fixButton = 'h-auto justify-start p-0 text-xs';

/** 44px to a finger too, most of it over the text above, without pushing the rows apart. */
const flatFixButton =
  'text-left whitespace-normal pointer-coarse:-mt-4 pointer-coarse:-mb-3 pointer-coarse:pt-4 pointer-coarse:pb-3';

/** Beside a field's label: 44px to a finger, upward, as the field is right below. */
const flatLabelButton =
  'pointer-coarse:-mt-5.5 pointer-coarse:-mb-1.5 pointer-coarse:min-w-11 pointer-coarse:pt-5.5 pointer-coarse:pb-1.5';

interface ToggleRowProps {
  name: string;
  title: string;
  description?: string;
  /** What other choices make the description say: the flat row keeps room for the longest. */
  otherDescriptions?: readonly string[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  info?: ReactNode;
  icon?: LucideIcon;
  /** What makes a switch that is off for a reason work, beside that reason. */
  fix?: ReactNode;
}

interface ChoiceProps {
  name: string;
  label: string;
  value?: string;
  options: readonly (readonly [value: string, text: string])[];
  onValueChange: (value: string) => void;
  /** The smaller look of the video fields, where they are in a card. */
  isSmall?: boolean;
}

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
 * or says why it cannot. The menu is small, so there they are flat: one line each, short texts,
 * and the rest behind an icon.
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
  const isFlat = !isDefaults;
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
  // While search is off, picking a service would look like turning it on: it is hidden, or locked
  // in the chat's panel, where nothing below should move.
  const isServiceLocked = hasFirecrawlKey && !isSearchOn;
  const canPickSearchService =
    isByokModelAvailable &&
    (webAccess.search || isDefaults) &&
    selectedModel?.supportsTools !== false &&
    (hasFirecrawlKey ? isFlat || isSearchOn : modelConfig.searchWith === 'firecrawl');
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
  const topPNote = ignoredSampling.topP && ignoredSamplingText[ignoredSampling.topP];
  const ownTemperatureNote =
    ignoredSampling.temperature && ignoredSamplingText[ignoredSampling.temperature];
  const temperatureNote = ownTemperatureNote === topPNote ? undefined : ownTemperatureNote;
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
  const fieldLabel = isFlat ? flatTitle : cn('ml-1', flatTitle);
  const fieldClassName = cn(
    'pointer-coarse:h-11',
    isDefaults && 'bg-background/70',
    // Breaking anywhere is what lets a long name end in an ellipsis before the arrow.
    isFlat && '[&>span]:whitespace-normal [&>span]:break-all [&>span]:text-left [&>svg]:shrink-0'
  );
  const note = 'ml-11 text-xs text-muted-foreground';
  const linksNote =
    !canSearch || isHeldBack
      ? undefined
      : usesFirecrawl && opensLinksAnyway
        ? 'With search off, the provider still opens links in your message.'
        : usesFirecrawl || webAccess.links
          ? opensLinksAnyway
            ? 'Links in your message are opened even with search off.'
            : 'Links in your message are opened only with search on.'
          : webAccess.searchOpensLinks
            ? 'On this model, links in your message are opened only with search on.'
            : undefined;
  const noPicturesNote =
    "On this model, replies that search the web or open a link can't make pictures.";
  // The whole row toggles the switch; the title names it and the line below describes it.
  const toggleRow = ({
    name,
    title,
    description,
    otherDescriptions,
    checked,
    onCheckedChange,
    disabled: isDisabled = false,
    info,
    icon: Icon,
    fix,
  }: ToggleRowProps) => {
    const about =
      description &&
      (isFlat ? (
        <SteadyText id={id(`${name}-description`)} text={description} others={otherDescriptions} />
      ) : (
        <span id={id(`${name}-description`)} className="text-xs text-muted-foreground">
          {description}
        </span>
      ));
    return (
      <label
        htmlFor={id(name)}
        className={cn(
          'flex items-center justify-between gap-3',
          // 44px to a finger, without pushing the rows apart.
          isFlat &&
            (description
              ? 'pointer-coarse:-my-1.5 pointer-coarse:py-1.5'
              : 'pointer-coarse:-my-2.5 pointer-coarse:py-2.5'),
          isDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
        )}>
        {Icon && (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center self-start transition-colors duration-200 ease-[var(--ease-out)]',
              isFlat ? 'w-4' : 'size-8 rounded-lg',
              checked ? 'text-primary' : 'text-muted-foreground',
              !isFlat && (checked ? 'bg-primary/10' : 'bg-muted')
            )}>
            <Icon aria-hidden="true" className="size-4" />
          </span>
        )}
        <span className={cn('grid flex-1 gap-1', isFlat && 'min-w-0')}>
          <span className="flex items-center gap-1">
            <span id={id(`${name}-title`)} className="text-sm font-medium leading-none">
              {title}
            </span>
            {info}
          </span>
          {fix ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {about}
              {fix}
            </span>
          ) : (
            about
          )}
        </span>
        <Switch
          id={id(name)}
          aria-labelledby={id(`${name}-title`)}
          aria-describedby={description && id(`${name}-description`)}
          checked={checked}
          disabled={isDisabled}
          onCheckedChange={onCheckedChange}
        />
      </label>
    );
  };
  const choice = ({ name, label, value, options, onValueChange, isSmall }: ChoiceProps) => (
    <div
      className={
        isFlat
          ? 'flex items-center justify-between gap-3'
          : cn(
              'grid grid-cols-[minmax(0,1fr)] content-start',
              isSmall ? 'gap-1 text-muted-foreground' : 'gap-2'
            )
      }>
      <label
        htmlFor={id(name)}
        className={isFlat ? 'text-sm font-medium' : isSmall ? 'text-xs' : fieldLabel}>
        {label}
      </label>
      <Select value={value} onValueChange={onValueChange}>
        <SelectTrigger
          id={id(name)}
          className={cn(!isSmall && fieldClassName, isFlat && 'w-40 pointer-coarse:h-11')}>
          <SelectValue placeholder={label} />
        </SelectTrigger>
        <SelectContent>
          {options.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
  const addKeyButton = (
    <Button
      type="button"
      variant="link"
      className={cn(fixButton, isFlat ? flatFixButton : 'ml-11 pointer-coarse:min-h-11')}
      onClick={() => onOpenSettings('byok')}>
      Add your own key to search the web
    </Button>
  );
  const addFirecrawlKeyButton = (
    <Button
      type="button"
      variant="link"
      className={cn(fixButton, isFlat ? flatFixButton : 'ml-11 pointer-coarse:min-h-11')}
      onClick={() => onOpenSettings('tools')}>
      Add a Firecrawl key
    </Button>
  );
  const offersOwnKey = !isByokModelAvailable && !(isDefaults && hasAnyKey);
  const needsFirecrawlKey = usesFirecrawl && !hasFirecrawlKey;

  const canMakeAudio = videoCapabilities?.generateAudio !== false;
  const findPicturesText = 'Shows pictures from the web in replies when you ask for them';
  const pythonText =
    'Works out numbers, reads your files and makes charts and documents, in your browser.';
  const sendsFiles = sendsProjectFiles(profile, projectWithFiles);
  const canSwitchSearch = canSearch && !searchUnavailable;
  // What the flat rows say, and all they can say once a switch or a choice above them changes.
  const searchServices = canPickSearchService && hasFirecrawlKey ? [true, false] : [usesFirecrawl];
  const describeSearch = (isOn: boolean, isFirecrawl: boolean) => {
    const cost = isFirecrawl ? 'Searching uses credits.' : 'The provider may charge.';
    const opensLinks = webAccess.links || isFirecrawl || webAccess.searchOpensLinks;
    // Beside a project's files, the warning below says what happens to links.
    const text =
      sendsFiles || !opensLinks
        ? isFirecrawl
          ? 'Uses your Firecrawl credits.'
          : 'The provider may charge per search.'
        : isOn
          ? `Opens links too. ${isFirecrawl ? 'Uses your Firecrawl credits.' : cost}`
          : `${webAccess.links ? 'Still opens your links.' : "Links aren't opened."} ${cost}`;
    return webAccess.replacesImageTool && !(isFirecrawl && (isOn || sendsFiles))
      ? `${text} Replies that ${isOn ? 'use the web' : 'open a link'} can't make pictures.`
      : text;
  };
  const describeFilesRisk = (isOn: boolean, isFirecrawl: boolean) =>
    (isOn ? describeWebBesideFiles : describeWebHeldBack)(
      webAccess,
      isFirecrawl ? 'firecrawl' : 'built-in'
    );
  const inEveryState = (describe: (isOn: boolean, isFirecrawl: boolean) => string) =>
    searchServices.flatMap((isFirecrawl) => [
      describe(true, isFirecrawl),
      describe(false, isFirecrawl),
    ]);
  const picturesShort = sendsFiles
    ? 'When you ask. Uses your Firecrawl credits.'
    : webAccess.replacesImageTool
      ? 'When you ask, even with search off, unless a link is opened. Uses Firecrawl credits.'
      : 'When you ask, even with search off. Uses Firecrawl credits.';
  const needsPicturesKey =
    imageSearchUnavailable === 'firecrawl-key' ||
    (imageSearchUnavailable === 'web-search' && !hasFirecrawlKey);
  const picturesInEveryState = [
    picturesShort,
    ...(webAccess.replacesImageTool ? [imageSearchUnavailableShort['web-search']] : []),
    ...(sendsFiles ? [imageSearchUnavailableShort['project-files']] : []),
  ];
  const flatPictures = needsPicturesKey
    ? webAccess.replacesImageTool
      ? "Needs your Firecrawl key, and this model's own search off."
      : imageSearchUnavailableShort['firecrawl-key']
    : imageSearchUnavailable
      ? imageSearchUnavailableShort[imageSearchUnavailable]
      : picturesShort;
  const pythonInEveryState = webAccess.replacesImageTool
    ? [`${pythonShort} Not in replies that open a link.`, pythonUnavailableShort['web-search']]
    : [pythonShort];
  const flatPython = pythonUnavailable
    ? pythonUnavailableShort[pythonUnavailable]
    : pythonInEveryState[0];
  const webSearchInfo = [
    ...(searchUnavailable &&
    searchUnavailableShort[searchUnavailable] !== searchUnavailableText[searchUnavailable]
      ? [['On this model', searchUnavailableText[searchUnavailable]] as const]
      : []),
    ...(canSwitchSearch
      ? [
          [
            'What it does',
            usesFirecrawl
              ? 'Searches the web and opens links with Firecrawl.'
              : webAccess.mayLackSources
                ? 'Finds current information.'
                : 'Finds current information and lists its sources.',
          ] as const,
        ]
      : []),
    ...(canSwitchSearch && linksNote ? [['Links', linksNote] as const] : []),
    ...(canSwitchSearch && !usesFirecrawl && webAccess.replacesImageTool
      ? [['Pictures', noPicturesNote] as const]
      : []),
  ];
  // Ollama has no key: its models run on the person's own server.
  const keyBadge = isFlat && isByokModelAvailable && (
    <Badge
      variant="outline"
      className="ml-auto shrink-0 border-transparent bg-primary/[0.07] px-1.5 font-medium text-primary">
      {modelProvider === 'ollama' ? 'Your server' : 'Own key'}
    </Badge>
  );
  const assistantLabel = (
    <label htmlFor={id('profile')} className={fieldLabel}>
      Assistant
    </label>
  );
  const assistantButtons = workspaceReady && (
    <div
      className={cn(
        'flex',
        isFlat ? 'gap-4 pointer-coarse:gap-1' : 'flex-wrap gap-x-4 gap-y-1 px-1'
      )}>
      {assistant && (
        <Button
          type="button"
          variant="link"
          aria-label={isFlat ? `Edit ${assistant.name}` : undefined}
          className={cn(
            'h-auto min-w-0 max-w-full p-0 text-xs font-medium',
            isFlat ? flatLabelButton : 'pointer-coarse:min-h-11'
          )}
          onClick={() => onOpenAssistantForm(assistant.id)}>
          {isFlat ? 'Edit' : <span className="truncate">Edit {assistant.name}</span>}
        </Button>
      )}
      <Button
        type="button"
        variant="link"
        aria-label={isFlat ? 'New assistant' : undefined}
        className={cn(
          'h-auto p-0 text-xs font-medium',
          isFlat ? cn('gap-1 [&_svg]:size-3.5', flatLabelButton) : 'pointer-coarse:min-h-11'
        )}
        onClick={() => onOpenAssistantForm()}>
        {isFlat ? (
          <>
            <PlusIcon aria-hidden="true" />
            New
          </>
        ) : (
          'New assistant'
        )}
      </Button>
    </div>
  );

  return (
    // Two columns when the container is wide enough (the Settings dialog), one in the chat menu.
    <div className="@container">
      <div
        className={cn(
          'grid grid-cols-[minmax(0,1fr)]',
          isFlat ? 'divide-y divide-border/60' : 'gap-4'
        )}>
        {isLocked &&
          (isFlat ? (
            <div className="py-3">
              <VaultLockedNotice />
            </div>
          ) : (
            <VaultLockedNotice />
          ))}
        <SettingsCard
          name="model"
          title={isTextModelSelected ? 'Model & assistant' : 'Model'}
          isFlat={isFlat}
          isTitleHidden
          className={isFlat ? undefined : 'grid gap-5 @md:grid-cols-2 @md:gap-x-4'}>
          <div
            className={cn(
              'grid grid-cols-[minmax(0,1fr)] content-start',
              isFlat ? 'gap-1.5' : 'gap-2'
            )}>
            <label htmlFor={id('model')} className={fieldLabel}>
              Model
            </label>
            <ModelCombobox
              id={id('model')}
              models={models}
              value={model}
              disabled={disabled}
              className={fieldClassName}
              badge={keyBadge}
              onValueChange={onModelChange}
              onAddProviderKey={onAddProviderKey}
              // Not listed while its key is locked: named by its id, as in the composer.
              placeholder={model}
            />
            {modelNotice && <p className="px-1 text-xs text-muted-foreground">{modelNotice}</p>}
          </div>
          {isTextModelSelected && (
            <div
              className={cn(
                'grid grid-cols-[minmax(0,1fr)] content-start [&>p:empty]:absolute',
                isFlat ? 'gap-1.5' : 'gap-2'
              )}>
              {isFlat ? (
                <div className="flex items-center justify-between gap-3">
                  {assistantLabel}
                  {assistantButtons}
                </div>
              ) : (
                assistantLabel
              )}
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
              {!isFlat && assistantButtons}
              <AssistantNoticeText
                className={isFlat ? 'pt-1' : 'px-1'}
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
          {isImageModelSelected &&
            choice({
              name: 'image-size',
              label: 'Image size',
              value: selectedImageSize,
              options: imageSizeConfig.options.map((size) => [size, size]),
              onValueChange: (size) => updateModelConfig({ size }),
            })}
          {isDallE3Selected && (
            <>
              {choice({
                name: 'quality',
                label: 'Quality',
                value:
                  'quality' in modelConfig && typeof modelConfig.quality === 'string'
                    ? modelConfig.quality
                    : 'standard',
                options: [
                  ['standard', 'Standard'],
                  ['hd', 'HD'],
                ],
                onValueChange: (quality) => updateModelConfig({ quality }),
              })}
              {choice({
                name: 'style',
                label: 'Style',
                value:
                  'style' in modelConfig && typeof modelConfig.style === 'string'
                    ? modelConfig.style
                    : 'vivid',
                options: [
                  ['vivid', 'Vivid'],
                  ['natural', 'Natural'],
                ],
                onValueChange: (style) => updateModelConfig({ style }),
              })}
            </>
          )}
        </SettingsCard>

        {isVideoModelSelected && (
          <SettingsCard
            title="Video output"
            isFlat={isFlat}
            description={
              videoPrice ? `This clip: ${videoPrice}.` : 'This model lists no price for this clip.'
            }>
            <div className={isFlat ? 'contents' : 'grid gap-3'}>
              <div className={isFlat ? 'contents' : 'grid grid-cols-2 gap-3'}>
                {choice({
                  name: 'duration',
                  label: 'Duration',
                  value: String(videoSettings.duration),
                  options: durationOptions.map((value) => [String(value), `${value}s`]),
                  onValueChange: (value) => updateModelConfig({ duration: Number(value) }),
                  isSmall: !isFlat,
                })}
                {choice({
                  name: 'resolution',
                  label: 'Resolution',
                  value: videoSettings.resolution,
                  options: resolutionOptions.map((value) => [value, value]),
                  onValueChange: (resolution) => updateModelConfig({ resolution }),
                  isSmall: !isFlat,
                })}
              </div>
              {choice({
                name: 'aspect-ratio',
                label: 'Aspect ratio',
                value: videoSettings.aspectRatio,
                options: aspectRatioOptions.map((value) => [value, value]),
                onValueChange: (aspectRatio) => updateModelConfig({ aspectRatio }),
                isSmall: !isFlat,
              })}
              {isFlat ? (
                toggleRow({
                  name: 'audio',
                  title: 'Generate audio',
                  description: canMakeAudio ? undefined : "This model's clips have no sound.",
                  checked: videoSettings.generateAudio,
                  onCheckedChange: (generateAudio) => updateModelConfig({ generateAudio }),
                  disabled: !canMakeAudio,
                })
              ) : (
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs text-muted-foreground">
                  Generate audio
                  <Switch
                    checked={videoSettings.generateAudio}
                    disabled={!canMakeAudio}
                    onCheckedChange={(generateAudio) => updateModelConfig({ generateAudio })}
                  />
                </label>
              )}
              <label
                className={
                  isFlat
                    ? 'flex items-center justify-between gap-3 text-sm font-medium'
                    : 'grid gap-1 text-xs text-muted-foreground'
                }>
                Seed (optional)
                <Input
                  type="number"
                  min={0}
                  step={1}
                  className={isFlat ? 'w-40 font-normal pointer-coarse:h-11' : undefined}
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
              description={
                isDefaults
                  ? `Applies to ${modelName}. Changing the model resets Temperature and Top P.`
                  : undefined
              }
              isFlat={isFlat}
              info={
                <SettingInfo
                  isFlat
                  label="What Temperature and Top P do"
                  rows={[
                    ['Temperature', 'Lower is more focused, higher is more creative.'],
                    ['Top P', 'Lower keeps to the likeliest words.'],
                    ['Auto', "The assistant's own value, or else the provider's."],
                    ['Changing the model', 'Resets Temperature and Top P.'],
                  ]}
                />
              }
              hasRows>
              {thinkingLevels.length > 0 && (
                <ThinkingLevel
                  levels={thinkingLevels}
                  value={sentReasoning}
                  freeModel={!isByokModelAvailable}
                  unavailable={thinkingUnavailable}
                  offMayBeLowest={modelProvider === 'openrouter'}
                  isFlat={isFlat}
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
                  isInline={isFlat}
                  ignoredReason={
                    ignoredSampling.temperature && ignoredSamplingShort[ignoredSampling.temperature]
                  }
                  onChange={(temperature) => updateModelConfig({ temperature })}
                />
                {!isFlat && temperatureNote && (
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
                  isInline={isFlat}
                  ignoredReason={ignoredSampling.topP && ignoredSamplingShort[ignoredSampling.topP]}
                  onChange={(topP) => updateModelConfig({ topP })}
                />
                {!isFlat && topPNote && <p className="text-xs text-muted-foreground">{topPNote}</p>}
              </div>
              {isByokModelAvailable && (
                <ReplyLimit
                  value={modelConfig.maxTokens}
                  thinking={Boolean(sentReasoning && sentReasoning !== 'none')}
                  maxOutputTokens={maxOutputTokens}
                  isFlat={isFlat}
                  onChange={(maxTokens) => updateModelConfig({ maxTokens })}
                />
              )}
            </SettingsCard>
            <SettingsCard name="earlier-messages" title="Earlier messages" isFlat={isFlat}>
              {toggleRow({
                name: 'preserve-context',
                title: 'Remember the chat',
                description: isFlat
                  ? undefined
                  : 'Replies remember the earlier messages of the chat.',
                checked: conversationContextMode === 'multi-turn',
                onCheckedChange: (checked) =>
                  onChange({ conversationContextMode: checked ? 'multi-turn' : 'single-turn' }),
                info: (
                  <SettingInfo
                    isFlat={isFlat}
                    label="What remembering the chat does"
                    rows={[
                      [
                        'What is sent',
                        'Earlier messages, up to the number chosen below, and on your own key your latest document too.',
                      ],
                      ['Cost', 'Each message uses more tokens.'],
                      ['When off', 'Each message is answered without the earlier ones.'],
                      ...(isFlat
                        ? [
                            [
                              'Free models',
                              `With this on, they always remember the last ${HOSTED_CONTEXT_MESSAGES}. Other models use the number you choose.`,
                            ] as const,
                          ]
                        : []),
                    ]}
                  />
                ),
              })}
              <ContextLength
                open={conversationContextMode === 'multi-turn'}
                value={getContextMessageLimit(contextMessageLimit)}
                onChange={(value) => onChange({ contextMessageLimit: value })}
                freeModel={!isByokModelAvailable}
                isFlat={isFlat}
              />
            </SettingsCard>
            <SettingsCard name="tools" title="Tools" isFlat={isFlat} hasRows>
              <div className="grid gap-2">
                {toggleRow({
                  name: 'web-search',
                  title: 'Web search',
                  description: isFlat
                    ? searchUnavailable
                      ? searchUnavailableShort[searchUnavailable]
                      : describeSearch(isSearchOn, usesFirecrawl)
                    : setsSearchForLater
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
                  otherDescriptions: canSwitchSearch ? inEveryState(describeSearch) : undefined,
                  checked: isSearchOn || (alwaysSearches && !setsSearchForLater),
                  onCheckedChange: setSearch,
                  disabled: !setsSearchForLater && !canSearch && !isSearchOn,
                  info: isFlat && webSearchInfo.length > 0 && (
                    <SettingInfo isFlat label="What web search does" rows={webSearchInfo} />
                  ),
                  icon: GlobeIcon,
                  fix:
                    isFlat &&
                    (offersOwnKey ? addKeyButton : needsFirecrawlKey && addFirecrawlKeyButton),
                })}
                {!isFlat && offersOwnKey && addKeyButton}
                {!isFlat && needsFirecrawlKey && addFirecrawlKeyButton}
                {canSwitchSearch && sendsFiles && (
                  <SteadyText
                    className="-mt-1 ml-7"
                    text={describeFilesRisk(isSearchOn, usesFirecrawl)}
                    others={inEveryState(describeFilesRisk)}
                  />
                )}
                {canPickSearchService && (
                  <div
                    className={cn(
                      'flex items-center justify-between gap-3',
                      isFlat ? 'ml-7' : 'ml-11'
                    )}>
                    <span id={id('search-with')} className="text-xs text-muted-foreground">
                      Search with
                    </span>
                    <Select
                      value={usesFirecrawl && isFirecrawlPicked ? 'firecrawl' : 'built-in'}
                      disabled={isServiceLocked}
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
                        className={cn(
                          isFlat ? 'h-8 w-32 text-xs' : 'h-9 w-36',
                          'pointer-coarse:h-11',
                          fieldClassName
                        )}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="built-in">Built-in</SelectItem>
                        <SelectItem value="firecrawl">Firecrawl</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                {!isFlat && linksNote && <p className={note}>{linksNote}</p>}
                {!isFlat && canSearch && !usesFirecrawl && webAccess.replacesImageTool && (
                  <p className={note}>{noPicturesNote}</p>
                )}
              </div>
              <div className="grid gap-2">
                {toggleRow({
                  name: 'image-search',
                  title: 'Find pictures',
                  description: isFlat
                    ? flatPictures
                    : imageSearchUnavailable
                      ? imageSearchUnavailableText[imageSearchUnavailable]
                      : `${findPicturesText}, also with web search off. Uses your Firecrawl credits.`,
                  otherDescriptions: picturesInEveryState.includes(flatPictures)
                    ? picturesInEveryState
                    : undefined,
                  checked: findsImages,
                  onCheckedChange: (checked) => updateModelConfig(toImageSearchChange(checked)),
                  disabled: Boolean(imageSearchUnavailable),
                  info: isFlat && (
                    <SettingInfo
                      isFlat
                      label="What finding pictures does"
                      rows={[
                        [
                          'What it does',
                          imageSearchUnavailable || sendsFiles
                            ? `${findPicturesText}.`
                            : `${findPicturesText}, also with web search off.`,
                        ],
                        [
                          'What it needs',
                          'A Firecrawl key, and a model on your own key or server.',
                        ],
                      ]}
                    />
                  ),
                  icon: ImagesIcon,
                  fix:
                    isFlat &&
                    needsPicturesKey &&
                    // Web search has it already.
                    !needsFirecrawlKey &&
                    addFirecrawlKeyButton,
                })}
                {!isFlat && imageSearchUnavailable === 'firecrawl-key' && addFirecrawlKeyButton}
                {!isFlat && !imageSearchUnavailable && webAccess.replacesImageTool && (
                  <p className={note}>
                    On this model, replies that open a link can&apos;t find pictures.
                  </p>
                )}
              </div>
              <div>
                {toggleRow({
                  name: 'python',
                  title: 'Run Python',
                  description: isFlat
                    ? flatPython
                    : pythonUnavailable
                      ? pythonUnavailableText[pythonUnavailable]
                      : pythonText,
                  otherDescriptions: pythonInEveryState.includes(flatPython)
                    ? pythonInEveryState
                    : undefined,
                  checked: !pythonUnavailable && modelConfig.pythonTool !== false,
                  onCheckedChange: (checked) => updateModelConfig(toPythonChange(checked)),
                  disabled: Boolean(pythonUnavailable),
                  info: (isFlat || !pythonUnavailable) && (
                    <SettingInfo
                      isFlat={isFlat}
                      label="What Python can do"
                      rows={[
                        ...(isFlat ? [['What it does', pythonText] as const] : []),
                        ...(isFlat && pythonUnavailable === 'free-model'
                          ? [['On free models', pythonUnavailableText['free-model']] as const]
                          : []),
                        ['Files it reads', 'CSV, Excel, JSON, Parquet, Word, PowerPoint and PDF'],
                        ['Libraries', 'NumPy, pandas, SciPy, scikit-learn, statsmodels and SymPy'],
                        [
                          'Where it runs',
                          'In your browser, with no internet access. The first use downloads about 21 MB, and some libraries add more when first used.',
                        ],
                      ]}
                    />
                  ),
                  icon: TerminalIcon,
                })}
                {!isFlat && !pythonUnavailable && webAccess.replacesImageTool && (
                  <p className={cn('mt-2', note)}>
                    On this model, replies that open a link can&apos;t run Python.
                  </p>
                )}
              </div>
            </SettingsCard>
          </>
        )}
        <SettingsCard name="preferences" title="Preferences" isFlat={isFlat} hasRows>
          {IS_SPEECH_SYNTHESIS_SUPPORTED() && isTextModelSelected && (
            <div>
              {toggleRow({
                name: 'speech',
                title: 'Speak results',
                description: isFlat ? 'Reads replies aloud.' : 'Read assistant replies aloud',
                checked: isTextToSpeechEnabled,
                onCheckedChange: (checked) => onChange({ isTextToSpeechEnabled: checked }),
              })}
            </div>
          )}
          <div>
            {toggleRow({
              name: 'usage',
              title: 'Detailed usage',
              description: isFlat
                ? 'Tokens and cost above the chat. Press for details.'
                : "Show what the chat used in a bar above it. Press the bar or a reply's token count for prices and times",
              checked: showDetailedUsage,
              onCheckedChange: (checked) => onChange({ showDetailedUsage: checked }),
            })}
          </div>
        </SettingsCard>
      </div>
    </div>
  );
};

export default ThreadSettingsFields;
