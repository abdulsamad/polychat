import { useMemo, useRef, useState } from 'react';
import { atom, useStore } from 'jotai';
import { PlusIcon } from 'lucide-react';
import { toast } from 'sonner';

import type { ImageAttachment as ImageAttachmentData } from 'utils';

import DataCheck, { useCheckedFile } from '@/components/DataCheck';
import FileDropOverlay from '@/components/Input/FileDropOverlay';
import { ExternalLink } from '@/components/LegalPage';
import ImageAttachment from '@/components/Message/ImageAttachment';
import ReadingFile from '@/components/ReadingFile';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import useFileDrop, {
  getOtherFormatDrop,
  summarizeDrop,
  type FileDrag,
  type FileDropState,
} from '@/hooks/useFileDrop';
import useProjectText from '@/hooks/useProjectText';
import { useHasProviderKey } from '@/hooks/useProviderKeyStatus';
import useReadFiles from '@/hooks/useReadFiles';
import { forgetProjectFilesAtom, type ReadingFile as ReadingFileData } from '@/store';
import {
  addProjectFilesAtom,
  ProjectGoneError,
  removeProjectFileAtom,
  restoreProjectFileAtom,
} from '@/store/projects';
import { ATTACHMENT_TYPES, getAttachmentKind, getFileMediaType } from '@/utils';
import { keepStorageOnce } from '@/utils/keep-storage';
import {
  describeFileForPerson,
  describeRefusedFiles,
  isAnyCut,
  PROJECT_FILE_TYPES,
} from '@/utils/project-files';
import {
  fitInProject,
  getProjectFiles,
  listFirst,
  MAX_PROJECT_MB,
  type Project,
} from '@/utils/projects';
import { DATA_FILE_ACCEPT, DOCUMENT_ACCEPT } from '@/utils/python/chat-files';
import { OLD_OFFICE_ACCEPT } from '@/utils/read-attachments';
import { describeSaveProblem } from '@/utils/save-status';

const ACCEPT = [
  ...ATTACHMENT_TYPES.document,
  '.md',
  ...DATA_FILE_ACCEPT,
  ...DOCUMENT_ACCEPT,
  ...OLD_OFFICE_ACCEPT,
].join(',');

const CLEARSCAN_URL = 'https://clearscan.abdulsamad.dev/?utm_source=polychat&utm_medium=referral';

const canTake = (mediaType: string) => getAttachmentKind(mediaType) === 'document';

/** A screen reader hears no more of them at once. */
const MAX_SPOKEN_NOTES = 3;

const getDropState = ({ mediaTypes }: FileDrag): FileDropState => {
  if (!mediaTypes) return { refused: false, title: 'Drop to add', detail: PROJECT_FILE_TYPES };
  const { usable, detail } = summarizeDrop(mediaTypes, canTake, Infinity);
  if (usable.length) return { refused: false, title: 'Drop to add to this project', detail };
  return (
    getOtherFormatDrop(mediaTypes, canTake) ?? {
      refused: true,
      title: "These files can't be added",
      detail: PROJECT_FILE_TYPES,
    }
  );
};

