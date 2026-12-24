import { useEffect, useRef, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import { BotIcon, CheckIcon, PlusIcon } from 'lucide-react';

import {
  assistantDraftsAtom,
  assistantFormAtom,
  assistantsAtom,
  byokProviderRequestAtom,
  threadAssistantAtom,
  threadAssistantNoticeAtom,
  threadAtom,
} from '@/store';
import { getRowAssistants } from '@/utils/assistants';
import { useAssistantPicker } from '@/hooks/useAssistantPicker';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import AssistantNoticeText from '@/components/AssistantNoticeText';
import { Button } from '@/components/ui/button';

const chip = 'h-9 shrink-0 rounded-full px-3 text-sm font-normal pointer-coarse:h-11';

interface AssistantRowProps {
  availability: Parameters<typeof useAssistantPicker>[0];
}

/** The person's assistants, above the composer of a chat with nothing in it yet. */
const AssistantRow = ({ availability }: AssistantRowProps) => {
  const assistants = useAtomValue(assistantsAtom);
  const selected = useAtomValue(threadAssistantAtom);
  const notice = useAtomValue(threadAssistantNoticeAtom);
  const thread = useAtomValue(threadAtom);
  const hasNewDraft = Boolean(useAtomValue(assistantDraftsAtom)['']);
  const setForm = useSetAtom(assistantFormAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  const { pickForChat, pickProfileForChat } = useAssistantPicker(availability);
  const rowRef = useRef<HTMLDivElement>(null);
  const [showsAll, setShowsAll] = useState(false);
  // The last one selected keeps its place once turned off, so it doesn't vanish under the press.
  const [keptId, setKeptId] = useState(selected?.id);
  const selectedId = selected?.id;
  if (selectedId && selectedId !== keptId) setKeptId(selectedId);

  const shown = showsAll ? assistants : getRowAssistants(assistants, keptId);
  const firstHidden = assistants.find((assistant) => !shown.includes(assistant));

  useEffect(() => {
    if (!selectedId) return;
    rowRef.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId]);

  const focusOnShow = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusOnShow.current) return;
    rowRef.current
      ?.querySelector<HTMLElement>(`[data-assistant="${CSS.escape(focusOnShow.current)}"]`)
      ?.focus();
    focusOnShow.current = undefined;
  }, [showsAll]);

  if (!thread) return null;

  return (
    <>
      {/* Above the row, so the chips stay put under the finger when it appears. */}
      <AssistantNoticeText
        notice={notice}
        className="mb-2 px-1"
        onAddProviderKey={(provider) => {
          setByokProviderRequest(provider);
          openSettings('byok');
        }}
      />
      <div
        ref={rowRef}
        role="group"
        aria-label="Assistants"
        data-assistant-row
        className="relative -mx-3 mb-2 flex scroll-px-3 gap-2 overflow-x-auto overscroll-x-contain px-3 py-0.5 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden">
        {shown.map((assistant) => {
          const isSelected = assistant.id === selectedId;
          const Icon = isSelected ? CheckIcon : BotIcon;
          return (
            <Button
              key={assistant.id}
              type="button"
              variant="outline"
              aria-pressed={isSelected}
              data-assistant={assistant.id}
              className={`${chip} hover:bg-muted hover:text-foreground aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:hover:bg-primary/15 aria-pressed:text-foreground`}
              onClick={() =>
                isSelected ? pickProfileForChat('normal') : void pickForChat(assistant)
              }>
              <Icon aria-hidden="true" />
              {assistant.name}
            </Button>
          );
        })}
        {firstHidden && (
          <Button
            type="button"
            variant="ghost"
            className={chip}
            onClick={() => {
              focusOnShow.current = firstHidden.id;
              setShowsAll(true);
            }}>
            More<span className="sr-only"> assistants</span>
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          data-new-assistant
          className={`${chip} text-muted-foreground`}
          onClick={() => {
            setForm({ threadId: thread.id, focus: true });
            openSettings('assistants');
          }}>
          <PlusIcon aria-hidden="true" />
          {hasNewDraft ? 'Continue new assistant' : 'New assistant'}
        </Button>
      </div>
    </>
  );
};

export default AssistantRow;
