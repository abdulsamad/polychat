import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { PreparedMarkdown } from '@/components/ThreadExport/markdown';
import type { IMessage } from '@/store';
import { ExportLoadError, prepareThreadMarkdown, saveThreadFile } from '@/utils/thread-export';
import {
  DOCUMENT,
  ExportLoadFailure,
  ForksLeftOut,
  listNames,
  MAX_EMAIL_BYTES,
} from './ExportPageDialog';
import {
  BackupDialogContent,
  ChoiceRow,
  ContentList,
  DialogButton,
  formatBytes,
  TaskProgress,
} from './UserSettings/BackupShared';

/** A chat as it was when its export was asked for. */
export interface MarkdownExport {
  name: string;
  messages: readonly IMessage[];
  forkCount: number;
}

interface ExportMarkdownDialogProps {
  chat: MarkdownExport;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

const READING = 'Reading pictures and files';

/** Mount it anew for each export of a chat with pictures or files. Closing it ends the reading. */
const ExportMarkdownDialog = ({ chat, onClose, onCloseAutoFocus }: ExportMarkdownDialogProps) => {
  const [prepared, setPrepared] = useState<PreparedMarkdown | null>(null);
  const [includeMedia, setIncludeMedia] = useState(true);
  const [failure, setFailure] = useState<'load' | 'files' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    prepareThreadMarkdown(chat.name, chat.messages, signal).then(
      (result) => {
        if (!signal.aborted) setPrepared(result);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        console.error('Failed to prepare a chat as Markdown:', error);
        setFailure(error instanceof ExportLoadError ? 'load' : 'files');
      }
    );
    return () => controller.abort();
  }, [chat, attempt]);

  const zip = includeMedia ? prepared?.zip : undefined;
  const file = zip ?? prepared?.text;
  const isRunning = !prepared && !failure;

  const retry = () => {
    // The button pressed goes away.
    cancelRef.current?.focus();
    setFailure(null);
    setAttempt((count) => count + 1);
  };
  const save = () => {
    if (!file) return;
    saveThreadFile(chat.name, file, zip ? 'zip' : 'md');
    if (zip) {
      toast.success('Your zip is ready', {
        description: 'Check your downloads, and unzip it before you open the Markdown file.',
      });
    } else {
      toast.success('Your Markdown file is ready', {
        description: 'Check your downloads for the file.',
      });
    }
    onClose();
  };

  return (
    <Dialog open onOpenChange={onClose}>
      <BackupDialogContent
        returnFocus={{ onOpenAutoFocus: () => undefined, onCloseAutoFocus }}
        isRunning={isRunning}
        status={file ? `Ready to save, ${formatBytes(file.size)}` : isRunning ? READING : ''}
        footer={
          <>
            <DialogButton ref={cancelRef} variant="outline" onClick={onClose}>
              Cancel
            </DialogButton>
            {failure ? (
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
                {zip ? 'Save zip' : 'Save'}
              </DialogButton>
            )}
          </>
        }>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Export as Markdown</DialogTitle>
          <p dir="auto" className="truncate text-sm font-medium">
            {chat.name}
          </p>
          <DialogDescription>Anyone with this file can read the whole chat.</DialogDescription>
        </DialogHeader>
        {failure === 'load' ? (
          <ExportLoadFailure />
        ) : failure ? (
          <p role="alert" className="text-sm text-destructive">
            Couldn&apos;t read this chat&apos;s pictures and files. Check your connection and try
            again.
          </p>
        ) : !prepared ? (
          <TaskProgress title={READING} progress={null} />
        ) : (
          <>
            {prepared.zip && (
              <ContentList>
                <ChoiceRow isChecked={includeMedia} onChange={setIncludeMedia}>
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex flex-wrap justify-between gap-x-4">
                      <span className="font-medium">Include pictures and files</span>
                      <span className="text-muted-foreground">{formatBytes(prepared.size)}</span>
                    </span>
                    <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {listNames(prepared.names)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Saves a zip with the Markdown file and a folder.
                    </span>
                  </span>
                </ChoiceRow>
              </ContentList>
            )}
            {zip && prepared.names.some((name) => DOCUMENT.test(name)) && (
              <p className="text-xs text-muted-foreground">
                Documents can still show details such as the author&apos;s name.
              </p>
            )}
            <ForksLeftOut count={chat.forkCount} />
            {prepared.missing.length > 0 && (
              <p className="text-sm [overflow-wrap:anywhere]">
                {prepared.missing.length === 1
                  ? `${prepared.missing[0]} is no longer in this browser, so it can't be included.`
                  : `${prepared.missing.length} files are no longer in this browser, so they can't be included: ${listNames(prepared.missing)}.`}
              </p>
            )}
            {prepared.unread.length > 0 && (
              <p className="text-sm [overflow-wrap:anywhere]">
                Some files couldn&apos;t be read, so they can&apos;t be included:{' '}
                {listNames(prepared.unread)}.
              </p>
            )}
            {zip && prepared.detailed.length > 0 && (
              <p className="text-sm [overflow-wrap:anywhere]">
                Hidden details, such as where a photo was taken, couldn&apos;t be removed from{' '}
                {listNames(prepared.detailed)}.
              </p>
            )}
            {file && (
              <div className="grid gap-1 text-sm">
                <p className="flex min-h-5 items-center justify-between gap-4">
                  <span>{zip ? 'Zip size' : 'File size'}</span>
                  <span className="font-medium tabular-nums">{formatBytes(file.size)}</span>
                </p>
                {file.size > MAX_EMAIL_BYTES && (
                  <p className="text-muted-foreground">
                    This {zip ? 'zip' : 'file'} may be too big to email.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </BackupDialogContent>
    </Dialog>
  );
};

export default ExportMarkdownDialog;
