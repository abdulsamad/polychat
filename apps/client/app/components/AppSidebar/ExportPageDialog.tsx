import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import type { IMessage, IThreads } from '@/store';
import type { PreparedPage } from '@/components/ThreadExport';
import { ExportLoadError, prepareThreadHtml, saveThreadHtml } from '@/utils/thread-export';
import {
  BackupDialogContent,
  ChoiceRow,
  ContentList,
  DialogButton,
  formatBytes,
  TaskProgress,
} from './UserSettings/BackupShared';

/** A chat as it was when its export was asked for: a reply may still be arriving. */
export interface PageExport {
  name: string;
  thread: IThreads[number];
  messages: readonly IMessage[];
}

interface ExportPageDialogProps {
  chat: PageExport;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

/** What most mail services take. */
const MAX_EMAIL_BYTES = 20 * 1024 * 1024;
const MAX_NAMED_FILES = 3;
/** Files that usually say who made them. */
const DOCUMENT = /\.(?:docx|xlsx|pptx|pdf)$/i;

/** "a.csv, b.csv, c.csv and 2 more". */
const listNames = (names: readonly string[]) => {
  const isCut = names.length > MAX_NAMED_FILES;
  const named = isCut ? names.slice(0, MAX_NAMED_FILES) : names.slice(0, -1);
  const last = isCut ? `${names.length - MAX_NAMED_FILES} more` : names.at(-1);
  return [named.join(', '), last].filter(Boolean).join(' and ');
};

/** Mount it anew for each export. It draws while open, so closing it ends that. */
const ExportPageDialog = ({ chat, onClose, onCloseAutoFocus }: ExportPageDialogProps) => {
  const [page, setPage] = useState<PreparedPage | null>(null);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [includeFiles, setIncludeFiles] = useState(true);
  const [includeThinking, setIncludeThinking] = useState(true);
  const [made, setMade] = useState<{ choices: string; file: Blob; plainMessages: number } | null>(
    null
  );
  const [failure, setFailure] = useState<'load' | 'page' | null>(null);
  const hasFailed = failure !== null;
  const [attempt, setAttempt] = useState(0);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    prepareThreadHtml(chat.name, chat.thread, chat.messages, {
      signal,
      onProgress: (done, total) => {
        if (!signal.aborted) setProgress({ done, total });
      },
    }).then(
      (prepared) => {
        if (!signal.aborted) setPage(prepared);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        console.error('Failed to prepare a chat as a web page:', error);
        setFailure(error instanceof ExportLoadError ? 'load' : 'page');
      }
    );
    return () => controller.abort();
  }, [chat, attempt]);

  const choices = `${includeFiles} ${includeThinking}`;
  useEffect(() => {
    if (!page) return;
    const controller = new AbortController();
    const { signal } = controller;
    page.render({ includeFiles, includeThinking }, signal).then(
      (result) => {
        if (!signal.aborted) setMade({ choices, ...result });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        console.error('Failed to make a chat into a web page:', error);
        setFailure('page');
      }
    );
    return () => controller.abort();
  }, [page, choices, includeFiles, includeThinking]);

  const current = made?.choices === choices ? made : undefined;
  const file = current?.file;
  const plainMessages = current?.plainMessages ?? 0;
  const detailed = (page?.detailed ?? [])
    .filter(({ isFile }) => includeFiles || !isFile)
    .map(({ name }) => name);
  const notes = page
    ? [
        page.files.length > 0 && page.hasPhotos && 'Photos in the chat are always included.',
        includeFiles &&
          page.files.some(({ name }) => DOCUMENT.test(name)) &&
          "Documents can still show details such as the author's name.",
        page.hidesThinking &&
          'Thinking is left out where it can quote the instructions of your assistants or projects.',
      ].filter((note) => typeof note === 'string')
    : [];
  const isDrawing = !page && progress.total > 0;
  const title = isDrawing ? 'Drawing charts and diagrams' : 'Preparing the page';

  const retry = () => {
    // The button pressed goes away.
    cancelRef.current?.focus();
    setFailure(null);
    setPage(null);
    setMade(null);
    setProgress({ done: 0, total: 0 });
    setAttempt((count) => count + 1);
  };
  const save = () => {
    if (!file) return;
    saveThreadHtml(chat.name, file);
    toast.success('Your web page is ready', { description: 'Check your downloads for the file.' });
    onClose();
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <BackupDialogContent
        returnFocus={{ onOpenAutoFocus: () => undefined, onCloseAutoFocus }}
        isRunning={!page && !hasFailed}
        status={
          hasFailed ? '' : file ? `Ready to save, ${formatBytes(file.size)}` : page ? '' : title
        }
        footer={
          <>
            <DialogButton ref={cancelRef} variant="outline" onClick={onClose}>
              Cancel
            </DialogButton>
            {hasFailed ? (
              <>
                <DialogButton
                  key="retry"
                  variant={failure === 'load' ? 'outline' : 'default'}
                  onClick={retry}>
                  Try again
                </DialogButton>
                {failure === 'load' && (
                  <DialogButton key="reload" onClick={() => window.location.reload()}>
                    Reload
                  </DialogButton>
                )}
              </>
            ) : (
              <DialogButton key="save" disabled={!file} onClick={save}>
                Save
              </DialogButton>
            )}
          </>
        }>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Export as a web page</DialogTitle>
          <p dir="auto" className="truncate text-sm font-medium">
            {chat.name}
          </p>
          <DialogDescription>Anyone with this file can read the whole chat.</DialogDescription>
        </DialogHeader>
        {failure === 'load' ? (
          <div role="alert" className="grid gap-2 text-sm">
            <p className="text-destructive">
              This part of PolyChat couldn&apos;t load. If you&apos;re online, PolyChat was probably
              updated since you opened it: reload the page, then export again.
            </p>
            <p className="text-muted-foreground">
              Reloading stops any reply that is still being written.
            </p>
          </div>
        ) : hasFailed ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn&apos;t make the page. Try again, or reload PolyChat if it keeps happening.
          </p>
        ) : !page ? (
          <TaskProgress
            title={title}
            progress={
              isDrawing
                ? {
                    label: `${progress.done} of ${progress.total}`,
                    fraction: progress.done / progress.total,
                  }
                : null
            }
          />
        ) : (
          <>
            {(page.files.length > 0 || page.hasThinking) && (
              <ContentList>
                {page.files.length > 0 && (
                  <ChoiceRow isChecked={includeFiles} onChange={setIncludeFiles}>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="flex flex-wrap justify-between gap-x-4">
                        <span className="font-medium">Attached files</span>
                        <span className="text-muted-foreground">
                          {formatBytes(page.files.reduce((total, { size }) => total + size, 0))}
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {listNames(page.files.map(({ name }) => name))}
                      </span>
                    </span>
                  </ChoiceRow>
                )}
                {page.hasThinking && (
                  <ChoiceRow isChecked={includeThinking} onChange={setIncludeThinking}>
                    <span className="font-medium">Thinking</span>
                  </ChoiceRow>
                )}
              </ContentList>
            )}
            {notes.length > 0 && (
              <div className="grid gap-1 text-xs text-muted-foreground">
                {notes.map((note) => (
                  <p key={note}>{note}</p>
                ))}
              </div>
            )}
            {page.missing.length > 0 && (
              <p className="text-sm [overflow-wrap:anywhere]">
                {page.missing.length === 1
                  ? `${page.missing[0]} is no longer in this browser, so it can't be included.`
                  : `${page.missing.length} files are no longer in this browser, so they can't be included: ${listNames(page.missing)}.`}
              </p>
            )}
            {detailed.length > 0 && (
              <p className="text-sm [overflow-wrap:anywhere]">
                Hidden details, such as where a photo was taken, couldn&apos;t be removed from{' '}
                {listNames(detailed)}.
              </p>
            )}
            {plainMessages > 0 && (
              <p className="text-sm">
                {plainMessages === 1
                  ? "1 message couldn't be shown in full, so only its text is included."
                  : `${plainMessages} messages couldn't be shown in full, so only their text is included.`}
              </p>
            )}
            <div className="grid gap-1 text-sm">
              <p className="flex min-h-5 items-center justify-between gap-4">
                <span>File size</span>
                {file ? (
                  <span className="font-medium tabular-nums">{formatBytes(file.size)}</span>
                ) : (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <Spinner aria-hidden="true" />
                    Working it out
                  </span>
                )}
              </p>
              {file && file.size > MAX_EMAIL_BYTES && (
                <p className="text-muted-foreground">This file may be too big to email.</p>
              )}
            </div>
          </>
        )}
      </BackupDialogContent>
    </Dialog>
  );
};

export default ExportPageDialog;
