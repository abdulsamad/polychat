import { z } from 'zod';

import {
  addProjects,
  MAX_PROJECT_INSTRUCTIONS,
  MAX_PROJECT_NAME,
  type Project,
} from '@/utils/projects';
import { updateProjects } from '@/utils/storage';

import {
  defineSection,
  exact,
  idSchema,
  isSameContent,
  parseWith,
  plural,
  timeSchema,
} from './section';

const schema = exact<Project>({
  id: idSchema,
  name: z.string().trim().min(1).max(MAX_PROJECT_NAME),
  instructions: z.string().trim().max(MAX_PROJECT_INSTRUCTIONS),
  createdAt: timeSchema,
});

/** A project here stays as it is, and the file's chats go into it. A copy would have none of them. */
export const projectsSection = defineSection<Project>({
  label: 'Projects',
  version: 1,
  describe: plural('project'),
  read: async function* () {
    yield* await updateProjects();
  },
  parse: parseWith(schema),
  createRestorer: ({ write }) => ({
    add: async (items) => {
      const outcome = { added: 0, kept: 0, different: 0 };
      await write(() =>
        updateProjects((stored) => {
          const here = new Map(stored.map((project) => [project.id, project]));
          for (const item of items) {
            const existing = here.get(item.id);
            if (!existing) {
              here.set(item.id, item);
              outcome.added += 1;
              continue;
            }
            outcome.kept += 1;
            if (!isSameContent(existing, item)) outcome.different += 1;
          }
          return addProjects(stored, [...here.values()]);
        })
      );
      return outcome;
    },
  }),
});
