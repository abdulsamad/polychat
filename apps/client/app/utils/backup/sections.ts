import type { BackupSectionId } from '@/utils/storage-keys';

import { assistantsSection } from './assistants';
import { chatsSection } from './chats';
import { compareRunsSection, compareSuitesSection, compareVotesSection } from './compare';
import { memoriesSection } from './memories';
import { moviesSection } from './movies';
import { projectsSection } from './projects';
import { savedReportsSection } from './saved-reports';
import type { BackupSection } from './section';
import { settingsSection } from './settings';
import { videosSection } from './videos';

/** Every part of a backup. Ids are in the files people keep, so never rename one. */
export const backupSections: Record<BackupSectionId, BackupSection> = {
  settings: settingsSection,
  assistants: assistantsSection,
  memories: memoriesSection,
  projects: projectsSection,
  'saved-reports': savedReportsSection,
  chats: chatsSection,
  videos: videosSection,
  'compare-runs': compareRunsSection,
  'compare-votes': compareVotesSection,
  'compare-suites': compareSuitesSection,
  movies: moviesSection,
};
