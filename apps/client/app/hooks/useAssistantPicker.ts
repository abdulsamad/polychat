import { useCallback } from 'react';
import { useSetAtom, useStore } from 'jotai';
import { useUser } from '@/hooks/useAccount';

import { supportedModels, type profilesType } from 'utils';

import {
  assistantNoticeAtom,
  selectThreadModelAtom,
  threadAssistantAtom,
  threadAtom,
  updateThreadSettingsAtom,
  type AssistantNotice,
} from '@/store';
import { getDisplayName } from '@/components/ModelCombobox';
import type { ModelOption } from '@/hooks/useByokModelAvailability';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import {
  getPreferredModelBlocker,
  toAssistantSettings,
  type Assistant,
  type AssistantModel,
} from '@/utils/assistants';
import { getProviderKeyStatus } from '@/utils/byok-vault';
import { getAnonymousWorkspaceAccount } from '@/utils/storage';

interface ListedModels {
  models: readonly ModelOption[];
  findModel: (name: string) => ModelOption | undefined;
}

/**
 * Picks who answers, moving to an assistant's preferred model when it can be used. The models come
 * from the caller, since every `useByokModelAvailability` asks each provider for its list.
 */
export const useAssistantPicker = ({ models, findModel }: ListedModels) => {
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const store = useStore();
  const { unlockProviders } = useVaultUnlock();
  const updateThreadSettings = useSetAtom(updateThreadSettingsAtom);
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const setNotice = useSetAtom(assistantNoticeAtom);

  /** Asks to unlock the preferred model's key if needed, then says whether it can be used. */
  const preparePreferredModel = useCallback(
    async (model: AssistantModel, currentModel: string) => {
      await unlockProviders([model.provider]);
      const listed = findModel(model.name);
      const isListLoaded = models.some(
        ({ provider, isDiscovered }) => isDiscovered && provider === model.provider
      );
      const blocker = getPreferredModelBlocker(model, {
        listedType: listed?.type,
        isListLoaded,
        isHosted: supportedModels.some(({ name }) => name === model.name),
        isSignedIn: Boolean(user?.id),
        keyStatus: getProviderKeyStatus(accountId, model.provider),
      });
      if (!blocker) {
        return {
          option: listed ?? { provider: model.provider, type: 'text' as const },
          notice: {
            text: `Model changed to ${model.text}.${
              listed || !isListLoaded ? '' : " It isn't in your model list, so it may not work."
            }`,
          } satisfies AssistantNotice,
        };
      }
      const current = findModel(currentModel);
      return {
        notice: {
          text: `${blocker.text} Staying on ${current ? getDisplayName(current) : currentModel}.`,
          ...(blocker.needsKey && { provider: model.provider }),
        } satisfies AssistantNotice,
      };
    },
    [accountId, findModel, models, unlockProviders, user?.id]
  );

  /**
   * Leaves a model the last assistant brought, but says so: it may be a paid one. Called before
   * the chat's assistant changes to `nextId`.
   */
  const noteKeptModel = useCallback(
    (nextId?: string): AssistantNotice | undefined => {
      const thread = store.get(threadAtom);
      const previous = store.get(threadAssistantAtom);
      const model = thread?.settings.model;
      if (!thread || !model || previous?.id === nextId || previous?.model?.name !== model) return;
      const notice = { text: `Still on ${previous.model.text}.` };
      setNotice({ ...notice, threadId: thread.id, assistantId: nextId, model });
      return notice;
    },
    [setNotice, store]
  );

  /** Sets the open chat's assistant. Resolves to what happened to its model, if anything did. */
  const pickForChat = useCallback(
    async (assistant: Assistant): Promise<AssistantNotice | undefined> => {
      const thread = store.get(threadAtom);
      if (!thread) return;
      const { model } = assistant;
      const currentModel = thread.settings.model;
      setNotice(null);
      const kept = model ? undefined : noteKeptModel(assistant.id);
      updateThreadSettings(toAssistantSettings(assistant));
      if (!model || model.name === currentModel) return kept;

      const { option, notice } = await preparePreferredModel(model, currentModel);
      // Unlocking can take a while: the chat, its assistant or its model may have changed.
      const open = store.get(threadAtom);
      if (
        open?.id !== thread.id ||
        open.settings.assistant?.id !== assistant.id ||
        open.settings.model !== currentModel
      ) {
        return;
      }
      if (option) selectThreadModel({ name: model.name, option });
      setNotice({
        ...notice,
        threadId: thread.id,
        assistantId: assistant.id,
        model: option ? model.name : currentModel,
      });
      return notice;
    },
    [
      noteKeptModel,
      preparePreferredModel,
      selectThreadModel,
      setNotice,
      store,
      updateThreadSettings,
    ]
  );

  const pickProfileForChat = useCallback(
    (profile: profilesType) => {
      setNotice(null);
      noteKeptModel();
      updateThreadSettings({ profile, assistant: undefined });
    },
    [noteKeptModel, setNotice, updateThreadSettings]
  );

  return { pickForChat, pickProfileForChat, preparePreferredModel };
};
