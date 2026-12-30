import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  BrainCircuit,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Clapperboard,
  Eye,
  Film,
  ImageIcon,
  ImagePlus,
  LayoutGrid,
  MessageSquare,
  Paperclip,
  type LucideIcon,
} from 'lucide-react';
import { defaultFilter } from 'cmdk';

import { modelProviderLabels, modelProviders } from 'utils';

import { cn } from '@/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import type { ByokProvider, ProviderKeyStatus } from '@/utils/byok-vault';
import { BrandLogo, findBrandByName } from '@/components/BrandLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface ModelComboboxProps {
  models: readonly ModelOption[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** The trigger's id, so a field label can name it. */
  id?: string;
  className?: string;
  /** Beside the chosen model's name on the default button. */
  badge?: ReactNode;
  // Opens the picker on mount, for a slot the user just added.
  defaultOpen?: boolean;
  /** Controls the picker; leave unset to let it manage its own state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /**
   * Replaces the default button, e.g. a compare pane's model card. It must forward its ref and
   * props (a `Button` or a native `button` does). Always opens the searchable popover or sheet.
   */
  trigger?: ReactElement;
  /** Extra classes for the desktop popover, e.g. a width for a narrow trigger. */
  contentClassName?: string;
  align?: 'start' | 'center' | 'end';
  /**
   * Opens Settings at this provider's key. Enables the rows that offer each provider not yet
   * connected, at the end of the list.
   */
  onAddProviderKey?: (provider: ByokProvider) => void;
  /** Says what picking a model does, when it is more than choosing one. Shown above the list. */
  title?: string;
  /** The one type of model listed, so the search and the key rows are about it even when empty. */
  onlyType?: ModelOption['type'];
  /** Once the picker has closed and left the page. Prevent the event to keep focus where it is. */
  onClosed?: (event: Event) => void;
}

type ModelTab = 'all' | ModelOption['type'];

interface ModelTabOption {
  id: ModelTab;
  label: string;
  noun: string;
  icon: LucideIcon;
}

const modelTabs: readonly ModelTabOption[] = [
  { id: 'all', label: 'All', noun: 'models', icon: LayoutGrid },
  { id: 'text', label: 'Chat', noun: 'chat models', icon: MessageSquare },
  { id: 'image', label: 'Image', noun: 'image models', icon: ImageIcon },
  { id: 'video', label: 'Video', noun: 'video models', icon: Clapperboard },
];

interface KeyOffer {
  provider: ByokProvider;
  /** What the provider's own key adds, by tab. Chat falls back to the All wording. */
  hints: { all: string } & Partial<Record<ModelTab, string>>;
  /** Tabs where the provider has models to offer. */
  types: readonly ModelOption['type'][];
  /** Names people search for, so a search for a model we cannot list still finds its provider. */
  keywords: readonly string[];
}

// Hosted models are listed by name; the rest are offered per provider, because each provider
// lists its own models once its key is added. Nothing here names a model version, so it does
// not go stale when providers ship new models.
const keyOffers: readonly KeyOffer[] = [
  {
    provider: 'google',
    hints: { all: 'All models and Nano Banana', text: 'All models', image: 'Nano Banana' },
    types: ['text', 'image'],
    keywords: ['gemini', 'nano banana', 'imagen'],
  },
  {
    provider: 'openai',
    hints: { all: 'GPT and GPT Image', text: 'GPT models', image: 'GPT Image' },
    types: ['text', 'image'],
    keywords: ['gpt', 'chatgpt', 'o3', 'o4', 'dall-e'],
  },
  {
    provider: 'anthropic',
    hints: { all: 'Claude models' },
    types: ['text'],
    keywords: ['claude', 'opus', 'sonnet', 'haiku', 'fable'],
  },
  {
    provider: 'mistral',
    hints: { all: 'Large, Medium and Codestral' },
    types: ['text'],
    keywords: ['magistral', 'codestral', 'ministral', 'pixtral'],
  },
  {
    provider: 'deepseek',
    hints: { all: 'Chat and reasoning models' },
    types: ['text'],
    keywords: ['reasoner', 'r1'],
  },
  {
    provider: 'openrouter',
    hints: {
      all: 'Hundreds of models, plus video',
      text: 'Hundreds of models',
      image: 'Image models from many labs',
      video: 'Video models from many labs',
    },
    types: ['text', 'image', 'video'],
    keywords: ['llama', 'qwen', 'grok', 'kimi', 'flux', 'veo', 'sora'],
  },
  {
    provider: 'ollama',
    hints: { all: 'Models on your computer' },
    types: ['text'],
    keywords: ['local', 'offline', 'llama', 'gemma', 'qwen'],
  },
];

