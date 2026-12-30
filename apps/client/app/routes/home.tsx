import { useEffect, useLayoutEffect, useRef, useState, Suspense } from 'react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useAuth, useSignIn, useUser } from '@/hooks/useAccount';
import { useLocation, useNavigate } from 'react-router';

import {
  getDefaultThread,
  configAtom,
  defaultConfig,
  enqueuePersistence,
  clearThreadMessagesAtom,
  clearSelectedMessagesAtom,
  forgetSyncedMessages,
  hydrateThreadMessagesAtom,
  incognitoThreadsAtom,
  leaveAccountDraftAtom,
  loadAssistantsAtom,
  loadOtherChatsAtom,
  resetAssistantsAtom,
  leftEmptyChatsAtom,
  refreshThreadsAtom,
  MAX_LEFT_EMPTY_CHATS,
  interruptPendingRequests,
  previousRepliesAtom,
  removeThreadMessagesAtom,
  replaceMessagesAtom,
  messageSaveEffect,
  newChatSessionEffect,
  resetChatQueueAtom,
  restoreChatQueueAtom,
  restoreComposerDraftAtom,
  chatQueueRestoredAtom,
  byokProviderRequestAtom,
  selectedMessageIdsAtom,
  selectThreadModelAtom,
  threadAtom,
  sweepStorageAtom,
  threadMessagesAtom,
  threadSettingsOpenAtom,
  threadSaveEffect,
  waitForPersistence,
  waitForQueuedWrites,
  withOwnModel,
  withStandIn,
  noteStoredChat,
  readRecords,
  workspaceReadyAtom,
} from '@/store';
import type { IMessage, IThreads } from '@/store';
import ProjectBar from '@/components/Projects/ProjectBar';
import { loadProjectsAtom, projectsAtom, resetProjectsAtom } from '@/store/projects';
import type { modelProviderType } from 'utils';
import { useByokModelAvailability } from '@/hooks/useByokModelAvailability';
import { useVaultUnlock } from '@/hooks/useVaultUnlock';
import { useCanChat } from '@/hooks/useCanChat';
import { getChatsBusyElsewhere } from '@/utils/chat-tab-locks';
import {
  getActiveWorkspaceAccount,
  getAnonymousWorkspaceAccount,
  getMessages,
  getThreads,
  getUserSettings,
  hasClearedEmptyChats,
  hasDismissedDemoThreads,
  markEmptyChatsCleared,
  removeDemoThreads,
  setActiveWorkspaceAccount,
  updateThreads,
  updateThreadsWithMessages,
} from '@/utils/storage';
import {
  createDemoWorkspace,
  createUpdatedDemoWorkspace,
  DEMO_TO_RUN_ID,
  demosWithPrivateFile,
  hasOutdatedDemoThreads,
} from '@/utils/demo-threads';
import { findProject } from '@/utils/projects';
import { providerForModel } from '@/utils/byok-providers';
import {
  getProviderKey,
  areSavedKeysKnown,
  getProviderKeyStatus,
  getVaultSnapshot,
  hasLockedKeys,
} from '@/utils/byok-vault';
import { isStorageOutdated, noteFailedSave } from '@/utils/save-status';
import { abortAllStreams } from '@/utils/chat-stream-registry';
import { wasIncognitoChat } from '@/utils/incognito-session';
import { getRememberedNewChat } from '@/utils/new-chat-session';
import {
  claimSavedQueue,
  readQueuedPrompts,
  restoreQueuedMessages,
} from '@/utils/queued-prompts-session';

// Started before sign-in finishes: a duplicated tab waits a moment to learn it is one.
void claimSavedQueue();
import { isUntouchedChat } from '@/utils/thread-forks';
import ComposerPlace from '@/components/ComposerPlace';
import Input from '@/components/Input';
import MessageSelectionBar from '@/components/MessageSelectionBar';
import { getDisplayName } from '@/components/ModelCombobox';
import Thread from '@/components/Thread';
import WorkspaceLoading from '@/components/WorkspaceLoading';
import Loading from '@/loading';
import { Button } from '@/components/ui/button';
import { canToggleIncognitoAtom, useThreadForks } from '@/hooks/useThreadForks';
import { useSettingsPanel } from '@/hooks/useUrlPanel';
import { toast } from 'sonner';
import { ArrowRightIcon, HatGlassesIcon, KeyRoundIcon, SparklesIcon } from 'lucide-react';

