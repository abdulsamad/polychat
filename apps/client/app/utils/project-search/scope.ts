/*
 * What a reply may search: the files of its project and the chats in it, read anew for each search.
 */
import type { useStore } from 'jotai';

import { loadChatAtom, readRecords, type IMessage, type IThreads } from '@/store';
import {
  getSearchableText,
  isSearchableFile,
  listPages,
  readProjectFiles,
} from '@/utils/project-files';
import { findProject, getProjectFiles, isProjectSearchOn } from '@/utils/projects';
import { getReplyAnswer } from '@/utils/reply-steps';
import { getActiveWorkspaceAccount, updateProjects } from '@/utils/storage';
import type { SearchedPart } from './passages';

/** A message, a page, or all of a file that has none. */
export interface ProjectPart extends SearchedPart {
  messageId?: string;
  role?: IMessage['role'];
  date?: number;
  page?: number;
}

export interface ProjectDocument {
  title: string;
  chatId?: string;
  /** What is in the file, as the file store names it. */
  fileKey?: string;
  parts: ProjectPart[];
}

export interface ProjectContents {
  documents: ProjectDocument[];
  /** Names of files that were read only up to a limit, and of those that have no text to search. */
  cutFiles: string[];
  unreadFiles: string[];
  /** Pages with little or no text, such as scans, as in "2-5, 9". A few may just be blank. */
  emptyPages: { title: string; pages: string; areMany: boolean }[];
  areChatsMissing: boolean;
}

/** Gives nothing once the project is gone or its search is off. */
export type ReadProject = () => Promise<ProjectContents | undefined>;

export interface OpenChat {
  id: string;
  /** Its messages before the prompt, and those of them that the model has already. */
  historyIds: ReadonlySet<string>;
  sentIds: ReadonlySet<string>;
}

type Store = ReturnType<typeof useStore>;

const MAX_QUESTION_CHARS = 200;
/** The share of a PDF's pages without text from which it is probably part scan. */
const MANY_EMPTY = 0.2;
/** An imported chat's name can be of any length, and goes along with each of its passages. */
const MAX_TITLE_CHARS = 200;
const cutTitle = (title: string) => title.slice(0, MAX_TITLE_CHARS);

const hasText = ({ type, content, metadata }: IMessage) =>
  type === 'text' && !metadata.requestState && Boolean(content.trim());

/** Forks after the chats they came from, so a message they share is found where it was written. */
const sortChats = (chats: IThreads, openId: string) => {
  const place = ({ id, metadata }: IThreads[number]) =>
    id === openId ? -1 : (metadata.fork?.depth ?? 0);
  return [...chats].sort((a, b) => place(a) - place(b));
};

const readChats = (
  chats: IThreads,
  messagesOf: ReadonlyMap<string, readonly IMessage[]>,
  { id: openId, historyIds, sentIds }: OpenChat
) => {
  // A fork's copies keep the ids of the messages.
  const seen = new Set(sentIds);
  return sortChats(chats, openId).map(({ id, metadata }): ProjectDocument => {
    const name = cutTitle(metadata.name);
    let question = '';
    const parts = (messagesOf.get(id) ?? []).flatMap((message): ProjectPart[] => {
      const { id: messageId, role, content, metadata } = message;
      if (!hasText(message)) return [];
      const about = role === 'assistant' ? `${name}\n${question}` : name;
      if (role === 'user') question = content.slice(0, MAX_QUESTION_CHARS);
      if (seen.has(messageId) || (id === openId && !historyIds.has(messageId))) return [];
      seen.add(messageId);
      const text = role === 'assistant' ? getReplyAnswer(message).text : content;
      return text.trim() ? [{ text, about, messageId, role, date: metadata.timestamp }] : [];
    });
    return { title: name, chatId: id, parts };
  });
};

export const createProjectReader = (
  store: Store,
  projectId: string,
  openChat: OpenChat
): ReadProject => {
  const accountId = getActiveWorkspaceAccount();
  return async () => {
    const project = (await updateProjects()).find(({ id }) => id === projectId);
    if (!project || !isProjectSearchOn(project)) return undefined;
    const [reads, { chats: all }] = await Promise.all([
      readProjectFiles(getProjectFiles(project).filter(isSearchableFile)),
      readRecords(),
    ]);
    const chats = all.filter(({ metadata }) => findProject([project], metadata));
    const messagesOf = new Map<string, readonly IMessage[]>();
    let areChatsMissing = false;
    await Promise.all(
      chats.map(async ({ id }) => {
        try {
          messagesOf.set(id, await store.set(loadChatAtom, id));
        } catch (error) {
          console.error('Failed to read a chat to search it', error);
          areChatsMissing = true;
        }
      })
    );
    if (getActiveWorkspaceAccount() !== accountId) return undefined;

    const files = reads.map((read) => ({
      title: cutTitle(read.file.name),
      fileKey: read.file.fileId,
      ...getSearchableText(read),
    }));
    return {
      documents: [
        ...files.map(({ title, fileKey, parts }): ProjectDocument => ({
          title,
          fileKey,
          parts: parts.map((part) => ({ ...part, about: title })),
        })),
        ...readChats(chats, messagesOf, openChat),
      ].filter(({ parts }) => parts.length),
      cutFiles: files.flatMap(({ title, parts, isWhole }) =>
        parts.length && !isWhole ? [title] : []
      ),
      unreadFiles: files.flatMap(({ title, parts }) => (parts.length ? [] : [title])),
      emptyPages: files.flatMap(({ title, parts, emptyPages }) =>
        parts.length && emptyPages.length
          ? [
              {
                title,
                pages: listPages(emptyPages),
                areMany: emptyPages.length > MANY_EMPTY * (emptyPages.length + parts.length),
              },
            ]
          : []
      ),
      areChatsMissing,
    };
  };
};

/**
 * Whether a search could find anything: a file with text, or another chat. Asked before the request,
 * so a chat alone in its project is sent as it would be without a project.
 */
export const hasProjectToSearch = async (store: Store, projectId: string, openChatId: string) => {
  const project = (await updateProjects()).find(({ id }) => id === projectId);
  if (!project || !isProjectSearchOn(project)) return false;
  const { chats } = await readRecords();
  for (const { id, metadata } of chats) {
    if (id === openChatId || !findProject([project], metadata)) continue;
    if ((await store.set(loadChatAtom, id)).some(hasText)) return true;
  }
  const reads = await readProjectFiles(getProjectFiles(project).filter(isSearchableFile));
  return reads.some((read) => getSearchableText(read).parts.length > 0);
};