const keyOfferValue = (provider: ByokProvider) => `Add a ${modelProviderLabels[provider]} key`;
const keyOfferValues = new Set(keyOffers.map(({ provider }) => keyOfferValue(provider)));

// A provider's row answers only a search it plainly contains, not cmdk's loose letter-by-letter
// match, and ranks below any listed model that matches too.
const filterModels: typeof defaultFilter = (value, search, keywords) => {
  const score = defaultFilter(value, search, keywords);
  if (!keyOfferValues.has(value)) return score;
  const query = search.trim().toLowerCase();
  const isPlainMatch = [value, ...(keywords ?? [])].some((text) =>
    text.toLowerCase().includes(query)
  );
  return isPlainMatch ? score / 2 : 0;
};

export const getKeyOffers = (
  tab: ModelTab,
  getStatus: (provider: ByokProvider) => ProviderKeyStatus
) =>
  keyOffers.flatMap((offer) => {
    const status = getStatus(offer.provider);
    if (status === 'ready' || (tab !== 'all' && !offer.types.includes(tab))) return [];
    return [{ ...offer, status }];
  });

const metaBadgeClassName = 'shrink-0 px-1.5 py-0 text-[10px] font-medium text-muted-foreground';

const getOpenRouterParts = (text: string) => {
  const separator = text.indexOf(':');
  if (separator === -1) return { provider: 'OpenRouter', name: text };
  return { provider: text.slice(0, separator).trim(), name: text.slice(separator + 1).trim() };
};

export const getDisplayName = (model: ModelOption) =>
  model.provider === 'openrouter' ? getOpenRouterParts(model.text).name : model.text;

/** What names a model: its provider and its listed text. A Compare column keeps both. */
type ModelIdentity = Pick<ModelOption, 'provider' | 'text'>;

/** Who made a model. OpenRouter names the maker before a colon; other providers make their own. */
const getModelMaker = (model: ModelIdentity) =>
  model.provider === 'openrouter'
    ? getOpenRouterParts(model.text).provider
    : modelProviderLabels[model.provider];

/** The brand whose mark stands for a model's maker, when there is one. */
const getMakerLogo = (model: ModelIdentity) =>
  model.provider === 'openrouter' ? findBrandByName(getModelMaker(model)) : model.provider;

/**
 * A model's mark: its maker's, so a model served through OpenRouter shows who made it, or the
 * provider's when the maker has none here. A model that is no longer listed shows the first letter
 * of `fallback` (its id) instead. Size comes from `className`, text size too for the letter.
 */
export const ModelLogo = ({
  model,
  fallback = '',
  className,
}: {
  model?: ModelIdentity;
  fallback?: string;
  className?: string;
}) =>
  model ? (
    <BrandLogo brand={getMakerLogo(model) ?? model.provider} className={className} />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-muted-foreground',
        className
      )}>
      {fallback.charAt(0).toUpperCase()}
    </span>
  );

/**
 * The serving provider's mark, for beside its name, when it differs from the model's own mark:
 * OpenRouter's under an Anthropic model it serves. Otherwise nothing, so no mark shows twice.
 */
export const ModelRouteLogo = ({
  model,
  className,
}: {
  model: ModelIdentity;
  className?: string;
}) => {
  const makerLogo = getMakerLogo(model);
  if (!makerLogo || makerLogo === model.provider) return null;
  return <BrandLogo brand={model.provider} className={className} />;
};

