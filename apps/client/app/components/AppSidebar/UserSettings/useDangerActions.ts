import { useSetAtom, useStore } from 'jotai';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';

import type { enabledModelsType } from 'utils';

import {
  announceAssistants,
  clearThreadMessagesAtom,
  configAtom,
  defaultConfig,
  editorAtom,
  getDefaultThread,
  refreshThreadsAtom,
  replaceMessagesAtom,
  resetAssistantsAtom,
  resetChatQueueAtom,
  threadAtom,
  enqueuePersistence,
  retryUnsaved,
  waitForPersistence,
  type IThreadSettings,
} from '@/store';
import { resetCompareSetupAtom } from '@/store/compare-setup';
import { resetMemoriesAtom } from '@/store/memories';
import { announceProjects, resetProjectsAtom } from '@/store/projects';
import { resetSavedReportsAtom } from '@/store/saved-reports';
import {
  clearLocalData,
  deleteAllChats,
  dismissDemoThreads,
  getUserSettings,
} from '@/utils/storage';
import { noteRemovedChats } from '@/utils/tab-chats';
import { stopRestore } from '@/utils/backup/running-restore';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { lockVault, resetVault } from '@/utils/byok-vault';
import { dropKeptFiles } from '@/utils/hosted-files';
import {
  checkPacks,
  forgetChosenPacks,
  stopPackDownload,
} from '@/utils/speech-to-text/tinyasr/packs';
import { closeRecognizer } from '@/utils/speech-to-text/tinyasr/recognizer';
import type { ConfirmState } from '@/components/AppSidebar/UserSettings/shared';

interface UseDangerActionsOptions {
  accountId: string;
  onOpenChange: (open: boolean) => void;
  confirm: ConfirmState;
  setThreadSettings: (settings: IThreadSettings<enabledModelsType>) => void;
  clearVaultState: () => void;
}

export const useDangerActions = ({
  accountId,
  onOpenChange,
  confirm,
  setThreadSettings,
  clearVaultState,
}: UseDangerActionsOptions) => {
  const setConfig = useSetAtom(configAtom);
  const resetAssistants = useSetAtom(resetAssistantsAtom);
  const resetMemories = useSetAtom(resetMemoriesAtom);
  const resetProjects = useSetAtom(resetProjectsAtom);
  const resetSavedReports = useSetAtom(resetSavedReportsAtom);
  const setThread = useSetAtom(threadAtom);
  const replaceMessages = useSetAtom(replaceMessagesAtom);
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const clearThreadMessages = useSetAtom(clearThreadMessagesAtom);
  const refreshThreads = useSetAtom(refreshThreadsAtom);
  const { setTheme } = useTheme();
  const store = useStore();

  const handleDeleteAllChats = async () => {
    await stopRestore(store);
    abortAllStreams();
    resetChatQueue();
    noteRemovedChats();
    clearThreadMessages({ keepsSettings: true });
    await deleteAllChats();
    setThread(getDefaultThread((await getUserSettings()) || undefined));
    replaceMessages([]);
    // There may be room now for settings that couldn't be saved. An earlier save that failed is no
    // reason to stop here.
    await retryUnsaved();
    await deleteAllChats();
    // The examples too, which would come back to an empty list.
    await dismissDemoThreads();
    refreshThreads();
    onOpenChange(false);
    toast.success('All chats deleted');
  };

  const handleResetAllData = async () => {
    await stopRestore(store);
    abortAllStreams();
    resetChatQueue();
    noteRemovedChats();
    clearThreadMessages();
    // Loaded only here, so chat does not carry Movie Maker. If it never loaded, nothing renders.
    await import('@/utils/movie-runner')
      .then(({ cancelMovieRenders }) => cancelMovieRenders())
      .catch(() => undefined);
    // Queued, so a Movie Maker save already waiting cannot write its records back afterwards.
    await enqueuePersistence(clearLocalData);
    await resetVault(accountId);
    stopPackDownload();
    closeRecognizer();
    forgetChosenPacks();
    await dropKeptFiles();
    void checkPacks();
    // Everything goes, including keys used without saving.
    lockVault();
    store.set(editorAtom, '');
    store.set(resetCompareSetupAtom);
    setConfig(defaultConfig);
    setThread(getDefaultThread());
    replaceMessages([]);
    resetAssistants();
    announceAssistants();
    resetMemories();
    resetProjects();
    announceProjects();
    resetSavedReports();
    setThreadSettings(getDefaultThread().settings);
    setTheme('system');
    clearVaultState();
    await waitForPersistence();
    await deleteAllChats();
    refreshThreads();
    onOpenChange(false);
    toast.success('Everything deleted from this browser');
  };

  const handleDangerAction = async () => {
    const { dangerAction } = confirm;
    if (!dangerAction) return;
    confirm.setIsPending(true);
    try {
      if (dangerAction === 'delete-chats') await handleDeleteAllChats();
      else await handleResetAllData();
    } catch {
      toast.error(
        dangerAction === 'delete-chats' ? "Couldn't delete all chats" : "Couldn't delete everything"
      );
    } finally {
      confirm.setIsPending(false);
      confirm.setDangerAction(null);
    }
  };

  return { handleDangerAction };
};
