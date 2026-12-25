import { MAX_SAVED_REPORTS, MAX_REPORT_NAME } from './limits';
import type { SavedReport } from './schema';

export const REPORTS_LIMIT_TEXT = `You have ${MAX_SAVED_REPORTS} saved reports, the most you can keep. Delete one to save another.`;

/** Thrown when the stored list, which another tab may have changed, refuses a change. */
export class SavedReportsError extends Error {}

export const sortReports = (saved: readonly SavedReport[]) =>
  [...saved].sort((a, b) => b.createdAt - a.createdAt);

const isTaken = (saved: readonly SavedReport[], name: string, id?: string) =>
  saved.some((other) => other.id !== id && other.name.toLowerCase() === name.toLowerCase());

/** What is wrong with a name, or nothing. */
export const getNameProblem = (name: string, saved: readonly SavedReport[], id?: string) => {
  const clean = name.trim();
  if (!clean) return 'Add a name.';
  if (clean.length > MAX_REPORT_NAME) return `Use ${MAX_REPORT_NAME} characters or fewer.`;
  return isTaken(saved, clean, id) ? 'You already have a report with this name.' : undefined;
};

const withNumber = (name: string, count: number) => {
  const suffix = ` (${count})`;
  return name.slice(0, MAX_REPORT_NAME - suffix.length).trimEnd() + suffix;
};

/** Whether `name` is what `getFreeName` makes of `original` when that is taken. */
export const isNumberedName = (name: string, original: string) => {
  const count = Number(/ \((\d+)\)$/.exec(name)?.[1]);
  return count >= 2 && name === withNumber(original, count);
};

/** The name, or with a number after it if it is taken. */
export const getFreeName = (name: string, saved: readonly SavedReport[], id?: string) => {
  const base = name.trim().slice(0, MAX_REPORT_NAME).trimEnd();
  let free = base;
  for (let count = 2; isTaken(saved, free, id); count += 1) {
    free = withNumber(base, count);
  }
  return free;
};

export const addReport = (saved: readonly SavedReport[], report: SavedReport) => {
  if (saved.length >= MAX_SAVED_REPORTS) throw new SavedReportsError(REPORTS_LIMIT_TEXT);
  const problem = getNameProblem(report.name, saved, report.id);
  if (problem) throw new SavedReportsError(problem);
  return sortReports([{ ...report, name: report.name.trim() }, ...saved]);
};

export const renameReport = (saved: readonly SavedReport[], id: string, name: string) => {
  if (!saved.some((report) => report.id === id))
    throw new SavedReportsError('This report was deleted in another tab.');
  const problem = getNameProblem(name, saved, id);
  if (problem) throw new SavedReportsError(problem);
  return saved.map((report) => (report.id === id ? { ...report, name: name.trim() } : report));
};

/** Puts a new report where another was, under the same id. */
export const replaceReport = (saved: readonly SavedReport[], id: string, report: SavedReport) => {
  // Deleted meanwhile, so there is nothing to replace.
  if (!saved.some((other) => other.id === id)) return addReport(saved, report);
  const problem = getNameProblem(report.name, saved, id);
  if (problem) throw new SavedReportsError(problem);
  return sortReports([
    { ...report, id, name: report.name.trim() },
    ...saved.filter((other) => other.id !== id),
  ]);
};

export const markRun = (saved: readonly SavedReport[], id: string, files: readonly string[]) =>
  saved.map((report) =>
    report.id === id
      ? { ...report, lastRun: { time: Date.now(), files: files.map((name) => name.slice(0, 300)) } }
      : report
  );

/** The saved one that was made from the same code before, or that has this name. */
export const findEarlier = (
  saved: readonly SavedReport[],
  codes: readonly string[],
  name: string
) =>
  saved.find(({ steps }) => steps.every(({ code }) => codes.includes(code))) ??
  saved.find((other) => other.name.toLowerCase() === name.toLowerCase());

export const deleteReport = (saved: readonly SavedReport[], id: string) =>
  saved.filter((report) => report.id !== id);

/** Puts a deleted report back, renamed if its name was taken meanwhile. */
export const restoreReport = (saved: readonly SavedReport[], deleted: SavedReport) =>
  saved.some(({ id }) => id === deleted.id)
    ? [...saved]
    : addReport(saved, { ...deleted, name: getFreeName(deleted.name, saved) });
