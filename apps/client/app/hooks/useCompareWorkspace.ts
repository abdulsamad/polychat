import { useCallback, useEffect, useRef, useState } from 'react';
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { useAuth, useUser } from '@/hooks/useAccount';
import { toast } from 'sonner';

import {
  clearSelectedMessagesAtom,
  clearThreadMessagesAtom,
  configAtom,
  defaultConfig,
  leaveAccountDraftAtom,
  loadAssistantsAtom,
  loadOtherChatsAtom,
  resetAssistantsAtom,
  resetChatQueueAtom,
  restoreComposerDraftAtom,
  sweepStorageAtom,
  threadAtom,
  threadSettingsOpenAtom,
  waitForPersistence,
  readRecords,
  withSettingsChangedSince,
  workspaceErrorAtom,
  workspaceReadyAtom,
  type IConfig,
} from '@/store';
import { loadProjectsAtom, resetProjectsAtom } from '@/store/projects';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { updateExampleChats } from '@/utils/example-chats';
import {
  getActiveWorkspaceAccount,
  getAnonymousWorkspaceAccount,
  setActiveWorkspaceAccount,
} from '@/utils/storage';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

/**
 * The home route owns the full workspace load. When /compare is opened directly,
 * this loads only what the compare page and sidebar need: the active account
 * and saved config, then the stored messages once the page shows. No thread is
 * selected. The sidebar lists the example chats, so they are added here too.
 */
const useCompareWorkspace = () => {
  const store = useStore();
  /** The settings as they were when the load began, kept until one succeeds. */
  const configBeforeRef = useRef<IConfig | null>(null);
  const { isLoaded } = useAuth();
  const { user } = useUser();
  const accountId = user?.id ?? getAnonymousWorkspaceAccount();
  const workspaceReady = useAtomValue(workspaceReadyAtom);
  const setWorkspaceReady = useSetAtom(workspaceReadyAtom);
  const setConfig = useSetAtom(configAtom);
  const loadAssistants = useSetAtom(loadAssistantsAtom);
  const resetAssistants = useSetAtom(resetAssistantsAtom);
  const loadProjects = useSetAtom(loadProjectsAtom);
  const resetProjects = useSetAtom(resetProjectsAtom);
  const setThread = useSetAtom(threadAtom);
  const loadOtherChats = useSetAtom(loadOtherChatsAtom);
  const sweepStorage = useSetAtom(sweepStorageAtom);
  const clearThreadMessages = useSetAtom(clearThreadMessagesAtom);
  const clearSelectedMessages = useSetAtom(clearSelectedMessagesAtom);
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const restoreComposerDraft = useSetAtom(restoreComposerDraftAtom);
  const leaveAccountDraft = useSetAtom(leaveAccountDraftAtom);
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const { closeSettings } = useSettingsPanel();
  const [error, setError] = useAtom(workspaceErrorAtom);
  const [attempt, setAttempt] = useState(0);
  // Ready means the shared workspace flag is set for this exact account, whoever loaded it.
  const isReady = isLoaded && workspaceReady && getActiveWorkspaceAccount() === accountId;

  useEffect(() => {
    if (!isLoaded) return;
    if (workspaceReady && getActiveWorkspaceAccount() === accountId) {
      setError(null);
      return;
    }

    let cancelled = false;
    const loadWorkspace = async () => {
      setError(null);
      const previousAccountId = getActiveWorkspaceAccount();
      const isAccountChange = Boolean(previousAccountId && previousAccountId !== accountId);
      // Settings can be changed while this loads.
      const configBefore = isAccountChange
        ? defaultConfig
        : (configBeforeRef.current ?? store.get(configAtom));
      configBeforeRef.current = configBefore;

      if (isAccountChange) {
        // Same isolation as the home route: never carry one account's state into another.
        setWorkspaceReady(false);
        abortAllStreams();
        resetChatQueue();
        setThreadSettingsOpen(false);
        closeSettings();
        setThread(null);
        clearSelectedMessages();
        clearThreadMessages();
        leaveAccountDraft(previousAccountId);
        setConfig(defaultConfig);
        resetAssistants();
        resetProjects();
        try {
          await waitForPersistence();
        } catch (error) {
          console.error('Failed to finish saving the previous workspace', error);
        }
        if (cancelled) return;
      }

      setActiveWorkspaceAccount(accountId);
      // The chat's, before the sweep below: it would remove the files.
      void restoreComposerDraft().then((problem) => {
        if (problem) toast.info(problem, { id: 'draft-files', duration: 8000 });
      });
      try {
        const [{ config, chats }] = await Promise.all([
          readRecords(),
          loadAssistants(),
          loadProjects(),
        ]);
        if (cancelled) return;
        // The page itself doesn't need them.
        const examples = await updateExampleChats(chats).catch((examplesError) => {
          console.error('Failed to add the example chats', examplesError);
          return null;
        });
        if (cancelled) return;
        setConfig((current) => withSettingsChangedSince(configBefore, current, config));
        configBeforeRef.current = null;
        setWorkspaceReady(true);
        // Nothing here shows a chat, so none has to come first.
        void loadOtherChats((examples?.chats ?? chats).map(({ id }) => id)).then((areLoaded) =>
          areLoaded ? sweepStorage() : undefined
        );
      } catch (loadError) {
        console.error('Failed to load the workspace for compare', loadError);
        if (!cancelled) setError('Your local workspace could not be loaded.');
      }
    };

    void loadWorkspace();
    return () => {
      cancelled = true;
    };
  }, [
    accountId,
    clearSelectedMessages,
    clearThreadMessages,
    closeSettings,
    isLoaded,
    leaveAccountDraft,
    loadAssistants,
    loadOtherChats,
    loadProjects,
    resetAssistants,
    resetProjects,
    resetChatQueue,
    restoreComposerDraft,
    setConfig,
    setError,
    setThread,
    setThreadSettingsOpen,
    setWorkspaceReady,
    store,
    sweepStorage,
    workspaceReady,
    attempt,
  ]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((value) => value + 1);
  }, [setError]);

  return { isReady, error, retry, accountId };
};

export default useCompareWorkspace;
