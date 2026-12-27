import { atom } from 'jotai';
import { atomEffect } from 'jotai-effect';

import {
  chatsBusyElsewhereAtom,
  incognitoThreadsAtom,
  noteStoredChat,
  readRecords,
  refreshThreadsAtom,
  restoredCountAtom,
  saveChatsMetadata,
  threadAtom,
  waitForQueuedWrites,
  workspaceReadyAtom,
  type IThreads,
  type ThreadId,
} from '@/store';
import { deleteStoredChatsAtom } from '@/store/delete-chats';
import {
  addProjects,
  findProject,
  saveProjectDraft,
  type Project,
  type UnsavedProject,
} from '@/utils/projects';
import { getActiveWorkspaceAccount, updateProjects } from '@/utils/storage';
import { getFamilyIds } from '@/utils/thread-forks';

/** Newest first. */
export const projectsAtom = atom<Project[]>([]);

/** The project the open chat is in. */
export const threadProjectAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? findProject(get(projectsAtom), thread.metadata) : undefined;
});

/** The project being written: a new one, or `id`. A new one takes `threadId` in, or else opens. */
export const projectFormAtom = atom<{ id?: Project['id']; threadId?: ThreadId } | null>(null);
/** Unsaved text per project ('' for a new one), for when its window is closed by accident. */
export const projectDraftsAtom = atom<Partial<Record<string, UnsavedProject>>>({});

const CHANNEL = 'polychat-projects';

/** Has the account's other tabs load its projects, and which chats are in them, again. */
export const announceProjects = (accountId = getActiveWorkspaceAccount()) => {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(accountId);
  channel.close();
};

const changeProjectsAtom = atom(
  null,
  async (_get, set, change?: (projects: Project[]) => Project[]) => {
    const accountId = getActiveWorkspaceAccount();
    const projects = await updateProjects(change);
    if (getActiveWorkspaceAccount() === accountId) set(projectsAtom, projects);
    if (change) announceProjects(accountId);
  }
);

/** Never rejects: chats must open even when the projects can't be read. */
export const loadProjectsAtom = atom(null, async (_get, set) => {
  try {
    await set(changeProjectsAtom);
  } catch (error) {
    console.error('Failed to load projects', error);
  }
});

/** Saves a draft over `id`, or as a new project. Rejects when it can't be stored. */
export const saveProjectAtom = atom(
  null,
  async (_get, set, { draft, id }: { draft: UnsavedProject; id?: Project['id'] }) => {
    const options = { id: id ?? crypto.randomUUID(), now: Date.now() };
    let saved!: Project;
    await set(changeProjectsAtom, (projects) => {
      const result = saveProjectDraft(projects, draft, options);
      saved = result.saved;
      return result.projects;
    });
    return saved;
  }
);

/** Its chats keep its id, which puts them in the main list until it is restored. */
export const deleteProjectAtom = atom(null, (_get, set, id: Project['id']) =>
  set(changeProjectsAtom, (projects) => projects.filter((other) => other.id !== id))
);

/**
 * Deletes the chats the person confirmed, but not one that has left the project since. Any others in
 * it stay. Resolves to the ids that went.
 */
export const deleteProjectChatsAtom = atom(
  null,
  async (_get, set, { project, ids }: { project: Project; ids: readonly ThreadId[] }) => {
    const { deletedIds } = await set(deleteStoredChatsAtom, (stored) =>
      stored
        .filter(({ id, metadata }) => ids.includes(id) && findProject([project], metadata))
        .map(({ id }) => id)
    );
    return deletedIds;
  }
);

export const restoreProjectAtom = atom(null, (_get, set, project: Project) =>
  set(changeProjectsAtom, (projects) => addProjects(projects, [project]))
);

type ProjectId = Project['id'] | undefined;
type Places = ReadonlyMap<ThreadId, ProjectId>;

/**
 * Puts chats in the projects `getPlaces` gives. Resolves to where they were before, or to null, with
 * nothing moved, while another tab is sending in one of them.
 */
