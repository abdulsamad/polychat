import type { IThread, IThreads } from '@/store';

/**
 * A project groups chats about one subject and gives them shared instructions. Each chat holds its
 * project's id, so one whose project is gone is in no project, and is in it again if it comes back.
 * Run `utils/projects.test.ts` (see its header) after changing it.
 */
export interface Project {
  id: string;
  name: string;
  /** Empty when the project only groups its chats. */
  instructions: string;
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
