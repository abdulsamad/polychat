import type { ImageAttachment } from 'utils';
import { atom } from 'jotai';
import { atomEffect } from 'jotai-effect';

import {
  chatsBusyElsewhereAtom,
  deletedProjectFilesAtom,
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
  addFilesToProject,
  getProjectFiles,
  getProjectWithFiles,
  setProjectFiles,
  setProjectSearch,
  type Project,
  type UnsavedProject,
} from '@/utils/projects';
import { keepFileTexts } from '@/utils/project-files';
import { collectFileIds, getActiveWorkspaceAccount, updateProjects } from '@/utils/storage';
import { storeProjectFiles } from '@/utils/stored-files';
import { getFamilyIds } from '@/utils/thread-forks';

/** Newest first. */
export const projectsAtom = atom<Project[]>([]);

/** The project the open chat is in. */
export const threadProjectAtom = atom((get) => {
  const thread = get(threadAtom);
  return thread ? findProject(get(projectsAtom), thread.metadata) : undefined;
});

/** The open chat's project if it has files, for what asks whether the chat uses the web. */
export const projectWithFilesAtom = atom((get) => {
  const project = get(threadProjectAtom);
  return getProjectWithFiles(project?.id, project?.files);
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
  async (_get, set, change?: (projects: Project[]) => Project[], fileIds?: Iterable<string>) => {
    const accountId = getActiveWorkspaceAccount();
    const projects = await updateProjects(change, fileIds);
    if (getActiveWorkspaceAccount() === accountId) {
      set(projectsAtom, projects);
      keepFileTexts(collectFileIds(projects));
    }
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

/**
 * Its chats keep its id, which puts them in the main list until it is restored. Its files stay until
 * `forgetProjectFilesAtom` is given what this resolves to.
 */
export const deleteProjectAtom = atom(null, async (_get, set, id: Project['id']) => {
  const holder: { project?: Project } = {};
  set(deletedProjectFilesAtom, (held) => [...held, holder]);
  await set(changeProjectsAtom, (projects) => {
    holder.project = projects.find((project) => project.id === id);
    return projects.filter((project) => project !== holder.project);
  });
  return holder;
});

export class ProjectGoneError extends Error {}

/** Changes a project as it is stored now. Rejects when it was deleted elsewhere. */
const changeProjectAtom = atom(
  null,
  (
    _get,
    set,
    {
      id,
      change,
      fileIds,
    }: {
      id: Project['id'];
      change: (project: Project) => Project;
      fileIds?: Iterable<string>;
    }
  ) =>
    set(
      changeProjectsAtom,
      (projects) => {
        if (!projects.some((project) => project.id === id)) {
          throw new ProjectGoneError('This project was deleted.');
        }
        return projects.map((project) => (project.id === id ? change(project) : project));
      },
      fileIds
    )
);

export const setProjectSearchAtom = atom(
  null,
  (_get, set, { id, isOn }: { id: Project['id']; isOn: boolean }) =>
    set(changeProjectAtom, { id, change: (project) => setProjectSearch(project, isOn) })
);

/** Keeps the files once each and adds them. Resolves to the names of those it didn't add. */
export const addProjectFilesAtom = atom(
  null,
  async (_get, set, { id, files }: { id: Project['id']; files: readonly ImageAttachment[] }) => {
    const stored = await storeProjectFiles(files);
    let result = { duplicates: [] as string[], leftOut: [] as string[] };
    await set(changeProjectAtom, {
      id,
      fileIds: collectFileIds(stored),
      change: (project) => {
        const { project: changed, ...others } = addFilesToProject(project, stored);
        result = others;
        return changed;
      },
    });
    return result;
  }
);

/** The file stays until `forgetProjectFilesAtom` is given what this resolves to. */
export const removeProjectFileAtom = atom(
  null,
  async (_get, set, { id, fileId }: { id: Project['id']; fileId: ImageAttachment['id'] }) => {
    const holder: { file?: ImageAttachment; index: number } = { index: -1 };
    set(deletedProjectFilesAtom, (held) => [...held, holder]);
    await set(changeProjectAtom, {
      id,
      change: (project) => {
        const files = getProjectFiles(project);
        holder.index = files.findIndex(({ id }) => id === fileId);
        if (holder.index === -1) return project;
        holder.file = files[holder.index];
        return setProjectFiles(project, files.toSpliced(holder.index, 1));
      },
    });
    return holder;
  }
);

export const restoreProjectFileAtom = atom(
  null,
  (_get, set, { id, file, index }: { id: Project['id']; file: ImageAttachment; index: number }) =>
    set(changeProjectAtom, {
      id,
      change: (project) => {
        const files = getProjectFiles(project);
        return files.some(({ fileId }) => fileId === file.fileId)
          ? project
          : setProjectFiles(project, files.toSpliced(index, 0, file));
      },
    })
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
  keepFileTexts(new Set());
  set(projectFormAtom, null);
  set(projectDraftsAtom, {});
});
