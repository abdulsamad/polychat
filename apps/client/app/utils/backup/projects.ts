import { z } from 'zod';
import type { ImageAttachment } from 'utils';

import { ATTACHMENT_TYPES } from '@/utils';
import {
  addProjects,
  fitInProject,
  MAX_PROJECT_INSTRUCTIONS,
  MAX_PROJECT_NAME,
  setProjectFiles,
  type Project,
} from '@/utils/projects';
import { collectFileIds, readChatFile, updateProjects } from '@/utils/storage';
import { isFileId } from '@/utils/stored-files';
import { each, optional } from '@/utils/thread-import';

import { createFileRestorer } from './restore-files';
import {
  defineSection,
  exact,
  idSchema,
  isSameContent,
  isStoredMedia,
  parseWith,
  plural,
  timeSchema,
  type StoredMedia,
} from './section';

const fileSchema = exact<ImageAttachment>({
  id: idSchema,
  name: z.string().min(1).max(255),
  mediaType: z.enum(ATTACHMENT_TYPES.document),
  size: z.number().int().nonnegative(),
  dataUrl: z.literal(''),
  fileId: z.string().refine(isFileId),
  width: optional(z.undefined()),
  height: optional(z.undefined()),
  description: optional(z.undefined()),
  madeFrom: optional(z.undefined()),
  editOf: optional(z.undefined()),
});

/** Each once, and no more than a project holds. */
const toProjectFiles = (files: readonly ImageAttachment[]) => {
  const unique = files.filter(
    ({ id, fileId }, at) =>
      files.findIndex((other) => other.fileId === fileId || other.id === id) === at
  );
  return fitInProject(unique, []).fitting;
};

const parseProject = parseWith(
  exact<Project>({
    id: idSchema,
    name: z.string().trim().min(1).max(MAX_PROJECT_NAME),
    instructions: z.string().trim().max(MAX_PROJECT_INSTRUCTIONS),
    files: each(fileSchema),
    isSearchOff: optional(z.literal(true)),
    createdAt: timeSchema,
  }).transform(({ files = [], ...project }) => setProjectFiles(project, toProjectFiles(files)))
);

interface ProjectItem {
  project: Project;
  /** Files that this browser didn't have when it was backed up. */
  missingFiles?: number;
}

const missingFilesSchema = z.object({ missingFiles: z.number().int().positive() });

/** A project here stays as it is, and the file's chats go into it. A copy would have none of them. */
export const projectsSection = defineSection<StoredMedia | ProjectItem>({
  label: 'Projects',
  // 2: a project can have files, each before the first project that names it.
  version: 2,
  describe: plural('project'),
  read: async function* () {
    const written = new Set<string>();
    for (const project of await updateProjects()) {
      let missingFiles = 0;
      for (const fileId of collectFileIds(project)) {
        if (written.has(fileId)) continue;
        const blob = await readChatFile(fileId);
        if (blob) {
          written.add(fileId);
          yield { key: fileId, blob };
        } else missingFiles += 1;
      }
      yield missingFiles ? { ...project, missingFiles } : project;
    }
  },
  isCounted: (item) => !isStoredMedia(item),
  parse: (value) => {
    if (isStoredMedia(value)) return isFileId(value.key) ? value : null;
    const project = parseProject(value);
    return (
      project && { project, missingFiles: missingFilesSchema.safeParse(value).data?.missingFiles }
    );
  },
  getLost: (item) =>
    !isStoredMedia(item) && item.missingFiles ? [{ count: item.missingFiles, what: 'file' }] : [],
  createRestorer: (context) => {
    const files = createFileRestorer(context);
    return {
      add: async (items) => {
        const lost = await files.add(items.filter(isStoredMedia));
        const none = { added: 0, kept: 0, different: 0, failed: 0 };
        let outcome = none;
        await context.write(() =>
          updateProjects((stored) => {
            // It may run twice (`withRoom` in `db.ts`).
            outcome = { ...none };
            const here = new Map(stored.map((project) => [project.id, project]));
            for (const item of items) {
              if (isStoredMedia(item)) continue;
              const { project } = item;
              const existing = here.get(project.id);
              if (existing) {
                outcome.kept += 1;
                if (!isSameContent(existing, project)) outcome.different += 1;
              } else if (!files.hasAllOf(project)) outcome.failed += 1;
              else {
                here.set(project.id, project);
                outcome.added += 1;
              }
            }
            return addProjects(stored, [...here.values()]);
          })
        );
        return { ...outcome, lost, ...(outcome.failed && { note: files.getNote() }) };
      },
      finish: files.finish,
    };
  },
});
