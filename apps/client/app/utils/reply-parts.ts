import type { GeneratedFileAttachment, ImageAttachment, PythonRun } from 'utils';

export const toFileAttachment = ({
  base64,
  mediaType,
  name = 'generated-file',
  description,
  madeFrom,
}: GeneratedFileAttachment): ImageAttachment => {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return {
    id: crypto.randomUUID(),
    name,
    mediaType,
    size: Math.max(0, Math.floor((base64.length * 3) / 4) - padding),
    dataUrl: `data:${mediaType};base64,${base64}`,
    ...(description && { description }),
    ...(madeFrom?.length && { madeFrom }),
  };
};

/** A run arrives when it starts and again when it ends, which says nothing of where it began. */
export const upsertPythonRun = (runs: readonly PythonRun[], run: PythonRun) =>
  runs.some(({ id }) => id === run.id)
    ? runs.map((known) => (known.id === run.id ? { ...known, ...run } : known))
    : [...runs, run];

export const endPythonRuns = (runs: readonly PythonRun[]) =>
  runs.map((run) => (run.status === 'running' ? { ...run, status: 'stopped' as const } : run));