import type { Route } from './+types/home';

// No meta of its own: the root's home page tags apply, and threads point back to the home page.

/** Whether the chat's provider has no key at all: one that is only locked is not missing. */
const isKeyMissing = (accountId: string, { settings }: IThreads[number]) =>
  areSavedKeysKnown(accountId) &&
  getProviderKeyStatus(accountId, providerForModel(settings.model, settings.modelProvider)) ===
    'missing';

const Home = ({ params: { threadId } }: Route.ComponentProps) => {
  const setThread = useSetAtom(threadAtom);
  const thread = useAtomValue(threadAtom);
  const hydrateThreadMessages = useSetAtom(hydrateThreadMessagesAtom);
  const clearThreadMessages = useSetAtom(clearThreadMessagesAtom);
  const clearSelectedMessages = useSetAtom(clearSelectedMessagesAtom);
  const replaceMessages = useSetAtom(replaceMessagesAtom);
  const messagesByThread = useAtomValue(threadMessagesAtom);
  const selectedMessageIds = useAtomValue(selectedMessageIdsAtom);
  const setConfig = useSetAtom(configAtom);
  const resetAssistants = useSetAtom(resetAssistantsAtom);
  const resetProjects = useSetAtom(resetProjectsAtom);
  const resetChatQueue = useSetAtom(resetChatQueueAtom);
  const restoreChatQueue = useSetAtom(restoreChatQueueAtom);
  const setThreadSettingsOpen = useSetAtom(threadSettingsOpenAtom);
  const { openSettings, closeSettings } = useSettingsPanel();
  const setWorkspaceReady = useSetAtom(workspaceReadyAtom);
  const [isWorkspaceLoaded, setIsWorkspaceLoaded] = useState(false);
  const store = useStore();
  const { keepChat } = useThreadForks();
  const canToggleIncognito = useAtomValue(canToggleIncognitoAtom);
  const messagesByThreadRef = useRef(messagesByThread);

  messagesByThreadRef.current = messagesByThread;

  const { isLoaded } = useAuth();
  const { user } = useUser();
  const signIn = useSignIn();
  const workspaceAccountId = user?.id ?? getAnonymousWorkspaceAccount();
  const { requestUnlock } = useVaultUnlock();
  // Adding or removing a key in Settings decides whether the composer is unlocked.
  const { canChat, hasByokKey } = useCanChat();
  const { models, textModels, findModel } = useByokModelAvailability();
  const selectThreadModel = useSetAtom(selectThreadModelAtom);
  const setByokProviderRequest = useSetAtom(byokProviderRequestAtom);

  // Signed out, a thread only runs on a model whose provider has a key, and new threads start on
  // a hosted model. Once a key is added, an empty chat moves to that provider's first model so the
  // composer appears without a trip to thread settings. In one with messages it only stands in.
  const usableModel =
    isLoaded && !user?.id
      ? textModels.find(
          (model) => !model.disabled && Boolean(getProviderKey(workspaceAccountId, model.provider))
        )
      : undefined;
  const byokFallbackModel =
    thread && !thread.metadata.isDemo && !hasByokKey ? usableModel : undefined;
  const openThreadId = thread?.id;
  const isEmptyChat = Boolean(openThreadId && !messagesByThread[openThreadId]?.length);

  const isStandInNeeded = Boolean(
    thread && byokFallbackModel && !isEmptyChat && isKeyMissing(workspaceAccountId, thread)
  );
  const usableModelRef = useRef(usableModel);
  usableModelRef.current = usableModel;

  // Before it is painted, or the composer would name the model that can't answer.
  useLayoutEffect(() => {
    if (!byokFallbackModel) return;
    if (isEmptyChat) {
      selectThreadModel({ name: byokFallbackModel.name, option: byokFallbackModel });
    } else if (isStandInNeeded) {
      setThread((current) =>
        current && current === thread ? withStandIn(current, byokFallbackModel) : current
      );
    }
  }, [byokFallbackModel, isEmptyChat, isStandInNeeded, selectThreadModel, setThread, thread]);

  // Its own key was added while another model stood in.
  const ownSettings = thread && withOwnModel(thread).settings;
  const isOwnModelBack = Boolean(
    ownSettings &&
    ownSettings !== thread.settings &&
    getProviderKey(
      workspaceAccountId,
      providerForModel(ownSettings.model, ownSettings.modelProvider)
    )
  );
  useEffect(() => {
    if (isOwnModelBack) setThread((current) => current && withOwnModel(current));
  }, [isOwnModelBack, setThread]);

  const openKeySettings = (provider: modelProviderType | 'any' = 'any') => {
    setByokProviderRequest(provider);
    openSettings('byok');
  };

  // Subscribe to thread, message side effects to save changes locally
  useAtomValue(threadSaveEffect);
  useAtomValue(messageSaveEffect);
  useAtomValue(newChatSessionEffect);

  const navigate = useNavigate();
  const location = useLocation();
  const locationRef = useRef(location);
  locationRef.current = location;

  // The new chat stays in memory until its first message, like any other.
  const startFromDemo = async () => {
    const newThread = getDefaultThread((await getUserSettings()) || undefined);
    setThread(newThread);
    replaceMessages([]);
    navigate(`/${newThread.id}`, { replace: true });
  };

  useEffect(() => {
    let cancelled = false;
    /** Corrects the address, keeping what it has open (Settings). */
    const moveTo = (pathname: string) => {
      const { search, state } = locationRef.current;
      void navigate({ pathname, search }, { replace: true, state });
    };

    if (!isLoaded) {
      const previousAccountId = getActiveWorkspaceAccount();
      setWorkspaceReady(false);
      abortAllStreams();
      resetChatQueue();
      setThreadSettingsOpen(false);
      // On the first load there is no previous account, and the address may have Settings open.
      if (previousAccountId !== null) closeSettings();
      setConfig(defaultConfig);
      resetAssistants();
      resetProjects();
      setThread(null);
      clearSelectedMessages();
      clearThreadMessages();
      store.set(leaveAccountDraftAtom, previousAccountId);
      setIsWorkspaceLoaded(false);

      void waitForPersistence().then(
        () => {
          if (!cancelled && getActiveWorkspaceAccount() === previousAccountId) {
            setActiveWorkspaceAccount(null);
          }
        },
        (error) => {
          console.error('Failed to finish saving the previous workspace', error);
          if (!cancelled && getActiveWorkspaceAccount() === previousAccountId) {
            setActiveWorkspaceAccount(null);
          }
        }
      );
      return () => {
        cancelled = true;
      };
    }

    const isStillOpen = () => !cancelled && getActiveWorkspaceAccount() === workspaceAccountId;

    /**
     * Once per account: empty chats saved before chats waited for a first message. A chat whose first
     * messages are still waiting to be written has them in memory, so it stays, and so does any chat
     * a fork was made from.
     */
    const removeOldEmptyChats = async () => {
      if (await hasClearedEmptyChats()) return;
      await enqueuePersistence(async () => {
        if (getActiveWorkspaceAccount() !== workspaceAccountId) return;
        const threads = await getThreads();
        const forkRootIds = new Set<string>(
          threads.flatMap(({ metadata }) => (metadata.fork ? [metadata.fork.rootId] : []))
        );
        const candidates = threads.filter(
          ({ id, metadata }) =>
            id !== store.get(threadAtom)?.id &&
            metadata.nameSource === 'default' &&
            !metadata.isDemo &&
            !metadata.fork &&
            !forkRootIds.has(id) &&
            !store.get(threadMessagesAtom)[id]?.length
        );
        const stored = await getMessages(candidates.map(({ id }) => id));
        const emptyIds = new Set<string>(
          candidates.map(({ id }) => id).filter((id) => !stored[id]?.length)
        );
        if (emptyIds.size) {
          await updateThreads((latest) => latest.filter(({ id }) => !emptyIds.has(id)));
          store.set(refreshThreadsAtom);
        }
        await markEmptyChatsCleared();
      });
    };

    /**
     * A fork left without anything sent in it is only a copy, so it goes. It stays when the chat it
     * was copied from is gone (it holds the only copy) or when it was forked itself.
     */
    const removeUntouchedForks = async () => {
      const { chats } = await readRecords();
      const incognitoThreads = store.get(incognitoThreadsAtom);
      const allThreads = [...chats, ...incognitoThreads];
      const knownIds = new Set<string>(allThreads.map(({ id }) => id));
      const incognitoIds = new Set<string>(incognitoThreads.map(({ id }) => id));
      const isUntouched = (thread: (typeof allThreads)[number], messages?: IMessage[]) =>
        !messages || isUntouchedChat(thread, messages);
      const candidates = allThreads.filter((thread) => {
        const { fork, incognito, nameSource, pinned } = thread.metadata;
        if (thread.id === store.get(threadAtom)?.id || !fork || !knownIds.has(fork.sourceId)) {
          return false;
        }
        // Saved from an incognito chat, it is the copy that lasts; renamed or pinned, it was wanted.
        if (
          (incognitoIds.has(fork.sourceId) && !incognito) ||
          nameSource === 'custom' ||
          pinned ||
          // Swapped back to its copied reply, it still holds the one asked for since.
          store.get(previousRepliesAtom)[thread.id]
        ) {
          return false;
        }
        return isUntouched(thread, store.get(threadMessagesAtom)[thread.id]);
      });
      if (!candidates.length) return;
      // Both copies must say so: another tab may have sent something in it since.
      const stored = await getMessages(candidates.map(({ id }) => id));
      if (!isStillOpen()) return;
      const untouchedForkIds = new Set<string>(
        candidates
          .filter((thread) => {
            const inMemory = store.get(threadMessagesAtom)[thread.id];
            return (
              thread.id !== store.get(threadAtom)?.id &&
              isUntouched(thread, inMemory) &&
              isUntouched(thread, stored[thread.id]) &&
              Boolean(inMemory || stored[thread.id])
            );
          })
          .map(({ id }) => id)
      );
      // A fork made from one of them is kept only while it stays, so a chain goes in one pass.
      for (let changed = true; changed;) {
        changed = false;
        for (const id of untouchedForkIds) {
          const hasKeptFork = allThreads.some(
            ({ id: forkId, metadata }) =>
              !untouchedForkIds.has(forkId) &&
              (metadata.fork?.sourceId === id || metadata.fork?.parentId === id)
          );
          if (hasKeptFork) {
            untouchedForkIds.delete(id);
            changed = true;
          }
        }
      }
      if (!untouchedForkIds.size) return;
      // Messages first: once an incognito record is gone, the message save no longer filters it.
      untouchedForkIds.forEach((id) => store.set(removeThreadMessagesAtom, id));
      store.set(incognitoThreadsAtom, (threads) =>
        threads.filter(({ id }) => !untouchedForkIds.has(id))
      );
      await enqueuePersistence(async () => {
        if (getActiveWorkspaceAccount() !== workspaceAccountId) return;
        // One sent in meanwhile in another tab is no longer untouched.
        const busy = await getChatsBusyElsewhere(workspaceAccountId);
        busy.forEach((id) => untouchedForkIds.delete(id));
        await updateThreads((latest) => latest.filter(({ id }) => !untouchedForkIds.has(id)));
      }).finally(() => store.set(refreshThreadsAtom));
    };

    const loadWorkspace = async () => {
      const previousAccountId = getActiveWorkspaceAccount();
      const isAccountChange = previousAccountId !== workspaceAccountId;
      const isInitialWorkspaceLoad = !isWorkspaceLoaded;
      if (isAccountChange || isInitialWorkspaceLoad) {
        setWorkspaceReady(false);
        setThread(null);
        setIsWorkspaceLoaded(false);
      }
      clearSelectedMessages();

      if (isAccountChange) {
        abortAllStreams();
        resetChatQueue();
        setThreadSettingsOpen(false);
        // Settings opened for the previous account close. On the first load there was none, and
        // Settings may have been opened on purpose, such as after connecting OpenRouter.
        if (previousAccountId !== null) closeSettings();
        clearThreadMessages();
        store.set(leaveAccountDraftAtom, previousAccountId);
        setConfig(defaultConfig);
        resetAssistants();
        resetProjects();

        try {
          await waitForPersistence();
        } catch (error) {
          console.error('Failed to finish saving the previous workspace', error);
        }
        if (cancelled) return;
      } else {
        // A change made just before, such as a pin or a rename, may still be queued. Read after
        // it, or the chat opened now would hold the old record and its next save would write it
        // back. A failed write was reported where it happened.
        await waitForQueuedWrites();
        if (cancelled) return;
      }
      setActiveWorkspaceAccount(workspaceAccountId);
      if (isAccountChange) forgetSyncedMessages();
      void store.set(restoreComposerDraftAtom).then((problem) => {
        if (problem) toast.info(problem, { id: 'draft-files', duration: 8000 });
      });

      try {
        const [records, userSettings, ownsSavedQueue] = await Promise.all([
          readRecords(),
          getUserSettings(),
          claimSavedQueue(),
          store.set(loadAssistantsAtom),
          store.set(loadProjectsAtom),
        ]);
        if (cancelled) return;

        let storedThreads = records.chats;
        const storedThreadIds = new Set<string>(storedThreads.map(({ id }) => id));
        const waitingPrompts = (
          ownsSavedQueue && !store.get(chatQueueRestoredAtom)
            ? readQueuedPrompts(workspaceAccountId)
            : []
        ).filter(({ threadId }) => storedThreadIds.has(threadId));
        // Only what the page needs to show. The other chats follow once it does.
        const isInMemory = threadId && threadId in store.get(threadMessagesAtom);
        const messages = await getMessages([
          ...new Set([
            ...(threadId && !isInMemory ? [threadId] : []),
            ...waitingPrompts.map(({ threadId }) => threadId),
          ]),
        ]);
        if (cancelled) return;
        // Prompts this tab had waiting come back on hold; anything else pending was cut off.
        const restoredQueue = restoreQueuedMessages(
          interruptPendingRequests(messages),
          waitingPrompts
        );
        let messagesAsStored = messages;
        let storedMessages = restoredQueue.messages;

        if (!storedThreads.length && !(await hasDismissedDemoThreads())) {
          const demoWorkspace = createDemoWorkspace();
          storedThreads = demoWorkspace.threads;
          storedMessages = messagesAsStored = demoWorkspace.messages;
          // Another tab may have saved chats, or restored them, since the list was read.
          await updateThreadsWithMessages(({ chats }) => {
            const storedIds = new Set<string>(chats.map(({ id }) => id));
            return {
              chats: [...demoWorkspace.threads.filter(({ id }) => !storedIds.has(id)), ...chats],
              messages: demoWorkspace.messages,
            };
          });
        } else if (hasOutdatedDemoThreads(storedThreads)) {
          // Swap an older demo set for the current one; the visitor's own chats stay as they are.
          const demoWorkspace = createUpdatedDemoWorkspace(storedThreads);
          const oldDemoIds = new Set<string>(
            storedThreads.filter(({ metadata }) => metadata.isDemo).map(({ id }) => id)
          );
          const withoutOldDemos = <T,>(entries: Record<string, T>) =>
            Object.fromEntries(Object.entries(entries).filter(([id]) => !oldDemoIds.has(id)));
          storedThreads = [
            ...storedThreads.filter(({ id }) => !oldDemoIds.has(id)),
            ...demoWorkspace.threads,
          ];
          storedMessages = { ...withoutOldDemos(storedMessages), ...demoWorkspace.messages };
          messagesAsStored = { ...messagesAsStored, ...demoWorkspace.messages };
          await updateThreadsWithMessages(({ chats }) => ({
            chats: [...chats.filter(({ metadata }) => !metadata.isDemo), ...demoWorkspace.threads],
            messages: {
              ...Object.fromEntries([...oldDemoIds].map((id) => [id, []])),
              ...demoWorkspace.messages,
            },
          }));
        }
        // Incognito chats live only in memory, so a reload ends them and their link opens a new
        // chat. So does a new chat's, which is kept only from its first message.
        const incognitoThreads = store.get(incognitoThreadsAtom);
        const openThread = isAccountChange ? null : store.get(threadAtom);
        // The open new chat, still empty, is reused rather than replaced: this runs again before
        // the address shows its id, which would otherwise make a second new chat.
        const openNewChat =
          openThread &&
          !openThread.metadata.incognito &&
          !openThread.metadata.isDemo &&
          !openThread.metadata.fork &&
          !findProject(store.get(projectsAtom), openThread.metadata) &&
          !messagesByThreadRef.current[openThread.id]?.length &&
          !storedThreads.some(({ id }) => id === openThread.id)
            ? openThread
            : null;
        // An empty chat being left is kept for the tab, so Back finds it as it was.
        if (
          openThread &&
          openThread.id !== threadId &&
          !openThread.metadata.isDemo &&
          !messagesByThreadRef.current[openThread.id]?.length
        ) {
          store.set(leftEmptyChatsAtom, (chats) =>
            [openThread, ...chats.filter(({ id }) => id !== openThread.id)].slice(
              0,
              MAX_LEFT_EMPTY_CHATS
            )
          );
        }
        const threadData = threadId
          ? storedThreads.find((thread) => thread.id === threadId) ||
            incognitoThreads.find((thread) => thread.id === threadId) ||
            (openThread?.id === threadId ? openThread : null) ||
            store.get(leftEmptyChatsAtom).find((thread) => thread.id === threadId) ||
            getRememberedNewChat(workspaceAccountId, threadId)
          : openNewChat || getDefaultThread(userSettings || undefined);

        // Open again, it is no longer a chat that was left; leaving it empty adds it back.
        if (threadData) {
          store.set(leftEmptyChatsAtom, (chats) =>
            chats.some(({ id }) => id === threadData.id)
              ? chats.filter(({ id }) => id !== threadData.id)
              : chats
          );
        }

        if (!threadData) {
          // A link from the previous account after switching is expected to be missing, so it
          // says nothing; an incognito chat that had messages explains itself.
          if (
            threadId &&
            (previousAccountId === null || !isAccountChange) &&
            wasIncognitoChat(threadId)
          ) {
            toast.info(
              "That chat isn't here. Incognito chats end when this tab closes or reloads."
            );
          }
          moveTo('/');
          return;
        }

        if (cancelled) return;
        // Here already, or the composer would first name the model that can't answer.
        const usableModel = usableModelRef.current;
        const hasMessages = Boolean(
          (storedMessages[threadData.id] ?? messagesByThreadRef.current[threadData.id])?.length
        );
        const standIn =
          hasMessages &&
          !threadData.metadata.isDemo &&
          isKeyMissing(workspaceAccountId, threadData) &&
          usableModel;
        // An incognito chat left without a message has nothing to keep, so it goes.
        const emptyIncognitoIds = incognitoThreads
          .filter(({ id }) => id !== threadData.id && !messagesByThreadRef.current[id]?.length)
          .map(({ id }) => id);
        if (emptyIncognitoIds.length) {
          // Messages first: once the record is gone, the message save no longer filters its id.
          emptyIncognitoIds.forEach((id) => store.set(removeThreadMessagesAtom, id));
          store.set(incognitoThreadsAtom, (threads) =>
            threads.filter(({ id }) => !emptyIncognitoIds.includes(id))
          );
        }
        setConfig(records.config);
        hydrateThreadMessages(storedMessages, messagesAsStored);
        // Only prompts whose chat is still here: the load may have removed some since.
        restoreChatQueue(
          restoredQueue.jobs.filter(
            ({ threadId, userMessageId }) =>
              storedThreads.some(({ id }) => id === threadId) &&
              storedMessages[threadId]?.some(({ id }) => id === userMessageId)
          )
        );
        if (restoredQueue.missingAttachments) {
          toast.info(
            'Some waiting prompts lost their files in the reload. Cancel one to get its text back, then add the files again.'
          );
        }
        if (records.storedIds.has(threadData.id)) noteStoredChat(threadData.id);
        setThread(standIn ? withStandIn(threadData, standIn) : threadData);
        setWorkspaceReady(true);
        setIsWorkspaceLoaded(true);
        toast.dismiss('load-failed');

        if (!threadId) moveTo(`/${threadData.id}`);

        const loadOthers = store.set(
          loadOtherChatsAtom,
          storedThreads.map(({ id }) => id)
        );
        if (isAccountChange) {
          void loadOthers.then((areLoaded) =>
            areLoaded ? store.set(sweepStorageAtom) : undefined
          );
        }
        // What can't be told from a chat that isn't loaded yet.
        void loadOthers
          .then(async (areLoaded) => {
            if (!areLoaded || cancelled) return;
            await removeOldEmptyChats();
            if (!cancelled) await removeUntouchedForks();
          })
          .catch((error) => console.error('Failed to remove chats with nothing in them', error));
      } catch (error) {
        if (cancelled) return;
        console.error('Failed to load the chats', error);
        // What is open here may not be saved, so it stays, and the notice says to reload.
        if (isStorageOutdated(error) && !isAccountChange && !isInitialWorkspaceLoad) {
          noteFailedSave('chats', error);
          return;
        }

        // The try before failed too. Another new chat would load again, and so on without end.
        if (!isAccountChange && threadId && store.get(threadAtom)?.id === threadId) {
          toast.error("Your chats and settings can't be read right now. Reload to try again.", {
            id: 'load-failed',
            duration: Infinity,
            action: { label: 'Reload', onClick: () => window.location.reload() },
          });
          return;
        }

        const threadData = getDefaultThread();
        // Nothing came back, but the queue may be saved from here on.
        restoreChatQueue([]);
        setThread(threadData);
        replaceMessages([]);
        setWorkspaceReady(true);
        setIsWorkspaceLoaded(true);
        moveTo(`/${threadData.id}`);
      }
    };

    void loadWorkspace();

    return () => {
      cancelled = true;
    };
  }, [
    isLoaded,
    navigate,
    clearThreadMessages,
    clearSelectedMessages,
    closeSettings,
    hydrateThreadMessages,
    replaceMessages,
    resetAssistants,
    resetProjects,
    resetChatQueue,
    restoreChatQueue,
    setConfig,
    setThread,
    setThreadSettingsOpen,
    setWorkspaceReady,
    isWorkspaceLoaded,
    store,
    threadId,
    user?.id,
    workspaceAccountId,
  ]);

  if (!isLoaded || !isWorkspaceLoaded) return <WorkspaceLoading />;

  // A demo captured with an API key shows what free models can't do, so its bar leads to a key.
  const demoKeyModel = thread?.metadata.isDemo ? thread.metadata.demoKeyModel : undefined;
  const demoNote = demoKeyModel
    ? 'Made with an API key.'
    : thread?.id === DEMO_TO_RUN_ID
      ? 'Press Run to draw the chart. Then try your own question.'
      : 'Try it with your own question.';
  // A key for any provider counts, not just the one that made the demo.
  const hasUsableKey = getVaultSnapshot(workspaceAccountId).providers.length > 0;
  const hasOwnKey = hasUsableKey || hasLockedKeys(workspaceAccountId);
  // Its model ran Python by itself, which free ones can't.
  const demoRanPython = Boolean(
    demoKeyModel &&
    thread &&
    messagesByThread[thread.id]?.some(({ pythonRuns }) => pythonRuns?.length)
  );
  const demoPythonNote = `The AI ran code to make this, using an API key. ${
    hasOwnKey
      ? 'To do this with yours, pick a model that can run code.'
      : 'With free models, you press Run yourself.'
  }`;
  const demoHasPrivateFile = Boolean(thread && demosWithPrivateFile.has(thread.id));
  // Signed out, a demo offers sign-in or a key right away instead of a new chat that asks again.
  const composerState = selectedMessageIds.length
    ? 'selection'
    : thread?.metadata.isDemo && (canChat || (demoKeyModel && hasUsableKey))
      ? 'demo'
      : !canChat && !isStandInNeeded
        ? 'sign-in'
        : 'composer';

  return (
    <Suspense fallback={<Loading />}>
      <div className="file-drop-scope flex h-full min-h-0 min-w-0 flex-col">
        <ProjectBar model={thread ? findModel(thread.settings.model) : undefined} />
        <section className="file-drop-recede isolate min-h-0 min-w-0 flex-1">
          <Thread className="h-full" findModel={findModel} models={models} />
        </section>
        {/* A soft fade, not a hairline, marks where the thread scrolls under the composer. */}
        <section className="relative shrink-0 bg-background px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-linear-to-t before:from-background before:to-transparent sm:px-5 sm:pt-3">
          {/* An empty incognito chat says so in its greeting; the bar takes over once it has messages. */}
          {thread?.metadata.incognito &&
            Boolean(messagesByThread[thread.id]?.length) &&
            !selectedMessageIds.length && (
              <div className="mx-auto mb-2 flex w-full max-w-4xl items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/40 py-1 pr-1 pl-3">
                <p className="flex min-w-0 items-center gap-2 text-xs leading-5 text-muted-foreground">
                  <HatGlassesIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-foreground"
                  />
                  <span>Incognito - not saved. Ends when this tab closes or reloads.</span>
                </p>
                {/* While the header switch shows (nothing sent yet), it is the one way back. */}
                {!(canToggleIncognito && canChat) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs pointer-coarse:h-9"
                    onClick={() => void keepChat(thread.id)}>
                    Save chat
                  </Button>
                )}
              </div>
            )}
          <ComposerPlace kind={composerState}>
            {selectedMessageIds.length > 0 ? (
              <MessageSelectionBar />
            ) : composerState === 'demo' ? (
              <div
                data-shell-box
                className="@container rounded-2xl border border-transparent px-4 py-3">
                {/* By the bar's own width: an open sidebar leaves a tablet as little room as a phone. */}
                <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center @lg:justify-between @lg:gap-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <SparklesIcon className="size-4 shrink-0 text-primary" />
                    <p className="min-w-0 text-sm text-muted-foreground">
                      {demoRanPython ? demoPythonNote : demoNote}
                      {demoHasPrivateFile && (
                        <>
                          {' '}
                          Companies behind free models may review what you send. Private file?{' '}
                          <button
                            type="button"
                            className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => openKeySettings()}>
                            Use your own key
                          </button>
                          .
                        </>
                      )}
                    </p>
                  </div>
                  {/* Free models can't search or make images, so the key is the way in here. */}
                  <div className="flex flex-wrap gap-2 @lg:shrink-0">
                    {demoKeyModel && !hasOwnKey && (
                      <Button
                        type="button"
                        className="flex-1 @lg:flex-none"
                        onClick={() => openKeySettings()}>
                        <KeyRoundIcon className="size-4" />
                        Add your key
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant={demoKeyModel && !hasOwnKey ? 'outline' : 'default'}
                      className="flex-1 @lg:flex-none"
                      onClick={() => void startFromDemo()}>
                      Start chatting
                      <ArrowRightIcon className="ml-2 size-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : composerState === 'sign-in' ? (
              <div data-shell-box className="rounded-2xl border border-transparent px-4 py-3">
                <div className="flex items-center justify-between gap-4">
                  <p className="text-sm text-foreground">
                    {thread?.metadata.isDemo ? demoNote : 'Sign in to start chatting.'}
                  </p>
                  {demoKeyModel ? (
                    <Button type="button" className="shrink-0" onClick={() => openKeySettings()}>
                      <KeyRoundIcon className="size-4" />
                      Add your key
                    </Button>
                  ) : (
                    <Button type="button" className="shrink-0" onClick={signIn}>
                      Try now
                      <ArrowRightIcon className="ml-2 size-4" />
                    </Button>
                  )}
                </div>
                {/* The quieter route: no account, nothing through our servers. */}
                <p className="mt-3 border-t border-primary/10 pt-3 text-xs leading-5 text-muted-foreground max-sm:leading-6">
                  {hasLockedKeys(workspaceAccountId) ? (
                    <>
                      Your saved keys are locked.{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => void requestUnlock()}>
                        Unlock them
                      </button>{' '}
                      to chat privately
                      {byokFallbackModel ? (
                        <>
                          ,{' '}
                          {/* On touch a line of its own, so it isn't pressed instead of Unlock. */}
                          <span className="pointer-coarse:block">
                            or{' '}
                            <button
                              type="button"
                              className="rounded-sm text-left font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
                              onClick={() => {
                                selectThreadModel({
                                  name: byokFallbackModel.name,
                                  option: byokFallbackModel,
                                });
                                // Not on touch, where it would open the keyboard unasked.
                                if (!matchMedia('(hover: hover) and (pointer: fine)').matches)
                                  return;
                                requestAnimationFrame(() =>
                                  document.querySelector<HTMLElement>('.composer-editor')?.focus()
                                );
                              }}>
                              use {getDisplayName(byokFallbackModel)}
                            </button>{' '}
                            instead.
                          </span>
                        </>
                      ) : (
                        '.'
                      )}
                    </>
                  ) : demoKeyModel ? (
                    <>
                      Or{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={signIn}>
                        sign in to chat free
                      </button>
                      , without web search, images or videos.
                      {demoRanPython && ' If the AI writes code, you press Run.'}
                    </>
                  ) : demoHasPrivateFile ? (
                    <>
                      Companies behind free models may review what you send. Private file?{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => openKeySettings()}>
                        Use your own key
                      </button>
                      , no account needed.
                    </>
                  ) : thread?.metadata.isDemo ? (
                    <>
                      Or{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => openKeySettings()}>
                        use your own key
                      </button>
                      , no account needed.
                    </>
                  ) : (
                    <>
                      Prefer to keep it private?{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => openKeySettings()}>
                        Use your own key
                      </button>
                      ,{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => openKeySettings('openrouter')}>
                        connect OpenRouter
                      </button>{' '}
                      or{' '}
                      <button
                        type="button"
                        className="rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => openKeySettings('ollama')}>
                        run Ollama offline
                      </button>
                      . Your chats go straight from your browser to the provider.
                    </>
                  )}
                </p>
              </div>
            ) : (
              <Input />
            )}
          </ComposerPlace>
        </section>
      </div>
    </Suspense>
  );
};

export default Home;
