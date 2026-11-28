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
  KeyRound,
  LayoutGrid,
  MessageSquare,
  Paperclip,
  type LucideIcon,
} from 'lucide-react';

import { modelProviderLabels, modelProviders } from 'utils';

import { cn } from '@/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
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
  className?: string;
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
  // Opens the BYOK key settings; enables the unlock hints for locked and empty categories.
  onAddProviderKey?: () => void;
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

const metaBadgeClassName = 'shrink-0 px-1.5 py-0 text-[10px] font-medium text-muted-foreground';

const getOpenRouterParts = (text: string) => {
  const separator = text.indexOf(':');
  if (separator === -1) return { provider: 'OpenRouter', name: text };
  return { provider: text.slice(0, separator).trim(), name: text.slice(separator + 1).trim() };
};

export const getDisplayName = (model: ModelOption) =>
  model.provider === 'openrouter' ? getOpenRouterParts(model.text).name : model.text;

/** One letter for a model's avatar: its maker, so models served through OpenRouter differ. */
export const getModelInitial = (model: ModelOption) =>
  (model.provider === 'openrouter'
    ? getOpenRouterParts(model.text).provider
    : modelProviderLabels[model.provider]
  )
    .charAt(0)
    .toUpperCase();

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

const getGroups = (models: readonly ModelOption[]) =>
  modelProviders.flatMap((provider) => {
    const providerModels = models.filter((model) => model.provider === provider);
    if (!providerModels.length) return [];

    if (provider !== 'openrouter') {
      return [{ label: modelProviderLabels[provider], models: providerModels }];
    }

    const nested = new Map<string, ModelOption[]>();
    providerModels.forEach((model) => {
      const nestedProvider = getOpenRouterParts(model.text).provider;
      nested.set(nestedProvider, [...(nested.get(nestedProvider) || []), model]);
    });

    return [...nested.entries()].map(([nestedProvider, nestedModels]) => ({
      label: `${modelProviderLabels[provider]} - ${nestedProvider}`,
      models: nestedModels,
    }));
  });

const ModelRow = ({ model, showType }: { model: ModelOption; showType: boolean }) => {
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
      {typeLabel && (
        <Badge variant="outline" className={metaBadgeClassName}>
          {typeLabel}
        </Badge>
      )}
      {model.isDiscovered && (
        <Badge variant="outline" className={metaBadgeClassName}>
          BYOK
        </Badge>
      )}
      {model.isSpecial && <Badge variant="outline">Special</Badge>}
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
}) =>
  getGroups(models).map(({ label, models: groupedModels }) =>
    command ? (
      <CommandGroup
        key={label}
        heading={label}
        className="[&_[cmdk-group-heading]]:mx-1 [&_[cmdk-group-heading]]:max-w-[calc(100vw-2rem)] [&_[cmdk-group-heading]]:truncate [&_[cmdk-group-heading]]:rounded-md [&_[cmdk-group-heading]]:bg-muted/60 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-foreground">
        {groupedModels.map((model) => (
          <CommandItem
            key={model.name}
            value={`${label} ${model.text}`}
            disabled={model.disabled}
            aria-checked={selectedValues ? selectedValues.has(model.name) : undefined}
            className="min-w-0"
            onSelect={() => onSelect?.(model.name)}>
            {selectedValues ? (
              <CheckboxMark checked={selectedValues.has(model.name)} />
            ) : (
              <Check className={cn('opacity-0', model.name === selectedValue && 'opacity-100')} />
            )}
            <ModelRow model={model} showType={showType} />
          </CommandItem>
        ))}
      </CommandGroup>
    ) : (
      <SelectGroup key={label}>
        <SelectLabel className="mx-1 my-1 block max-w-[calc(100vw-2rem)] truncate rounded-md bg-muted/60 px-2 py-1.5 text-xs font-semibold text-foreground">
          {label}
        </SelectLabel>
        {groupedModels.map((model) => (
          <SelectItem
            key={model.name}
            value={model.name}
            disabled={model.disabled}
            className="min-w-0">
            <ModelRow model={model} showType={showType} />
          </SelectItem>
        ))}
      </SelectGroup>
    )
  );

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

