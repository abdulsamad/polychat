import { updateSavedReports } from '@/utils/storage';
import {
  getFreeName,
  isNumberedName,
  sortReports,
  REPORTS_LIMIT_TEXT,
} from '@/utils/saved-reports/list';
import { parseSavedReport } from '@/utils/saved-reports/schema';
import { MAX_SAVED_REPORTS } from '@/utils/saved-reports/limits';
import type { SavedReport } from '@/utils/saved-reports/schema';

import { defineSection, deriveId, plural } from './section';

const describeReport = ({ name, steps, files }: SavedReport) =>
  JSON.stringify([name, steps, files]);

/** The same report, or with the number it was given when it came in because the name was taken. */
const isSame = (here: SavedReport, item: SavedReport, saved: readonly SavedReport[]) =>
  describeReport({ ...here, name: item.name }) === describeReport(item) &&
  (here.name === item.name ||
    (isNumberedName(here.name, item.name) &&
      saved.some(
        ({ id, name }) => id !== here.id && name.toLowerCase() === item.name.toLowerCase()
      )));

/** Reports that differ here stay, and the ones in the file come in beside them. */
export const savedReportsSection = defineSection<SavedReport>({
  label: 'Saved reports',
  version: 1,
  describe: plural('saved report'),
  read: async function* () {
    yield* await updateSavedReports();
  },
  parse: parseSavedReport,
  createRestorer: ({ write }) => ({
    add: async (items) => {
      const withCopyIds = await Promise.all(
        items.map(async (item) => ({
          item,
          copyId: await deriveId(item.id, describeReport(item)),
        }))
      );
      const none = { added: 0, copied: 0, kept: 0, different: 0, failed: 0, note: '' };
      let outcome = none;
      await write(() =>
        updateSavedReports((stored) => {
          // It may run twice (`withRoom` in `db.ts`).
          outcome = { ...none };
          const saved = [...stored];
          for (const { item, copyId } of withCopyIds) {
            const existing = saved.find(({ id }) => id === item.id);
            const copy = saved.find(({ id }) => id === copyId);
            if (existing && isSame(existing, item, saved)) {
              outcome.kept += 1;
            } else if (copy) {
              outcome.kept += 1;
              if (!isSame(copy, item, saved)) outcome.different += 1;
            } else if (saved.length >= MAX_SAVED_REPORTS) {
              outcome.failed += 1;
              outcome.note = REPORTS_LIMIT_TEXT;
            } else {
              saved.push({
                ...item,
                id: existing ? copyId : item.id,
                name: getFreeName(item.name, saved),
              });
              outcome.added += 1;
              if (existing) outcome.copied += 1;
            }
          }
          return sortReports(saved);
        })
      );
      return outcome;
    },
  }),
});
