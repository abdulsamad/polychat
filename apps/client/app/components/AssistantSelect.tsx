import { useRef, type ComponentProps, type ReactNode } from 'react';
import { useAtomValue } from 'jotai';
import { PlusIcon } from 'lucide-react';

import { profileGroups, type enabledModelsType, type profilesType } from 'utils';

import { assistantDraftsAtom, assistantsAtom, type IThreadSettings } from '@/store';
import {
  findAssistant,
  getActiveProfile,
  getDeletedAssistantName,
  type Assistant,
} from '@/utils/assistants';
import { cn } from '@/utils';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** Tells a saved assistant's id from a built-in profile's code. */
const ASSISTANT_VALUE = 'assistant:';
const NEW_VALUE = 'new';
/** Matches no entry: Normal answers for a deleted assistant, and picking it has to count. */
const DELETED_VALUE = 'deleted';
/** Custom only carries a saved assistant's instructions. */
const builtInGroups = profileGroups.filter(([category]) => category !== 'personal');

const ITEM = 'wrap-anywhere pointer-coarse:min-h-11';

interface AssistantSelectProps extends Omit<ComponentProps<typeof SelectTrigger>, 'children'> {
  settings: Pick<IThreadSettings<enabledModelsType>, 'profile' | 'assistant'>;
  onPickAssistant: (assistant: Assistant) => void;
  onPickProfile: (profile: profilesType) => void;
  /** What the button says, where that isn't the name in the list. */
  label?: ReactNode;
  align?: ComponentProps<typeof SelectContent>['align'];
  /** Adds an entry above the list that opens the form for a new assistant. */
  onNew?: () => void;
}

/** The person's assistants, then the built-in ones. */
const AssistantSelect = ({
  settings,
  disabled,
  onPickAssistant,
  onPickProfile,
  label,
  align,
  onNew,
  ...trigger
}: AssistantSelectProps) => {
  const assistants = useAtomValue(assistantsAtom);
  const assistant = findAssistant(assistants, settings);
  const hasNewDraft = Boolean(useAtomValue(assistantDraftsAtom)['']);
  const newLabel = hasNewDraft ? 'Continue new assistant' : 'New assistant';
  const isDeleted = getDeletedAssistantName(assistants, settings) !== undefined;
  const isNewPressed = useRef(false);

  return (
    <Select
      disabled={disabled}
      value={
        isDeleted
          ? DELETED_VALUE
          : assistant
            ? `${ASSISTANT_VALUE}${assistant.id}`
            : getActiveProfile(assistants, settings)
      }
      onValueChange={(value) => {
        if (value === NEW_VALUE) {
          isNewPressed.current = true;
          return;
        }
        const picked = assistants.find(({ id }) => `${ASSISTANT_VALUE}${id}` === value);
        if (picked) onPickAssistant(picked);
        else onPickProfile(value as profilesType);
      }}>
      <SelectTrigger {...trigger}>
        <SelectValue placeholder="Assistant">
          {label ?? (isDeleted ? 'Normal' : undefined)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align={align}
        className={cn(
          'max-w-(--radix-select-content-available-width)',
          onNew && '[&_[role=option]]:scroll-mt-14'
        )}
        onCloseAutoFocus={() => {
          // Only now: two layers changing places at once would fight over the focus.
          if (isNewPressed.current) onNew?.();
          isNewPressed.current = false;
        }}>
        {onNew && (
          // The list opens at the one in use, which can be far down.
          <div className="sticky -top-1 z-10 -mx-1 -mt-1 bg-popover px-1 pt-1">
            <SelectItem
              value={NEW_VALUE}
              textValue={newLabel}
              className={cn(ITEM, 'font-medium text-primary')}>
              <span className="flex items-center gap-2">
                <PlusIcon aria-hidden="true" className="size-4 shrink-0" />
                {newLabel}
                <span className="sr-only">(opens a form)</span>
              </span>
            </SelectItem>
            <SelectSeparator className="mb-0" />
          </div>
        )}
        {assistants.length > 0 && (
          <SelectGroup>
            <SelectLabel className="text-muted-foreground">Your assistants</SelectLabel>
            {assistants.map(({ id, name }) => (
              <SelectItem key={id} value={`${ASSISTANT_VALUE}${id}`} className={ITEM}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        )}
        {builtInGroups.map(([category, items]) => (
          <SelectGroup key={category}>
            <SelectLabel className="text-muted-foreground capitalize">{category}</SelectLabel>
            {items.map(({ code, text }) => (
              <SelectItem key={code} value={code} className={ITEM}>
                {text}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
};

export default AssistantSelect;