const EmptyModelTab = ({
  tab,
  onAddProviderKey,
}: {
  tab: ModelTabOption;
  onAddProviderKey?: () => void;
}) => {
  const Icon = tab.icon;
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <div className="grid gap-1">
        <p className="text-sm font-medium">No {tab.noun} yet</p>
        {onAddProviderKey && (
          <p className="text-balance text-xs text-muted-foreground">
            Add your own provider key to unlock {tab.noun}.
          </p>
        )}
      </div>
      {onAddProviderKey && (
        <Button type="button" size="sm" className="rounded-full" onClick={onAddProviderKey}>
          <KeyRound />
          Add API key
        </Button>
      )}
    </div>
  );
};

const ModelPickerPanel = ({
  models,
  value,
  selectedValues,
  showTabs,
  onSelect,
  onAddProviderKey,
  className,
  listClassName,
}: {
  models: readonly ModelOption[];
  value?: string;
  selectedValues?: ReadonlySet<string>;
  showTabs: boolean;
  onSelect: (value: string) => void;
  onAddProviderKey?: () => void;
  className?: string;
  listClassName?: string;
}) => {
  // Mounted with the popover or sheet, so every open starts on All with an empty search.
  const [tab, setTab] = useState<ModelTab>('all');
  const idPrefix = useId();
  const activeTab = modelTabs.find(({ id }) => id === tab) ?? modelTabs[0];
  const tabModels = tab === 'all' ? models : models.filter(({ type }) => type === tab);
  const hasLockedModels = tabModels.some(({ disabled }) => disabled);

  return (
    <Command className={cn('min-h-0 min-w-0 flex-1', className)}>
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
        {tabModels.length > 0 ? (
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
          </CommandList>
        ) : (
          <EmptyModelTab tab={activeTab} onAddProviderKey={onAddProviderKey} />
        )}
      </div>
      {onAddProviderKey && hasLockedModels && (
        <Button
          type="button"
          variant="ghost"
          className="h-auto w-full shrink-0 justify-start gap-2 rounded-none border-t bg-primary/[0.04] px-3 py-2.5 text-xs font-medium text-primary hover:bg-primary/10 hover:text-primary active:scale-100"
          onClick={onAddProviderKey}>
          <KeyRound />
          {/* No count: a key also discovers models that are not listed yet, so any number
              shown here would undersell it. */}
          <span className="min-w-0 flex-1 truncate text-left">
            Unlock more models with your own key
          </span>
          <ChevronRight className="opacity-70" />
        </Button>
      )}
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
  /** The picker itself, told whether it sits in the phone sheet. */
  children: (isSheet: boolean) => ReactNode;
}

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
  className,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  trigger: customTrigger,
  contentClassName,
  align = 'start',
  onAddProviderKey,
}: ModelComboboxProps) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  // Tabs only help when the list mixes chat, image, and video models.
  const showTabs = new Set(models.map(({ type }) => type)).size > 1;
  const selectedModel = models.find((model) => model.name === value);

  // A short single-type list uses a plain select, unless the caller supplies its own trigger.
  if (!showTabs && models.length <= 10 && !customTrigger && !isControlled) {
    return (
      <Select
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        defaultOpen={defaultOpen}>
        <SelectTrigger className={cn('min-w-0', className)}>
          {/* The trigger shows the model name only; the options keep the capability hints. */}
          <SelectValue placeholder={placeholder}>
            {selectedModel && getDisplayName(selectedModel)}
          </SelectValue>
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
  const addProviderKey =
    onAddProviderKey &&
    (() => {
      setOpen(false);
      onAddProviderKey();
    });
  const trigger = customTrigger ?? (
    <Button
      variant="outline"
      role="combobox"
      disabled={disabled}
      className={cn('w-full justify-between font-normal', className)}>
      <span className="truncate">
        {selectedModel ? getDisplayName(selectedModel) : placeholder}
      </span>
      <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
    </Button>
  );

  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      title="Choose a model"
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
  onAddProviderKey?: () => void;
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
  const addProviderKey =
    onAddProviderKey &&
    (() => {
      changeOpen(false);
      onAddProviderKey();
    });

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