/** A group's heading, each name beside its mark: "OpenRouter - Anthropic" shows both. */
const GroupHeading = ({ provider, maker }: { provider: ByokProvider; maker?: string }) => {
  const makerLogo = maker ? findBrandByName(maker) : undefined;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <BrandLogo brand={provider} className="size-3.5" />
      <span className={maker ? 'shrink-0' : 'truncate'}>{modelProviderLabels[provider]}</span>
      {maker && (
        <>
          <span>-</span>
          {makerLogo && <BrandLogo brand={makerLogo} className="size-3.5" />}
          <span className="truncate">{maker}</span>
        </>
      )}
    </span>
  );
};

// Input abilities, so a multimodal model reads as one in every tab. Image and video models
// take image input as references, which their discovery also reports as vision.
const getCapabilities = (model: ModelOption) =>
  [
    model.supportsReasoning && { label: 'Thinking', icon: BrainCircuit },
    model.type === 'text' && model.supportsVision && { label: 'Reads images', icon: Eye },
    model.supportsFiles && { label: 'Reads files', icon: Paperclip },
    model.type !== 'text' &&
      model.supportsImageReferences && { label: 'Image references', icon: ImagePlus },
    model.supportsVideoReferences && { label: 'Video references', icon: Film },
  ].filter((capability): capability is { label: string; icon: LucideIcon } => Boolean(capability));

interface ModelGroup {
  label: string;
  provider: ByokProvider;
  /** Who made the group's models, when it is not the provider: OpenRouter serves many makers. */
  maker?: string;
  models: ModelOption[];
}

const getGroups = (models: readonly ModelOption[]) =>
  modelProviders.flatMap((provider): ModelGroup[] => {
    const providerModels = models.filter((model) => model.provider === provider);
    if (!providerModels.length) return [];

    if (provider !== 'openrouter') {
      return [{ label: modelProviderLabels[provider], provider, models: providerModels }];
    }

    const nested = new Map<string, ModelOption[]>();
    providerModels.forEach((model) => {
      const maker = getModelMaker(model);
      nested.set(maker, [...(nested.get(maker) || []), model]);
    });

    return [...nested.entries()].map(([nestedMaker, nestedModels]) => {
      // OpenRouter's own models, such as its free router, are not named twice.
      const maker = findBrandByName(nestedMaker) === provider ? undefined : nestedMaker;
      return {
        label: maker
          ? `${modelProviderLabels[provider]} - ${maker}`
          : modelProviderLabels[provider],
        provider,
        maker,
        models: nestedModels,
      };
    });
  });

export const ModelRow = ({
  model,
  showType,
  isFree,
}: {
  model: ModelOption;
  showType: boolean;
  /** Runs on the shared server: free, within the limits it shares with everyone. */
  isFree: boolean;
}) => {
  if (model.disabledReason) {
    return (
      <span className="flex w-full min-w-0 max-w-full items-center gap-2">
        <span className="min-w-0 flex-1 line-clamp-2 whitespace-normal break-words leading-snug opacity-50">
          {getDisplayName(model)}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{model.disabledReason}</span>
      </span>
    );
  }

  const capabilities = getCapabilities(model);
  const capabilityLabel = capabilities.map(({ label }) => label).join(', ');
  const typeLabel =
    showType && model.type !== 'text'
      ? modelTabs.find(({ id }) => id === model.type)?.label
      : undefined;

  return (
    <span className="flex w-full min-w-0 max-w-full items-center gap-2">
      <span className="min-w-0 flex-1 line-clamp-2 whitespace-normal break-words leading-snug">
        {getDisplayName(model)}
      </span>
      {capabilities.length > 0 && (
        <>
          <span
            aria-hidden="true"
            title={capabilityLabel}
            className="flex shrink-0 items-center gap-1 text-muted-foreground">
            {capabilities.map(({ label, icon: Icon }) => (
              <Icon key={label} className="size-3.5!" />
            ))}
          </span>
          <span className="sr-only">{capabilityLabel}</span>
        </>
      )}
      {model.note && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{model.note}</span>
      )}
      {typeLabel && (
        <Badge variant="outline" className={metaBadgeClassName}>
          {typeLabel}
        </Badge>
      )}
      {model.isDiscovered && (
        <Badge variant="outline" className={metaBadgeClassName}>
          Your key
        </Badge>
      )}
      {/* Where the model runs, like BYOK. The limits are explained when one is reached. */}
      {isFree && (
        <Badge
          variant="outline"
          className={metaBadgeClassName}
          title="Free on our shared server, with daily limits. Add your own key for full access.">
          Free
          <span className="sr-only"> on our shared server, with daily limits</span>
        </Badge>
      )}
      {model.isExperimental && <Badge variant="outline">Experimental</Badge>}
    </span>
  );
};