/** The files that every chat in a project can use. Files dropped anywhere on the page go here. */
const ProjectFiles = ({ project }: { project: Project }) => {
  const { id } = project;
  const files = getProjectFiles(project);
  const store = useStore();
  const readingAtom = useMemo(() => atom<ReadingFileData[]>([]), []);
  const { readingFiles, readFiles, cancelReading } = useReadFiles(readingAtom);
  const [saving, setSaving] = useState(0);
  const [announcement, setAnnouncement] = useState('');
  const [newIds, setNewIds] = useState<readonly string[]>([]);
  const text = useProjectText(files);
  const hasProviderKey = useHasProviderKey();
  // Kept while others are read, so the cards don't move.
  const notes = new Map(
    text?.reads.map((read, at) => [read.file.id, describeFileForPerson(read, text.own[at])])
  );
  const scanIds = text?.own.flatMap(({ file, problem }) => (problem === 'scan' ? [file.id] : []));
  const newNotes = files.flatMap(({ id: fileId, name }) => {
    const note = newIds.includes(fileId) && notes.get(fileId);
    return note ? [`${name}: ${note}`] : [];
  });
  const [checked, setChecked] = useCheckedFile((file) => files.some((each) => each.id === file.id));
  const sectionRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const reportFailure = (problem: string, error: unknown) => {
    console.error(problem, error);
    toast.error(
      error instanceof ProjectGoneError ? error.message : describeSaveProblem(problem, error)
    );
  };

  const addFiles = async (given: readonly File[]) => {
    const taken = given.filter((file) => canTake(getFileMediaType(file)));
    const problems = describeRefusedFiles(given.filter((file) => !taken.includes(file)));
    const { fitting, leftOut } = fitInProject(taken, [...files, ...store.get(readingAtom)]);
    const tell = (names: readonly string[]) =>
      `A project can hold up to ${MAX_PROJECT_MB} MB. There is no room for ${listFirst(names)}.`;
    if (leftOut.length) problems.push(tell(leftOut));
    for (const problem of problems) toast.error(problem, { duration: 8000 });
    if (!fitting.length) return;

    setAnnouncement('');
    // It says what it couldn't read.
    const read = await readFiles(fitting);
    if (!read.length) return;
    setSaving((count) => count + 1);
    try {
      const { duplicates, leftOut: late } = await store.set(addProjectFilesAtom, {
        id,
        files: read,
      });
      if (duplicates.length) {
        toast.info(
          `${listFirst(duplicates)} ${duplicates.length > 1 ? 'are' : 'is'} already in this project.`
        );
      }
      if (late.length) toast.error(tell(late), { duration: 8000 });
      const added = read.length - duplicates.length - late.length;
      if (added) {
        keepStorageOnce();
        setAnnouncement(`Added ${added} ${added === 1 ? 'file' : 'files'}`);
        setNewIds(read.map((file) => file.id));
      }
    } catch (error) {
      reportFailure("Couldn't add the files.", error);
    } finally {
      setSaving((count) => count - 1);
    }
  };

  const removeFile = async ({ id: fileId, name }: ImageAttachmentData) => {
    const at = files.findIndex((file) => file.id === fileId);
    // The card after it takes its place, so the page stays where it is.
    const neighbor = listRef.current?.children[at + 1 < files.length ? at + 1 : at - 1];
    const next = neighbor?.querySelector<HTMLElement>('figcaption > button:last-of-type');
    (next ?? addRef.current)?.focus({ preventScroll: true });
    try {
      const removed = await store.set(removeProjectFileAtom, { id, fileId });
      const { file, index } = removed;
      if (!file) return;
      const forget = () => void store.set(forgetProjectFilesAtom, [removed]);
      toast.success(`Removed ${name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void store
              .set(restoreProjectFileAtom, { id, file, index })
              .catch((error: unknown) => reportFailure("Couldn't bring the file back.", error))
              .finally(forget),
        },
        onAutoClose: forget,
        onDismiss: forget,
      });
    } catch (error) {
      reportFailure("Couldn't remove the file.", error);
    }
  };

  const drag = useFileDrop(sectionRef, {
    canDrop: (next) => !getDropState(next).refused,
    onDrop: (dropped) => void addFiles(dropped),
  });
  const isBusy = readingFiles.length > 0 || saving > 0;

  return (
    <section
      ref={sectionRef}
      aria-labelledby="project-files"
      aria-busy={isBusy}
      className="relative grid min-h-24 grid-cols-[minmax(0,1fr)] gap-2 rounded-xl">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h2 id="project-files" className="text-sm font-semibold">
          Files
        </h2>
        <Button
          ref={addRef}
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:h-11"
          onClick={() => inputRef.current?.click()}>
          <PlusIcon />
          Add files
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          aria-label="Add files to this project"
          accept={ACCEPT}
          onChange={({ target }) => {
            void addFiles(Array.from(target.files ?? []));
            target.value = '';
          }}
        />
      </div>
      {files.length > 0 || isBusy ? (
        <>
          <ul
            ref={listRef}
            aria-label="Files in this project"
            className="grid gap-2 sm:grid-cols-2">
            {files.map((file) => {
              const note = notes.get(file.id);
              return (
                <li
                  key={file.id}
                  className="grid min-w-0 content-start gap-1 text-sm [&>figure]:max-w-none">
                  <ImageAttachment
                    attachment={file}
                    compact
                    onCheck={() => setChecked(file)}
                    onRemove={() => void removeFile(file)}
                  />
                  {note && (
                    <p className="px-1 text-xs text-pretty text-muted-foreground">
                      {note}
                      {scanIds?.includes(file.id) && (
                        <>
                          {' '}
                          Our free tool <ExternalLink href={CLEARSCAN_URL}>
                            ClearScan
                          </ExternalLink>{' '}
                          makes one in your browser.
                        </>
                      )}
                    </p>
                  )}
                </li>
              );
            })}
            {readingFiles.map(({ id: readingId, name }) => (
              <li key={readingId} className="min-w-0 text-sm">
                <ReadingFile
                  name={name}
                  onCancel={() => {
                    addRef.current?.focus({ preventScroll: true });
                    cancelReading(readingId);
                  }}
                />
              </li>
            ))}
          </ul>
          {(saving > 0 || (files.length > 0 && !text?.isCurrent)) && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground delay-300 duration-150 fill-mode-backwards animate-in fade-in-0">
              <Spinner className="size-3" aria-hidden="true" />
              {saving > 0 ? 'Adding...' : 'Reading their text...'}
            </p>
          )}
          {hasProviderKey === false && text && isAnyCut(text.free) && (
            <p className="text-xs text-muted-foreground">
              Free models read only part of these files.
            </p>
          )}
          <p className="text-xs text-pretty text-muted-foreground">
            Their text goes with each message in this project&apos;s chats, so messages use more
            tokens.
          </p>
        </>
      ) : (
        <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-balance text-muted-foreground">
          None yet. Add documents or data here once, and every chat in this project can use them.
        </p>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {/* Apart from the above, or it would take its place before that is heard. */}
      <p role="status" className="sr-only">
        {newNotes.slice(0, MAX_SPOKEN_NOTES).join(' ')}
        {newNotes.length > MAX_SPOKEN_NOTES &&
          ` ${newNotes.length - MAX_SPOKEN_NOTES} more have a note.`}
      </p>
      <FileDropOverlay state={drag && getDropState(drag)} />
      <DataCheck attachment={checked} onClose={() => setChecked(undefined)} />
    </section>
  );
};

export default ProjectFiles;
