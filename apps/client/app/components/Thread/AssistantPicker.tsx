import { useAtomValue, useSetAtom } from 'jotai';

import { profiles } from 'utils';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  assistantsAtom,
  threadAssistantAtom,
  type IThreads,
} from '@/store';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { getActiveProfile } from '@/utils/assistants';
import AssistantSelect from '@/components/AssistantSelect';

interface AssistantPickerProps {
  thread: IThreads[number];
  availability: Parameters<typeof useAssistantPicker>[0];
}

/** Who answers, under the greeting of a chat with nothing in it yet. */
const AssistantPicker = ({ thread, availability }: AssistantPickerProps) => {
  const assistants = useAtomValue(assistantsAtom);
  const assistant = useAtomValue(threadAssistantAtom);
  const hasNewDraft = Boolean(useAtomValue(assistantDraftsAtom)['']);
  const setForm = useSetAtom(assistantFormAtom);
  const { openSettings } = useSettingsPanel();
  const { pickForChat, pickProfileForChat } = useAssistantPicker(availability);
  const profile = getActiveProfile(assistants, thread.settings);
  const name =
    assistant?.name ??
    (profile === 'normal'
      ? 'Normal assistant'
      : profiles.find(({ code }) => code === profile)?.text);

  return (
    <AssistantSelect
      settings={thread.settings}
      label={name}
      align="center"
      aria-label="Assistant"
      // The form gives focus back here, saved or not.
      data-assistant={assistant?.id}
      data-new-assistant
      className="w-auto max-w-full gap-2 rounded-full bg-card/70 pr-3 pl-4 font-medium hover:bg-accent/70 focus:ring-0 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 [&>span]:whitespace-normal [&>span]:break-all [&>svg]:shrink-0"
      newEntry={{
        label: hasNewDraft ? 'Continue new assistant' : 'New assistant',
        onPress: () => {
          setForm({ threadId: thread.id, focus: true });
          openSettings('assistants');
        },
      }}
      onPickAssistant={(picked) => void pickForChat(picked)}
      onPickProfile={pickProfileForChat}
    />
  );
};

export default AssistantPicker;