/** A checkbox drawn inside a list row; the row carries the checked state for assistive tech. */
const CheckboxMark = ({ checked }: { checked: boolean }) => (
  <span
    aria-hidden="true"
    data-checked={checked || undefined}
    className="group/check flex size-4 shrink-0 items-center justify-center rounded-[5px] border border-muted-foreground/45 text-primary-foreground transition-[background-color,border-color] duration-150 ease-[var(--ease-out)] data-checked:border-primary data-checked:bg-primary motion-reduce:transition-none">
    <Check
      strokeWidth={3}
      className="size-3! scale-75 opacity-0 transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-data-checked/check:scale-100 group-data-checked/check:opacity-100 motion-reduce:transition-none"
    />
  </span>
);

/**
 * A hosted model runs on the user's own key once they add that provider's, so it is only free, and
 * limited, without one.
 */
export const isFreeModel = (
  model: ModelOption,
  getKeyStatus: (provider: ByokProvider) => ProviderKeyStatus
) => !model.isDiscovered && getKeyStatus(model.provider) !== 'ready';

const ModelOptionContent = ({
  models,
  onSelect,
  selectedValue,
  selectedValues,
  command = false,
  showType = false,
}: {
  models: readonly ModelOption[];
  onSelect?: (value: string) => void;
  selectedValue?: string;
  /** Turns the rows into checkboxes, for picking several models. */
  selectedValues?: ReadonlySet<string>;
  command?: boolean;
  showType?: boolean;
}) => {
  const getKeyStatus = useProviderKeyStatus();
  return getGroups(models).map(({ label, provider, maker, models: groupedModels }) =>
    command ? (
      <CommandGroup
        key={label}
        heading={<GroupHeading provider={provider} maker={maker} />}
        className="[&_[cmdk-group-heading]]:mx-1 [&_[cmdk-group-heading]]:max-w-[calc(100vw-2rem)] [&_[cmdk-group-heading]]:truncate [&_[cmdk-group-heading]]:rounded-md [&_[cmdk-group-heading]]:bg-muted/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-foreground">
        {groupedModels.map((model) => (
          <CommandItem
            key={model.name}
            value={`${label} ${model.text}`}
            disabled={model.disabled}
            aria-checked={selectedValues ? selectedValues.has(model.name) : undefined}
            // The reason stays readable; only the name fades.
            className={cn('min-w-0', model.disabledReason && 'data-[disabled=true]:opacity-100')}
            onSelect={() => onSelect?.(model.name)}>
            {selectedValues ? (
              <CheckboxMark checked={selectedValues.has(model.name)} />
            ) : (
              <Check className={cn('opacity-0', model.name === selectedValue && 'opacity-100')} />
            )}
            <ModelRow model={model} showType={showType} isFree={isFreeModel(model, getKeyStatus)} />
          </CommandItem>
        ))}
      </CommandGroup>
    ) : (
      <SelectGroup key={label}>
        <SelectLabel className="mx-1 my-1 block max-w-[calc(100vw-2rem)] truncate rounded-md bg-muted/60 px-2 py-1.5 text-xs font-semibold text-foreground">
          <GroupHeading provider={provider} maker={maker} />
        </SelectLabel>
        {groupedModels.map((model) => (
          <SelectItem
            key={model.name}
            value={model.name}
            disabled={model.disabled}
            className="min-w-0">
            <ModelRow model={model} showType={showType} isFree={isFreeModel(model, getKeyStatus)} />
          </SelectItem>
        ))}
      </SelectGroup>
    )
  );
};

