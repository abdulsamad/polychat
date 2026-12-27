import type { ImageAttachment } from 'utils';

import type { IThread, IThreads } from '@/store';

/**
 * A project groups chats about one subject and gives them shared instructions and files. Each chat holds its
 * project's id, so one whose project is gone is in no project, and is in it again if it comes back.
 * Run `utils/projects.test.ts` (see its header) after changing it.
 */
export interface Project {
  id: string;
  name: string;
  /** Empty when the project only groups its chats. */
  instructions: string;
  /** Kept once each in the file store, so without their data. Unset for none. */
  files?: ImageAttachment[];
  /** Models may not search its files and chats. Unset, they may. */
  isSearchOff?: true;
  createdAt: number;
}

export type ProjectDraft = Pick<Project, 'name' | 'instructions'>;

/** Unsaved text, with the saved version an edit started from. */
export type UnsavedProject = ProjectDraft & { base?: ProjectDraft };

export const MAX_PROJECT_NAME = 60;
/** What the server accepts too (`projectInstructions` in packages/utils/src/schemas.ts). */
export const MAX_PROJECT_INSTRUCTIONS = 4000;

export const emptyProjectDraft: ProjectDraft = { name: '', instructions: '' };

type Metadata = IThread<string>['metadata'];

/**
 * The project a chat is in. An incognito chat is in none, but holds the id it would have, so saved
 * or switched back it is with its family again.
 */
export const findProject = (
  projects: readonly Project[],
  { projectId, incognito, isDemo }: Pick<Metadata, 'projectId' | 'incognito' | 'isDemo'>
) => (projectId && !incognito && !isDemo ? projects.find(({ id }) => id === projectId) : undefined);

/** What a project's chats send with a prompt. */
export const getProjectInstructions = (project: Project | undefined) =>
  project?.instructions || undefined;

/** One list for none: what follows it is worked out again only when it changes. */
const NO_FILES: readonly ImageAttachment[] = [];

export const getProjectFiles = (project: Project | undefined) => project?.files ?? NO_FILES;

/** The project without its files when `files` has none, as one that never had any. */
export const setProjectFiles = (
  { files: _files, ...project }: Project,
  files: readonly ImageAttachment[]
): Project => (files.length ? { ...project, files: [...files] } : project);

/** Whether models may search the project's files and chats, for its page and for each request. */
export const isProjectSearchOn = (project: Pick<Project, 'isSearchOff'>) => !project.isSearchOff;

export const setProjectSearch = (
  { isSearchOff: _isOff, ...project }: Project,
  isOn: boolean
): Project => (isOn ? project : { ...project, isSearchOff: true });

/**
 * The id of a chat's project and those of its files when they go out with the prompts, which holds
 * the web back. One string, so atoms that give it change only when it does.
 */
export const getProjectWithFiles = (
  projectId: string | undefined,
  files: readonly ImageAttachment[] | undefined
) =>
  projectId && files?.length
    ? [projectId, ...files.map(({ id, fileId }) => fileId ?? id)].join(' ')
    : undefined;

/** As much as Python holds at once, which is what a chat can have too. */
export const MAX_PROJECT_MB = 200;

/** "a.csv and 2 more" */
export const listFirst = ([first, ...others]: readonly string[]) =>
  `${first}${others.length ? ` and ${others.length} more` : ''}`;

const sumSizes = (files: readonly { size: number }[]) =>
  files.reduce((sum, { size }) => sum + size, 0);

/** Those that still fit beside the project's files, in order, and the names of the others. */
export const fitInProject = <T extends { name: string; size: number }>(
  added: readonly T[],
  held: readonly { size: number }[]
) => {
  let left = MAX_PROJECT_MB * 1024 * 1024 - sumSizes(held);
  const fitting: T[] = [];
  const leftOut: string[] = [];
  for (const file of added) {
    if (file.size > left) leftOut.push(file.name);
    else {
      fitting.push(file);
      left -= file.size;
    }
  }
  return { fitting, leftOut };
};

/** Adds stored files, but for those it has already, told by what is in them. */
export const addFilesToProject = (project: Project, added: readonly ImageAttachment[]) => {
  const files = [...getProjectFiles(project)];
  const duplicates: string[] = [];
  const leftOut: string[] = [];
  for (const file of added) {
    if (files.some(({ fileId }) => fileId === file.fileId)) duplicates.push(file.name);
    else if (fitInProject([file], files).leftOut.length) leftOut.push(file.name);
    else files.push(file);
  }
  return { project: setProjectFiles(project, files), duplicates, leftOut };
};

/** Pinned chats first, each part in the order given. */
export const sortProjectChats = (threads: IThreads) => [
  ...threads.filter(({ metadata }) => metadata.pinned),
  ...threads.filter(({ metadata }) => !metadata.pinned),
];

export interface ProjectProblems {
  name?: string;
  instructions?: string;
}

/** What stops a draft from being saved. */
export const getProjectProblems = ({ name, instructions }: ProjectDraft): ProjectProblems => {
  const problems: ProjectProblems = {};
  if (!name.trim()) problems.name = 'Add a name.';
  else if (name.trim().length > MAX_PROJECT_NAME)
    problems.name = `Use ${MAX_PROJECT_NAME} characters or fewer.`;
  if (instructions.trim().length > MAX_PROJECT_INSTRUCTIONS)
    problems.instructions = 'Too long. Shorten it to save.';
  return problems;
};

/** An edit over what is saved now: a field it left alone follows a change made in another tab. */
export const rebaseProjectDraft = (
  { base, name, instructions }: UnsavedProject,
  saved?: ProjectDraft
): ProjectDraft => ({
  name: base && saved && name === base.name ? saved.name : name,
  instructions:
    base && saved && instructions === base.instructions ? saved.instructions : instructions,
});

/** The list with a draft saved over `id`, added first when it isn't there. */
export const saveProjectDraft = (
  projects: readonly Project[],
  unsaved: UnsavedProject,
  { id, now }: { id: string; now: number }
) => {
  const existing = projects.find((project) => project.id === id);
  const { name, instructions } = rebaseProjectDraft(unsaved, existing);
  const saved: Project = {
    ...existing,
    id,
    name: name.trim(),
    // Trimmed once, here: a provider's cache needs the same text on every turn.
    instructions: instructions.trim(),
    createdAt: existing?.createdAt ?? now,
  };
  return {
    saved,
    projects: existing
      ? projects.map((project) => (project.id === id ? saved : project))
      : [saved, ...projects],
  };
};

/** The list with those it lacks added, newest first. */
export const addProjects = (projects: readonly Project[], added: readonly Project[]) => {
  const ids = new Set(projects.map(({ id }) => id));
  const missing = added.filter(({ id }) => !ids.has(id));
  return missing.length
    ? [...projects, ...missing].sort((a, b) => b.createdAt - a.createdAt)
    : [...projects];
};