const placeChatsAtom = atom(
  null,
  async (get, set, getPlaces: (chats: IThreads) => Places): Promise<Places | null> => {
    const accountId = getActiveWorkspaceAccount();
    const withIncognito = (stored: IThreads) => [...get(incognitoThreadsAtom), ...stored];
    const { chats } = await readRecords();
    const busy = get(chatsBusyElsewhereAtom);
    if ([...getPlaces(withIncognito(chats)).keys()].some((id) => busy[id])) return null;

    let places: Places = new Map();
    let before: Places = new Map();
    await saveChatsMetadata((stored) => {
      const all = withIncognito(stored);
      places = getPlaces(all);
      before = new Map(
        all.flatMap(({ id, metadata }) => (places.has(id) ? [[id, metadata.projectId]] : []))
      );
      return new Map([...places].map(([id, projectId]) => [id, { projectId }]));
    });
    announceProjects(accountId);
    if (getActiveWorkspaceAccount() !== accountId) return before;
    const place = <T extends IThreads[number]>(chat: T): T =>
      places.has(chat.id)
        ? { ...chat, metadata: { ...chat.metadata, projectId: places.get(chat.id) } }
        : chat;
    // Incognito forks aren't in it until they are saved.
    set(incognitoThreadsAtom, (threads) => threads.map(place));
    const open = get(threadAtom);
    if (open && places.has(open.id)) {
      if (!open.metadata.incognito) noteStoredChat(open.id);
      set(threadAtom, place(open));
    }
    set(refreshThreadsAtom);
    return before;
  }
);

/** Moves a chat and its fork family into a project, or out of any. */
export const moveToProjectAtom = atom(
  null,
  (_get, set, { threadId, projectId }: { threadId: ThreadId; projectId: ProjectId }) =>
    set(
      placeChatsAtom,
      (chats) => new Map([...getFamilyIds(chats, threadId)].map((id) => [id, projectId]))
    )
);

/** Takes a move back, for each chat that is still where it put it. */
export const undoMoveAtom = atom(
  null,
  (_get, set, { before, movedTo }: { before: Places; movedTo: ProjectId }) =>
    set(
      placeChatsAtom,
      (chats) =>
        new Map(
          chats.flatMap(({ id, metadata }) =>
            before.has(id) && metadata.projectId === movedTo ? [[id, before.get(id)]] : []
          )
        )
    )
);

/** A chat being moved in the sidebar, which follows it there once its list has the change. */
export const movedChatAtom = atom<{
  id: ThreadId;
  metadata: Pick<IThreads[number]['metadata'], 'pinned' | 'projectId'>;
} | null>(null);

/** Loads what another tab changed: the projects, and which one the open chat is in. */
const syncProjectsAtom = atom(null, async (get, set) => {
  const accountId = getActiveWorkspaceAccount();
  await set(loadProjectsAtom);
  set(refreshThreadsAtom);
  try {
    await waitForQueuedWrites();
    const { chats, storedIds } = await readRecords();
    const open = get(threadAtom);
    if (!open || getActiveWorkspaceAccount() !== accountId || !storedIds.has(open.id)) return;
    const projectId = chats.find(({ id }) => id === open.id)?.metadata.projectId;
    if (projectId === open.metadata.projectId) return;
    // As it is stored, or it would be saved as a change made here.
    noteStoredChat(open.id);
    set(threadAtom, { ...open, metadata: { ...open.metadata, projectId } });
  } catch (error) {
    console.error("Failed to load the open chat's project", error);
  }
});

export const projectsSyncEffect = atomEffect((get, set) => {
  const isRestored = get(restoredCountAtom) > 0;
  if (!get(workspaceReadyAtom)) return;
  if (isRestored) void set(loadProjectsAtom);
  if (typeof BroadcastChannel === 'undefined') return;
  const accountId = getActiveWorkspaceAccount();
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }) => {
    if (data === accountId && data === getActiveWorkspaceAccount()) void set(syncProjectsAtom);
  };
  return () => channel.close();
});

/** Forgets one account's projects before another's load, or once everything is deleted. */
export const resetProjectsAtom = atom(null, (_get, set) => {
  set(projectsAtom, []);
  set(projectFormAtom, null);
  set(projectDraftsAtom, {});
});