const ModelTypeTabs = ({
  value,
  onValueChange,
  idPrefix,
}: {
  value: ModelTab;
  onValueChange: (tab: ModelTab) => void;
  idPrefix: string;
}) => {
  const tabRefs = useRef<Partial<Record<ModelTab, HTMLButtonElement | null>>>({});
  const selectedIndex = modelTabs.findIndex(({ id }) => id === value);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // cmdk drives its list from Enter, Home, and End on the root; keys pressed on a tab stay here.
    event.stopPropagation();
    const nextIndex = (
      {
        ArrowLeft: selectedIndex - 1,
        ArrowRight: selectedIndex + 1,
        Home: 0,
        End: modelTabs.length - 1,
      } as Partial<Record<string, number>>
    )[event.key];
    if (nextIndex === undefined) return;

    event.preventDefault();
    const nextTab = modelTabs[(nextIndex + modelTabs.length) % modelTabs.length];
    onValueChange(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Model type"
      className="relative grid grid-cols-4 rounded-full bg-muted p-0.5"
      onKeyDown={handleKeyDown}>
      {/* Equal segments let the thumb slide by its own width, like a native segmented control. */}
      <span
        aria-hidden="true"
        className="absolute inset-y-0.5 left-0.5 w-[calc((100%-0.25rem)/4)] rounded-full bg-background shadow-sm transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none dark:bg-accent"
        style={{ transform: `translateX(${selectedIndex * 100}%)` }}
      />
      {modelTabs.map(({ id, label }) => {
        const isSelected = id === value;
        return (
          <Button
            key={id}
            ref={(element) => {
              tabRefs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${id}`}
            aria-selected={isSelected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={isSelected ? 0 : -1}
            variant="ghost"
            size="sm"
            className={cn(
              'relative h-7 rounded-full px-2 text-xs text-muted-foreground hover:bg-transparent hover:text-foreground pointer-coarse:h-9',
              isSelected && 'text-foreground dark:text-accent-foreground'
            )}
            onClick={() => onValueChange(id)}>
            {label}
          </Button>
        );
      })}
    </div>
  );
};

const EmptyModelTab = ({ tab }: { tab: ModelTabOption }) => {
  const Icon = tab.icon;
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-medium">No {tab.noun} yet</p>
    </div>
  );
};

/**
 * One row per provider not connected yet. It reads like a model row, quieter, and opens Settings
 * at that provider's key, so the next step is pasting it.
 */
export const KeyOfferGroup = ({
  offers,
  tab,
  heading,
  rowClassName,
  onAddProviderKey,
}: {
  offers: ReturnType<typeof getKeyOffers>;
  tab: ModelTab;
  heading: string;
  rowClassName?: string;
  onAddProviderKey: (provider: ByokProvider) => void;
}) => (
  <CommandGroup
    heading={heading}
    className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1">
    {offers.map(({ provider, hints, keywords, status }) => {
      const label = modelProviderLabels[provider];
      const hint = hints[tab] ?? hints.all;
      return (
        <CommandItem
          key={provider}
          value={keyOfferValue(provider)}
          keywords={[label, ...keywords]}
          className={cn('group/offer min-w-0', rowClassName)}
          onSelect={() => onAddProviderKey(provider)}>
          <BrandLogo brand={provider} />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="shrink-0">{label}</span>
            <span className="min-w-0 truncate text-xs text-muted-foreground">{hint}</span>
          </span>
          {/* The heading already says these rows add a key, so only a saved key that is still
              locked names its different step. */}
          <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground transition-[color] duration-150 ease-[ease] group-data-[selected=true]/offer:text-foreground">
            {status === 'locked' && 'Unlock'}
            <ChevronRight aria-hidden="true" className="size-3.5!" />
          </span>
          {status !== 'locked' && (
            <span className="sr-only">
              , {provider === 'ollama' ? 'connect your server' : 'add your key'}
            </span>
          )}
        </CommandItem>
      );
    })}
  </CommandGroup>
);

const ModelPickerPanel = ({
  models,
  value,
  selectedValues,
  showTabs,
  initialTab = 'all',
  onSelect,
  onAddProviderKey,
  className,
  listClassName,
}: {
  models: readonly ModelOption[];
  value?: string;
  selectedValues?: ReadonlySet<string>;
  showTabs: boolean;
  initialTab?: ModelTab;
  onSelect: (value: string) => void;
  onAddProviderKey?: (provider: ByokProvider) => void;
  className?: string;
  listClassName?: string;
}) => {
  // Mounted with the popover or sheet, so every open starts afresh with an empty search.
  const [tab, setTab] = useState<ModelTab>(initialTab);
  const idPrefix = useId();
  const getKeyStatus = useProviderKeyStatus();
  const activeTab = modelTabs.find(({ id }) => id === tab) ?? modelTabs[0];
  const tabModels = tab === 'all' ? models : models.filter(({ type }) => type === tab);
  const offers = onAddProviderKey ? getKeyOffers(tab, getKeyStatus) : [];

  return (
    <Command filter={filterModels} className={cn('min-h-0 min-w-0 flex-1', className)}>
      <CommandInput className="min-w-0" placeholder={`Search ${activeTab.noun}...`} />
      {showTabs && (
        <div className="border-b px-2 py-2">
          <ModelTypeTabs value={tab} onValueChange={setTab} idPrefix={idPrefix} />
        </div>
      )}
      <div
        id={`${idPrefix}-panel`}
        role={showTabs ? 'tabpanel' : undefined}
        aria-labelledby={showTabs ? `${idPrefix}-tab-${tab}` : undefined}
        className="flex min-h-0 min-w-0 flex-1 flex-col">
        {tabModels.length > 0 || offers.length > 0 ? (
          <CommandList
            className={cn(
              'min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y',
              listClassName
            )}
            onTouchMoveCapture={(event) => event.stopPropagation()}
            onWheelCapture={(event) => event.stopPropagation()}>
            <CommandEmpty>No {activeTab.noun} found.</CommandEmpty>
            <ModelOptionContent
              models={tabModels}
              command
              showType={showTabs && tab === 'all'}
              selectedValue={value}
              selectedValues={selectedValues}
              onSelect={onSelect}
            />
            {onAddProviderKey && offers.length > 0 && (
              <>
                {tabModels.length > 0 && <CommandSeparator className="mx-0 my-1" />}
                <KeyOfferGroup
                  offers={offers}
                  tab={tab}
                  heading={
                    tabModels.length > 0
                      ? 'More with your own key'
                      : `Add a key for ${activeTab.noun}`
                  }
                  onAddProviderKey={onAddProviderKey}
                />
              </>
            )}
          </CommandList>
        ) : (
          <EmptyModelTab tab={activeTab} />
        )}
      </div>
    </Command>
  );
};

// A rounded search field and taller rows suit touch, like a native sheet.
const sheetPanelClassName =
  'bg-background [&_[cmdk-input-wrapper]]:mx-2 [&_[cmdk-input-wrapper]]:rounded-xl [&_[cmdk-input-wrapper]]:border-b-0 [&_[cmdk-input-wrapper]]:bg-muted [&_[cmdk-item]]:py-2.5';

interface PickerShellProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactElement;
  title: string;
  description: string;
  /** Beside the title in its header row. */
  aside?: ReactNode;
  /** Gives the popover the sheet's title row; otherwise the title only names the popover. */
  showTitle?: boolean;
  align: 'start' | 'center' | 'end';
  popoverClassName?: string;
  onClosed?: (event: Event) => void;
  /** The picker itself, told whether it sits in the phone sheet. */
  children: (isSheet: boolean) => ReactNode;
}

/**
 * A key row's action: a saved key that is locked unlocks in place, and a missing one goes to
 * `onAddProviderKey`. Closes the picker first either way.
 */
export const useKeyOfferSelect = (
  onAddProviderKey: ((provider: ByokProvider) => void) | undefined,
  close: () => void
) => {
  const getKeyStatus = useProviderKeyStatus();
  const { requestUnlock } = useVaultUnlock();
  return (
    onAddProviderKey &&
    ((provider: ByokProvider) => {
      close();
      if (getKeyStatus(provider) === 'locked') void requestUnlock();
      else onAddProviderKey(provider);
    })
  );
};

/** Where a model picker opens: a bottom sheet on phones, a popover on its trigger elsewhere. */
const PickerShell = ({
  open,
  onOpenChange,
  trigger,
  title,
  description,
  aside,
  showTitle = false,
  align,
  popoverClassName,
  onClosed,
  children,
}: PickerShellProps) => {
  const [isNestedSheet, setIsNestedSheet] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const isMobile = useIsMobile();

  // On top of another vaul drawer (Settings on phones), closing this sheet must leave the
  // parent's iOS body lock in place. Checked on every open, including one on mount.
  useLayoutEffect(() => {
    if (open) setIsNestedSheet(Boolean(triggerRef.current?.closest('[data-vaul-drawer]')));
  }, [open]);

  if (isMobile) {
    return (
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        nested={isNestedSheet}
        shouldScaleBackground={false}>
        <DrawerTrigger asChild ref={triggerRef}>
          {trigger}
        </DrawerTrigger>
        <DrawerContent
          data-model-combobox-popover
          onCloseAutoFocus={onClosed}
          className="h-[min(85dvh,40rem)] rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
          <DrawerHeader className="flex items-center gap-2 px-4 pt-3 pb-2 text-left">
            <DrawerTitle className="min-w-0 flex-1 text-base">{title}</DrawerTitle>
            {aside}
            <DrawerDescription className="sr-only">{description}</DrawerDescription>
          </DrawerHeader>
          {children(true)}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange} modal={false}>
      <PopoverTrigger asChild ref={triggerRef}>
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        aria-label={showTitle ? undefined : title}
        aria-labelledby={showTitle ? titleId : undefined}
        className={cn(
          'z-[60] box-border flex w-[--radix-popover-trigger-width] max-w-[calc(100vw-1rem)] min-w-0 flex-col overflow-hidden p-0',
          popoverClassName
        )}
        data-vaul-no-drag
        data-model-combobox-popover
        onCloseAutoFocus={onClosed}
        collisionPadding={8}
        align={align}>
        {showTitle && (
          <div className="flex min-w-0 shrink-0 items-center gap-2 border-b px-3 py-2.5">
            <h2
              id={titleId}
              className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">
              {title}
            </h2>
            {aside}
          </div>
        )}
        {children(false)}
      </PopoverContent>
    </Popover>
  );
};

export const ModelCombobox = ({
  models,
  value,
  onValueChange,
  placeholder = 'Model',
  disabled,
  id,
  className,
  badge,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  trigger: customTrigger,
  contentClassName,
  align = 'start',
  onAddProviderKey,
  title,
  onlyType,
  onClosed,
}: ModelComboboxProps) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const getKeyStatus = useProviderKeyStatus();
  // Tabs only help when the list mixes chat, image, and video models.
  const showTabs = new Set(models.map(({ type }) => type)).size > 1;
  const selectedModel = models.find((model) => model.name === value);
  const hasKeyOffers = Boolean(onAddProviderKey) && getKeyOffers('all', getKeyStatus).length > 0;

  // A short single-type list uses a plain select, unless the caller supplies its own trigger or
  // the list ends with providers to connect, which only the searchable picker shows.
  if (!showTabs && models.length <= 10 && !customTrigger && !isControlled && !hasKeyOffers) {
    return (
      <Select
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        defaultOpen={defaultOpen}>
        <SelectTrigger id={id} className={cn('min-w-0', className)}>
          {/* The trigger shows the model name only; the options keep the capability hints. */}
          <SelectValue placeholder={placeholder}>
            {selectedModel && (
              <span className="flex min-w-0 items-center gap-2">
                <ModelLogo model={selectedModel} />
                <span className="truncate">{getDisplayName(selectedModel)}</span>
              </span>
            )}
          </SelectValue>
          {badge}
        </SelectTrigger>
        <SelectContent className="w-[--radix-select-trigger-width] max-w-[calc(100vw-1rem)] min-w-0">
          <ModelOptionContent models={models} />
        </SelectContent>
      </Select>
    );
  }

  const selectModel = (nextValue: string) => {
    onValueChange(nextValue);
    setOpen(false);
  };
  const addProviderKey = useKeyOfferSelect(onAddProviderKey, () => setOpen(false));
  const trigger = customTrigger ?? (
    <Button
      id={id}
      variant="outline"
      role="combobox"
      disabled={disabled}
      className={cn('w-full justify-between font-normal', className)}>
      <span className="flex min-w-0 items-center gap-2">
        {selectedModel && <ModelLogo model={selectedModel} />}
        <span className="truncate">
          {selectedModel ? getDisplayName(selectedModel) : placeholder}
        </span>
      </span>
      {badge}
      <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
    </Button>
  );

  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      title={title ?? 'Choose a model'}
      showTitle={Boolean(title)}
      onClosed={onClosed}
      description="Search models, or filter them by what they create."
      align={align}
      popoverClassName={cn(
        // A fixed height keeps the popover still while switching tabs.
        showTabs
          ? 'h-[min(70dvh,32rem,var(--radix-popover-content-available-height))] min-w-72'
          : 'max-h-[min(70dvh,32rem,var(--radix-popover-content-available-height))]',
        contentClassName
      )}>
      {(isSheet) => (
        <ModelPickerPanel
          models={models}
          value={value}
          showTabs={showTabs}
          initialTab={onlyType}
          onSelect={selectModel}
          onAddProviderKey={addProviderKey}
          className={
            isSheet
              ? sheetPanelClassName
              : showTabs
                ? '[&_[cmdk-input-wrapper]]:border-b-0'
                : undefined
          }
          listClassName={
            isSheet || showTabs
              ? 'max-h-none'
              : 'max-h-[min(70dvh,32rem,var(--radix-popover-content-available-height))]'
          }
        />
      )}
    </PickerShell>
  );
};

interface ModelMultiPickerProps {
  models: readonly ModelOption[];
  /** The picked models, by name. */
  values: ReadonlySet<string>;
  /** Called with a model's name each time its row is ticked or unticked. */
  onToggle: (value: string) => void;
  /** Opens the picker. It must forward its ref and props (a `Button` does). */
  trigger: ReactElement;
  title: string;
  description: string;
  /** Beside the title, such as how many models are picked. */
  summary?: ReactNode;
  /** Beside the Done button: a limit just reached, or a note about the picks. */
  status?: ReactNode;
  onOpenChange?: (open: boolean) => void;
  /**
   * Keeps the picker shut, and shuts it if it becomes disabled while open. The trigger stays
   * pressable, so the caller can say why.
   */
  disabled?: boolean;
  align?: 'start' | 'center' | 'end';
  onAddProviderKey?: (provider: ByokProvider) => void;
}

/**
 * Picks several models from the same list as `ModelCombobox`, one checkbox per row. It stays
 * open and every row stays in place while models are ticked, so the caller applies each toggle
 * at once and explains any it refuses in `status`.
 */
export const ModelMultiPicker = ({
  models,
  values,
  onToggle,
  trigger,
  title,
  description,
  summary,
  status,
  onOpenChange,
  disabled = false,
  align = 'start',
  onAddProviderKey,
}: ModelMultiPickerProps) => {
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    if (next && disabled) return;
    setOpen(next);
    onOpenChange?.(next);
  };
  // The desktop popover is not modal, so a run can start beside it; picks must not change then.
  const close = useEffectEvent(() => changeOpen(false));
  useEffect(() => {
    if (disabled && open) close();
  }, [disabled, open]);
  const showTabs = new Set(models.map(({ type }) => type)).size > 1;
  const addProviderKey = useKeyOfferSelect(onAddProviderKey, () => changeOpen(false));

  return (
    <PickerShell
      open={open}
      onOpenChange={changeOpen}
      trigger={trigger}
      title={title}
      description={description}
      aside={summary}
      showTitle
      align={align}
      popoverClassName="h-[min(70dvh,34rem,var(--radix-popover-content-available-height))] w-80">
      {(isSheet) => (
        <>
          <ModelPickerPanel
            models={models}
            selectedValues={values}
            showTabs={showTabs}
            onSelect={onToggle}
            onAddProviderKey={addProviderKey}
            className={
              isSheet
                ? sheetPanelClassName
                : showTabs
                  ? '[&_[cmdk-input-wrapper]]:border-b-0'
                  : undefined
            }
            listClassName="max-h-none"
          />
          <div className="flex min-w-0 shrink-0 items-center gap-3 border-t px-3 py-2">
            <div className="min-w-0 flex-1 text-xs text-muted-foreground">{status}</div>
            <Button
              type="button"
              size="sm"
              className="h-9 shrink-0 rounded-full px-4"
              onClick={() => changeOpen(false)}>
              Done
            </Button>
          </div>
        </>
      )}
    </PickerShell>
  );
};
