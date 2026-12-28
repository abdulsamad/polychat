import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import type { Editor } from '@tiptap/react';
import {
  BoxIcon,
  CheckIcon,
  GlobeIcon,
  GlobeOffIcon,
  PlusIcon,
  TerminalIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { modelProviderLabels } from 'utils';

import { byokProviderRequestAtom, selectThreadModelAtom, threadAtom } from '@/store';
import { cn } from '@/utils';
import { canHighlight } from '@/utils/landing-mark';
import { matchesWords } from '@/utils/match-words';
import { readFirstLine } from '@/utils/typed-slash';
import { matchModels, type SlashCommandId, type SlashInput } from '@/utils/slash-commands';
import type { ByokProvider } from '@/utils/byok-vault';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { fixLabels, useChatTools, useToolFix } from '@/hooks/useChatTools';
import { useNewChat } from '@/hooks/useNewChat';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import {
  getDisplayName,
  getKeyOffers,
  isFreeModel,
  KeyOfferGroup,
  ModelLogo,
  ModelRow,
  useKeyOfferSelect,
} from '@/components/ModelCombobox';
import type { SlashMenuKeys } from '@/components/Input/SlashCommands';
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command';

const MAX_MODELS = 50;

const commandIcons: Record<SlashCommandId, LucideIcon> = {
  model: BoxIcon,
  search: GlobeIcon,
  python: TerminalIcon,
  new: PlusIcon,
};

const toolNames = { search: 'Web search', python: 'Python' };

const row = 'min-h-9 min-w-0 rounded-lg pointer-coarse:min-h-11';

const WAITING = 'Loading your models...';
const NO_MODEL = 'No model by that name. Enter sends this as text.';
const NOT_LOADED = "Some of your models couldn't be loaded. Enter sends this as text.";

/** Said once typing pauses, or a screen reader would count the rows of every letter. */
const SAY_AFTER_MS = 600;

const COMMAND_HIGHLIGHT = 'slash-command';

/**
 * Colors the command's name in the message while Enter would run it. Only painted, never put in the
 * text, which would go into the draft and could disturb an input method.
 */
const useCommandColor = (editor: Editor, isCommand: boolean) => {
  useLayoutEffect(() => {
    if (!isCommand || !canHighlight()) return;
    const paint = () => {
      CSS.highlights.delete(COMMAND_HIGHLIGHT);
      if (editor.isDestroyed) return;
      const [name] = /^\/[a-z]*/i.exec(readFirstLine(editor.state.doc)?.line ?? '') ?? [];
      if (!name) return;
      const start = editor.view.domAtPos(1);
      const end = editor.view.domAtPos(1 + name.length);
      const range = new Range();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      CSS.highlights.set(COMMAND_HIGHLIGHT, new Highlight(range));
    };
    paint();
    // The editor can draw its text anew with any change.
    editor.on('transaction', paint);
    return () => {
      editor.off('transaction', paint);
      CSS.highlights.delete(COMMAND_HIGHLIGHT);
    };
  }, [editor, isCommand]);
};

interface SlashMenuProps {
  editor: Editor;
  input: SlashInput;
  models: readonly ModelOption[];
  /** More models are on their way, so what isn't here yet may still come. */
  isListing: boolean;
  /** Some never came. */
  isListIncomplete: boolean;
  selectedModel?: ModelOption;
  keysRef: RefObject<SlashMenuKeys | null>;
  /** What a screen reader is told as the rows change. */
  onStatus: (status: string) => void;
}

const SlashMenu = ({
  editor,
  input,
  models,
  isListing,
  isListIncomplete,
  selectedModel,
  keysRef,
  onStatus,
}: SlashMenuProps) => {
  const [value, setValue] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const thread = useAtomValue(threadAtom);
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const getKeyStatus = useProviderKeyStatus();
  const { openSettings } = useSettingsPanel();
  const { requestUnlock } = useVaultUnlock();
  const { openNewChat } = useNewChat();
  const tools = useChatTools(selectedModel);
  const fixTool = useToolFix();

  /** Takes the command out of the message and leaves the rest. */
  const clearCommand = () => {
    const to = 1 + input.length;
    // With the line break after it, or the message would start with an empty line.
    const isBreakNext = editor.state.doc.resolve(to).nodeAfter?.type.name === 'hardBreak';
    editor.commands.deleteRange({ from: 1, to: isBreakNext ? to + 1 : to });
  };
  const complete = (id: SlashCommandId) =>
    editor.commands.command(({ tr }) => {
      tr.insertText(`/${id} `, 1, 1 + input.length);
      return true;
    });
  const addKey = useKeyOfferSelect((provider) => {
    setByokProviderRequest(provider);
    openSettings('byok');
  }, clearCommand);
  // Unlocked, the command can do what was asked, so it stays.
  const offerKey = (provider: ByokProvider) => {
    if (getKeyStatus(provider) === 'locked') void requestUnlock();
    else addKey?.(provider);
  };

  const runCommand = (id: SlashCommandId) => {
    if (id !== 'new') {
      complete(id);
      return;
    }
    clearCommand();
    openNewChat();
  };
  /** Two providers can offer the same model, each on its own bill. */
  const isNameShared = (model: ModelOption) =>
    models.some(
      (other) =>
        other.provider !== model.provider &&
        !other.disabled &&
        getDisplayName(other) === getDisplayName(model)
    );
  const pickModel = (model: ModelOption) => {
    clearCommand();
    selectThreadModel({ name: model.name, option: model });
    const provider = isNameShared(model) ? ` from ${modelProviderLabels[model.provider]}` : '';
    toast.success(`Now using ${getDisplayName(model)}${provider}`);
  };
  const setTool = (id: 'search' | 'python', isOn: boolean) => {
    const { unavailable, fix, setOn } = tools[id];
    // Unlocked, the command can do what was asked, so it stays.
    if (fix !== 'unlock') clearCommand();
    if (fix) fixTool(fix);
    else if (!unavailable) setOn(isOn);
  };

  const currentName = thread?.settings.model;
  // Enter waits meanwhile: the model may be on its way, and so may this chat's own.
  const isWaiting =
    isListing && (input.type === 'model' || (input.type === 'tool' && !selectedModel));
  const matches =
    input.type === 'model' && !isWaiting
      ? matchModels(models, input.query, (model) =>
          [modelProviderLabels[model.provider], isFreeModel(model, getKeyStatus) && 'free']
            .filter(Boolean)
            .join(' ')
        )
      : [];
  // With nothing typed, the list starts at the model in use.
  const ordered =
    input.type === 'model' && !input.query
      ? [...matches].sort((a, b) => Number(b.name === currentName) - Number(a.name === currentName))
      : matches;
  const shownModels = ordered.slice(0, MAX_MODELS);
  // Only when it finds no model, or the one match someone typed for would not be the only row.
  const isOffered =
    input.type === 'model' &&
    !isWaiting &&
    (input.query ? !matches.length : !models.some(({ name }) => name === currentName));
  const allOffers = isOffered ? getKeyOffers('all', getKeyStatus) : [];
  // A locked key's models aren't known, so it could be any of them.
  const locked = allOffers.filter(({ status }) => status === 'locked');
  const offers = locked.length
    ? locked
    : allOffers.filter(
        ({ provider, keywords }) =>
          // The model may well be one of theirs that didn't come.
          !isListIncomplete &&
          input.type === 'model' &&
          input.query &&
          [modelProviderLabels[provider], ...keywords].some((name) =>
            matchesWords(name, input.query)
          )
      );
  const noModel = isListIncomplete ? NOT_LOADED : NO_MODEL;
  const hasNoModel = input.type === 'model' && !isWaiting && !shownModels.length && !offers.length;
  useCommandColor(editor, !hasNoModel);

  // The best match is highlighted again whenever what is typed changes.
  const typed = JSON.stringify(input);
  const getRows = () =>
    Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[cmdk-item]:not([aria-disabled="true"])') ??
        []
    );
  // By its value: the list marks the row itself only after this component has drawn.
  const getHighlighted = () => getRows().find(({ dataset }) => dataset.value === value);
  const { unavailable, fix } = input.type === 'tool' && !isWaiting ? tools[input.id] : {};
  const rowKey = `${typed} ${shownModels.length} ${offers.length} ${unavailable} ${isWaiting}`;
  useLayoutEffect(() => {
    setValue(getRows()[0]?.dataset.value ?? '');
    listRef.current?.scrollTo({ top: 0 });
  }, [rowKey]);

  useImperativeHandle(keysRef, () => ({
    move: (step) => {
      const rows = getRows();
      if (rows.length < 2) return false;
      const at = rows.findIndex(({ dataset }) => dataset.value === value);
      const next = rows[(at + step + rows.length) % rows.length];
      setValue(next.dataset.value ?? '');
      next.scrollIntoView({ block: 'nearest' });
      return true;
    },
    choose: () => {
      if (isWaiting) return true;
      // None where no model has that name, as said below: then it is a message.
      const chosen = getHighlighted();
      chosen?.click();
      return Boolean(chosen);
    },
  }));

  // The composer keeps the focus, so it tells screen readers which row is highlighted.
  useEffect(() => {
    const { dom } = editor.view;
    const list = listRef.current;
    if (list?.id) dom.setAttribute('aria-controls', list.id);
    dom.setAttribute('aria-autocomplete', 'list');
    dom.setAttribute('aria-haspopup', 'listbox');
    return () => {
      for (const name of [
        'aria-controls',
        'aria-autocomplete',
        'aria-haspopup',
        'aria-activedescendant',
      ]) {
        dom.removeAttribute(name);
      }
    };
  }, [editor]);
  useEffect(() => {
    const id = getHighlighted()?.id;
    if (id) editor.view.dom.setAttribute('aria-activedescendant', id);
    else editor.view.dom.removeAttribute('aria-activedescendant');
  }, [editor, rowKey, value]);
  const hasExplained = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (isWaiting || hasNoModel) {
        onStatus(isWaiting ? WAITING : noModel);
        return;
      }
      const count = getRows().length;
      const choices = `${count} ${count === 1 ? 'choice' : 'choices'}.`;
      const keys = hasExplained.current
        ? ''
        : ' Up and down arrows move, Enter chooses, Escape closes.';
      hasExplained.current = true;
      onStatus(`${unavailable ? `${unavailable} ` : ''}${choices}${keys}`);
    }, SAY_AFTER_MS);
    return () => clearTimeout(timer);
  }, [hasNoModel, isWaiting, noModel, onStatus, rowKey, unavailable]);

  return (
    <Command
      shouldFilter={false}
      value={value}
      onValueChange={setValue}
      // Leaves the message focused, so a phone's keyboard stays open.
      onMouseDown={(event) => event.preventDefault()}
      className="absolute inset-x-0 bottom-full z-20 mb-2 h-auto rounded-2xl border border-border/70 shadow-xl">
      <CommandList
        ref={listRef}
        label="Commands"
        className="max-h-[min(20rem,45dvh)] overscroll-contain pointer-coarse:max-h-[min(15rem,35dvh)]">
        {input.type === 'commands' && (
          <CommandGroup heading="Commands">
            {input.commands.map(({ id, description }) => {
              const Icon = commandIcons[id];
              return (
                <CommandItem key={id} value={id} className={row} onSelect={() => runCommand(id)}>
                  <Icon aria-hidden="true" className="text-muted-foreground" />
                  <span className="shrink-0 font-medium">/{id}</span>
                  <span className="min-w-0 truncate text-muted-foreground">{description}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        )}
        {input.type === 'tool' && !isWaiting && (
          <CommandGroup heading={toolNames[input.id]}>
            {tools[input.id].unavailable ? (
              <CommandItem
                value="unavailable"
                className={row}
                onSelect={() => setTool(input.id, true)}>
                <span className="min-w-0 flex-1 text-pretty">{tools[input.id].unavailable}</span>
                {/* Without a fix it can still go, and leave the message after it. */}
                <span className="shrink-0 text-xs font-medium">
                  {fix ? fixLabels[fix] : 'Remove command'}
                </span>
              </CommandItem>
            ) : (
              input.choices.map((isOn) => {
                const Icon = input.id === 'python' ? TerminalIcon : isOn ? GlobeIcon : GlobeOffIcon;
                const isCurrent = tools[input.id].isOn === isOn;
                return (
                  <CommandItem
                    key={String(isOn)}
                    value={isOn ? 'on' : 'off'}
                    className={row}
                    onSelect={() => setTool(input.id, isOn)}>
                    <Icon aria-hidden="true" className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">
                      Turn {isOn ? 'on' : 'off'}
                      {!isOn && <span className="text-muted-foreground"> /{input.id} off</span>}
                    </span>
                    {isCurrent && (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <CheckIcon aria-hidden="true" />
                        Now
                      </span>
                    )}
                  </CommandItem>
                );
              })
            )}
          </CommandGroup>
        )}
        {/* First, as the chat's own model or the one asked for may be behind it. */}
        {locked.length > 0 && (
          <KeyOfferGroup
            offers={locked}
            tab="all"
            heading="Locked keys"
            rowClassName={row}
            onAddProviderKey={offerKey}
          />
        )}
        {shownModels.length > 0 && (
          <CommandGroup heading="Models">
            {shownModels.map((model) => (
              <CommandItem
                key={model.name}
                value={model.name}
                className={row}
                onSelect={() => pickModel(model)}>
                <ModelLogo model={model} />
                <ModelRow model={model} showType isFree={isFreeModel(model, getKeyStatus)} />
                <span
                  className={cn(
                    'shrink-0 text-xs text-muted-foreground',
                    !isNameShared(model) && 'hidden sm:inline'
                  )}>
                  {modelProviderLabels[model.provider]}
                </span>
                {model.name === currentName && (
                  <>
                    <CheckIcon aria-hidden="true" />
                    <span className="sr-only">In use</span>
                  </>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {ordered.length > shownModels.length && (
          <p className="px-3 py-2 text-xs text-muted-foreground">
            {ordered.length - shownModels.length} more. Type more of the name to find one.
          </p>
        )}
        {offers.length > 0 && !locked.length && (
          <KeyOfferGroup
            offers={offers}
            tab="all"
            heading="Add a key"
            rowClassName={row}
            onAddProviderKey={offerKey}
          />
        )}
        {(isWaiting || hasNoModel) && (
          <p className="px-3 py-3 text-sm text-muted-foreground">{isWaiting ? WAITING : noModel}</p>
        )}
      </CommandList>
    </Command>
  );
};

export default SlashMenu;
