import { atom, useAtomValue, useSetAtom } from 'jotai';
import { toast } from 'sonner';
import type { ImageAttachment } from 'utils';

import {
  assistantsAtom,
  byokProviderRequestAtom,
  threadAtom,
  updateThreadSettingsAtom,
} from '@/store';
import { getActiveProfile } from '@/utils/assistants';
import type { StarterTask, TaskAccept } from '@/utils/starter-tasks';
import {
  getPythonUnavailable,
  getSearchUnavailable,
  getWebAccess,
  getWebSearchService,
  pythonUnavailableText,
  searchUnavailableText,
  toPythonChange,
  type ToolFix,
} from '@/utils/model-capabilities';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useProviderKeyStatus } from '@/hooks/useProviderKeyStatus';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import { useWebSearch } from '@/hooks/useWebSearch';

/** The composer on the page and its chat's model, or null where the page has none. */
export const composerAtom = atom<{
  model?: ModelOption;
  /** Attaches a picture of the chat for the next message to change. Unset where nothing can. */
  editPicture?: (picture: ImageAttachment) => void;
  /** Its spoken conversation. Unset where the browser or the model can't have one. */
  conversation?: { isOn: boolean; toggle: () => void };
  /** The files its starter tasks can open. Unset until the model is known. */
  taskAccept?: TaskAccept;
  /** Opens the task's file or starts its message. Call it within the press, or no file can open. */
  startTask: (task: StarterTask) => void;
} | null>(null);

/** Whether the composer's model picker is open, so that more than its button can open it. */
export const modelPickerOpenAtom = atom(false);

/** Whether the composer asks before it turns on web search beside a project's files. */
export const webSearchQuestionAtom = atom(false);

/** Said by the action, since the composer doesn't show Python. */
const confirm = (tool: string, isOn: boolean) =>
  // One message per tool, or "on" would show beside an "off" from a moment ago.
  toast.success(`${tool} is ${isOn ? 'on' : 'off'} for this chat`, { id: `chat-tool-${tool}` });

/** What its row offers to do about a tool that can't be used. */
export const fixLabels: Record<ToolFix | 'unlock', string> = {
  byok: 'Add a key',
  tools: 'Add a key',
  unlock: 'Unlock',
};

/** Does what `fixLabels` says. */
export const useToolFix = () => {
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);
  const { openSettings } = useSettingsPanel();
  const { requestUnlock } = useVaultUnlock();
  return (fix: ToolFix | 'unlock') => {
    if (fix === 'unlock') {
      void requestUnlock();
      return;
    }
    // Puts the focus in the key field.
    if (fix === 'byok') setByokProviderRequest('any');
    openSettings(fix);
  };
};

export interface ChatTool {
  isOn: boolean;
  /** Why it can't be used in this chat, in words for the person. */
  unavailable?: string;
  /** What would make it available. */
  fix?: ToolFix | 'unlock';
  /**
   * Says how it is then. Turning on web search beside a project's files opens its question, and does
   * no more.
   */
  setOn: (isOn: boolean) => void;
}

/** The open chat's tools, for whatever switches them by name. */
export const useChatTools = (
  model: ModelOption | undefined
): { search: ChatTool; python: ChatTool } => {
  const thread = useAtomValue(threadAtom);
  const assistants = useAtomValue(assistantsAtom);
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const ask = useSetAtom(webSearchQuestionAtom);
  const keyStatus = useProviderKeyStatus();
  const search = useWebSearch(model);

  const setNothing = () => {};
  const unusable = (unavailable: string, fix?: ChatTool['fix']) => {
    const tool = { isOn: false, unavailable, fix, setOn: setNothing };
    return { search: tool, python: tool };
  };
  if (!thread) return unusable('Open a chat first.');
  const { modelConfig, modelProvider } = thread.settings;
  if (!model) {
    // Its models aren't listed until the key is unlocked.
    return modelProvider && keyStatus(modelProvider) === 'locked'
      ? unusable('Your saved keys are locked.', 'unlock')
      : unusable("This chat's model isn't available right now.");
  }
  if (model.type !== 'text') return unusable('Only chat models can use this.');

  const hasOwnKey = keyStatus(model.provider) !== 'missing';
  const webAccess = getWebAccess(model.provider, model.name, model.supportsTools);
  const searchUnavailable = getSearchUnavailable({
    hasOwnKey,
    webAccess,
    service: getWebSearchService(webAccess, modelConfig.searchWith, model.supportsTools),
    hasFirecrawlKey: keyStatus('firecrawl') !== 'missing',
  });
  // Still on after its Firecrawl key is gone, it can be turned off.
  const canSwitchSearch = search && (!searchUnavailable || search.isOn);
  const pythonUnavailable = getPythonUnavailable({
    hasOwnKey,
    webAccess,
    supportsTools: model.supportsTools,
    profile: getActiveProfile(assistants, thread.settings),
    webSearch: Boolean(search?.isOn),
    searchWith: modelConfig.searchWith,
  });

  return {
    search:
      canSwitchSearch && searchUnavailable !== 'always-searches'
        ? {
            isOn: search.isOn,
            setOn: (isOn) => {
              if (isOn && search.isHeldBack) {
                ask(true);
                return;
              }
              search.setOn(isOn);
              confirm('Web search', isOn);
            },
          }
        : {
            isOn: searchUnavailable === 'always-searches',
            unavailable: searchUnavailableText[searchUnavailable ?? 'no-search'],
            fix:
              searchUnavailable === 'free-model'
                ? 'byok'
                : searchUnavailable?.startsWith('firecrawl')
                  ? 'tools'
                  : undefined,
            setOn: setNothing,
          },
    python: {
      isOn: !pythonUnavailable && modelConfig.pythonTool !== false,
      unavailable: pythonUnavailable && pythonUnavailableText[pythonUnavailable],
      fix: pythonUnavailable === 'free-model' ? 'byok' : undefined,
      setOn: (isOn) => {
        updateThreadSettings({ modelConfig: { ...modelConfig, ...toPythonChange(isOn) } });
        confirm('Python', isOn);
      },
    },
  };
};
