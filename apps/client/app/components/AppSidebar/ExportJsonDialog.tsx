import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import {
  getJsonExportNote,
  getJsonExportProblem,
  makeThreadJson,
  saveThreadFile,
  type ExportedChat,
  type ThreadJson,
} from '@/utils/thread-export';
import { countForks, getListedForkName } from '@/utils/thread-forks';
import { MAX_TOUCH_IMPORT_MB } from '@/utils/thread-import';
import { ForksLeftOut, listNames } from './ExportPageDialog';
import {
  BackupDialogContent,
  ChoiceRow,
  ContentList,
  DialogButton,
  formatBytes,
} from './UserSettings/BackupShared';

/** A chat with forks, as they were when its export was asked for. */
export interface JsonExport extends ExportedChat {
  /** Its own for each export, as the key of the window: a file made for one is never saved as another. */
  exportId: string;
  name: string;
  forks: readonly ExportedChat[];
  /** Forks that are never put in the file with it. */
  incognitoForkCount: number;
  unreadForkCount: number;
  isBackedUp: boolean;
}

interface ExportJsonDialogProps {
  chat: JsonExport;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

/** Mount it anew for each export (`exportId`). Closing it ends the work. */
const ExportJsonDialog = ({ chat, onClose, onCloseAutoFocus }: ExportJsonDialogProps) => {
  const { name, forks, incognitoForkCount, unreadForkCount, isBackedUp } = chat;
  const [includeForks, setIncludeForks] = useState(forks.length > 0);
  // Both are kept, so changing back and forth is instant.
  const [made, setMade] = useState<{ alone?: ThreadJson; withForks?: ThreadJson }>({});
  const [failure, setFailure] = useState<ReturnType<typeof getJsonExportProblem> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const id = useId();

  const choice = includeForks ? 'withForks' : 'alone';
  const current = made[choice];
  const isMade = Boolean(current);
  const context = { isBackedUp, hasForks: includeForks };

  useEffect(() => {
    setFailure(null);
    if (isMade) return;
    const controller = new AbortController();
    const { signal } = controller;
    const make = () =>
      makeThreadJson(chat, choice === 'withForks' ? chat.forks : [], signal).then(
        (result) => {
          if (!signal.aborted) setMade((files) => ({ ...files, [choice]: result }));
        },
        (error: unknown) => {
          if (signal.aborted) return;
          console.error('Failed to export a chat with forks as JSON:', error);
          setFailure(
            getJsonExportProblem(error, {
              isBackedUp: chat.isBackedUp,
              hasForks: choice === 'withForks',
            })
          );
        }
      );
    // Making a large file holds up the page, so the window or the tick is drawn first.
    let timer: number | undefined;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => void make());
    });
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [chat, choice, isMade, attempt]);

  const note = current && getJsonExportNote(current, context);
  const isTooLargeForPhones =
    current && !current.importProblem && current.file.size > MAX_TOUCH_IMPORT_MB * 1024 * 1024;

  const retry = () => {
    // The button pressed goes away.
    cancelRef.current?.focus();
    setAttempt((count) => count + 1);
  };
  const save = () => {
    if (!current) return;
    saveThreadFile(name, current.file, 'json');
    toast.success('Your JSON file is ready', { description: 'Check your downloads for the file.' });
    onClose();
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <BackupDialogContent
        returnFocus={{ onOpenAutoFocus: () => undefined, onCloseAutoFocus }}
        isRunning={!current && !failure}
        status={
          current
            ? `Ready to save, ${formatBytes(current.file.size)}`
            : failure
              ? ''
              : 'Preparing the file'
        }
        footer={
          <>
            <DialogButton ref={cancelRef} variant="outline" onClick={onClose}>
              Cancel
            </DialogButton>
            {failure?.canRetry ? (
              <DialogButton key="retry" onClick={retry}>
                Try again
              </DialogButton>
            ) : (
              <DialogButton key="save" disabled={!current} onClick={save}>
                Save
              </DialogButton>
            )}
          </>
        }>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Export as JSON</DialogTitle>
          <p dir="auto" className="truncate text-sm font-medium">
            {name}
          </p>
          <DialogDescription>
            Anyone with this file can read the whole chat
            {includeForks && ` and its ${forks.length === 1 ? 'fork' : 'forks'}`}.
          </DialogDescription>
        </DialogHeader>
        {forks.length > 0 && (
          <ContentList>
            <ChoiceRow
              isChecked={includeForks}
              onChange={setIncludeForks}
              labelledBy={`${id}-title`}
              describedBy={`${id}-names ${id}-use`}>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span id={`${id}-title`} className="font-medium">
                  Include its {countForks(forks.length)}
                </span>
                <span
                  id={`${id}-names`}
                  className="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {listNames(forks.map(({ thread }) => getListedForkName(thread.metadata.name)))}
                </span>
                <span id={`${id}-use`} className="text-xs text-muted-foreground">
                  {forks.length === 1 ? 'It stays' : 'They stay'} with the chat when you import the
                  file.
                </span>
              </span>
            </ChoiceRow>
          </ContentList>
        )}
        <ForksLeftOut count={incognitoForkCount} isIncognito />
        {unreadForkCount > 0 && (
          <p className="text-sm">
            {unreadForkCount === 1
              ? "1 fork couldn't be read, so it isn't included."
              : `${unreadForkCount} forks couldn't be read, so they aren't included.`}
          </p>
        )}
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {failure.canRetry && "Couldn't make the file. "}
            {failure.text ?? 'Try again, or reload PolyChat if it keeps happening.'}
          </p>
        ) : (
          <>
            {note && (
              <p className="text-sm">
                {note.title}. {note.description}
              </p>
            )}
            <div className="grid gap-1 text-sm">
              <p className="flex min-h-5 items-center justify-between gap-4">
                <span>File size</span>
                {current ? (
                  <span className="font-medium tabular-nums">{formatBytes(current.file.size)}</span>
                ) : (
                  <span className="flex items-center gap-2 text-muted-foreground delay-150 duration-150 fill-mode-backwards animate-in fade-in-0">
                    <Spinner aria-hidden="true" />
                    Working it out
                  </span>
                )}
              </p>
              {isTooLargeForPhones && (
                <p className="text-muted-foreground">
                  Phones can import up to {MAX_TOUCH_IMPORT_MB} MB.
                </p>
              )}
            </div>
          </>
        )}
      </BackupDialogContent>
    </Dialog>
  );
};

export default ExportJsonDialog;
